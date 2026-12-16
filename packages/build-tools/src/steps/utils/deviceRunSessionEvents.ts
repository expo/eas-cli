import { SystemError } from '@expo/eas-build-job';
import { type bunyan } from '@expo/logger';
import fs from 'node:fs';
import { StringDecoder } from 'node:string_decoder';
import { setTimeout as setTimeoutAsync } from 'node:timers/promises';
import { z } from 'zod';

import { type CustomBuildContext } from '../../customBuildContext';
import HttpLogStream from '../../logging/HttpLogStream';
import RemoteLoggerStream from '../../logging/RemoteLoggerStream';
import { Sentry } from '../../sentry';
import { type SignedUrl } from '../../storage/uploadWithSignedUrl';
import { requireDeviceRunSessionWorkerApi } from './deviceRunSessionWorkerApi';

const POLL_INTERVAL_MS = 1_000;
const UPLOAD_INTERVAL_MS = 5_000;
const EAS_LOGS_THREAD = 'session-events';
const EAS_LOGS_BUFFER_RETENTION_MS = 30_000;
const BOUNDED_READ_CHUNK_BYTES = 64 * 1024;
const EventTimestampSchema = z.iso.datetime({ offset: true });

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
   * Parse one raw NDJSON line. `sequenceNumber` is monotonic per file (kept
   * stable across truncations) and `sourceKey` namespaces the event ID so an ID
   * is never reused during collection. Blank lines should return an empty
   * result so they neither emit an event nor count as a parse failure.
   */
  parseLine: (args: {
    line: string;
    sourceKey: string;
    sequenceNumber: number;
    deviceRunSessionId: string;
  }) => DeviceRunSessionEventParseResult;
  /**
   * Whether accepted events from this source refresh the collection's
   * last-event timestamp used for idle detection. Defaults to `true`.
   */
  countsAsActivity?: boolean;
  /**
   * Optional maximum line length in characters (UTF-16 code units). When set,
   * any line exceeding this limit is discarded without buffering its remainder
   * until the next newline. Defaults to unbounded.
   */
  maxLineChars?: number;
  /**
   * Optional formatter applied to errors thrown while discovering, statting,
   * opening, or reading this source's files before logging or reporting to
   * Sentry.
   */
  describeError?: (err: unknown) => Error;
};

type EventFileState = {
  offset: number;
  nextSequenceNumber: number;
  nextLineNumber: number;
  pending: string;
  droppingOversizedLine: boolean;
  decoder: StringDecoder;
};

type EventSourceRunner = {
  source: DeviceRunSessionEventSource;
  states: Map<string, EventFileState>;
  parseFailureCount: number;
  parseFailureCounts: Record<DeviceRunSessionEventParseFailure, number>;
  didReportCollectionFailure: boolean;
};

export type DeviceRunSessionEventCollection = {
  stopAsync: () => Promise<void>;
  /**
   * Local arrival time of the most recently accepted event, or `undefined`
   * when no event has been accepted yet. Idle duration uses the collector's clock.
   */
  getLastEventObservedAt: () => Date | undefined;
};

export async function startDeviceRunSessionEventCollectionAsync({
  ctx,
  deviceRunSessionId,
  sessionStartedAtMs,
  source,
  sources,
  logger,
  pollIntervalMs = POLL_INTERVAL_MS,
}: {
  ctx: CustomBuildContext;
  deviceRunSessionId: string;
  sessionStartedAtMs?: number;
  logger: bunyan;
  pollIntervalMs?: number;
} & (
  | { source: DeviceRunSessionEventSource; sources?: never }
  | { sources: [DeviceRunSessionEventSource, ...DeviceRunSessionEventSource[]]; source?: never }
)): Promise<DeviceRunSessionEventCollection> {
  const allSources: DeviceRunSessionEventSource[] = sources ?? [source];
  const primaryProducer = allSources[0].producer;
  let didReportEventLogFailure = false;
  const reportEventLogFailure = (error: Error, operation: 'setup' | 'cleanup'): void => {
    if (didReportEventLogFailure) {
      return;
    }
    didReportEventLogFailure = true;
    Sentry.capture('Could not persist device run session events', error, {
      level: 'warning',
      tags: { phase: 'device-run-session-event-collection', operation, producer: primaryProducer },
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
    return {
      stopAsync: async () => {},
      // Collection is disabled, so session activity is invisible here. Report
      // fresh activity so an enabled idle timeout never stops a session it
      // cannot observe.
      getLastEventObservedAt: () => new Date(),
    };
  }

  let didReportRealtimeLogFailure = false;
  const reportRealtimeLogFailure = (error: Error, operation: 'setup' | 'cleanup'): void => {
    if (didReportRealtimeLogFailure) {
      return;
    }
    didReportRealtimeLogFailure = true;
    Sentry.capture('Could not publish device run session events in real time', error, {
      level: 'warning',
      tags: { phase: 'device-run-session-event-collection', operation, producer: primaryProducer },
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

  const runners: EventSourceRunner[] = allSources.map(eventSource => ({
    source: eventSource,
    states: new Map<string, EventFileState>(),
    parseFailureCount: 0,
    parseFailureCounts: {
      'invalid-json': 0,
      'invalid-event': 0,
      'invalid-timestamp': 0,
    },
    didReportCollectionFailure: false,
  }));
  const controller = new AbortController();
  let lastEventObservedAt: Date | undefined;

  const collectSourceAsync = async (runner: EventSourceRunner): Promise<void> => {
    const { source: eventSource, states } = runner;
    const { producer } = eventSource;
    const eventFiles = await eventSource.findEventFilesAsync();
    await Promise.all(
      eventFiles.map(async eventFile => {
        const state = states.get(eventFile) ?? {
          offset: 0,
          nextSequenceNumber: 1,
          nextLineNumber: 1,
          pending: '',
          droppingOversizedLine: false,
          decoder: new StringDecoder('utf8'),
        };
        states.set(eventFile, state);
        await collectEventFileAsync({
          eventFile,
          state,
          source: eventSource,
          deviceRunSessionId,
          sessionStartedAtMs,
          writeEvent: event => {
            if (eventSource.countsAsActivity !== false) {
              lastEventObservedAt = new Date();
            }
            eventLogStream.write(event);
            realtimeLogStream?.write({ ...event, logId: event.eventId });
          },
          onParseFailure: ({ failure, lineNumber }) => {
            runner.parseFailureCount += 1;
            runner.parseFailureCounts[failure] += 1;
            if (runner.parseFailureCount !== 1) {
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

  const collectSourceSafelyAsync = async (runner: EventSourceRunner): Promise<void> => {
    const { producer } = runner.source;
    try {
      await collectSourceAsync(runner);
      runner.didReportCollectionFailure = false;
    } catch (err) {
      if (runner.didReportCollectionFailure) {
        return;
      }
      runner.didReportCollectionFailure = true;
      const error = runner.source.describeError
        ? runner.source.describeError(err)
        : err instanceof Error
          ? err
          : new Error(String(err));
      logger.warn({ err: error }, `Could not collect ${producer} events.`);
      Sentry.capture(`Could not collect ${producer} events`, error, {
        level: 'warning',
        tags: { phase: `${producer}-event-collection` },
        extras: { deviceRunSessionId },
      });
    }
  };

  const collectSafelyAsync = async (): Promise<void> => {
    await Promise.all(runners.map(runner => collectSourceSafelyAsync(runner)));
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
      logger.warn({ err: error }, `Event collection poller for ${primaryProducer} failed.`);
      Sentry.capture(`Event collection poller for ${primaryProducer} failed`, error, {
        level: 'warning',
        tags: { phase: `${primaryProducer}-event-collection`, operation: 'poll' },
        extras: { deviceRunSessionId },
      });
    })
    .catch(() => {
      // A diagnostics failure must not recreate an unhandled rejection in this best-effort poller.
    });

  return {
    getLastEventObservedAt: () => lastEventObservedAt,
    stopAsync: async () => {
      controller.abort();
      await pollingPromise;
      await collectSafelyAsync();
      for (const runner of runners) {
        if (runner.parseFailureCount > 1) {
          const { producer } = runner.source;
          logger.warn(
            {
              producer,
              eventParseFailures: runner.parseFailureCounts,
              parseFailureCount: runner.parseFailureCount,
            },
            `Could not parse ${runner.parseFailureCount} ${producer} event log records.`
          );
          Sentry.capture(`Could not parse multiple ${producer} event log records`, {
            level: 'warning',
            tags: { phase: `${producer}-event-collection` },
            extras: {
              deviceRunSessionId,
              parseFailureCount: runner.parseFailureCount,
              parseFailureCounts: runner.parseFailureCounts,
            },
          });
        }
      }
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
  writeEvent: (event: DeviceRunSessionEvent) => void;
  onParseFailure: (failure: {
    failure: DeviceRunSessionEventParseFailure;
    lineNumber: number;
  }) => void;
}): Promise<void> {
  let fileSize: number;
  try {
    fileSize = (await fs.promises.stat(eventFile)).size;
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code === 'ENOENT') {
      return;
    }
    throw err;
  }

  if (fileSize < state.offset) {
    state.offset = 0;
    state.pending = '';
    state.droppingOversizedLine = false;
    state.decoder = new StringDecoder('utf8');
  }
  if (fileSize === state.offset) {
    return;
  }

  const sourceKey = source.sourceKeyForFile(eventFile);
  const processLine = (line: string): void => {
    const lineNumber = state.nextLineNumber++;
    const sequenceNumber = state.nextSequenceNumber++;
    const { event, failure } = source.parseLine({
      line,
      sourceKey,
      sequenceNumber,
      deviceRunSessionId,
    });
    if (failure) {
      onParseFailure({ failure, lineNumber });
    }
    if (!event) {
      return;
    }
    // The warm claim and the event producers use the same VM clock.
    if (sessionStartedAtMs !== undefined) {
      if (!EventTimestampSchema.safeParse(event.ts).success) {
        onParseFailure({ failure: 'invalid-timestamp', lineNumber });
        return;
      }
      if (Date.parse(event.ts) < sessionStartedAtMs) {
        return;
      }
    }
    writeEvent(event);
  };

  const handle = await fs.promises.open(eventFile, 'r');
  try {
    if (source.maxLineChars === undefined) {
      const buffer = new Uint8Array(new ArrayBuffer(fileSize - state.offset));
      const { bytesRead } = await handle.read(buffer, 0, buffer.length, state.offset);
      state.offset += bytesRead;
      const text = state.decoder.write(buffer.subarray(0, bytesRead));
      const lines = `${state.pending}${text}`.split('\n');
      state.pending = lines.pop() ?? '';

      for (const line of lines) {
        processLine(line);
      }
      return;
    }

    const maxLineChars = source.maxLineChars;
    const chunk = new Uint8Array(
      new ArrayBuffer(Math.min(BOUNDED_READ_CHUNK_BYTES, fileSize - state.offset))
    );
    while (state.offset < fileSize) {
      const toRead = Math.min(chunk.length, fileSize - state.offset);
      const { bytesRead } = await handle.read(chunk, 0, toRead, state.offset);
      if (bytesRead === 0) {
        break;
      }
      state.offset += bytesRead;
      const text = state.decoder.write(chunk.subarray(0, bytesRead));
      let pos = 0;
      while (pos < text.length) {
        const nlIndex = text.indexOf('\n', pos);
        if (nlIndex === -1) {
          if (!state.droppingOversizedLine) {
            const fragment = text.slice(pos);
            const maxPending = fragment.endsWith('\r') ? maxLineChars + 1 : maxLineChars;
            if (state.pending.length + fragment.length > maxPending) {
              state.pending = '';
              state.droppingOversizedLine = true;
            } else {
              state.pending += fragment;
            }
          }
          break;
        }
        const fragment = text.slice(pos, nlIndex);
        if (state.droppingOversizedLine) {
          state.droppingOversizedLine = false;
          state.pending = '';
          state.nextLineNumber += 1;
          state.nextSequenceNumber += 1;
        } else if (state.pending.length + fragment.length > maxLineChars + 1) {
          state.pending = '';
          state.nextLineNumber += 1;
          state.nextSequenceNumber += 1;
        } else {
          const rawLine = `${state.pending}${fragment}`;
          state.pending = '';
          const line = rawLine.endsWith('\r') ? rawLine.slice(0, -1) : rawLine;
          if (line.length > maxLineChars) {
            state.nextLineNumber += 1;
            state.nextSequenceNumber += 1;
          } else {
            processLine(line);
          }
        }
        pos = nlIndex + 1;
      }
    }
  } finally {
    await handle.close();
  }
}
