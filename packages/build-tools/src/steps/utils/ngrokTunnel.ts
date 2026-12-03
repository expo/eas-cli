import { SystemError } from '@expo/eas-build-job';
import { type bunyan } from '@expo/logger';
import * as ngrok from '@ngrok/ngrok';
import { randomBytes } from 'node:crypto';
import { once } from 'node:events';
import { type AddressInfo, type Socket, createConnection, createServer } from 'node:net';
import { clearInterval, clearTimeout, setInterval, setTimeout } from 'node:timers';

import { Datadog } from '../../datadog';
import { turtleFetch } from '../../utils/turtleFetch';
import {
  type DeviceRunSessionHealthEventInput,
  type DeviceRunSessionHealthEventSink,
} from './deviceRunSessionEvents';
import {
  DeviceRunSessionTimeoutError,
  withDeviceRunSessionTimeoutAsync,
} from './deviceRunSessionTimeout';

const PROBE_INTERVAL_MS = 15_000;
const FAILURE_THRESHOLD = 3;
const STOP_TIMEOUT_MS = 4_000;
const OPEN_TIMEOUT_MS = 15_000;
// @ngrok/ngrok runs one open at a time, so nothing can open again until a timed-out open
// settles. The first open waits longer instead, and keeps a listener that arrives late. Retries
// use OPEN_TIMEOUT_MS, so all attempts fit in the 60-second preview opening bound.
const FIRST_OPEN_TIMEOUT_MS = 19_000;
const INITIAL_OPEN_ATTEMPTS = 3;
const INITIAL_OPEN_RETRY_DELAY_MS = 1_000;
/** ngrok error codes for failed control-plane requests that can succeed on a retry. */
const RETRYABLE_NGROK_ERROR_CODES = new Set(['ERR_NGROK_802']);
/**
 * Metrics for tunnel opens and stops. The worker sends them through www, which adds the
 * `expo.www.` prefix. Every metric has a `tunnel` tag with the subdomain prefix.
 */
const METRIC_PREFIX = 'eas.device_run_session.ngrok_tunnel';
/** The `kind` tag of open metrics: an attempt of the first open, or a supervised reopen. */
type OpenKind = `initial_${number}` | 'reopen';
type OpenOutcome = 'opened' | 'failed' | 'timed_out' | 'cancelled';
/** How often the tunnel writes its in-memory activity aggregates to the activity sink. */
const ACTIVITY_FLUSH_INTERVAL_MS = 30_000;
/** Distinct aggregate keys kept between flushes. Increments of further keys are dropped and counted. */
const ACTIVITY_AGGREGATE_KEY_LIMIT = 64;

export type TunnelConnectionErrorSide = 'client' | 'upstream';
export type TunnelConnectionErrorFamily =
  | 'refused'
  | 'reset'
  | 'broken_pipe'
  | 'timed_out'
  | 'other';

const CONNECTION_ERROR_SUMMARIES: Record<
  TunnelConnectionErrorSide,
  Record<TunnelConnectionErrorFamily, string>
> = {
  client: {
    refused: 'Client tunnel connection errors (refused; may include health probes).',
    reset: 'Client tunnel connection errors (reset; may include health probes).',
    broken_pipe: 'Client tunnel connection errors (broken pipe; may include health probes).',
    timed_out: 'Client tunnel connection errors (timed out; may include health probes).',
    other: 'Client tunnel connection errors (other; may include health probes).',
  },
  upstream: {
    refused: 'Upstream tunnel connection errors (refused; may include health probes).',
    reset: 'Upstream tunnel connection errors (reset; may include health probes).',
    broken_pipe: 'Upstream tunnel connection errors (broken pipe; may include health probes).',
    timed_out: 'Upstream tunnel connection errors (timed out; may include health probes).',
    other: 'Upstream tunnel connection errors (other; may include health probes).',
  },
};

/**
 * Where a tool tunnel writes its health activity: the health event channel of a tool session
 * (agent-device, argent, Appium). Other tunnels, such as preview and local egress, have none.
 */
export type NgrokTunnelActivitySink = DeviceRunSessionHealthEventSink & {
  /**
   * Registers the tunnel's synchronous final flush. The session runs it when it stops observing,
   * before it closes its activity writer, so the tunnel's asynchronous stop never holds the writer
   * open.
   */
  onStopObserving: (finalFlush: () => void) => void;
};

/** Test only: receives the activity recorder that each `startNgrokTunnelAsync` call creates. */
export const ngrokTunnelTestHooks: {
  onActivityRecorderCreated?: (recorder: TunnelActivityRecorder) => void;
} = {};

export type NgrokTunnelHandle = {
  url: string;
  subdomainId: string;
  /**
   * Stops the tunnel. The local proxy drops every connection at once; then the listeners close.
   * Rejects when the stop does not complete within the stop time-out.
   */
  stopAsync: () => Promise<void>;
};

export async function startNgrokTunnelAsync({
  port,
  subdomainPrefix,
  subdomainId = randomBytes(16).toString('hex'),
  baseDomain,
  authtoken,
  rewriteHostHeader,
  healthCheck,
  logger,
  signal: startupSignal,
  retrySignal,
  activitySink,
}: {
  port: number;
  subdomainPrefix: string;
  subdomainId?: string;
  baseDomain: string;
  authtoken: string;
  rewriteHostHeader?: boolean;
  healthCheck?: { path: string; statuses?: number[] };
  logger: bunyan;
  /** Cancels startup, including retries of the first open. It has no effect after startup. */
  signal?: AbortSignal;
  /**
   * Stops new attempts of the first open without cancelling the attempt in progress, so the
   * caller can still wait for that attempt and close its listener. The first attempt always starts.
   */
  retrySignal?: AbortSignal;
  /**
   * Receives the tunnel's health activity from the start of this call until the sink stops
   * observing or the tunnel stops, whichever comes first. Each writes the final aggregate. Only the
   * tool sessions pass one.
   */
  activitySink?: NgrokTunnelActivitySink;
}): Promise<NgrokTunnelHandle> {
  startupSignal?.throwIfAborted();
  const domain = `${subdomainPrefix}-${subdomainId}.${baseDomain}`;
  const activity = createTunnelActivityRecorder({ sink: activitySink, logger });
  ngrokTunnelTestHooks.onActivityRecorderCreated?.(activity);
  activitySink?.onStopObserving(activity.stopObserving);
  function reportMetric(name: string, value: number, tags: Record<string, string>): void {
    // A metric must not change the tunnel's control flow.
    try {
      Datadog.distribution(`${METRIC_PREFIX}.${name}`, value, { tunnel: subdomainPrefix, ...tags });
    } catch (err) {
      logger.warn({ err }, `Could not report the ${name} metric of ngrok tunnel ${domain}.`);
    }
  }
  /**
   * The ngrok error code tag. A cancelled operation has none: its error is the caller's abort
   * reason, which can come from a different tunnel.
   */
  function errorCodeTag(outcome: string, err: unknown): string {
    return (outcome !== 'cancelled' && getNgrokErrorCode(err)) || 'none';
  }
  const controller = new AbortController();
  const { signal } = controller;
  const sockets = new Set<Socket>();
  // After an abort, this proxy drops every connection, even while an ngrok listener is still open.
  // Session teardown relies on this (TOOL_TUNNEL_TEARDOWN_OPTIONS), so keep it when changing this.
  const target = createServer({ allowHalfOpen: true }, client => {
    if (signal.aborted) {
      client.destroy();
      return;
    }
    const upstream = createConnection({ host: '127.0.0.1', port, allowHalfOpen: true });
    wireProxySocketPair({ client, upstream, sockets, signal, activity });
  });
  target.listen(0, '127.0.0.1');
  await once(target, 'listening');
  target.unref();
  signal.addEventListener(
    'abort',
    () => {
      for (const socket of sockets) {
        socket.destroy();
      }
    },
    { once: true }
  );
  const config: ngrok.Config = {
    addr: (target.address() as AddressInfo).port,
    authtoken,
    domain,
    ...(rewriteHostHeader ? { request_header_add: [`Host:localhost:${port}`] } : {}),
  };

  /** Calls to ngrok. Supervision starts after startup, so during startup these are first opens. */
  let forwardCalls = 0;
  const ownedListeners = new Set<ngrok.Listener>();
  const retiredListeners = new Set<ngrok.Listener>();
  const closingListeners = new Map<ngrok.Listener, Promise<void>>();
  let pendingOpen: Promise<ngrok.Listener> | undefined;
  let currentListener: ngrok.Listener | undefined;
  function releaseTarget(): void {
    if (signal.aborted && !pendingOpen && ownedListeners.size === 0 && target.listening) {
      target.close();
    }
  }

  async function closeAsync(
    listener: ngrok.Listener,
    closeSignal: AbortSignal,
    logFailure = true
  ): Promise<void> {
    retiredListeners.add(listener);
    let closing = closingListeners.get(listener);
    if (!closing) {
      closing = Promise.resolve().then(async () => await listener.close());
      closingListeners.set(listener, closing);
      void closing.then(
        () => {
          closingListeners.delete(listener);
          retiredListeners.delete(listener);
          ownedListeners.delete(listener);
          releaseTarget();
        },
        () => closingListeners.delete(listener)
      );
    }
    try {
      await withDeviceRunSessionTimeoutAsync(
        { name: 'Ngrok tunnel close', timeoutMs: 5_000, signal: closeSignal },
        async () => await closing
      );
    } catch (err) {
      if (logFailure && !closeSignal.aborted) {
        logger.warn({ err }, `Could not stop ngrok tunnel ${domain}.`);
      }
    }
  }

  async function retireListenersAsync(retirementSignal: AbortSignal): Promise<void> {
    let logFailure = true;
    while (retiredListeners.size > 0) {
      retirementSignal.throwIfAborted();
      await Promise.all(
        [...retiredListeners].map(retired => closeAsync(retired, retirementSignal, logFailure))
      );
      logFailure = false;
      if (retiredListeners.size > 0) {
        await waitAsync(250, retirementSignal);
      }
    }
  }

  async function retireLateListenerAsync(listener: ngrok.Listener): Promise<void> {
    retiredListeners.add(listener);
    try {
      await withDeviceRunSessionTimeoutAsync(
        { name: 'Late ngrok tunnel retirement', timeoutMs: STOP_TIMEOUT_MS },
        async retirementSignal => {
          while (retiredListeners.has(listener)) {
            retirementSignal.throwIfAborted();
            await closeAsync(listener, retirementSignal, false);
            if (retiredListeners.has(listener)) {
              await waitAsync(250, retirementSignal);
            }
          }
        }
      );
    } catch (err) {
      logger.warn({ err }, `Could not retire late ngrok tunnel ${domain}.`);
    }
  }

  /**
   * No open is queued behind a pending one: @ngrok/ngrok runs every forward behind one
   * process-wide lock, so a new open cannot start until the pending one settles.
   */
  async function openAsync({
    kind,
    forceNewSession = false,
    timeoutMs = OPEN_TIMEOUT_MS,
  }: {
    kind: OpenKind;
    forceNewSession?: boolean;
    timeoutMs?: number;
  }): Promise<ngrok.Listener> {
    if (pendingOpen) {
      throw new SystemError(`A previous ngrok tunnel open for ${domain} is still pending.`);
    }
    const startedAt = Date.now();
    let forwarding = false;
    // One `open` metric for each call to ngrok, with the time until it settled, timed out, or was
    // cancelled. An open cancelled before it called ngrok reports nothing.
    const reportOpen = (outcome: OpenOutcome, err?: unknown) => {
      if (forwarding) {
        reportMetric('open', Date.now() - startedAt, {
          kind,
          result: outcome,
          error_code: errorCodeTag(outcome, err),
        });
      }
    };
    let acquired: ngrok.Listener | undefined;
    let retirement: Promise<void> | undefined;
    const retireAcquired = () => {
      if (acquired) {
        retirement ??= retireLateListenerAsync(acquired);
      }
    };
    try {
      const listener = await withDeviceRunSessionTimeoutAsync(
        { name: 'Ngrok tunnel open', timeoutMs, signal },
        async openSignal => {
          openSignal.throwIfAborted();
          forwarding = true;
          forwardCalls++;
          const opening = ngrok
            .forward({
              ...config,
              ...(forceNewSession ? { force_new_session: true } : {}),
            })
            .then(listener => {
              acquired = listener;
              ownedListeners.add(listener);
              return listener;
            })
            .finally(() => {
              pendingOpen = undefined;
            });
          pendingOpen = opening;
          // Records how long a timed-out or cancelled open takes to settle, to tune the time-out.
          const reportLateSettlement = (outcome: 'opened' | 'failed', err?: unknown) => {
            const elapsedMs = Date.now() - startedAt;
            reportMetric('late_open', elapsedMs, {
              kind,
              result: outcome,
              error_code: errorCodeTag(outcome, err),
            });
            logger.info(
              { err, outcome, elapsedMs },
              `ngrok tunnel open for ${domain} ${outcome} after ${elapsedMs} ms, after it timed out or was cancelled.`
            );
          };
          void opening.then(
            () => {
              if (openSignal.aborted) {
                reportLateSettlement('opened');
                retireAcquired();
              }
            },
            err => {
              if (openSignal.aborted) {
                reportLateSettlement('failed', err);
              }
              releaseTarget();
            }
          );
          const listener = await opening;
          openSignal.throwIfAborted();
          return listener;
        }
      );
      reportOpen('opened');
      return listener;
    } catch (err) {
      // A stop or a cancelled startup aborts the tunnel's signal; the open's own time-out does not.
      reportOpen(
        signal.aborted
          ? 'cancelled'
          : err instanceof DeviceRunSessionTimeoutError
            ? 'timed_out'
            : 'failed',
        err
      );
      retireAcquired();
      throw err;
    }
  }

  // ngrok sometimes rejects an open because a control-plane request failed (for example
  // ERR_NGROK_802), so a rejected first open is retried before the session fails. A timed-out
  // open is not retried: it still holds the ngrok lock, so a retry would only wait behind it.
  async function openInitialAsync(): Promise<ngrok.Listener> {
    for (let attempt = 1; ; attempt++) {
      try {
        return await openAsync({
          kind: `initial_${attempt}`,
          // ERR_NGROK_802 is a server error while the endpoint binds on the shared agent session,
          // so a retry connects a new session, which can reach a different ngrok server.
          // @ngrok/ngrok 1.7.0 replaces its shared session but does not close the old one: the old
          // session and its listeners stay connected until the process exits.
          forceNewSession: attempt > 1,
          timeoutMs: attempt === 1 ? FIRST_OPEN_TIMEOUT_MS : OPEN_TIMEOUT_MS,
        });
      } catch (err) {
        // A cancelled startup fails with the caller's reason, so the caller can tell it from an error.
        signal.throwIfAborted();
        if (
          attempt >= INITIAL_OPEN_ATTEMPTS ||
          !isRetryableNgrokError(err) ||
          retrySignal?.aborted
        ) {
          throw err;
        }
        logger.warn(
          { err, attempt },
          `Could not open ngrok tunnel ${domain} (attempt ${attempt} of ${INITIAL_OPEN_ATTEMPTS}); retrying.`
        );
        await waitAsync(
          INITIAL_OPEN_RETRY_DELAY_MS * attempt,
          retrySignal ? AbortSignal.any([signal, retrySignal]) : signal
        );
        signal.throwIfAborted();
        if (retrySignal?.aborted) {
          throw err;
        }
      }
    }
  }

  // Added after the target listens, so the finally below always removes it.
  const abortStartup = () => controller.abort(startupSignal?.reason);
  startupSignal?.addEventListener('abort', abortStartup, { once: true });
  if (startupSignal?.aborted) {
    abortStartup();
  }
  logger.info(`Starting ngrok tunnel ${domain} -> http://localhost:${port}.`);
  let publicUrl: string | null;
  try {
    currentListener = await openInitialAsync();
    publicUrl = currentListener.url();
    if (!publicUrl) {
      await closeAsync(currentListener, signal);
      currentListener = undefined;
      throw new SystemError(`ngrok tunnel for ${domain} did not return a public URL.`);
    }
    // The value is the number of calls to ngrok.
    reportMetric('startup', forwardCalls, { result: 'started', error_code: 'none' });
  } catch (error) {
    const outcome = signal.aborted
      ? 'cancelled'
      : error instanceof DeviceRunSessionTimeoutError
        ? 'timed_out'
        : 'failed';
    reportMetric('startup', forwardCalls, {
      result: outcome,
      error_code: errorCodeTag(outcome, error),
    });
    controller.abort();
    releaseTarget();
    activity.stopObserving();
    throw error;
  } finally {
    startupSignal?.removeEventListener('abort', abortStartup);
  }

  const url = publicUrl;

  async function probeAsync(
    baseUrl: string,
    { path, statuses = [200] }: NonNullable<typeof healthCheck>
  ): Promise<boolean> {
    try {
      return await withDeviceRunSessionTimeoutAsync(
        { name: 'Ngrok tunnel health probe', timeoutMs: 5_000, signal },
        async probeSignal => {
          const requestController = new AbortController();
          try {
            const response = await turtleFetch(new URL(path, baseUrl).href, 'GET', {
              retries: 0,
              redirect: 'manual',
              shouldThrowOnNotOk: false,
              headers: { 'ngrok-skip-browser-warning': 'true', 'Cache-Control': 'no-cache' },
              signal: AbortSignal.any([probeSignal, requestController.signal]),
            });
            return !response.headers.has('ngrok-error-code') && statuses.includes(response.status);
          } finally {
            requestController.abort();
          }
        }
      );
    } catch {
      return false;
    }
  }

  async function superviseAsync(check: NonNullable<typeof healthCheck>): Promise<void> {
    let failures = 0;
    let attempts = 0;
    let localUnhealthy = false;
    while (
      await waitAsync(
        currentListener || localUnhealthy
          ? PROBE_INTERVAL_MS
          : Math.min(1_000 * 2 ** Math.min(attempts, 5), 30_000),
        signal
      )
    ) {
      await Promise.all([...retiredListeners].map(retired => closeAsync(retired, signal, false)));
      if (signal.aborted) {
        return;
      }
      if (currentListener && (await probeAsync(url, check))) {
        if (signal.aborted) {
          return;
        }
        if (localUnhealthy) {
          activity.record({
            type: 'tunnel.local_recovered',
            summary: 'Local service recovered during public health probe.',
            outcome: 'success',
            data: { origin: 'probe', probe: 'public' },
          });
        }
        if (failures > 0 || attempts > 0 || localUnhealthy) {
          logger.info(`Ngrok tunnel ${domain} is healthy again.`);
        }
        failures = 0;
        attempts = 0;
        localUnhealthy = false;
        continue;
      }
      if (signal.aborted) {
        return;
      }
      if (!(await probeAsync(`http://127.0.0.1:${port}`, check))) {
        if (signal.aborted) {
          return;
        }
        if (!localUnhealthy) {
          logger.warn(`Local service on port ${port} is unhealthy; waiting for it to recover.`);
          activity.record({
            type: 'tunnel.local_unhealthy',
            summary: 'Local service health probe failed.',
            outcome: 'failure',
            data: { origin: 'probe', probe: 'local' },
          });
        }
        localUnhealthy = true;
        failures = 0;
        continue;
      }
      if (signal.aborted) {
        return;
      }
      if (localUnhealthy) {
        activity.record({
          type: 'tunnel.local_recovered',
          summary: 'Local service recovered during local health probe.',
          outcome: 'success',
          data: { origin: 'probe', probe: 'local' },
        });
      }
      localUnhealthy = false;
      if (currentListener) {
        failures++;
        if (failures < FAILURE_THRESHOLD) {
          continue;
        }
        logger.warn(`Ngrok tunnel ${domain} failed ${failures} health probes; reopening it.`);
        await closeAsync(currentListener, signal);
        currentListener = undefined;
      }
      if (signal.aborted) {
        return;
      }
      attempts++;
      try {
        const reopened = await openAsync({ kind: 'reopen', forceNewSession: true });
        if (reopened.url() !== url) {
          await closeAsync(reopened, signal);
          throw new SystemError(
            `Reopened ngrok tunnel for ${domain} returned a different public URL.`
          );
        }
        currentListener = reopened;
        failures = 0;
        activity.record({
          type: 'tunnel.reopened',
          summary: 'Ngrok tunnel reopened after failed public health probes.',
          outcome: 'success',
          data: { origin: 'probe', attempt: attempts },
        });
      } catch (err) {
        if (!signal.aborted && (attempts === 1 || attempts % 5 === 0)) {
          logger.warn(
            { err, attempt: attempts },
            `Could not reopen ngrok tunnel ${domain}; will retry.`
          );
        }
      }
    }
  }

  const supervision = healthCheck
    ? superviseAsync(healthCheck).catch(err => {
        if (!signal.aborted) {
          logger.warn({ err }, `Ngrok tunnel supervision stopped for ${domain}.`);
        }
      })
    : Promise.resolve();
  let stopTask: Promise<void> | undefined;
  return {
    url,
    subdomainId,
    stopAsync: () =>
      (stopTask ??= (async () => {
        activity.stopObserving();
        controller.abort();
        const stopStartedAt = Date.now();
        try {
          await withDeviceRunSessionTimeoutAsync(
            { name: `Ngrok tunnel ${domain} stop`, timeoutMs: STOP_TIMEOUT_MS },
            async stopSignal => {
              await supervision;
              if (currentListener) {
                retiredListeners.add(currentListener);
                currentListener = undefined;
              }
              await Promise.all([pendingOpen?.catch(() => {}), retireListenersAsync(stopSignal)]);
              await retireListenersAsync(stopSignal);
            }
          );
        } catch (err) {
          reportMetric('stop', Date.now() - stopStartedAt, {
            result: err instanceof DeviceRunSessionTimeoutError ? 'timed_out' : 'failed',
          });
          throw err;
        }
        reportMetric('stop', Date.now() - stopStartedAt, { result: 'stopped' });
        releaseTarget();
      })()),
  };
}

/** Health activity of one tunnel, written to its activity sink. */
export type TunnelActivityRecorder = {
  /** Writes one health event now. Does nothing after `stopObserving` or without a sink. */
  record: (event: DeviceRunSessionHealthEventInput) => void;
  /**
   * Counts one occurrence under `key` in memory, with no I/O, so socket handlers can call it.
   * Each key is written as one event with `count` at the periodic flush and at `stopObserving`.
   * `event` describes the aggregate; the first increment of a key in a flush window sets it.
   */
  increment: (key: string, event: Omit<DeviceRunSessionHealthEventInput, 'count'>) => void;
  /** Writes the final aggregate, stops the periodic flush, and detaches the sink. Idempotent. */
  stopObserving: () => void;
};

export function createTunnelActivityRecorder({
  sink,
  logger,
  flushIntervalMs = ACTIVITY_FLUSH_INTERVAL_MS,
}: {
  sink: DeviceRunSessionHealthEventSink | undefined;
  logger: bunyan;
  flushIntervalMs?: number;
}): TunnelActivityRecorder {
  let target = sink;
  const aggregates = new Map<
    string,
    { event: Omit<DeviceRunSessionHealthEventInput, 'count'>; count: number }
  >();
  let droppedIncrementCount = 0;
  let didLogWriteFailure = false;
  const write = (event: DeviceRunSessionHealthEventInput): void => {
    try {
      target?.writeHealthEvent(event);
    } catch (err) {
      if (!didLogWriteFailure) {
        didLogWriteFailure = true;
        logger.warn({ err }, 'Could not write tunnel activity.');
      }
    }
  };
  const flush = (): void => {
    const flushed = [...aggregates.values()];
    aggregates.clear();
    for (const { event, count } of flushed) {
      write({ ...event, count });
    }
    if (droppedIncrementCount > 0) {
      write({
        type: 'health_events.dropped',
        summary: 'Some tunnel activity was dropped because too many kinds were recorded.',
        count: droppedIncrementCount,
      });
      droppedIncrementCount = 0;
    }
  };
  const flushTimer = target ? setInterval(flush, flushIntervalMs) : undefined;
  flushTimer?.unref();
  return {
    record: event => {
      if (target) {
        write(event);
      }
    },
    increment: (key, event) => {
      if (!target) {
        return;
      }
      const aggregate = aggregates.get(key);
      if (aggregate) {
        aggregate.count += 1;
      } else if (aggregates.size < ACTIVITY_AGGREGATE_KEY_LIMIT) {
        aggregates.set(key, { event, count: 1 });
      } else {
        droppedIncrementCount += 1;
      }
    },
    stopObserving: () => {
      if (!target) {
        return;
      }
      clearInterval(flushTimer);
      flush();
      target = undefined;
    },
  };
}

/**
 * Wires one proxy socket pair (`client` <-> `upstream`). Records at most the first socket error
 * per pair into `activity` (in memory only, no I/O), classified by side and fixed error family,
 * and suppresses errors once planned teardown (`signal.aborted`) begins.
 */
export function wireProxySocketPair({
  client,
  upstream,
  sockets,
  signal,
  activity,
}: {
  client: Socket;
  upstream: Socket;
  sockets: Set<Socket>;
  signal: AbortSignal;
  activity: Pick<TunnelActivityRecorder, 'increment'>;
}): void {
  let recordedPairError = false;
  const onSocketError = (side: TunnelConnectionErrorSide, err: unknown): void => {
    if (!recordedPairError && !signal.aborted) {
      recordedPairError = true;
      const family = classifySocketErrorFamily(err);
      activity.increment(`${side}:${family}`, {
        type: 'tunnel.connection_errors',
        summary: CONNECTION_ERROR_SUMMARIES[side][family],
        outcome: 'failure',
        data: { side, family, origin: 'unknown' },
      });
    }
    client.destroy();
    upstream.destroy();
  };
  for (const [side, socket] of [
    ['client', client],
    ['upstream', upstream],
  ] as const) {
    sockets.add(socket);
    socket.on('error', err => onSocketError(side, err));
    socket.on('close', () => sockets.delete(socket));
  }
  client.pipe(upstream).pipe(client);
}

/** Maps a socket error to a fixed, bounded family name for structured health events. */
export function classifySocketErrorFamily(err: unknown): TunnelConnectionErrorFamily {
  switch (getSocketErrorCode(err)) {
    case 'ECONNREFUSED':
      return 'refused';
    case 'ECONNRESET':
    case 'ECONNABORTED':
      return 'reset';
    case 'EPIPE':
    case 'ESHUTDOWN':
      return 'broken_pipe';
    case 'ETIMEDOUT':
      return 'timed_out';
    default:
      return 'other';
  }
}

function getSocketErrorCode(err: unknown): string | undefined {
  if (!err || typeof err !== 'object') {
    return undefined;
  }
  const code = (err as { code?: unknown }).code;
  if (typeof code === 'string' && code.length > 0) {
    return code;
  }
  const errors = (err as { errors?: unknown }).errors;
  if (Array.isArray(errors)) {
    for (const inner of errors) {
      if (inner && typeof inner === 'object') {
        const innerCode = (inner as { code?: unknown }).code;
        if (typeof innerCode === 'string' && innerCode.length > 0) {
          return innerCode;
        }
      }
    }
  }
  return undefined;
}

function isRetryableNgrokError(err: unknown): boolean {
  const code = getNgrokErrorCode(err);
  return code !== null && RETRYABLE_NGROK_ERROR_CODES.has(code);
}

/**
 * The ngrok error code of a failed open. @ngrok/ngrok sets `errorCode` from the message. When it is
 * missing, the code is read from the message here. Other errors, such as a `SystemError`, can have an
 * `errorCode` too, so only an `ERR_NGROK_<n>` code is returned.
 */
function getNgrokErrorCode(err: unknown): string | null {
  if (!(err instanceof Error)) {
    return null;
  }
  const { errorCode } = err as { errorCode?: unknown };
  if (typeof errorCode === 'string' && /^ERR_NGROK_\d+$/.test(errorCode)) {
    return errorCode;
  }
  return /\berror_code: (ERR_NGROK_\d+)\b/.exec(err.message)?.[1] ?? null;
}

function waitAsync(ms: number, signal: AbortSignal): Promise<boolean> {
  if (signal.aborted) {
    return Promise.resolve(false);
  }
  return new Promise(resolve => {
    const onAbort = () => {
      clearTimeout(timer);
      resolve(false);
    };
    const timer = setTimeout(() => {
      signal.removeEventListener('abort', onAbort);
      resolve(true);
    }, ms);
    signal.addEventListener('abort', onAbort, { once: true });
  });
}
