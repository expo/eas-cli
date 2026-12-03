import { Sentry } from './sentry';
import { DEVICE_RUN_SESSION_TOKEN_HEADER } from './steps/utils/deviceRunSessionWorkerApi';
import { SANDBOX_WORKER_TOKEN_HEADER } from './steps/utils/sandboxWorkerApi';
import { turtleFetch } from './utils/turtleFetch';

type MetricsTarget =
  | { kind: 'build'; turtleBuildId: string }
  | { kind: 'jobRun'; turtleJobRunId: string }
  // A device run session job with a session token. The token names the session and its job run.
  | { kind: 'deviceRunSession' }
  | { kind: 'sandbox' };

type DatadogSetupOptions =
  | {
      expoApiV2BaseUrl: string;
      robotAccessToken: string;
      target: Exclude<MetricsTarget, { kind: 'deviceRunSession' | 'sandbox' }>;
    }
  | {
      expoApiV2BaseUrl: string;
      deviceRunSessionToken: string;
      target: Extract<MetricsTarget, { kind: 'deviceRunSession' }>;
    }
  | {
      expoApiV2BaseUrl: string;
      sandboxWorkerToken: string;
      target: Extract<MetricsTarget, { kind: 'sandbox' }>;
    };

type DistributionMetric = {
  name: string;
  type: 'distribution';
  value: number;
  tags: Record<string, string>;
};

/**
 * Limits of the distribution sender. A session job can report a metric for every command, so the
 * sender batches samples and keeps both the queue and the uploads in flight finite.
 */
export const METRICS_SENDER_LIMITS = {
  /** The worker metrics routes accept at most 100 samples in one request. */
  maxBatchSize: 100,
  /** Samples that wait for an upload. A sample above this limit is dropped and counted. */
  maxQueuedSamples: 1_000,
  /** Metric uploads in flight at one time. */
  maxConcurrentUploads: 4,
  /** A partial batch waits at most this long before it is sent. */
  batchIntervalMs: 10_000,
  /**
   * `flushAsync` waits at most this long for queued samples, metric uploads and log uploads. The
   * deadline counts from the first `flushAsync` call.
   */
  drainDeadlineMs: 15_000,
} as const;

/**
 * Reports samples that the sender dropped, with a `reason` tag. The value is the number of samples,
 * so the sum of this metric is the number of dropped samples. Drops after the last batch of the
 * final drain cannot be reported.
 *
 * Build targets do not get this metric. The build metrics route accepts only a fixed list of metric
 * names and rejects the whole request when it has another name. `Datadog.getDroppedSampleCounts()`
 * still counts the drops of build targets.
 */
export const DROPPED_SAMPLES_METRIC = 'eas.metrics.dropped_samples';

type DropReason =
  /** The queue was full. */
  | 'queue_full'
  /** The sample arrived after `flushAsync` froze the queue. */
  | 'after_flush'
  /** The sample was still queued or in flight at the drain deadline. */
  | 'drain_deadline';

const DROP_REASONS: readonly DropReason[] = ['queue_full', 'after_flush', 'drain_deadline'];

/**
 * Bounds each upload. After this deadline, every request of the upload fails at once, so only the
 * 1-second retry waits remain. The worker awaits `flushAsync` before it reports the job result, so a
 * request that never gets a response must not hold it.
 */
const UPLOAD_TIMEOUT_MS = 10_000;

interface InFlightUpload {
  controller: AbortController;
  /** Settles when the upload finishes. It never rejects. */
  done: Promise<void>;
}

/**
 * Starts one upload with a deadline. A failure goes to Sentry. node-fetch rejects an aborted request
 * with a generic `AbortError`, so a request stopped by a deadline reports the deadline instead. Other
 * errors keep their own message: `retryAsync` waits 1 second after the last failed attempt too, so the
 * deadline can fire after an HTTP or network error.
 */
function startUpload(
  upload: (signal: AbortSignal) => Promise<unknown>,
  reportFailure: (err: Error) => void
): InFlightUpload {
  const controller = new AbortController();
  const timer = setTimeout(() => {
    controller.abort(new Error(`Upload did not finish within ${UPLOAD_TIMEOUT_MS} ms.`));
  }, UPLOAD_TIMEOUT_MS);
  timer.unref();
  const { signal } = controller;
  const done = upload(signal)
    .then(
      () => undefined,
      (err: unknown) => {
        const error: unknown =
          signal.aborted && err instanceof Error && err.name === 'AbortError' ? signal.reason : err;
        reportFailure(error instanceof Error ? error : new Error(String(error)));
      }
    )
    .finally(() => {
      clearTimeout(timer);
    });
  return { controller, done };
}

/** The build metrics route rejects a request with `DROPPED_SAMPLES_METRIC`. */
function canReportDrops(target: MetricsTarget): boolean {
  return target.kind !== 'build';
}

function drainDeadlineError(): Error {
  return new Error(
    `Datadog drain did not finish within ${METRICS_SENDER_LIMITS.drainDeadlineMs} ms.`
  );
}

function withTargetTag(
  tags: Record<string, string>,
  target: MetricsTarget
): Record<string, string> {
  // A device run session job is a job run, so its metrics keep the job run tag.
  return { ...tags, target: target.kind === 'build' ? 'build' : 'job_run' };
}

function getMetricsRequest(options: DatadogSetupOptions): {
  path: string;
  headers: Record<string, string>;
} {
  if ('deviceRunSessionToken' in options) {
    return {
      path: 'device-run-session-worker/metrics',
      headers: { [DEVICE_RUN_SESSION_TOKEN_HEADER]: options.deviceRunSessionToken },
    };
  }
  if ('sandboxWorkerToken' in options) {
    return {
      path: 'sandbox-worker/metrics',
      headers: { [SANDBOX_WORKER_TOKEN_HEADER]: options.sandboxWorkerToken },
    };
  }
  const { target, robotAccessToken } = options;
  return {
    path:
      target.kind === 'build'
        ? `turtle-builds/${target.turtleBuildId}/metrics`
        : `turtle-job-runs/${target.turtleJobRunId}/metrics`,
    headers: { Authorization: `Bearer ${robotAccessToken}` },
  };
}

function uploadMetrics(
  options: DatadogSetupOptions,
  metrics: DistributionMetric[]
): InFlightUpload {
  const { expoApiV2BaseUrl, target } = options;
  const { path: metricsPath, headers } = getMetricsRequest(options);
  return startUpload(
    async signal =>
      await turtleFetch(new URL(metricsPath, expoApiV2BaseUrl).toString(), 'POST', {
        json: { metrics },
        headers,
        retries: 2,
        signal,
      }),
    err => {
      Sentry.capture(`Failed to report turtle ${target.kind} metric`, err, {
        extras: { metrics },
      });
    }
  );
}

interface QueuedSample {
  /** The setup options when the sample was recorded. A batch has samples of one setup only. */
  options: DatadogSetupOptions;
  metric: DistributionMetric;
}

interface MetricsUpload {
  controller: AbortController;
  sampleCount: number;
}

/**
 * Sends distribution samples in batches.
 *
 * While the job runs, a full batch goes out at once and a partial batch goes out on an interval. At
 * most `maxConcurrentUploads` uploads run at one time; the other samples wait in a queue of at most
 * `maxQueuedSamples`. A sample that does not fit is dropped and counted. The drop counters are a fixed
 * set of numbers outside the queue, and the next batch reports them (except to build targets).
 *
 * `freezeAsync` freezes the queue, sends what is in it, and settles when the queue and the uploads
 * are empty. A sample that arrives after the freeze is dropped and starts no upload.
 * `stopAtDeadline` aborts the uploads in flight and drops what is left.
 */
class DistributionSender {
  private queue: QueuedSample[] = [];
  private readonly uploads = new Set<MetricsUpload>();
  private readonly droppedTotal: Record<DropReason, number> = {
    queue_full: 0,
    after_flush: 0,
    drain_deadline: 0,
  };
  private readonly droppedUnreported: Record<DropReason, number> = {
    queue_full: 0,
    after_flush: 0,
    drain_deadline: 0,
  };
  private interval: NodeJS.Timeout | null = null;
  /** True when a partial batch may go out: after an interval tick, or after the freeze. */
  private partialBatchDue = false;
  private frozen = false;
  /** True after the drain deadline. Nothing is sent after it. */
  private stopped = false;
  private onIdle: (() => void) | null = null;

  add(options: DatadogSetupOptions, metric: DistributionMetric): void {
    const canReport = canReportDrops(options.target);
    if (this.frozen) {
      this.countDrop('after_flush', 1, canReport);
      return;
    }
    if (this.queue.length >= METRICS_SENDER_LIMITS.maxQueuedSamples) {
      this.countDrop('queue_full', 1, canReport);
      return;
    }
    this.queue.push({ options, metric });
    this.startInterval();
    if (this.queue.length >= METRICS_SENDER_LIMITS.maxBatchSize) {
      this.sendBatches();
    }
  }

  /**
   * Freezes the queue and sends what is in it. The promise settles when the queue and the uploads
   * are empty, or never if `stopAtDeadline` comes first, so the caller must race it with a deadline.
   */
  freezeAsync(): Promise<void> {
    this.frozen = true;
    this.stopInterval();
    this.partialBatchDue = true;
    this.sendBatches();
    if (this.isIdle()) {
      return Promise.resolve();
    }
    return new Promise<void>(resolve => {
      this.onIdle = resolve;
    });
  }

  /** Aborts the uploads in flight, drops the queue, and sends nothing after it. */
  stopAtDeadline(): void {
    this.stopped = true;
    this.onIdle = null;
    let dropped = this.queue.length;
    this.queue = [];
    for (const upload of this.uploads) {
      dropped += upload.sampleCount;
      upload.controller.abort(drainDeadlineError());
    }
    this.uploads.clear();
    // Nothing is sent after the deadline, so these drops cannot be reported.
    this.countDrop('drain_deadline', dropped, false);
  }

  get droppedSamples(): Readonly<Record<DropReason, number>> {
    return this.droppedTotal;
  }

  private countDrop(reason: DropReason, count: number, canReport: boolean): void {
    this.droppedTotal[reason] += count;
    if (canReport) {
      this.droppedUnreported[reason] += count;
    }
  }

  private startInterval(): void {
    if (this.interval) {
      return;
    }
    this.interval = setInterval(() => {
      this.partialBatchDue = true;
      this.sendBatches();
    }, METRICS_SENDER_LIMITS.batchIntervalMs);
    this.interval.unref();
  }

  private stopInterval(): void {
    if (this.interval) {
      clearInterval(this.interval);
      this.interval = null;
    }
  }

  private sendBatches(): void {
    while (!this.stopped && this.uploads.size < METRICS_SENDER_LIMITS.maxConcurrentUploads) {
      const isFullBatchQueued = this.queue.length >= METRICS_SENDER_LIMITS.maxBatchSize;
      if (!isFullBatchQueued && !this.partialBatchDue) {
        return;
      }
      const batch = this.takeBatch();
      if (!batch) {
        this.partialBatchDue = this.frozen;
        return;
      }
      this.startBatchUpload(batch);
    }
  }

  private takeBatch(): {
    options: DatadogSetupOptions;
    metrics: DistributionMetric[];
    sampleCount: number;
  } | null {
    // Drop counts ride with samples only, so a late sample after the freeze starts no upload.
    const options = this.queue[0]?.options;
    if (!options) {
      return null;
    }
    // The unreported counts wait for a batch of a target that accepts the drop report.
    const dropReports = canReportDrops(options.target)
      ? DROP_REASONS.filter(reason => this.droppedUnreported[reason] > 0)
      : [];
    const metrics: DistributionMetric[] = dropReports.map(reason => {
      const metric: DistributionMetric = {
        name: DROPPED_SAMPLES_METRIC,
        type: 'distribution',
        value: this.droppedUnreported[reason],
        tags: withTargetTag({ reason }, options.target),
      };
      this.droppedUnreported[reason] = 0;
      return metric;
    });
    let sampleCount = 0;
    while (
      metrics.length < METRICS_SENDER_LIMITS.maxBatchSize &&
      this.queue[sampleCount]?.options === options
    ) {
      metrics.push(this.queue[sampleCount].metric);
      sampleCount += 1;
    }
    this.queue = this.queue.slice(sampleCount);
    return { options, metrics, sampleCount };
  }

  private startBatchUpload(batch: {
    options: DatadogSetupOptions;
    metrics: DistributionMetric[];
    sampleCount: number;
  }): void {
    const { controller, done } = uploadMetrics(batch.options, batch.metrics);
    const upload: MetricsUpload = { controller, sampleCount: batch.sampleCount };
    this.uploads.add(upload);
    void done.then(() => {
      // Retire the settled upload, so the set holds only uploads in flight.
      this.uploads.delete(upload);
      this.sendBatches();
      if (this.isIdle()) {
        this.onIdle?.();
      }
    });
  }

  private isIdle(): boolean {
    return this.queue.length === 0 && this.uploads.size === 0;
  }
}

let setupOptions: DatadogSetupOptions | null = null;
const distributionSender = new DistributionSender();
let drainPromise: Promise<void> | null = null;
const pendingLogUploads = new Set<InFlightUpload>();

/**
 * The one drain of the process. It freezes the metric queue and the set of log uploads to wait for,
 * and races both against one deadline. At the deadline, it aborts every request still in flight and
 * settles, even if a transport ignores the abort signal.
 */
async function drainAsync(): Promise<void> {
  const work = [distributionSender.freezeAsync(), ...[...pendingLogUploads].map(u => u.done)];
  let deadline: NodeJS.Timeout | undefined;
  const reachedDeadline = await Promise.race([
    Promise.all(work).then(() => false),
    new Promise<true>(resolve => {
      deadline = setTimeout(() => {
        resolve(true);
      }, METRICS_SENDER_LIMITS.drainDeadlineMs);
    }),
  ]);
  clearTimeout(deadline);
  if (reachedDeadline) {
    distributionSender.stopAtDeadline();
    for (const upload of pendingLogUploads) {
      upload.controller.abort(drainDeadlineError());
    }
  }
}

export const Datadog = {
  setup(opts: DatadogSetupOptions | null): void {
    setupOptions = opts;
  },

  /**
   * Queues one sample. It never waits and never throws. The sample goes out with the next batch, or
   * is dropped and counted when the queue is full or `flushAsync` has frozen it.
   */
  distribution(name: string, value: number, tags: Record<string, string> = {}): void {
    if (!setupOptions) {
      return;
    }
    distributionSender.add(setupOptions, {
      name,
      type: 'distribution',
      value,
      tags: withTargetTag(tags, setupOptions.target),
    });
  },

  log(message: string, tags: Record<string, string> = {}): void {
    // The device run session worker API has no logs route, and the session token is not a bearer
    // credential, so a device run session job does not report these logs.
    if (!setupOptions || !('robotAccessToken' in setupOptions)) {
      return;
    }
    const { expoApiV2BaseUrl, robotAccessToken, target } = setupOptions;
    const tagsWithTarget = withTargetTag(tags, target);
    const log =
      target.kind === 'build'
        ? { buildId: target.turtleBuildId, message, tags: tagsWithTarget }
        : { jobRunId: target.turtleJobRunId, message, tags: tagsWithTarget };
    const logsPath = target.kind === 'build' ? 'turtle-builds/logs' : 'turtle-job-runs/logs';

    const upload = startUpload(
      async signal =>
        await turtleFetch(new URL(logsPath, expoApiV2BaseUrl).toString(), 'POST', {
          json: log,
          headers: {
            Authorization: `Bearer ${robotAccessToken}`,
          },
          shouldThrowOnNotOk: false,
          signal,
        }),
      err => {
        Sentry.capture(`Failed to report turtle ${target.kind} log`, err, {
          extras: { log },
        });
      }
    );
    pendingLogUploads.add(upload);
    void upload.done.then(() => {
      pendingLogUploads.delete(upload);
    });
  },

  /**
   * Sends the final batches and waits for them. The worker calls it after the job finishes, and
   * independently when the job is aborted. The first call freezes the metric queue and the log
   * uploads in flight, and starts the drain. Later calls wait for the same drain, so every call
   * settles by one deadline that counts from the first call. A log that starts after the first call
   * still goes out with its own upload deadline, but no call waits for it. If the drain reaches its
   * deadline, it aborts every log upload still in flight.
   */
  async flushAsync(): Promise<void> {
    drainPromise ??= drainAsync();
    await drainPromise;
  },

  /** Counts of dropped samples by reason, since the process started. */
  getDroppedSampleCounts(): Readonly<Record<DropReason, number>> {
    return { ...distributionSender.droppedSamples };
  },
};
