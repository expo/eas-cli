import { SystemError } from '@expo/eas-build-job';
import { type bunyan } from '@expo/logger';
import { randomBytes } from 'node:crypto';
import { setTimeout as setTimeoutAsync } from 'node:timers/promises';
import { z } from 'zod';

import { type CustomBuildContext } from '../../customBuildContext';
import HttpLogStream from '../../logging/HttpLogStream';
import RemoteLoggerStream from '../../logging/RemoteLoggerStream';
import { Sentry } from '../../sentry';
import { type SignedUrl } from '../../storage/uploadWithSignedUrl';
import {
  type DeviceRunSessionCommandFailureTags,
  type DeviceRunSessionHealthEventType,
  getDeviceRunSessionMetricPlatform,
  reportCommandMetrics,
  reportEventCollectionAvailability,
  reportHealthEventMetric,
} from './commandMetrics';
import { requireDeviceRunSessionWorkerApi } from './deviceRunSessionWorkerApi';
import { type NdjsonTailCursor, createNdjsonTailCursor, readNdjsonTailAsync } from './ndjsonTail';

const POLL_INTERVAL_MS = 1_000;
const UPLOAD_INTERVAL_MS = 5_000;
const EAS_LOGS_THREAD = 'session-events';
const EAS_LOGS_BUFFER_RETENTION_MS = 30_000;
const EventTimestampSchema = z.iso.datetime({ offset: true });
/** Producer of the session's own health events (tool exits, tunnel health, connection errors). */
export const HEALTH_EVENT_PRODUCER = 'eas';
/** Records the health event channel keeps until a collection attaches. */
const DEFERRED_HEALTH_EVENT_LIMIT = 100;

/**
 * The normalized, producer-agnostic event shape uploaded to the API server.
 * Every remote-session producer (agent-device, argent, ...) tails its own
 * event log and maps its records onto this common contract so consumers render
 * a single unified session timeline.
 */
export type DeviceRunSessionEvent = {
  v: 1;
  eventId: string;
  ts: string;
  producer: string;
  type: string;
  operationId?: string;
  outcome?: 'success' | 'failure';
  durationMs?: number;
  summary: string;
  data?: Record<string, unknown>;
};

export type DeviceRunSessionEventParseFailure =
  | 'invalid-json'
  | 'invalid-event'
  | 'invalid-timestamp';

export type DeviceRunSessionEventParseResult = {
  event?: DeviceRunSessionEvent;
  failure?: DeviceRunSessionEventParseFailure;
  /**
   * The failure tags of a command metric, derived by the collector itself (never from the event's
   * `data`, which can hold upstream text). Only the agent-device failed request sets them.
   */
  commandMetricTags?: DeviceRunSessionCommandFailureTags;
};

/**
 * Producer-specific adapter plugged into the generic collection engine. It only
 * has to say where its event files live and how to turn one raw NDJSON line
 * into a {@link DeviceRunSessionEvent}; the engine owns tailing, upload, polling
 * and failure reporting.
 */
export type DeviceRunSessionEventSource = {
  /**
   * Stable producer identifier, e.g. `agent-device` or `argent`. Also used
   * verbatim in diagnostic messages, which are phrased so it never needs
   * recasing.
   */
  producer: string;
  /** Discover the NDJSON event files to tail (absolute paths). */
  findEventFilesAsync: () => Promise<string[]>;
  /** Namespace component of the event ID derived from a tailed file path. */
  sourceKeyForFile: (eventFile: string) => string;
  /**
   * Where a tailed file goes when the producer rotates it by rename (for example
   * `events.ndjson.1`). When set, the unread tail of the rotated file is collected before the new
   * file. Without it, a replaced file is read from its start.
   */
  rotatedFileForEventFile?: (eventFile: string) => string;
  /**
   * Parse one raw NDJSON line. `sequenceNumber` is monotonic per file (kept
   * stable across truncations) and `sourceKey` namespaces the event ID so an ID
   * is never reused during collection. Blank lines should return an empty
   * result so they neither emit an event nor count as a parse failure. `eventFile` is the tailed
   * file path, also for lines collected from its rotated file. Lines of one file are parsed one at
   * a time, in order.
   */
  parseLine: (args: {
    line: string;
    eventFile: string;
    sourceKey: string;
    sequenceNumber: number;
    deviceRunSessionId: string;
  }) => DeviceRunSessionEventParseResult | Promise<DeviceRunSessionEventParseResult>;
};

type EventFileState = {
  cursor: NdjsonTailCursor;
  nextSequenceNumber: number;
  nextLineNumber: number;
};

/**
 * A health event of the session itself (`producer: 'eas'`), such as a tool exit or a tunnel
 * health change.
 *
 * Privacy: the session activity artifact is readable by account members with VIEW permission and
 * by staff, and `type` goes to Datadog as a tag. So `type` is one of the registered health event
 * types, `summary` is a fixed string chosen in code, and `data` holds only structured fields
 * (enums, numbers, booleans). Never put process output, arguments, URLs, paths or PIDs in a health
 * event.
 */
export type DeviceRunSessionHealthEventInput = {
  /** A type from `DEVICE_RUN_SESSION_HEALTH_EVENT_TYPES` in `commandMetrics.ts`. */
  type: DeviceRunSessionHealthEventType;
  /** Fixed, human-readable description. */
  summary: string;
  outcome?: 'success' | 'failure';
  /**
   * The number of occurrences this event stands for, for an aggregate such as connection errors.
   * Defaults to 1. It is the value of the health event metric.
   */
  count?: number;
  data?: Record<string, string | number | boolean | null>;
  /** When the event happened. Defaults to the time of the write. */
  observedAt?: Date;
};

/**
 * Accepts health events into the session activity writer. `writeHealthEvent` is synchronous and
 * never throws, so callers can use it from any handler.
 */
export type DeviceRunSessionHealthEventSink = {
  writeHealthEvent: (event: DeviceRunSessionHealthEventInput) => void;
};

export type DeviceRunSessionEventCollection = DeviceRunSessionHealthEventSink & {
  /**
   * Runs a final collection and closes the writer. Health events written before the final upload
   * starts are kept; later ones are dropped.
   */
  stopAsync: () => Promise<void>;
  /**
   * Local arrival time of the most recently accepted tool event, or `undefined`
   * when no event has been accepted yet. Idle duration uses the collector's clock.
   * Health events never change it.
   */
  getLastEventObservedAt: () => Date | undefined;
};

export async function startDeviceRunSessionEventCollectionAsync({
  ctx,
  deviceRunSessionId,
  sessionStartedAtMs,
  source,
  logger,
  pollIntervalMs = POLL_INTERVAL_MS,
}: {
  ctx: CustomBuildContext;
  deviceRunSessionId: string;
  sessionStartedAtMs?: number;
  source: DeviceRunSessionEventSource;
  logger: bunyan;
  pollIntervalMs?: number;
}): Promise<DeviceRunSessionEventCollection> {
  const { producer } = source;
  const platform = getDeviceRunSessionMetricPlatform(ctx);
  let didReportEventLogFailure = false;
  const reportEventLogFailure = (error: Error, operation: 'setup' | 'cleanup'): void => {
    if (didReportEventLogFailure) {
      return;
    }
    didReportEventLogFailure = true;
    Sentry.capture('Could not persist device run session events', error, {
      level: 'warning',
      tags: { phase: 'device-run-session-event-collection', operation, producer },
      extras: { deviceRunSessionId },
    });
  };

  let eventLogStream: RemoteLoggerStream;
  try {
    const uploadSession = await createEventLogUploadSessionAsync(ctx, deviceRunSessionId);
    eventLogStream = new RemoteLoggerStream({
      logger,
      uploadMethod: { signedUrl: uploadSession },
      options: {
        uploadIntervalMs: UPLOAD_INTERVAL_MS,
      },
    });
    await eventLogStream.init();
  } catch (err) {
    const error = err instanceof Error ? err : new Error(String(err));
    logger.warn({ err: error }, 'Could not persist device run session events to the artifact.');
    reportEventLogFailure(error, 'setup');
    reportEventCollectionAvailability({ producer, platform, available: false, logger });
    return {
      stopAsync: async () => {},
      // Collection is disabled, so session activity is invisible here. Report
      // fresh activity so an enabled idle timeout never stops a session it
      // cannot observe.
      getLastEventObservedAt: () => new Date(),
      writeHealthEvent: () => {},
    };
  }
  reportEventCollectionAvailability({ producer, platform, available: true, logger });

  let didReportRealtimeLogFailure = false;
  const reportRealtimeLogFailure = (error: Error, operation: 'setup' | 'cleanup'): void => {
    if (didReportRealtimeLogFailure) {
      return;
    }
    didReportRealtimeLogFailure = true;
    Sentry.capture('Could not publish device run session events in real time', error, {
      level: 'warning',
      tags: { phase: 'device-run-session-event-collection', operation, producer },
      extras: { deviceRunSessionId },
    });
  };

  let realtimeLogStream: HttpLogStream | undefined;
  try {
    realtimeLogStream = createRealtimeLogStream(ctx, logger);
  } catch (err) {
    const error = err instanceof Error ? err : new Error(String(err));
    logger.warn(
      { err: error },
      'Could not start publishing device run session events in real time.'
    );
    reportRealtimeLogFailure(error, 'setup');
  }

  const states = new Map<string, EventFileState>();
  const controller = new AbortController();
  let lastEventObservedAt: Date | undefined;
  // Every accepted event, tool or health, goes through this one fan-out point.
  let isWriterClosed = false;
  const fanOutEvent = (event: DeviceRunSessionEvent): void => {
    eventLogStream.write(event);
    realtimeLogStream?.write({ ...event, logId: event.eventId });
  };
  const healthEventIdPrefix = `${HEALTH_EVENT_PRODUCER}:${deviceRunSessionId}:${randomBytes(6).toString('hex')}`;
  let nextHealthEventSequenceNumber = 1;
  let didReportHealthEventFailure = false;
  const writeHealthEvent = (input: DeviceRunSessionHealthEventInput): void => {
    if (isWriterClosed) {
      return;
    }
    try {
      const count =
        input.count !== undefined && Number.isFinite(input.count) && input.count >= 0
          ? input.count
          : 1;
      fanOutEvent({
        v: 1,
        eventId: `${healthEventIdPrefix}:${nextHealthEventSequenceNumber++}`,
        ts: (input.observedAt ?? new Date()).toISOString(),
        producer: HEALTH_EVENT_PRODUCER,
        type: input.type,
        ...(input.outcome ? { outcome: input.outcome } : {}),
        summary: input.summary,
        ...(input.data || input.count !== undefined
          ? { data: { ...input.data, ...(input.count !== undefined ? { count } : {}) } }
          : {}),
      });
      reportHealthEventMetric({ type: input.type, count, platform, logger });
    } catch (err) {
      // The health input must never throw into a tool or tunnel handler.
      if (!didReportHealthEventFailure) {
        didReportHealthEventFailure = true;
        logger.warn({ err }, 'Could not write a device run session health event.');
      }
    }
  };
  let parseFailureCount = 0;
  const parseFailureCounts: Record<DeviceRunSessionEventParseFailure, number> = {
    'invalid-json': 0,
    'invalid-event': 0,
    'invalid-timestamp': 0,
  };
  let didReportCollectionFailure = false;
  const collectAsync = async (): Promise<void> => {
    const eventFiles = await source.findEventFilesAsync();
    await Promise.all(
      eventFiles.map(async eventFile => {
        const state = states.get(eventFile) ?? {
          cursor: createNdjsonTailCursor(),
          nextSequenceNumber: 1,
          nextLineNumber: 1,
        };
        states.set(eventFile, state);
        await collectEventFileAsync({
          eventFile,
          state,
          source,
          deviceRunSessionId,
          sessionStartedAtMs,
          writeEvent: (event, commandMetricTags) => {
            lastEventObservedAt = new Date();
            fanOutEvent(event);
            reportCommandMetrics({ event, platform, logger, failureTags: commandMetricTags });
          },
          onParseFailure: ({ failure, lineNumber }) => {
            parseFailureCount += 1;
            parseFailureCounts[failure] += 1;
            if (parseFailureCount !== 1) {
              return;
            }
            logger.warn(
              { producer, eventParseFailure: failure, lineNumber },
              `Could not parse an ${producer} event log record.`
            );
            Sentry.capture(`Could not parse an ${producer} event log record`, {
              level: 'warning',
              tags: { phase: `${producer}-event-collection`, reason: failure },
              extras: { deviceRunSessionId, lineNumber },
            });
          },
        });
      })
    );
  };
  const collectSafelyAsync = async (): Promise<void> => {
    try {
      await collectAsync();
      didReportCollectionFailure = false;
    } catch (err) {
      if (didReportCollectionFailure) {
        return;
      }
      didReportCollectionFailure = true;
      const error = err instanceof Error ? err : new Error(String(err));
      logger.warn({ err: error }, `Could not collect ${producer} events.`);
      Sentry.capture(`Could not collect ${producer} events`, error, {
        level: 'warning',
        tags: { phase: `${producer}-event-collection` },
        extras: { deviceRunSessionId },
      });
    }
  };

  const pollingPromise = (async () => {
    while (!controller.signal.aborted) {
      await collectSafelyAsync();

      try {
        await setTimeoutAsync(pollIntervalMs, undefined, { signal: controller.signal });
      } catch (err) {
        if (!controller.signal.aborted) {
          throw err;
        }
      }
    }
  })()
    .catch(err => {
      const error = err instanceof Error ? err : new Error(String(err));
      logger.warn({ err: error }, `Event collection poller for ${producer} failed.`);
      Sentry.capture(`Event collection poller for ${producer} failed`, error, {
        level: 'warning',
        tags: { phase: `${producer}-event-collection`, operation: 'poll' },
        extras: { deviceRunSessionId },
      });
    })
    .catch(() => {
      // A diagnostics failure must not recreate an unhandled rejection in this best-effort poller.
    });

  return {
    getLastEventObservedAt: () => lastEventObservedAt,
    writeHealthEvent,
    stopAsync: async () => {
      controller.abort();
      await pollingPromise;
      await collectSafelyAsync();
      if (parseFailureCount > 1) {
        logger.warn(
          { producer, eventParseFailures: parseFailureCounts, parseFailureCount },
          `Could not parse ${parseFailureCount} ${producer} event log records.`
        );
        Sentry.capture(`Could not parse multiple ${producer} event log records`, {
          level: 'warning',
          tags: { phase: `${producer}-event-collection` },
          extras: { deviceRunSessionId, parseFailureCount, parseFailureCounts },
        });
      }
      isWriterClosed = true;
      await Promise.all([cleanUpEventLogStreamAsync(), cleanUpRealtimeLogStreamAsync()]);
    },
  };

  async function cleanUpEventLogStreamAsync(): Promise<void> {
    try {
      await eventLogStream.cleanUp();
    } catch (err) {
      const error = err instanceof Error ? err : new Error(String(err));
      logger.warn({ err: error }, 'Could not finish persisting device run session events.');
      reportEventLogFailure(error, 'cleanup');
    }
  }

  async function cleanUpRealtimeLogStreamAsync(): Promise<void> {
    try {
      await realtimeLogStream?.cleanUp();
    } catch (err) {
      const error = err instanceof Error ? err : new Error(String(err));
      logger.warn(
        { err: error },
        'Could not finish publishing device run session events in real time.'
      );
      reportRealtimeLogFailure(error, 'cleanup');
    }
  }
}

/**
 * The health event channel of a tool session. Producers that can start before the session's
 * collection, such as the tool tunnel, write to it; the session attaches the collection when it
 * starts and stops observing before the collection closes.
 */
export type DeviceRunSessionHealthEventChannel = DeviceRunSessionHealthEventSink & {
  /**
   * Starts forwarding to `sink`: first the kept records in order, then every new one. Only the
   * first call has an effect.
   */
  attach: (sink: DeviceRunSessionHealthEventSink) => void;
  /** Registers a synchronous final flush that `stopObserving` runs. */
  onStopObserving: (finalFlush: () => void) => void;
  /**
   * Runs every final flush (so final aggregates reach the attached collection), then detaches:
   * later records are dropped. Synchronous and idempotent. Call it before the collection stops.
   */
  stopObserving: () => void;
};

/**
 * Creates the health event channel of a tool session. Observation starts when a producer starts
 * writing. Records written before `attach` are kept with their original time (at most
 * {@link DEFERRED_HEALTH_EVENT_LIMIT}); overflow is counted and reported as one
 * `health_events.dropped` event at attach. Kept records are lost when no collection attaches.
 * The agent-device tunnel opens before its collector, so its early records wait here.
 */
export function createDeviceRunSessionHealthEventChannel(): DeviceRunSessionHealthEventChannel {
  let target: DeviceRunSessionHealthEventSink | undefined;
  let pending: DeviceRunSessionHealthEventInput[] = [];
  let droppedCount = 0;
  let isObserving = true;
  const finalFlushes: (() => void)[] = [];
  return {
    writeHealthEvent: input => {
      if (!isObserving) {
        return;
      }
      if (target) {
        target.writeHealthEvent(input);
        return;
      }
      if (pending.length >= DEFERRED_HEALTH_EVENT_LIMIT) {
        droppedCount += 1;
        return;
      }
      pending.push({ ...input, observedAt: input.observedAt ?? new Date() });
    },
    attach: sink => {
      if (target || !isObserving) {
        return;
      }
      target = sink;
      const kept = pending;
      pending = [];
      for (const input of kept) {
        sink.writeHealthEvent(input);
      }
      if (droppedCount > 0) {
        sink.writeHealthEvent({
          type: 'health_events.dropped',
          summary: 'Some session health events were dropped before event collection started.',
          count: droppedCount,
        });
      }
    },
    onStopObserving: finalFlush => {
      if (isObserving) {
        finalFlushes.push(finalFlush);
      }
    },
    stopObserving: () => {
      if (!isObserving) {
        return;
      }
      for (const finalFlush of finalFlushes.splice(0)) {
        try {
          finalFlush();
        } catch {
          // A producer's final flush must not stop the others or the session teardown.
        }
      }
      isObserving = false;
      target = undefined;
      pending = [];
    },
  };
}

function createRealtimeLogStream(
  ctx: CustomBuildContext,
  logger: bunyan
): HttpLogStream | undefined {
  const baseUrl = ctx.env.EXPO_LOCAL
    ? 'http://localhost:4999/logs/'
    : ctx.env.EXPO_STAGING
      ? 'https://staging-logs.expo.dev/logs/'
      : 'https://logs.expo.dev/logs/';
  const jobRunId = ctx.env.EAS_BUILD_ID;
  const robotAccessToken = ctx.job.secrets?.robotAccessToken;
  if (!baseUrl || !jobRunId || !robotAccessToken) {
    return undefined;
  }

  return new HttpLogStream({
    url: new URL(`${jobRunId}/${EAS_LOGS_THREAD}`, baseUrl).toString(),
    headers: { Authorization: `Bearer ${robotAccessToken}` },
    logger,
    bufferRetentionMs: EAS_LOGS_BUFFER_RETENTION_MS,
  });
}

async function createEventLogUploadSessionAsync(
  ctx: CustomBuildContext,
  deviceRunSessionId: string
): Promise<SignedUrl> {
  const workerApi = requireDeviceRunSessionWorkerApi(ctx);
  try {
    return await workerApi.createEventLogUploadSessionAsync();
  } catch (err) {
    throw new SystemError(
      `Failed to create device run session event log upload session: ${
        err instanceof Error ? err.message : String(err)
      }`,
      { cause: err }
    );
  }
}

async function collectEventFileAsync({
  eventFile,
  state,
  source,
  deviceRunSessionId,
  sessionStartedAtMs,
  writeEvent,
  onParseFailure,
}: {
  eventFile: string;
  state: EventFileState;
  source: DeviceRunSessionEventSource;
  deviceRunSessionId: string;
  sessionStartedAtMs?: number;
  writeEvent: (
    event: DeviceRunSessionEvent,
    commandMetricTags: DeviceRunSessionCommandFailureTags | undefined
  ) => void;
  onParseFailure: (failure: {
    failure: DeviceRunSessionEventParseFailure;
    lineNumber: number;
  }) => void;
}): Promise<void> {
  // A rename rotation gives the file a new inode: the unread tail of the rotated file is read
  // first, then the new file from 0. Sequence numbers continue, so event IDs are never reused.
  const { lines, cursor } = await readNdjsonTailAsync({
    filePath: eventFile,
    cursor: state.cursor,
    rotatedFilePath: source.rotatedFileForEventFile?.(eventFile),
  });
  state.cursor = cursor;
  if (lines.length === 0) {
    return;
  }

  const sourceKey = source.sourceKeyForFile(eventFile);
  for (const line of lines) {
    const lineNumber = state.nextLineNumber++;
    const sequenceNumber = state.nextSequenceNumber++;
    const { event, failure, commandMetricTags } = await source.parseLine({
      line,
      eventFile,
      sourceKey,
      sequenceNumber,
      deviceRunSessionId,
    });
    if (failure) {
      onParseFailure({ failure, lineNumber });
    }
    if (!event) {
      continue;
    }
    // The warm claim and the event producers use the same VM clock.
    if (sessionStartedAtMs !== undefined) {
      if (!EventTimestampSchema.safeParse(event.ts).success) {
        onParseFailure({ failure: 'invalid-timestamp', lineNumber });
        continue;
      }
      if (Date.parse(event.ts) < sessionStartedAtMs) {
        continue;
      }
    }
    writeEvent(event, commandMetricTags);
  }
}
