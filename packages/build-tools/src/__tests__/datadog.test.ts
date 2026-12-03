import { Response } from 'node-fetch';

import type * as DatadogModule from '../datadog';
import type { Sentry as SentryType } from '../sentry';
import type { turtleFetch as turtleFetchType } from '../utils/turtleFetch';

jest.mock('../sentry', () => ({
  Sentry: {
    capture: jest.fn(),
  },
}));
jest.mock('../utils/turtleFetch', () => ({
  turtleFetch: jest.fn(),
}));

// The sender keeps its queue and its drain in module state, so each test loads a fresh module.
let Datadog: typeof DatadogModule.Datadog;
let METRICS_SENDER_LIMITS: typeof DatadogModule.METRICS_SENDER_LIMITS;
let DROPPED_SAMPLES_METRIC: typeof DatadogModule.DROPPED_SAMPLES_METRIC;
let turtleFetchMock: jest.MockedFunction<typeof turtleFetchType>;
let sentryCaptureMock: jest.MockedFunction<typeof SentryType.capture>;

beforeEach(() => {
  jest.resetModules();
  ({ Datadog, METRICS_SENDER_LIMITS, DROPPED_SAMPLES_METRIC } =
    jest.requireActual<typeof DatadogModule>('../datadog'));
  turtleFetchMock = jest.mocked(
    jest.requireMock<{ turtleFetch: typeof turtleFetchType }>('../utils/turtleFetch').turtleFetch
  );
  sentryCaptureMock = jest.mocked(
    jest.requireMock<{ Sentry: typeof SentryType }>('../sentry').Sentry.capture
  );
});

afterEach(() => {
  jest.useRealTimers();
});

describe('Datadog singleton', () => {
  it('POSTs distribution metrics to the turtle build metrics endpoint for build targets', async () => {
    turtleFetchMock.mockResolvedValueOnce({} as Response);

    Datadog.setup({
      expoApiV2BaseUrl: 'https://api.expo.test/v2/',
      robotAccessToken: 'token-abc',
      target: { kind: 'build', turtleBuildId: 'build-id' },
    });

    Datadog.distribution('eas.build.phase_duration', 1234, {
      build_phase: 'install_dependencies',
      platform: 'ios',
      result: 'success',
    });

    await Datadog.flushAsync();

    expect(turtleFetchMock).toHaveBeenCalledWith(
      'https://api.expo.test/v2/turtle-builds/build-id/metrics',
      'POST',
      {
        json: {
          metrics: [
            {
              name: 'eas.build.phase_duration',
              type: 'distribution',
              value: 1234,
              tags: {
                build_phase: 'install_dependencies',
                platform: 'ios',
                result: 'success',
                target: 'build',
              },
            },
          ],
        },
        headers: { Authorization: 'Bearer token-abc' },
        retries: 2,
        signal: expect.any(AbortSignal),
      }
    );
  });

  it('POSTs distribution metrics to the turtle job run metrics endpoint for jobRun targets', async () => {
    turtleFetchMock.mockResolvedValueOnce({} as Response);

    Datadog.setup({
      expoApiV2BaseUrl: 'https://api.expo.test/v2/',
      robotAccessToken: 'token-abc',
      target: { kind: 'jobRun', turtleJobRunId: 'job-run-id' },
    });

    Datadog.distribution('eas.maestro.install', 1, {
      maestro_version: '2.1.0',
    });

    await Datadog.flushAsync();

    expect(turtleFetchMock).toHaveBeenCalledWith(
      'https://api.expo.test/v2/turtle-job-runs/job-run-id/metrics',
      'POST',
      {
        json: {
          metrics: [
            {
              name: 'eas.maestro.install',
              type: 'distribution',
              value: 1,
              tags: {
                maestro_version: '2.1.0',
                target: 'job_run',
              },
            },
          ],
        },
        headers: { Authorization: 'Bearer token-abc' },
        retries: 2,
        signal: expect.any(AbortSignal),
      }
    );
  });

  it('POSTs logs to the turtle build logs endpoint with buildId for build targets', () => {
    turtleFetchMock.mockResolvedValueOnce({} as Response);

    Datadog.setup({
      expoApiV2BaseUrl: 'https://api.expo.test/v2/',
      robotAccessToken: 'token-abc',
      target: { kind: 'build', turtleBuildId: 'build-id' },
    });

    Datadog.log('artifact dry-run matched', {
      event: 'find_artifacts_absolute_path_dry_run',
      status: 'match',
    });

    expect(turtleFetchMock).toHaveBeenCalledWith(
      'https://api.expo.test/v2/turtle-builds/logs',
      'POST',
      {
        json: {
          buildId: 'build-id',
          message: 'artifact dry-run matched',
          tags: {
            event: 'find_artifacts_absolute_path_dry_run',
            status: 'match',
            target: 'build',
          },
        },
        headers: { Authorization: 'Bearer token-abc' },
        shouldThrowOnNotOk: false,
        signal: expect.any(AbortSignal),
      }
    );
  });

  it('POSTs logs to the turtle job run logs endpoint with jobRunId for jobRun targets', () => {
    turtleFetchMock.mockResolvedValueOnce({} as Response);

    Datadog.setup({
      expoApiV2BaseUrl: 'https://api.expo.test/v2/',
      robotAccessToken: 'token-abc',
      target: { kind: 'jobRun', turtleJobRunId: 'job-run-id' },
    });

    Datadog.log('Gradle cache restored (hit)', {
      cache_type: 'gradle',
    });

    expect(turtleFetchMock).toHaveBeenCalledWith(
      'https://api.expo.test/v2/turtle-job-runs/logs',
      'POST',
      {
        json: {
          jobRunId: 'job-run-id',
          message: 'Gradle cache restored (hit)',
          tags: {
            cache_type: 'gradle',
            target: 'job_run',
          },
        },
        headers: { Authorization: 'Bearer token-abc' },
        shouldThrowOnNotOk: false,
        signal: expect.any(AbortSignal),
      }
    );
  });

  it('is a no-op when setup is null', async () => {
    Datadog.setup(null);

    Datadog.distribution('eas.build.phase_duration', 1);
    Datadog.log('artifact dry-run matched');

    await Datadog.flushAsync();

    expect(turtleFetchMock).not.toHaveBeenCalled();
  });

  it('swallows metric upload failures for build targets', async () => {
    turtleFetchMock.mockRejectedValueOnce(new Error('network down'));
    Datadog.setup({
      expoApiV2BaseUrl: 'https://api.expo.test/v2/',
      robotAccessToken: 'token-abc',
      target: { kind: 'build', turtleBuildId: 'build-id' },
    });

    Datadog.distribution('eas.build.phase_duration', 1);
    await Datadog.flushAsync();

    expect(turtleFetchMock).toHaveBeenCalled();
    expect(sentryCaptureMock).toHaveBeenCalledWith(
      'Failed to report turtle build metric',
      expect.any(Error),
      expect.objectContaining({
        extras: {
          metrics: [
            {
              name: 'eas.build.phase_duration',
              type: 'distribution',
              value: 1,
              tags: { target: 'build' },
            },
          ],
        },
      })
    );
  });

  it('labels metric upload failures for jobRun targets with the jobRun kind', async () => {
    turtleFetchMock.mockRejectedValueOnce(new Error('network down'));
    Datadog.setup({
      expoApiV2BaseUrl: 'https://api.expo.test/v2/',
      robotAccessToken: 'token-abc',
      target: { kind: 'jobRun', turtleJobRunId: 'job-run-id' },
    });

    Datadog.distribution('eas.maestro.install', 1);
    await Datadog.flushAsync();

    expect(sentryCaptureMock).toHaveBeenCalledWith(
      'Failed to report turtle jobRun metric',
      expect.any(Error),
      expect.objectContaining({
        extras: {
          metrics: [
            {
              name: 'eas.maestro.install',
              type: 'distribution',
              value: 1,
              tags: { target: 'job_run' },
            },
          ],
        },
      })
    );
  });

  it('swallows log upload failures for build targets', async () => {
    turtleFetchMock.mockRejectedValueOnce(new Error('network down'));
    Datadog.setup({
      expoApiV2BaseUrl: 'https://api.expo.test/v2/',
      robotAccessToken: 'token-abc',
      target: { kind: 'build', turtleBuildId: 'build-id' },
    });

    Datadog.log('artifact dry-run matched');
    await flushPromises();

    expect(turtleFetchMock).toHaveBeenCalled();
    expect(sentryCaptureMock).toHaveBeenCalledWith(
      'Failed to report turtle build log',
      expect.any(Error),
      expect.objectContaining({
        extras: {
          log: {
            buildId: 'build-id',
            message: 'artifact dry-run matched',
            tags: { target: 'build' },
          },
        },
      })
    );
  });

  it('labels log upload failures for jobRun targets with the jobRun kind', async () => {
    turtleFetchMock.mockRejectedValueOnce(new Error('network down'));
    Datadog.setup({
      expoApiV2BaseUrl: 'https://api.expo.test/v2/',
      robotAccessToken: 'token-abc',
      target: { kind: 'jobRun', turtleJobRunId: 'job-run-id' },
    });

    Datadog.log('Gradle cache restored (hit)');
    await flushPromises();

    expect(sentryCaptureMock).toHaveBeenCalledWith(
      'Failed to report turtle jobRun log',
      expect.any(Error),
      expect.objectContaining({
        extras: {
          log: {
            jobRunId: 'job-run-id',
            message: 'Gradle cache restored (hit)',
            tags: { target: 'job_run' },
          },
        },
      })
    );
  });

  it('uses the latest setup options', async () => {
    turtleFetchMock.mockResolvedValue({} as Response);

    Datadog.setup({
      expoApiV2BaseUrl: 'https://api.expo.test/v2/',
      robotAccessToken: 'first-token',
      target: { kind: 'build', turtleBuildId: 'first-build-id' },
    });
    Datadog.setup({
      expoApiV2BaseUrl: 'https://api.expo.test/v2/',
      robotAccessToken: 'second-token',
      target: { kind: 'jobRun', turtleJobRunId: 'job-run-id' },
    });

    Datadog.distribution('eas.build.phase_duration', 1);
    Datadog.log('artifact dry-run matched');

    await Datadog.flushAsync();

    // The log goes out at once; the metric goes out with the final batch.
    expect(turtleFetchMock).toHaveBeenCalledTimes(2);
    expect(turtleFetchMock).toHaveBeenCalledWith(
      'https://api.expo.test/v2/turtle-job-runs/job-run-id/metrics',
      'POST',
      expect.objectContaining({
        headers: { Authorization: 'Bearer second-token' },
      })
    );
    expect(turtleFetchMock).toHaveBeenCalledWith(
      'https://api.expo.test/v2/turtle-job-runs/logs',
      'POST',
      expect.objectContaining({
        headers: { Authorization: 'Bearer second-token' },
      })
    );
  });

  it('POSTs distribution metrics to the device run session worker API with the session token', async () => {
    turtleFetchMock.mockResolvedValueOnce({} as Response);

    Datadog.setup({
      expoApiV2BaseUrl: 'https://api.expo.test/v2/',
      deviceRunSessionToken: 'session-token',
      target: { kind: 'deviceRunSession' },
    });

    Datadog.distribution('eas.workflow.hook', 1, { hook: 'on_start' });

    await Datadog.flushAsync();

    expect(turtleFetchMock).toHaveBeenCalledWith(
      'https://api.expo.test/v2/device-run-session-worker/metrics',
      'POST',
      {
        json: {
          metrics: [
            {
              name: 'eas.workflow.hook',
              type: 'distribution',
              value: 1,
              tags: { hook: 'on_start', target: 'job_run' },
            },
          ],
        },
        headers: { 'expo-device-run-session-token': 'session-token' },
        retries: 2,
        signal: expect.any(AbortSignal),
      }
    );
  });

  it('does not report logs for device run session targets', () => {
    Datadog.setup({
      expoApiV2BaseUrl: 'https://api.expo.test/v2/',
      deviceRunSessionToken: 'session-token',
      target: { kind: 'deviceRunSession' },
    });

    Datadog.log('Custom build saw user-provided function');

    expect(turtleFetchMock).not.toHaveBeenCalled();
  });

  it('POSTs distribution metrics to the sandbox worker API with the sandbox worker token', async () => {
    turtleFetchMock.mockResolvedValueOnce({} as Response);

    Datadog.setup({
      expoApiV2BaseUrl: 'https://api.expo.test/v2/',
      sandboxWorkerToken: 'sandbox-token',
      target: { kind: 'sandbox' },
    });

    Datadog.distribution('eas.workflow.hook', 1, { hook: 'on_start' });

    await Datadog.flushAsync();

    expect(turtleFetchMock).toHaveBeenCalledWith(
      'https://api.expo.test/v2/sandbox-worker/metrics',
      'POST',
      {
        json: {
          metrics: [
            {
              name: 'eas.workflow.hook',
              type: 'distribution',
              value: 1,
              tags: { hook: 'on_start', target: 'job_run' },
            },
          ],
        },
        headers: { 'expo-sandbox-worker-token': 'sandbox-token' },
        retries: 2,
        signal: expect.any(AbortSignal),
      }
    );
  });

  it('labels metric upload failures for sandbox targets with the sandbox kind', async () => {
    turtleFetchMock.mockRejectedValueOnce(new Error('network down'));
    Datadog.setup({
      expoApiV2BaseUrl: 'https://api.expo.test/v2/',
      sandboxWorkerToken: 'sandbox-token',
      target: { kind: 'sandbox' },
    });

    Datadog.distribution('eas.workflow.hook', 1);
    await Datadog.flushAsync();

    expect(sentryCaptureMock).toHaveBeenCalledWith(
      'Failed to report turtle sandbox metric',
      expect.any(Error),
      expect.anything()
    );
  });

  it('does not report logs for sandbox targets', () => {
    Datadog.setup({
      expoApiV2BaseUrl: 'https://api.expo.test/v2/',
      sandboxWorkerToken: 'sandbox-token',
      target: { kind: 'sandbox' },
    });

    Datadog.log('Custom build saw user-provided function');

    expect(turtleFetchMock).not.toHaveBeenCalled();
  });

  it('clears the deadline of an upload that finishes', async () => {
    jest.useFakeTimers();
    try {
      turtleFetchMock.mockResolvedValueOnce({} as Response);
      Datadog.setup({
        expoApiV2BaseUrl: 'https://api.expo.test/v2/',
        deviceRunSessionToken: 'session-token',
        target: { kind: 'deviceRunSession' },
      });
      Datadog.distribution('eas.device_run_session.ngrok_tunnel.stop', 10, {});
      await Datadog.flushAsync();
      expect(jest.getTimerCount()).toBe(0);
    } finally {
      jest.useRealTimers();
    }
  });

  it('cancels the request of an upload that gets no response after 10 seconds', async () => {
    jest.useFakeTimers();
    try {
      turtleFetchMock.mockImplementationOnce(
        (_url, _method, { signal }) =>
          new Promise((_resolve, reject) => {
            // node-fetch 2 rejects an aborted request with a generic AbortError.
            signal!.addEventListener(
              'abort',
              () =>
                reject(
                  Object.assign(new Error('The user aborted a request.'), { name: 'AbortError' })
                ),
              { once: true }
            );
          })
      );
      Datadog.setup({
        expoApiV2BaseUrl: 'https://api.expo.test/v2/',
        deviceRunSessionToken: 'session-token',
        target: { kind: 'deviceRunSession' },
      });
      Datadog.distribution('eas.device_run_session.ngrok_tunnel.stop', 10, {});
      let flushed = false;
      const flushing = Datadog.flushAsync().then(() => {
        flushed = true;
      });

      await jest.advanceTimersByTimeAsync(9_999);
      expect(flushed).toBe(false);
      await jest.advanceTimersByTimeAsync(1);
      await flushing;

      expect(sentryCaptureMock).toHaveBeenCalledWith(
        'Failed to report turtle deviceRunSession metric',
        expect.objectContaining({ message: 'Upload did not finish within 10000 ms.' }),
        expect.anything()
      );
    } finally {
      jest.useRealTimers();
    }
  });

  it('reports the error of an upload that fails before the deadline, not the deadline', async () => {
    jest.useFakeTimers();
    try {
      // turtleFetch waits 1 second after the last failed attempt, so a final HTTP 500 at 9.5 s
      // rejects at 10.5 s, after the deadline aborted the signal.
      let signal: AbortSignal | undefined;
      turtleFetchMock.mockImplementationOnce(
        (_url, _method, options) =>
          new Promise((_resolve, reject) => {
            signal = options.signal ?? undefined;
            setTimeout(() => {
              reject(new Error('Request failed with status 500'));
            }, 10_500);
          })
      );
      Datadog.setup({
        expoApiV2BaseUrl: 'https://api.expo.test/v2/',
        deviceRunSessionToken: 'session-token',
        target: { kind: 'deviceRunSession' },
      });
      Datadog.distribution('eas.device_run_session.ngrok_tunnel.stop', 10, {});
      const flushing = Datadog.flushAsync();

      await jest.advanceTimersByTimeAsync(10_500);
      await flushing;

      // The deadline fired before the request failed.
      expect(signal?.aborted).toBe(true);
      expect(sentryCaptureMock).toHaveBeenCalledWith(
        'Failed to report turtle deviceRunSession metric',
        expect.objectContaining({ message: 'Request failed with status 500' }),
        expect.anything()
      );
    } finally {
      jest.useRealTimers();
    }
  });

  it('flushes pending metric uploads', async () => {
    let resolveUpload!: (response: Response) => void;
    turtleFetchMock.mockReturnValueOnce(
      new Promise<Response>(resolve => {
        resolveUpload = resolve;
      })
    );
    Datadog.setup({
      expoApiV2BaseUrl: 'https://api.expo.test/v2/',
      robotAccessToken: 'token-abc',
      target: { kind: 'build', turtleBuildId: 'build-id' },
    });

    let flushed = false;
    Datadog.distribution('eas.build.phase_duration', 1);
    const flushPromise = Datadog.flushAsync().then(() => {
      flushed = true;
    });
    await Promise.resolve();
    expect(flushed).toBe(false);

    resolveUpload({} as Response);
    await flushPromise;

    expect(flushed).toBe(true);
  });

  it('flushes pending log uploads', async () => {
    let resolveUpload!: (response: Response) => void;
    turtleFetchMock.mockReturnValueOnce(
      new Promise<Response>(resolve => {
        resolveUpload = resolve;
      })
    );
    Datadog.setup({
      expoApiV2BaseUrl: 'https://api.expo.test/v2/',
      robotAccessToken: 'token-abc',
      target: { kind: 'build', turtleBuildId: 'build-id' },
    });

    let flushed = false;
    Datadog.log('artifact dry-run matched');
    const flushPromise = Datadog.flushAsync().then(() => {
      flushed = true;
    });
    await Promise.resolve();
    expect(flushed).toBe(false);

    resolveUpload({} as Response);
    await flushPromise;

    expect(flushed).toBe(true);
  });
});

describe('Datadog distribution batches', () => {
  const sessionSetup = {
    expoApiV2BaseUrl: 'https://api.expo.test/v2/',
    deviceRunSessionToken: 'session-token',
    target: { kind: 'deviceRunSession' },
  } as const;

  function sentMetrics(callIndex: number): { name: string; value: number; tags: object }[] {
    return (turtleFetchMock.mock.calls[callIndex][2].json as { metrics: any[] }).metrics;
  }

  /** A transport that never answers and ignores the abort signal. */
  function stallTransport(): void {
    turtleFetchMock.mockImplementation(() => new Promise<Response>(() => {}));
  }

  it('sends a full batch of 100 at once and the 101st sample with the final partial batch', async () => {
    turtleFetchMock.mockResolvedValue({} as Response);
    Datadog.setup(sessionSetup);

    for (let i = 0; i < 101; i++) {
      Datadog.distribution('eas.example.sample', i, { outcome: 'success' });
    }

    expect(turtleFetchMock).toHaveBeenCalledTimes(1);
    expect(sentMetrics(0)).toHaveLength(100);
    expect(sentMetrics(0)[99]).toEqual({
      name: 'eas.example.sample',
      type: 'distribution',
      value: 99,
      tags: { outcome: 'success', target: 'job_run' },
    });

    await Datadog.flushAsync();

    expect(turtleFetchMock).toHaveBeenCalledTimes(2);
    expect(sentMetrics(1)).toEqual([
      {
        name: 'eas.example.sample',
        type: 'distribution',
        value: 100,
        tags: { outcome: 'success', target: 'job_run' },
      },
    ]);
    expect(Datadog.getDroppedSampleCounts()).toEqual({
      queue_full: 0,
      after_flush: 0,
      drain_deadline: 0,
    });
  });

  it('sends a partial batch on the interval', async () => {
    jest.useFakeTimers();
    turtleFetchMock.mockResolvedValue({} as Response);
    Datadog.setup(sessionSetup);

    Datadog.distribution('eas.example.sample', 1);
    Datadog.distribution('eas.example.sample', 2);
    await jest.advanceTimersByTimeAsync(METRICS_SENDER_LIMITS.batchIntervalMs - 1);
    expect(turtleFetchMock).not.toHaveBeenCalled();

    await jest.advanceTimersByTimeAsync(1);
    expect(turtleFetchMock).toHaveBeenCalledTimes(1);
    expect(sentMetrics(0).map(metric => metric.value)).toEqual([1, 2]);
  });

  it('keeps both caps under sustained input against an unresolved transport and counts the drops', async () => {
    jest.useFakeTimers();
    const releases: (() => void)[] = [];
    turtleFetchMock.mockImplementation(
      () =>
        new Promise<Response>(resolve => {
          releases.push(() => {
            resolve({} as Response);
          });
        })
    );
    Datadog.setup(sessionSetup);
    const { maxBatchSize, maxConcurrentUploads, maxQueuedSamples, batchIntervalMs } =
      METRICS_SENDER_LIMITS;
    const samples = 10 * (maxConcurrentUploads * maxBatchSize + maxQueuedSamples);

    // A command handler records a sample per command. Recording never waits, so commands go on.
    let handledCommands = 0;
    for (let i = 0; i < samples; i++) {
      Datadog.distribution('eas.example.sample', 1);
      handledCommands += 1;
    }
    await jest.advanceTimersByTimeAsync(3 * batchIntervalMs);

    expect(handledCommands).toBe(samples);
    expect(turtleFetchMock).toHaveBeenCalledTimes(maxConcurrentUploads);
    const queueFullDrops = samples - maxConcurrentUploads * maxBatchSize - maxQueuedSamples;
    expect(Datadog.getDroppedSampleCounts().queue_full).toBe(queueFullDrops);

    // One upload finishes. The next batch reports the drops and fills the free slot only.
    releases[0]();
    await jest.advanceTimersByTimeAsync(0);

    expect(turtleFetchMock).toHaveBeenCalledTimes(maxConcurrentUploads + 1);
    const nextBatch = sentMetrics(maxConcurrentUploads);
    expect(nextBatch).toHaveLength(maxBatchSize);
    expect(nextBatch[0]).toEqual({
      name: DROPPED_SAMPLES_METRIC,
      type: 'distribution',
      value: queueFullDrops,
      tags: { reason: 'queue_full', target: 'job_run' },
    });
    expect(nextBatch.slice(1).every(metric => metric.name === 'eas.example.sample')).toBe(true);
  });

  it('drops what is left at one drain deadline when the transport stalls', async () => {
    jest.useFakeTimers();
    stallTransport();
    Datadog.setup(sessionSetup);
    const { maxBatchSize, maxConcurrentUploads, drainDeadlineMs } = METRICS_SENDER_LIMITS;
    const inFlight = maxConcurrentUploads * maxBatchSize;
    for (let i = 0; i < inFlight + 150; i++) {
      Datadog.distribution('eas.example.sample', 1);
    }
    expect(turtleFetchMock).toHaveBeenCalledTimes(maxConcurrentUploads);

    let flushed = false;
    const flushing = Datadog.flushAsync().then(() => {
      flushed = true;
    });
    await jest.advanceTimersByTimeAsync(drainDeadlineMs - 1);
    expect(flushed).toBe(false);
    // The queue is frozen, but no upload slot is free, so the partial batch waits.
    expect(turtleFetchMock).toHaveBeenCalledTimes(maxConcurrentUploads);

    await jest.advanceTimersByTimeAsync(1);
    await flushing;

    expect(flushed).toBe(true);
    expect(Datadog.getDroppedSampleCounts()).toEqual({
      queue_full: 0,
      after_flush: 0,
      drain_deadline: inFlight + 150,
    });
    for (const [, , options] of turtleFetchMock.mock.calls) {
      expect(options.signal?.aborted).toBe(true);
    }
    expect(jest.getTimerCount()).toBe(0);
  });

  it('shares the drain deadline between flushes, like an abort and a later job result', async () => {
    jest.useFakeTimers();
    stallTransport();
    Datadog.setup(sessionSetup);
    Datadog.distribution('eas.example.sample', 1);

    const abortFlush = Datadog.flushAsync();
    await jest.advanceTimersByTimeAsync(METRICS_SENDER_LIMITS.drainDeadlineMs / 2);
    let resultFlushed = false;
    const resultFlush = Datadog.flushAsync().then(() => {
      resultFlushed = true;
    });
    await jest.advanceTimersByTimeAsync(METRICS_SENDER_LIMITS.drainDeadlineMs / 2);
    await Promise.all([abortFlush, resultFlush]);

    expect(resultFlushed).toBe(true);
    expect(turtleFetchMock).toHaveBeenCalledTimes(1);
  });

  it('sends the final partial batch when an upload slot frees during the drain', async () => {
    jest.useFakeTimers();
    const releases: (() => void)[] = [];
    turtleFetchMock.mockImplementation(
      () =>
        new Promise<Response>(resolve => {
          releases.push(() => {
            resolve({} as Response);
          });
        })
    );
    Datadog.setup(sessionSetup);
    const { maxBatchSize, maxConcurrentUploads } = METRICS_SENDER_LIMITS;
    for (let i = 0; i < maxConcurrentUploads * maxBatchSize + 7; i++) {
      Datadog.distribution('eas.example.sample', 1);
    }
    const flushing = Datadog.flushAsync();
    expect(turtleFetchMock).toHaveBeenCalledTimes(maxConcurrentUploads);

    releases[0]();
    await jest.advanceTimersByTimeAsync(0);
    expect(turtleFetchMock).toHaveBeenCalledTimes(maxConcurrentUploads + 1);
    expect(sentMetrics(maxConcurrentUploads)).toHaveLength(7);

    for (const release of releases) {
      release();
    }
    await flushing;
    expect(Datadog.getDroppedSampleCounts().drain_deadline).toBe(0);
  });

  it('drops a sample that arrives after the freeze and starts no upload for it', async () => {
    let releaseUpload!: () => void;
    turtleFetchMock.mockImplementationOnce(
      () =>
        new Promise<Response>(resolve => {
          releaseUpload = () => {
            resolve({} as Response);
          };
        })
    );
    Datadog.setup(sessionSetup);
    Datadog.distribution('eas.example.before_flush', 1);

    const flushing = Datadog.flushAsync();
    expect(turtleFetchMock).toHaveBeenCalledTimes(1);

    Datadog.distribution('eas.example.after_flush', 1);
    releaseUpload();
    await flushing;
    Datadog.distribution('eas.example.after_flush', 1);
    await Datadog.flushAsync();

    expect(turtleFetchMock).toHaveBeenCalledTimes(1);
    expect(sentMetrics(0).map(metric => metric.name)).toEqual(['eas.example.before_flush']);
    expect(Datadog.getDroppedSampleCounts().after_flush).toBe(2);
  });

  describe('one drain deadline for metric and log uploads', () => {
    const jobRunSetup = {
      expoApiV2BaseUrl: 'https://api.expo.test/v2/',
      robotAccessToken: 'token-abc',
      target: { kind: 'jobRun', turtleJobRunId: 'job-run-id' },
    } as const;

    /**
     * A transport that never answers. A metric request ignores its abort signal. A log request
     * rejects like node-fetch when it is aborted.
     */
    function stallTransportWithAbortableLogs(): void {
      turtleFetchMock.mockImplementation(
        (url, _method, { signal }) =>
          new Promise<Response>((_resolve, reject) => {
            if (!url.endsWith('/logs')) {
              return;
            }
            signal!.addEventListener(
              'abort',
              () => {
                reject(
                  Object.assign(new Error('The user aborted a request.'), { name: 'AbortError' })
                );
              },
              { once: true }
            );
          })
      );
    }

    function logSignals(): AbortSignal[] {
      return turtleFetchMock.mock.calls
        .filter(([url]) => url.endsWith('/logs'))
        .map(([, , options]) => options.signal!);
    }

    it('settles a later flush at the first deadline while a log that started later is in flight', async () => {
      jest.useFakeTimers();
      stallTransportWithAbortableLogs();
      Datadog.setup(jobRunSetup);
      const { drainDeadlineMs } = METRICS_SENDER_LIMITS;
      Datadog.distribution('eas.example.sample', 1);

      // An abort flushes first. The job then logs and flushes for its result.
      let abortFlushed = false;
      const abortFlush = Datadog.flushAsync().then(() => {
        abortFlushed = true;
      });
      await jest.advanceTimersByTimeAsync(9_000);
      Datadog.log('job result');
      let resultFlushed = false;
      const resultFlush = Datadog.flushAsync().then(() => {
        resultFlushed = true;
      });

      await jest.advanceTimersByTimeAsync(drainDeadlineMs - 9_000 - 1);
      expect(abortFlushed).toBe(false);
      expect(resultFlushed).toBe(false);
      // The upload deadline of the log is at 19 s, so the log is still in flight.
      expect(logSignals()).toHaveLength(1);
      expect(logSignals()[0].aborted).toBe(false);

      await jest.advanceTimersByTimeAsync(1);
      await Promise.all([abortFlush, resultFlush]);

      expect(abortFlushed).toBe(true);
      expect(resultFlushed).toBe(true);
      // The drain deadline aborted the metric upload and the log upload.
      expect(turtleFetchMock).toHaveBeenCalledTimes(2);
      for (const [, , options] of turtleFetchMock.mock.calls) {
        expect(options.signal?.aborted).toBe(true);
      }
      await jest.advanceTimersByTimeAsync(0);
      expect(sentryCaptureMock).toHaveBeenCalledWith(
        'Failed to report turtle jobRun log',
        expect.objectContaining({ message: 'Datadog drain did not finish within 15000 ms.' }),
        expect.anything()
      );
    });

    it('does not let a log upload that ignores the abort signal hold the flush', async () => {
      jest.useFakeTimers();
      stallTransport();
      Datadog.setup(jobRunSetup);
      const { drainDeadlineMs } = METRICS_SENDER_LIMITS;
      Datadog.log('step finished');

      let firstFlushed = false;
      const firstFlush = Datadog.flushAsync().then(() => {
        firstFlushed = true;
      });
      await jest.advanceTimersByTimeAsync(9_000);
      let secondFlushed = false;
      const secondFlush = Datadog.flushAsync().then(() => {
        secondFlushed = true;
      });

      // The upload deadline aborts the log at 10 s, but the transport does not stop.
      await jest.advanceTimersByTimeAsync(drainDeadlineMs - 9_000 - 1);
      expect(logSignals()).toHaveLength(1);
      expect(logSignals()[0].aborted).toBe(true);
      expect(firstFlushed).toBe(false);
      expect(secondFlushed).toBe(false);

      await jest.advanceTimersByTimeAsync(1);
      await Promise.all([firstFlush, secondFlush]);

      expect(firstFlushed).toBe(true);
      expect(secondFlushed).toBe(true);
      expect(jest.getTimerCount()).toBe(0);
    });

    it('does not wait for the deadline when the metric and log uploads finish', async () => {
      jest.useFakeTimers();
      turtleFetchMock.mockResolvedValue({} as Response);
      Datadog.setup(jobRunSetup);
      Datadog.distribution('eas.example.sample', 1);
      Datadog.log('step finished');

      await Datadog.flushAsync();

      expect(turtleFetchMock).toHaveBeenCalledTimes(2);
      expect(jest.getTimerCount()).toBe(0);
    });
  });

  describe('drop reports', () => {
    /** Holds every upload until the test releases it. */
    function holdTransport(): (() => void)[] {
      const releases: (() => void)[] = [];
      turtleFetchMock.mockImplementation(
        () =>
          new Promise<Response>(resolve => {
            releases.push(() => {
              resolve({} as Response);
            });
          })
      );
      return releases;
    }

    function overflowSampleCount(): number {
      const { maxBatchSize, maxConcurrentUploads, maxQueuedSamples } = METRICS_SENDER_LIMITS;
      return maxConcurrentUploads * maxBatchSize + maxQueuedSamples + 1;
    }

    it('does not send the drop report to build targets, and delivers the build samples', async () => {
      // The build metrics route accepts only these names, and rejects the whole request otherwise.
      const buildMetricNames = [
        'eas.build.phase_duration',
        'eas.maestro.install',
        'eas.workflow.hook',
      ];
      jest.useFakeTimers();
      const releases = holdTransport();
      Datadog.setup({
        expoApiV2BaseUrl: 'https://api.expo.test/v2/',
        robotAccessToken: 'token-abc',
        target: { kind: 'build', turtleBuildId: 'build-id' },
      });
      const { maxBatchSize, maxConcurrentUploads } = METRICS_SENDER_LIMITS;
      const samples = overflowSampleCount();
      for (let i = 0; i < samples; i++) {
        Datadog.distribution('eas.build.phase_duration', i, {
          build_phase: 'install_dependencies',
        });
      }
      expect(Datadog.getDroppedSampleCounts().queue_full).toBe(1);

      // One upload finishes. The recovery batch has build samples only.
      releases[0]();
      await jest.advanceTimersByTimeAsync(0);
      expect(turtleFetchMock).toHaveBeenCalledTimes(maxConcurrentUploads + 1);
      const recoveryBatch = sentMetrics(maxConcurrentUploads);
      expect(recoveryBatch).toHaveLength(maxBatchSize);
      expect(recoveryBatch.every(metric => metric.name === 'eas.build.phase_duration')).toBe(true);

      // The transport recovers. Every sample that was not dropped is delivered.
      turtleFetchMock.mockResolvedValue({} as Response);
      for (const release of releases) {
        release();
      }
      await Datadog.flushAsync();

      const sent = turtleFetchMock.mock.calls.flatMap((_call, index) => sentMetrics(index));
      expect(sent.every(metric => buildMetricNames.includes(metric.name))).toBe(true);
      expect(sent).toHaveLength(samples - 1);
      expect(new Set(sent.map(metric => metric.value)).size).toBe(samples - 1);
      expect(Datadog.getDroppedSampleCounts()).toEqual({
        queue_full: 1,
        after_flush: 0,
        drain_deadline: 0,
      });
    });

    it.each([
      [
        'job run',
        {
          expoApiV2BaseUrl: 'https://api.expo.test/v2/',
          robotAccessToken: 'token-abc',
          target: { kind: 'jobRun', turtleJobRunId: 'job-run-id' },
        },
      ],
      [
        'sandbox',
        {
          expoApiV2BaseUrl: 'https://api.expo.test/v2/',
          sandboxWorkerToken: 'sandbox-token',
          target: { kind: 'sandbox' },
        },
      ],
    ] as const)('sends the drop report to %s targets', async (_kind, setup) => {
      jest.useFakeTimers();
      const releases = holdTransport();
      Datadog.setup(setup);
      const { maxConcurrentUploads } = METRICS_SENDER_LIMITS;
      for (let i = 0; i < overflowSampleCount(); i++) {
        Datadog.distribution('eas.example.sample', 1);
      }

      releases[0]();
      await jest.advanceTimersByTimeAsync(0);

      expect(sentMetrics(maxConcurrentUploads)[0]).toEqual({
        name: DROPPED_SAMPLES_METRIC,
        type: 'distribution',
        value: 1,
        tags: { reason: 'queue_full', target: 'job_run' },
      });
    });
  });

  it('does not batch samples from different setups together', async () => {
    turtleFetchMock.mockResolvedValue({} as Response);
    Datadog.setup(sessionSetup);
    Datadog.distribution('eas.example.sample', 1);
    Datadog.setup({
      expoApiV2BaseUrl: 'https://api.expo.test/v2/',
      sandboxWorkerToken: 'sandbox-token',
      target: { kind: 'sandbox' },
    });
    Datadog.distribution('eas.example.sample', 2);

    await Datadog.flushAsync();

    expect(turtleFetchMock).toHaveBeenCalledTimes(2);
    expect(turtleFetchMock.mock.calls.map(([url]) => url)).toEqual([
      'https://api.expo.test/v2/device-run-session-worker/metrics',
      'https://api.expo.test/v2/sandbox-worker/metrics',
    ]);
  });
});

async function flushPromises(): Promise<void> {
  await new Promise(resolve => setImmediate(resolve));
}
