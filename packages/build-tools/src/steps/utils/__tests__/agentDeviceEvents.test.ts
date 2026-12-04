import { type bunyan } from '@expo/logger';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

import { type CustomBuildContext } from '../../../customBuildContext';
import { Datadog } from '../../../datadog';
import HttpLogStream from '../../../logging/HttpLogStream';
import RemoteLoggerStream from '../../../logging/RemoteLoggerStream';
import { Sentry } from '../../../sentry';
import { turtleFetch } from '../../../utils/turtleFetch';
import { startAgentDeviceEventCollectionAsync } from '../agentDeviceEvents';
import { AGENT_DEVICE_ERROR_CODES, AGENT_DEVICE_TRACE_PHASES } from '../agentDeviceTrace';
import { type DeviceRunSessionEventCollection } from '../deviceRunSessionEvents';
import { DEVICE_RUN_SESSION_TOKEN_HEADER } from '../deviceRunSessionWorkerApi';
import { WorkerApiError } from '../workerApi';

const mockEventLogStream = {
  init: jest.fn(async () => undefined),
  write: jest.fn(),
  cleanUp: jest.fn(async () => undefined),
};
const mockRealtimeLogStream = {
  write: jest.fn(),
  cleanUp: jest.fn(async () => undefined),
};

jest.mock('../../../logging/HttpLogStream', () => ({
  __esModule: true,
  default: jest.fn(() => mockRealtimeLogStream),
}));
jest.mock('../../../logging/RemoteLoggerStream', () => ({
  __esModule: true,
  default: jest.fn(() => mockEventLogStream),
}));
jest.mock('../../../sentry');
jest.mock('../../../utils/turtleFetch');
// Real files: rotation depends on inodes and renames, and traces are read with file handles.
jest.unmock('fs');
jest.unmock('node:fs');
jest.unmock('fs/promises');
jest.unmock('node:fs/promises');

const { Response } = jest.requireActual('node-fetch') as typeof import('node-fetch');

const DEVICE_RUN_SESSION_TOKEN = 'device-run-session-token-value';
const EVENT_LOG_UPLOAD_SESSION_URL =
  'https://api.expo.test/v2/device-run-session-worker/event-log-upload-session';

describe(startAgentDeviceEventCollectionAsync, () => {
  beforeEach(() => {
    jest.clearAllMocks();
    jest.mocked(turtleFetch).mockImplementation(async () => eventLogUploadSessionResponse());
  });

  it('uploads normalized events to the session event artifact once', async () => {
    const stateDir = await fs.promises.mkdtemp(path.join(os.tmpdir(), 'agent-device-events-'));
    const eventsDir = path.join(stateDir, 'sessions', 'default');
    const eventsFile = path.join(eventsDir, 'events.ndjson');
    await fs.promises.mkdir(eventsDir, { recursive: true });
    await fs.promises.writeFile(
      eventsFile,
      `${JSON.stringify({
        version: 1,
        ts: '2026-07-10T12:00:00.000Z',
        session: 'default',
        kind: 'request.started',
        requestId: 'request-1',
        command: 'tap',
        summary: 'Started tap',
      })}\n`
    );
    const ctx = createContext({ realtimeLogs: true });
    const logger = createLogger();
    const collection = await startAgentDeviceEventCollectionAsync({
      ctx,
      deviceRunSessionId: 'session-id',
      stateDir,
      logger,
      pollIntervalMs: 10,
    });

    try {
      await waitForAsync(() => expect(mockEventLogStream.write).toHaveBeenCalledTimes(1));
      await fs.promises.appendFile(
        eventsFile,
        `${JSON.stringify({
          version: 1,
          ts: '2026-07-10T12:00:01.000Z',
          session: 'default',
          kind: 'request.finished',
          requestId: 'request-1',
          command: 'tap',
          status: 'ok',
          summary: 'Finished tap',
          details: { durationMs: 25 },
        })}\n${JSON.stringify({
          version: 1,
          ts: 123,
          session: 'default',
          kind: 'request.started',
        })}\n`
      );
      await waitForAsync(() => expect(mockEventLogStream.write).toHaveBeenCalledTimes(2));
    } finally {
      await collection.stopAsync();
      await fs.promises.rm(stateDir, { recursive: true, force: true });
    }

    expect(turtleFetch).toHaveBeenCalledWith(
      EVENT_LOG_UPLOAD_SESSION_URL,
      'POST',
      expect.objectContaining({
        headers: { [DEVICE_RUN_SESSION_TOKEN_HEADER]: DEVICE_RUN_SESSION_TOKEN },
      })
    );
    expect(RemoteLoggerStream).toHaveBeenCalledWith({
      logger,
      uploadMethod: {
        signedUrl: {
          url: 'https://uploads.expo.test/events',
          headers: {
            'content-disposition': 'attachment; filename="events.ndjson"',
            'x-goog-content-length-range': '0,104857600',
          },
        },
      },
      options: { uploadIntervalMs: 5_000 },
    });
    expect(mockEventLogStream.init).toHaveBeenCalledTimes(1);
    expect(mockEventLogStream.cleanUp).toHaveBeenCalledTimes(1);
    expect(HttpLogStream).toHaveBeenCalledWith({
      url: 'https://staging-logs.expo.dev/logs/job-run-id/session-events',
      headers: { Authorization: 'Bearer robot-access-token' },
      logger,
      bufferRetentionMs: 30_000,
    });
    expect(mockRealtimeLogStream.cleanUp).toHaveBeenCalledTimes(1);
    expect(mockEventLogStream.write).toHaveBeenNthCalledWith(2, {
      v: 1,
      eventId: 'agent-device:session-id:default:2',
      ts: '2026-07-10T12:00:01.000Z',
      producer: 'agent-device',
      type: 'operation.completed',
      operationId: 'request-1',
      outcome: 'success',
      durationMs: 25,
      summary: 'Finished tap',
      data: {
        session: 'default',
        sourceVersion: 1,
        sourceStatus: 'ok',
        durationMs: 25,
      },
    });
    expect(mockRealtimeLogStream.write).toHaveBeenNthCalledWith(2, {
      v: 1,
      eventId: 'agent-device:session-id:default:2',
      logId: 'agent-device:session-id:default:2',
      ts: '2026-07-10T12:00:01.000Z',
      producer: 'agent-device',
      type: 'operation.completed',
      operationId: 'request-1',
      outcome: 'success',
      durationMs: 25,
      summary: 'Finished tap',
      data: {
        session: 'default',
        sourceVersion: 1,
        sourceStatus: 'ok',
        durationMs: 25,
      },
    });
    expect(Sentry.capture).toHaveBeenCalledTimes(1);
    expect(Sentry.capture).toHaveBeenCalledWith(
      'Could not parse an agent-device event log record',
      {
        level: 'warning',
        tags: { phase: 'agent-device-event-collection', reason: 'invalid-event' },
        extras: { deviceRunSessionId: 'session-id', lineNumber: 3 },
      }
    );
  });

  it('tracks the local arrival time of the most recent event', async () => {
    const stateDir = await fs.promises.mkdtemp(path.join(os.tmpdir(), 'agent-device-events-'));
    const eventsDir = path.join(stateDir, 'sessions', 'default');
    await fs.promises.mkdir(eventsDir, { recursive: true });
    const collection = await startAgentDeviceEventCollectionAsync({
      ctx: createContext(),
      deviceRunSessionId: 'session-id',
      stateDir,
      logger: createLogger(),
      pollIntervalMs: 10,
    });

    try {
      expect(collection.getLastEventObservedAt()).toBeUndefined();

      const before = new Date();
      await fs.promises.writeFile(
        path.join(eventsDir, 'events.ndjson'),
        `${JSON.stringify(createAgentDeviceEvent({ requestId: 'request-1', command: 'tap' }))}\n`
      );
      await waitForAsync(() => expect(mockEventLogStream.write).toHaveBeenCalledTimes(1));

      const observedAt = collection.getLastEventObservedAt();
      expect(observedAt).toBeInstanceOf(Date);
      expect(observedAt!.getTime()).toBeGreaterThanOrEqual(before.getTime());
    } finally {
      await collection.stopAsync();
      await fs.promises.rm(stateDir, { recursive: true, force: true });
    }
  });

  it('reports invalid timestamps and publishes only buffered events at or after session start', async () => {
    const stateDir = await fs.promises.mkdtemp(path.join(os.tmpdir(), 'agent-device-events-'));
    const eventsDir = path.join(stateDir, 'sessions', 'default');
    const eventsFile = path.join(eventsDir, 'events.ndjson');
    const sessionStart = '2026-07-11T12:00:00.000Z';
    const eventAtSessionStart = '2026-07-11T14:00:00.000+02:00';
    const startupEventTime = '2026-07-11T12:00:01.000Z';
    const logger = createLogger();
    const startCollection = () =>
      startAgentDeviceEventCollectionAsync({
        ctx: createContext({ realtimeLogs: true }),
        deviceRunSessionId: 'session-id',
        stateDir,
        sessionStartedAtMs: Date.parse(sessionStart),
        logger,
      });

    try {
      await fs.promises.mkdir(eventsDir, { recursive: true });
      await fs.promises.writeFile(
        eventsFile,
        `${JSON.stringify(createAgentDeviceEvent())}\n${JSON.stringify(
          createAgentDeviceEvent({ ts: '2026-07-12T12:00:00' })
        )}\n`
      );
      const staleOnly = await startCollection();
      await staleOnly.stopAsync();

      expect(mockEventLogStream.write).not.toHaveBeenCalled();
      expect(mockRealtimeLogStream.write).not.toHaveBeenCalled();
      expect(staleOnly.getLastEventObservedAt()).toBeUndefined();
      expect(logger.warn).toHaveBeenCalledTimes(1);
      expect(logger.warn).toHaveBeenCalledWith(
        { producer: 'agent-device', eventParseFailure: 'invalid-timestamp', lineNumber: 2 },
        'Could not parse an agent-device event log record.'
      );
      expect(Sentry.capture).toHaveBeenCalledTimes(1);
      expect(Sentry.capture).toHaveBeenCalledWith(
        'Could not parse an agent-device event log record',
        {
          level: 'warning',
          tags: { phase: 'agent-device-event-collection', reason: 'invalid-timestamp' },
          extras: { deviceRunSessionId: 'session-id', lineNumber: 2 },
        }
      );

      await fs.promises.appendFile(
        eventsFile,
        `${JSON.stringify(createAgentDeviceEvent({ ts: eventAtSessionStart }))}\n${JSON.stringify(
          createAgentDeviceEvent({ ts: startupEventTime })
        )}\n`
      );
      const withBufferedStartup = await startCollection();
      await withBufferedStartup.stopAsync();

      for (const stream of [mockEventLogStream, mockRealtimeLogStream]) {
        expect(stream.write.mock.calls.map(([event]) => event.ts)).toEqual([
          eventAtSessionStart,
          startupEventTime,
        ]);
      }
      expect(withBufferedStartup.getLastEventObservedAt()).toBeInstanceOf(Date);
    } finally {
      await fs.promises.rm(stateDir, { recursive: true, force: true });
    }
  });

  it('preserves unknown kinds and tolerates optional upstream field changes', async () => {
    const stateDir = await fs.promises.mkdtemp(path.join(os.tmpdir(), 'agent-device-events-'));
    const eventsDir = path.join(stateDir, 'sessions', 'default');
    await fs.promises.mkdir(eventsDir, { recursive: true });
    await fs.promises.writeFile(
      path.join(eventsDir, 'events.ndjson'),
      `${JSON.stringify({
        version: 2,
        ts: '2026-07-10T12:00:00.000Z',
        session: 'default',
        kind: 'snapshot.recorded',
        requestId: 123,
        status: 'queued',
        newUpstreamField: true,
      })}\n`
    );
    const collection = await startAgentDeviceEventCollectionAsync({
      ctx: createContext(),
      deviceRunSessionId: 'session-id',
      stateDir,
      logger: createLogger(),
      pollIntervalMs: 10,
    });

    try {
      await waitForAsync(() => expect(mockEventLogStream.write).toHaveBeenCalledTimes(1));
    } finally {
      await collection.stopAsync();
      await fs.promises.rm(stateDir, { recursive: true, force: true });
    }

    expect(mockEventLogStream.write).toHaveBeenCalledWith({
      v: 1,
      eventId: 'agent-device:session-id:default:1',
      ts: '2026-07-10T12:00:00.000Z',
      producer: 'agent-device',
      type: 'snapshot.recorded',
      summary: 'snapshot.recorded',
      data: { session: 'default', sourceVersion: 2, sourceStatus: 'queued' },
    });
    expect(Sentry.capture).not.toHaveBeenCalled();
  });

  it('preserves a multi-byte character split across polls', async () => {
    const stateDir = await fs.promises.mkdtemp(path.join(os.tmpdir(), 'agent-device-events-'));
    const eventsDir = path.join(stateDir, 'sessions', 'unicode-session');
    const eventsFile = path.join(eventsDir, 'events.ndjson');
    await fs.promises.mkdir(eventsDir, { recursive: true });
    const completeEvent = `${JSON.stringify(
      createAgentDeviceEvent({ summary: 'Complete event before split character' })
    )}\n`;
    const splitEvent = `${JSON.stringify(
      createAgentDeviceEvent({ session: 'upstream-session', summary: 'Tapped 🙂 successfully' })
    )}\n`;
    const serializedText = `${completeEvent}${splitEvent}`;
    const emojiCharacterOffset = serializedText.indexOf('🙂');
    expect(emojiCharacterOffset).toBeGreaterThanOrEqual(0);
    const encoder = new TextEncoder();
    const serializedEvent = encoder.encode(serializedText);
    const splitOffset =
      encoder.encode(serializedText.slice(0, emojiCharacterOffset)).byteLength + 2;
    await fs.promises.writeFile(eventsFile, serializedEvent.subarray(0, splitOffset));

    const collection = await startAgentDeviceEventCollectionAsync({
      ctx: createContext(),
      deviceRunSessionId: 'session-id',
      stateDir,
      logger: createLogger(),
      pollIntervalMs: 60_000,
    });

    try {
      await waitForAsync(() => expect(mockEventLogStream.write).toHaveBeenCalledTimes(1));
      await fs.promises.appendFile(eventsFile, serializedEvent.subarray(splitOffset));
    } finally {
      await collection.stopAsync();
      await fs.promises.rm(stateDir, { recursive: true, force: true });
    }

    expect(mockEventLogStream.write).toHaveBeenCalledWith(
      expect.objectContaining({
        eventId: 'agent-device:session-id:unicode-session:2',
        summary: 'Tapped 🙂 successfully',
      })
    );
  });

  it('reassembles a partial line across polls', async () => {
    const stateDir = await fs.promises.mkdtemp(path.join(os.tmpdir(), 'agent-device-events-'));
    const eventsDir = path.join(stateDir, 'sessions', 'partial-line-session');
    const eventsFile = path.join(eventsDir, 'events.ndjson');
    await fs.promises.mkdir(eventsDir, { recursive: true });
    const completeEvent = `${JSON.stringify(
      createAgentDeviceEvent({ summary: 'Complete event before partial line' })
    )}\n`;
    const partialEvent = `${JSON.stringify(
      createAgentDeviceEvent({ summary: 'Completed after two writes' })
    )}\n`;
    const serializedEvent = `${completeEvent}${partialEvent}`;
    const splitOffset = completeEvent.length + Math.floor(partialEvent.length / 2);
    await fs.promises.writeFile(eventsFile, serializedEvent.slice(0, splitOffset));

    const collection = await startAgentDeviceEventCollectionAsync({
      ctx: createContext(),
      deviceRunSessionId: 'session-id',
      stateDir,
      logger: createLogger(),
      pollIntervalMs: 60_000,
    });

    try {
      await waitForAsync(() => expect(mockEventLogStream.write).toHaveBeenCalledTimes(1));
      await fs.promises.appendFile(eventsFile, serializedEvent.slice(splitOffset));
    } finally {
      await collection.stopAsync();
      await fs.promises.rm(stateDir, { recursive: true, force: true });
    }

    expect(mockEventLogStream.write).toHaveBeenCalledWith(
      expect.objectContaining({
        eventId: 'agent-device:session-id:partial-line-session:2',
        summary: 'Completed after two writes',
      })
    );
  });

  it('does not reuse event IDs after the source file is truncated', async () => {
    const stateDir = await fs.promises.mkdtemp(path.join(os.tmpdir(), 'agent-device-events-'));
    const eventsDir = path.join(stateDir, 'sessions', 'rotated-session');
    const eventsFile = path.join(eventsDir, 'events.ndjson');
    await fs.promises.mkdir(eventsDir, { recursive: true });
    await fs.promises.writeFile(
      eventsFile,
      `${JSON.stringify(createAgentDeviceEvent({ summary: 'First event before truncation' }))}\n${JSON.stringify(
        createAgentDeviceEvent({ summary: 'Second event before truncation' })
      )}\n`
    );

    const collection = await startAgentDeviceEventCollectionAsync({
      ctx: createContext(),
      deviceRunSessionId: 'session-id',
      stateDir,
      logger: createLogger(),
      pollIntervalMs: 60_000,
    });

    try {
      await waitForAsync(() => expect(mockEventLogStream.write).toHaveBeenCalledTimes(2));
      await fs.promises.writeFile(
        eventsFile,
        `${JSON.stringify(createAgentDeviceEvent({ summary: 'After truncation' }))}\n`
      );
    } finally {
      await collection.stopAsync();
      await fs.promises.rm(stateDir, { recursive: true, force: true });
    }

    expect(mockEventLogStream.write).toHaveBeenCalledTimes(3);
    expect(mockEventLogStream.write).toHaveBeenNthCalledWith(
      3,
      expect.objectContaining({
        eventId: 'agent-device:session-id:rotated-session:3',
        summary: 'After truncation',
      })
    );
  });

  it('namespaces events by their source session directory', async () => {
    const stateDir = await fs.promises.mkdtemp(path.join(os.tmpdir(), 'agent-device-events-'));
    const firstEventsDir = path.join(stateDir, 'sessions', 'first-directory');
    const secondEventsDir = path.join(stateDir, 'sessions', 'second-directory');
    await Promise.all([
      fs.promises.mkdir(firstEventsDir, { recursive: true }),
      fs.promises.mkdir(secondEventsDir, { recursive: true }),
    ]);
    await Promise.all([
      fs.promises.writeFile(
        path.join(firstEventsDir, 'events.ndjson'),
        `${JSON.stringify(
          createAgentDeviceEvent({ session: 'shared-upstream-session', summary: 'First directory' })
        )}\n`
      ),
      fs.promises.writeFile(
        path.join(secondEventsDir, 'events.ndjson'),
        `${JSON.stringify(
          createAgentDeviceEvent({
            session: 'shared-upstream-session',
            summary: 'Second directory',
          })
        )}\n`
      ),
    ]);

    const collection = await startAgentDeviceEventCollectionAsync({
      ctx: createContext(),
      deviceRunSessionId: 'session-id',
      stateDir,
      logger: createLogger(),
      pollIntervalMs: 60_000,
    });

    try {
      await waitForAsync(() => expect(mockEventLogStream.write).toHaveBeenCalledTimes(2));
    } finally {
      await collection.stopAsync();
      await fs.promises.rm(stateDir, { recursive: true, force: true });
    }

    expect(mockEventLogStream.write.mock.calls.map(([event]) => event.eventId).sort()).toEqual([
      'agent-device:session-id:first-directory:1',
      'agent-device:session-id:second-directory:1',
    ]);
  });

  it('reports an aggregate summary when multiple records cannot be parsed', async () => {
    const stateDir = await fs.promises.mkdtemp(path.join(os.tmpdir(), 'agent-device-events-'));
    const eventsDir = path.join(stateDir, 'sessions', 'default');
    await fs.promises.mkdir(eventsDir, { recursive: true });
    await fs.promises.writeFile(
      path.join(eventsDir, 'events.ndjson'),
      `not-json\n${JSON.stringify({
        version: 1,
        ts: 123,
        session: 'default',
        kind: 'request.started',
      })}\n${JSON.stringify(createAgentDeviceEvent({ ts: 'invalid-timestamp' }))}\n`
    );
    const logger = createLogger();
    const collection = await startAgentDeviceEventCollectionAsync({
      ctx: createContext(),
      deviceRunSessionId: 'session-id',
      stateDir,
      sessionStartedAtMs: Date.parse('2026-07-11T12:00:00.000Z'),
      logger,
      pollIntervalMs: 60_000,
    });

    try {
      await waitForAsync(() => expect(Sentry.capture).toHaveBeenCalledTimes(1));
    } finally {
      await collection.stopAsync();
      await fs.promises.rm(stateDir, { recursive: true, force: true });
    }

    expect(logger.warn).toHaveBeenCalledWith(
      {
        producer: 'agent-device',
        eventParseFailures: { 'invalid-json': 1, 'invalid-event': 1, 'invalid-timestamp': 1 },
        parseFailureCount: 3,
      },
      'Could not parse 3 agent-device event log records.'
    );
    expect(Sentry.capture).toHaveBeenCalledTimes(2);
    expect(Sentry.capture).toHaveBeenNthCalledWith(
      2,
      'Could not parse multiple agent-device event log records',
      {
        level: 'warning',
        tags: { phase: 'agent-device-event-collection' },
        extras: {
          deviceRunSessionId: 'session-id',
          parseFailureCount: 3,
          parseFailureCounts: { 'invalid-json': 1, 'invalid-event': 1, 'invalid-timestamp': 1 },
        },
      }
    );
  });

  it('reports a continuous collection failure only once', async () => {
    const stateDir = await fs.promises.mkdtemp(path.join(os.tmpdir(), 'agent-device-events-'));
    await fs.promises.writeFile(path.join(stateDir, 'sessions'), 'not a directory');
    const collection = await startAgentDeviceEventCollectionAsync({
      ctx: createContext(),
      deviceRunSessionId: 'session-id',
      stateDir,
      logger: createLogger(),
      pollIntervalMs: 10,
    });

    try {
      await waitForAsync(() => expect(Sentry.capture).toHaveBeenCalledTimes(1));
    } finally {
      await collection.stopAsync();
      await fs.promises.rm(stateDir, { recursive: true, force: true });
    }

    expect(Sentry.capture).toHaveBeenCalledTimes(1);
    expect(Sentry.capture).toHaveBeenCalledWith(
      'Could not collect agent-device events',
      expect.any(Error),
      {
        level: 'warning',
        tags: { phase: 'agent-device-event-collection' },
        extras: { deviceRunSessionId: 'session-id' },
      }
    );
  });

  it('handles a polling rejection even when reporting it fails', async () => {
    const stateDir = await fs.promises.mkdtemp(path.join(os.tmpdir(), 'agent-device-events-'));
    await fs.promises.writeFile(path.join(stateDir, 'sessions'), 'not a directory');
    const reportingError = new Error('Sentry unavailable');
    jest
      .mocked(Sentry.capture)
      .mockImplementationOnce(() => {
        throw reportingError;
      })
      .mockImplementationOnce(() => {
        throw reportingError;
      });
    const logger = createLogger();
    const collection = await startAgentDeviceEventCollectionAsync({
      ctx: createContext(),
      deviceRunSessionId: 'session-id',
      stateDir,
      logger,
      pollIntervalMs: 10,
    });

    try {
      await waitForAsync(() =>
        expect(logger.warn).toHaveBeenCalledWith(
          { err: reportingError },
          'Event collection poller for agent-device failed.'
        )
      );
      await expect(collection.stopAsync()).resolves.toBeUndefined();
    } finally {
      await fs.promises.rm(stateDir, { recursive: true, force: true });
    }

    expect(Sentry.capture).toHaveBeenCalledTimes(2);
    expect(Sentry.capture).toHaveBeenNthCalledWith(
      2,
      'Event collection poller for agent-device failed',
      reportingError,
      {
        level: 'warning',
        tags: { phase: 'agent-device-event-collection', operation: 'poll' },
        extras: { deviceRunSessionId: 'session-id' },
      }
    );
    expect(mockEventLogStream.cleanUp).toHaveBeenCalledTimes(1);
  });

  it('does not fail the session when event log setup fails', async () => {
    const ctx = createContext({ realtimeLogs: true });
    jest.mocked(turtleFetch).mockResolvedValueOnce(
      new Response(JSON.stringify({ errors: [{ message: 'WWW unavailable' }] }), {
        status: 503,
        headers: { 'content-type': 'application/json' },
      })
    );
    const logger = createLogger();

    const collection = await startAgentDeviceEventCollectionAsync({
      ctx,
      deviceRunSessionId: 'session-id',
      stateDir: '/does/not/matter',
      logger,
      pollIntervalMs: 10,
    });
    await collection.stopAsync();

    expect(logger.warn).toHaveBeenCalledWith(
      {
        err: expect.objectContaining({
          message:
            'Failed to create device run session event log upload session: ' +
            'POST /v2/device-run-session-worker/event-log-upload-session failed with status 503: ' +
            'WWW unavailable',
          cause: expect.any(WorkerApiError),
        }),
      },
      'Could not persist device run session events to the artifact.'
    );
    expect(Sentry.capture).toHaveBeenCalledWith(
      'Could not persist device run session events',
      expect.objectContaining({
        message:
          'Failed to create device run session event log upload session: ' +
          'POST /v2/device-run-session-worker/event-log-upload-session failed with status 503: ' +
          'WWW unavailable',
        cause: expect.any(WorkerApiError),
      }),
      {
        level: 'warning',
        tags: {
          phase: 'device-run-session-event-collection',
          operation: 'setup',
          producer: 'agent-device',
        },
        extras: { deviceRunSessionId: 'session-id' },
      }
    );
    expect(mockEventLogStream.init).not.toHaveBeenCalled();
    expect(HttpLogStream).not.toHaveBeenCalled();
    // Without collection, activity is invisible: the collection reports fresh
    // activity so an enabled idle timeout never stops the session.
    expect(collection.getLastEventObservedAt()).toBeInstanceOf(Date);
  });

  it('continues persisting the artifact when real-time log setup fails', async () => {
    const stateDir = await fs.promises.mkdtemp(path.join(os.tmpdir(), 'agent-device-events-'));
    const eventsDir = path.join(stateDir, 'sessions', 'default');
    await fs.promises.mkdir(eventsDir, { recursive: true });
    await fs.promises.writeFile(
      path.join(eventsDir, 'events.ndjson'),
      `${JSON.stringify(createAgentDeviceEvent())}\n`
    );
    const error = new Error('EAS Logs unavailable');
    jest.mocked(HttpLogStream).mockImplementationOnce(() => {
      throw error;
    });
    const logger = createLogger();

    const collection = await startAgentDeviceEventCollectionAsync({
      ctx: createContext({ realtimeLogs: true }),
      deviceRunSessionId: 'session-id',
      stateDir,
      logger,
      pollIntervalMs: 10,
    });
    try {
      await waitForAsync(() => expect(mockEventLogStream.write).toHaveBeenCalledTimes(1));
    } finally {
      await collection.stopAsync();
      await fs.promises.rm(stateDir, { recursive: true, force: true });
    }

    expect(logger.warn).toHaveBeenCalledWith(
      { err: error },
      'Could not start publishing device run session events in real time.'
    );
    expect(Sentry.capture).toHaveBeenCalledWith(
      'Could not publish device run session events in real time',
      error,
      {
        level: 'warning',
        tags: {
          phase: 'device-run-session-event-collection',
          operation: 'setup',
          producer: 'agent-device',
        },
        extras: { deviceRunSessionId: 'session-id' },
      }
    );
    expect(mockEventLogStream.cleanUp).toHaveBeenCalledTimes(1);
  });

  it('does not fail the session when real-time log cleanup fails', async () => {
    const error = new Error('EAS Logs unavailable');
    mockRealtimeLogStream.cleanUp.mockRejectedValueOnce(error);
    const logger = createLogger();
    const collection = await startAgentDeviceEventCollectionAsync({
      ctx: createContext({ realtimeLogs: true }),
      deviceRunSessionId: 'session-id',
      stateDir: '/does/not/matter',
      logger,
      pollIntervalMs: 60_000,
    });

    await expect(collection.stopAsync()).resolves.toBeUndefined();

    expect(logger.warn).toHaveBeenCalledWith(
      { err: error },
      'Could not finish publishing device run session events in real time.'
    );
    expect(Sentry.capture).toHaveBeenCalledWith(
      'Could not publish device run session events in real time',
      error,
      {
        level: 'warning',
        tags: {
          phase: 'device-run-session-event-collection',
          operation: 'cleanup',
          producer: 'agent-device',
        },
        extras: { deviceRunSessionId: 'session-id' },
      }
    );
    expect(mockEventLogStream.cleanUp).toHaveBeenCalledTimes(1);
  });
});

describe('agent-device failed request traces', () => {
  let stateDir: string;

  beforeEach(async () => {
    jest.clearAllMocks();
    jest.mocked(turtleFetch).mockImplementation(async () => eventLogUploadSessionResponse());
    stateDir = await fs.promises.mkdtemp(path.join(os.tmpdir(), 'agent-device-traces-'));
  });

  afterEach(async () => {
    jest.restoreAllMocks();
    await fs.promises.rm(stateDir, { recursive: true, force: true });
  });

  async function writeSessionAsync(
    sessionDirectoryName: string,
    events: Record<string, unknown>[],
    traces: Record<string, unknown[]> = {}
  ): Promise<string> {
    const sessionDirectory = path.join(stateDir, 'sessions', sessionDirectoryName);
    await fs.promises.mkdir(path.join(sessionDirectory, 'requests'), { recursive: true });
    await fs.promises.writeFile(
      path.join(sessionDirectory, 'events.ndjson'),
      events.map(event => `${JSON.stringify(event)}\n`).join('')
    );
    for (const [requestId, lines] of Object.entries(traces)) {
      await fs.promises.writeFile(
        path.join(sessionDirectory, 'requests', `${requestId}.ndjson`),
        lines.map(line => `${JSON.stringify(line)}\n`).join('')
      );
    }
    return sessionDirectory;
  }

  /** Collects everything that is on disk now: the first poll at start and the final poll. */
  async function collectOnceAsync(): Promise<void> {
    const collection = await startAgentDeviceEventCollectionAsync({
      ctx: createContext({ realtimeLogs: true }),
      deviceRunSessionId: 'session-id',
      stateDir,
      logger: createLogger(),
      pollIntervalMs: 60_000,
    });
    await collection.stopAsync();
  }

  function writtenEvents(): Record<string, any>[] {
    return mockEventLogStream.write.mock.calls.map(([event]) => JSON.parse(JSON.stringify(event)));
  }

  function commandMetricCalls(distribution: jest.SpyInstance): unknown[][] {
    return distribution.mock.calls.filter(([name]) =>
      String(name).startsWith('eas.device_run_session.command.')
    );
  }

  function traceFileOpens(open: jest.SpyInstance): string[] {
    return open.mock.calls
      .map(([file]) => String(file))
      .filter(file => !file.endsWith('events.ndjson') && !file.endsWith('events.ndjson.1'));
  }

  it('keeps the Slice 1 event shape of a failed request and adds only the typed trace', async () => {
    await writeSessionAsync(
      'shape-session',
      [
        {
          version: 1,
          ts: '2026-07-10T12:00:01.000Z',
          session: 'upstream-session',
          kind: 'request.finished',
          requestId: 'request-7',
          command: 'tap',
          status: 'error',
          summary: 'Tap failed: no element matched',
          details: {
            durationMs: 40,
            code: 'AMBIGUOUS_MATCH',
            errorCode: 'upstream-error-code',
            hint: 'Use a more specific selector',
            trace: { upstream: 'replaced' },
          },
        },
        {
          version: 1,
          ts: '2026-07-10T12:00:02.000Z',
          session: 'upstream-session',
          kind: 'request.finished',
          requestId: 'request-8',
          command: 'tap',
          status: 'error',
          details: { durationMs: 9 },
        },
      ],
      {
        'request-7': [
          { level: 'info', phase: 'request_start', command: 'tap' },
          { level: 'info', phase: 'ios_runner_command_send', durationMs: 150 },
          {
            level: 'error',
            phase: 'ios_runner_command_send',
            durationMs: 50,
            data: { code: 'AMBIGUOUS_MATCH', message: 'Two elements matched' },
          },
          { level: 'error', phase: 'request_failed', data: { code: 'AMBIGUOUS_MATCH' } },
        ],
      }
    );

    await collectOnceAsync();

    expect(writtenEvents()).toEqual([
      {
        v: 1,
        eventId: 'agent-device:session-id:shape-session:1',
        ts: '2026-07-10T12:00:01.000Z',
        producer: 'agent-device',
        type: 'operation.completed',
        operationId: 'request-7',
        outcome: 'failure',
        durationMs: 40,
        summary: 'Tap failed: no element matched',
        data: {
          durationMs: 40,
          code: 'AMBIGUOUS_MATCH',
          errorCode: 'upstream-error-code',
          hint: 'Use a more specific selector',
          session: 'upstream-session',
          sourceVersion: 1,
          sourceStatus: 'error',
          trace: {
            errorCode: 'AMBIGUOUS_MATCH',
            failingPhase: 'ios_runner_command_send',
            phaseDurationsMs: { ios_runner_command_send: 200 },
            retryAttempts: 0,
            hasRetry: false,
            canceledDrain: false,
            runnerRoundTrips: 2,
            traceTruncated: false,
          },
        },
      },
      {
        v: 1,
        eventId: 'agent-device:session-id:shape-session:2',
        ts: '2026-07-10T12:00:02.000Z',
        producer: 'agent-device',
        type: 'operation.completed',
        operationId: 'request-8',
        outcome: 'failure',
        durationMs: 9,
        summary: 'Finished tap',
        data: {
          durationMs: 9,
          session: 'upstream-session',
          sourceVersion: 1,
          sourceStatus: 'error',
          trace: {
            errorCode: 'other',
            failingPhase: 'none',
            phaseDurationsMs: {},
            retryAttempts: 0,
            hasRetry: false,
            canceledDrain: false,
            runnerRoundTrips: 0,
            traceTruncated: false,
          },
        },
      },
    ]);
    expect(mockRealtimeLogStream.write.mock.calls.map(([event]) => event.data.trace)).toEqual(
      writtenEvents().map(event => event.data.trace)
    );
    expect(Sentry.capture).not.toHaveBeenCalled();
  });

  it('keeps envelope and trace text out of Datadog, and trace text out of the event', async () => {
    const distribution = jest.spyOn(Datadog, 'distribution');
    await writeSessionAsync(
      'ENVELOPE_MARKER_DIRECTORY',
      [
        {
          version: 1,
          ts: '2026-07-10T12:00:01.000Z ENVELOPE_MARKER_TS',
          session: 'ENVELOPE_MARKER_SESSION',
          kind: 'request.finished',
          requestId: 'ENVELOPE_MARKER_REQUEST',
          command: 'ENVELOPE_MARKER_COMMAND',
          status: 'error',
          summary: 'ENVELOPE_MARKER_SUMMARY',
          details: {
            durationMs: 33,
            code: 'ENVELOPE_MARKER_CODE',
            message: 'ENVELOPE_MARKER_DETAIL',
          },
        },
      ],
      {
        ENVELOPE_MARKER_REQUEST: [
          {
            ts: '2026-07-10T12:00:00.000Z',
            level: 'info',
            phase: 'request_start',
            session: 'TRACE_MARKER_SESSION',
            requestId: 'TRACE_MARKER_REQUEST',
            command: 'TRACE_MARKER_COMMAND',
            data: {
              session: 'TRACE_MARKER_DATA_SESSION',
              requestId: 'TRACE_MARKER_DATA_REQUEST',
              path: '/Users/TRACE_MARKER_PATH',
            },
          },
          { level: 'info', phase: 'TRACE_MARKER_PHASE', durationMs: 7 },
          { level: 'warn', phase: 'retry', data: { message: 'TRACE_MARKER_RETRY_MESSAGE' } },
          {
            level: 'error',
            phase: 'TRACE_MARKER_FAILING_PHASE',
            durationMs: 3,
            data: {
              code: 'TRACE_MARKER_CODE',
              message: 'TRACE_MARKER_MESSAGE',
              stderr: 'TRACE_MARKER_STDERR',
              deviceId: 'TRACE_MARKER_DEVICE',
            },
          },
          { level: 'error', phase: 'request_failed', data: { error: 'TRACE_MARKER_ERROR' } },
        ],
      }
    );

    await collectOnceAsync();

    expect(JSON.stringify(distribution.mock.calls)).not.toMatch(/MARKER/);
    const tags = {
      producer: 'agent-device',
      platform: 'unknown',
      outcome: 'failure',
      error_code: 'other',
      failing_phase: 'other',
    };
    expect(commandMetricCalls(distribution)).toEqual([
      ['eas.device_run_session.command.observed', 1, tags],
      ['eas.device_run_session.command.duration_ms', 33, tags],
    ]);

    const [event] = writtenEvents();
    for (const stream of [mockEventLogStream, mockRealtimeLogStream]) {
      expect(JSON.stringify(stream.write.mock.calls)).not.toMatch(/TRACE_MARKER/);
    }
    const trace = event.data.trace;
    expect(Object.keys(trace).sort()).toEqual([
      'canceledDrain',
      'errorCode',
      'failingPhase',
      'hasRetry',
      'phaseDurationsMs',
      'retryAttempts',
      'runnerRoundTrips',
      'traceTruncated',
    ]);
    expect([...AGENT_DEVICE_ERROR_CODES, 'other']).toContain(trace.errorCode);
    expect([...AGENT_DEVICE_TRACE_PHASES, 'other', 'none']).toContain(trace.failingPhase);
    for (const key of ['retryAttempts', 'runnerRoundTrips']) {
      expect(Number.isInteger(trace[key]) && trace[key] >= 0).toBe(true);
    }
    for (const key of ['hasRetry', 'canceledDrain', 'traceTruncated']) {
      expect(typeof trace[key]).toBe('boolean');
    }
    for (const [phase, durationMs] of Object.entries(trace.phaseDurationsMs)) {
      expect([...AGENT_DEVICE_TRACE_PHASES, 'other']).toContain(phase);
      expect(Number.isFinite(durationMs) && (durationMs as number) >= 0).toBe(true);
    }
    expect(trace).toEqual({
      errorCode: 'other',
      failingPhase: 'other',
      phaseDurationsMs: { other: 10 },
      retryAttempts: 1,
      hasRetry: true,
      canceledDrain: false,
      runnerRoundTrips: 0,
      traceTruncated: false,
    });
  });

  it('tags command metrics only from the collector trace read, never from an upstream trace', async () => {
    const distribution = jest.spyOn(Datadog, 'distribution');
    const open = jest.spyOn(fs.promises, 'open');
    const traceLines = [
      { level: 'error', phase: 'snapshot_capture', data: { code: 'COMMAND_FAILED' } },
      { level: 'error', phase: 'request_failed', data: { code: 'COMMAND_FAILED' } },
    ];
    await writeSessionAsync(
      'default',
      [
        {
          version: 1,
          ts: '2026-07-10T12:00:01.000Z',
          session: 'default',
          kind: 'operation.completed',
          requestId: 'request-untrusted',
          status: 'error',
          details: {
            durationMs: 12,
            trace: { errorCode: 'UNTRUSTED_MARKER_CODE', failingPhase: 'UNTRUSTED_MARKER_PHASE' },
          },
        },
        {
          version: 1,
          ts: '2026-07-10T12:00:02.000Z',
          session: 'default',
          kind: 'operation.completed',
          requestId: 'request-forged',
          status: 'error',
          details: { durationMs: 12, trace: { errorCode: 'DEVICE_IN_USE', failingPhase: 'retry' } },
        },
        {
          version: 1,
          ts: '2026-07-10T12:00:03.000Z',
          session: 'default',
          kind: 'request.finished',
          requestId: 'request-genuine',
          command: 'snapshot',
          status: 'error',
          details: { durationMs: 12 },
        },
      ],
      {
        'request-untrusted': traceLines,
        'request-forged': traceLines,
        'request-genuine': traceLines,
      }
    );

    await collectOnceAsync();

    const slice1Tags = { producer: 'agent-device', platform: 'unknown', outcome: 'failure' };
    const enrichedTags = {
      ...slice1Tags,
      error_code: 'COMMAND_FAILED',
      failing_phase: 'snapshot_capture',
    };
    expect(commandMetricCalls(distribution)).toEqual([
      ['eas.device_run_session.command.observed', 1, slice1Tags],
      ['eas.device_run_session.command.duration_ms', 12, slice1Tags],
      ['eas.device_run_session.command.observed', 1, slice1Tags],
      ['eas.device_run_session.command.duration_ms', 12, slice1Tags],
      ['eas.device_run_session.command.observed', 1, enrichedTags],
      ['eas.device_run_session.command.duration_ms', 12, enrichedTags],
    ]);
    expect(JSON.stringify(distribution.mock.calls)).not.toMatch(/MARKER/);
    // The upstream trace objects pass through unchanged; only the genuine failure is read.
    expect(writtenEvents().map(event => event.data.trace)).toEqual([
      { errorCode: 'UNTRUSTED_MARKER_CODE', failingPhase: 'UNTRUSTED_MARKER_PHASE' },
      { errorCode: 'DEVICE_IN_USE', failingPhase: 'retry' },
      expect.objectContaining({ errorCode: 'COMMAND_FAILED', failingPhase: 'snapshot_capture' }),
    ]);
    expect(traceFileOpens(open)).toEqual([
      path.join(stateDir, 'sessions', 'default', 'requests', 'request-genuine.ndjson'),
    ]);
  });

  it('passes an upstream trace of a successful request through, reads no trace and adds no tags', async () => {
    const distribution = jest.spyOn(Datadog, 'distribution');
    const open = jest.spyOn(fs.promises, 'open');
    const upstreamTrace = { upstream: 'kept', nested: { steps: [1, 2] } };
    await writeSessionAsync(
      'default',
      [
        {
          version: 1,
          ts: '2026-07-10T12:00:01.000Z',
          session: 'default',
          kind: 'request.finished',
          requestId: 'request-ok',
          command: 'tap',
          status: 'ok',
          details: { durationMs: 5, trace: upstreamTrace },
        },
      ],
      { 'request-ok': [{ level: 'error', phase: 'snapshot_capture' }] }
    );

    await collectOnceAsync();

    expect(writtenEvents()[0].data.trace).toEqual(upstreamTrace);
    expect(traceFileOpens(open)).toEqual([]);
    const tags = { producer: 'agent-device', platform: 'unknown', outcome: 'success' };
    expect(commandMetricCalls(distribution)).toEqual([
      ['eas.device_run_session.command.observed', 1, tags],
      ['eas.device_run_session.command.duration_ms', 5, tags],
    ]);
  });

  it('gives none for a missing trace or an unsafe request ID, reads nothing outside requests and reports nothing', async () => {
    const distribution = jest.spyOn(Datadog, 'distribution');
    const open = jest.spyOn(fs.promises, 'open');
    const failedRequest = (requestId: string): Record<string, unknown> => ({
      version: 1,
      ts: '2026-07-10T12:00:01.000Z',
      session: 'default',
      kind: 'request.finished',
      requestId,
      command: 'tap',
      status: 'error',
      details: { durationMs: 4, code: 'DEVICE_NOT_FOUND' },
    });
    const sessionDirectory = await writeSessionAsync('default', [
      failedRequest('missing-request'),
      failedRequest('../escape'),
      failedRequest('nested/escape'),
    ]);
    // Files that a traversal would reach. Reading them would give a failing phase.
    const escapeTrace = `${JSON.stringify({ level: 'error', phase: 'snapshot_capture' })}\n`;
    await fs.promises.writeFile(path.join(sessionDirectory, 'escape.ndjson'), escapeTrace);
    await fs.promises.mkdir(path.join(sessionDirectory, 'requests', 'nested'));
    await fs.promises.writeFile(
      path.join(sessionDirectory, 'requests', 'nested', 'escape.ndjson'),
      escapeTrace
    );

    await collectOnceAsync();

    expect(writtenEvents().map(event => event.data.trace)).toEqual(
      Array(3).fill({
        errorCode: 'DEVICE_NOT_FOUND',
        failingPhase: 'none',
        phaseDurationsMs: {},
        retryAttempts: 0,
        hasRetry: false,
        canceledDrain: false,
        runnerRoundTrips: 0,
        traceTruncated: false,
      })
    );
    expect(traceFileOpens(open)).toEqual([
      path.join(sessionDirectory, 'requests', 'missing-request.ndjson'),
    ]);
    expect(
      commandMetricCalls(distribution).filter(([name]) => String(name).endsWith('.observed'))
    ).toEqual(
      Array(3).fill([
        'eas.device_run_session.command.observed',
        1,
        {
          producer: 'agent-device',
          platform: 'unknown',
          outcome: 'failure',
          error_code: 'DEVICE_NOT_FOUND',
          failing_phase: 'none',
        },
      ])
    );
    expect(Sentry.capture).not.toHaveBeenCalled();
  });
});

describe('agent-device event log rotation', () => {
  let stateDir: string;
  let eventsFile: string;
  let logger: bunyan;

  beforeEach(async () => {
    jest.clearAllMocks();
    jest.mocked(turtleFetch).mockImplementation(async () => eventLogUploadSessionResponse());
    stateDir = await fs.promises.mkdtemp(path.join(os.tmpdir(), 'agent-device-rotation-'));
    const eventsDir = path.join(stateDir, 'sessions', 'rotating');
    await fs.promises.mkdir(eventsDir, { recursive: true });
    eventsFile = path.join(eventsDir, 'events.ndjson');
    logger = createLogger();
  });

  afterEach(async () => {
    await fs.promises.rm(stateDir, { recursive: true, force: true });
  });

  function line(summary: string): string {
    return `${JSON.stringify(createAgentDeviceEvent({ summary }))}\n`;
  }

  async function startAsync(pollIntervalMs: number): Promise<DeviceRunSessionEventCollection> {
    return await startAgentDeviceEventCollectionAsync({
      ctx: createContext(),
      deviceRunSessionId: 'session-id',
      stateDir,
      logger,
      pollIntervalMs,
    });
  }

  function expectCollected(summaries: string[]): void {
    expect(mockEventLogStream.write.mock.calls.map(([event]) => event.summary)).toEqual(summaries);
    expect(mockEventLogStream.write.mock.calls.map(([event]) => event.eventId)).toEqual(
      summaries.map((_, index) => `agent-device:session-id:rotating:${index + 1}`)
    );
    expect(Sentry.capture).not.toHaveBeenCalled();
    expect(logger.warn).not.toHaveBeenCalled();
  }

  it('collects the unread tail of the rotated file when the new file is smaller', async () => {
    await fs.promises.writeFile(eventsFile, `${line('line-1')}${line('line-2')}`);
    const collection = await startAsync(60_000);
    await waitForAsync(() => expect(mockEventLogStream.write).toHaveBeenCalledTimes(2));

    await fs.promises.appendFile(eventsFile, `${line('line-3')}${line('line-4')}`);
    await fs.promises.rename(eventsFile, `${eventsFile}.1`);
    await fs.promises.appendFile(eventsFile, line('line-5'));
    await collection.stopAsync();

    expectCollected(['line-1', 'line-2', 'line-3', 'line-4', 'line-5']);
  });

  it('detects a rotation when the new file is larger than the old offset', async () => {
    await fs.promises.writeFile(eventsFile, line('line-1'));
    const collection = await startAsync(60_000);
    await waitForAsync(() => expect(mockEventLogStream.write).toHaveBeenCalledTimes(1));

    await fs.promises.appendFile(eventsFile, `${line('line-2')}${line('line-3')}`);
    await fs.promises.rename(eventsFile, `${eventsFile}.1`);
    const long = (name: string): string => `${name} ${'x'.repeat(200)}`;
    await fs.promises.writeFile(
      eventsFile,
      `${line(long('line-4'))}${line(long('line-5'))}${line(long('line-6'))}`
    );
    expect((await fs.promises.stat(eventsFile)).size).toBeGreaterThan(
      Buffer.byteLength(line('line-1'))
    );
    await collection.stopAsync();

    expectCollected(['line-1', 'line-2', 'line-3', long('line-4'), long('line-5'), long('line-6')]);
  });

  it('collects the rotated tail when the final poll lands before the new file exists', async () => {
    await fs.promises.writeFile(eventsFile, line('line-1'));
    const collection = await startAsync(60_000);
    await waitForAsync(() => expect(mockEventLogStream.write).toHaveBeenCalledTimes(1));

    await fs.promises.appendFile(eventsFile, line('line-2'));
    await fs.promises.rename(eventsFile, `${eventsFile}.1`);
    await collection.stopAsync();

    expectCollected(['line-1', 'line-2']);
  });

  it('reads the rotated tail once across a missing file, then the new file', async () => {
    await fs.promises.writeFile(eventsFile, line('line-1'));
    const collection = await startAsync(10);
    try {
      await waitForAsync(() => expect(mockEventLogStream.write).toHaveBeenCalledTimes(1));
      await fs.promises.appendFile(eventsFile, line('line-2'));
      await fs.promises.rename(eventsFile, `${eventsFile}.1`);
      await waitForAsync(() => expect(mockEventLogStream.write).toHaveBeenCalledTimes(2));
      // Several polls run while the file is missing.
      await new Promise(resolve => setTimeout(resolve, 50));
      await fs.promises.writeFile(eventsFile, line('line-3'));
      await waitForAsync(() => expect(mockEventLogStream.write).toHaveBeenCalledTimes(3));
    } finally {
      await collection.stopAsync();
    }

    expectCollected(['line-1', 'line-2', 'line-3']);
  });

  it('reads a file truncated in place from the start and ignores the rotated file', async () => {
    await fs.promises.writeFile(`${eventsFile}.1`, line('unrelated'));
    await fs.promises.writeFile(eventsFile, `${line('line-1')}${line('line-2')}`);
    const collection = await startAsync(60_000);
    await waitForAsync(() => expect(mockEventLogStream.write).toHaveBeenCalledTimes(2));

    const { ino } = await fs.promises.stat(eventsFile);
    await fs.promises.writeFile(eventsFile, line('line-3'));
    expect((await fs.promises.stat(eventsFile)).ino).toBe(ino);
    await collection.stopAsync();

    expectCollected(['line-1', 'line-2', 'line-3']);
  });
});

function createContext({
  realtimeLogs = false,
}: { realtimeLogs?: boolean } = {}): CustomBuildContext {
  return {
    env: {
      EAS_DEVICE_RUN_SESSION_TOKEN: DEVICE_RUN_SESSION_TOKEN,
      ...(realtimeLogs ? { EXPO_STAGING: '1', EAS_BUILD_ID: 'job-run-id' } : {}),
    },
    expoApiV2BaseUrl: 'https://api.expo.test/v2/',
    job: {
      secrets: realtimeLogs ? { robotAccessToken: 'robot-access-token' } : {},
    },
  } as unknown as CustomBuildContext;
}

function eventLogUploadSessionResponse(): InstanceType<typeof Response> {
  return new Response(
    JSON.stringify({
      data: {
        uploadSession: {
          url: 'https://uploads.expo.test/events',
          headers: {
            'content-disposition': 'attachment; filename="events.ndjson"',
            'x-goog-content-length-range': '0,104857600',
          },
        },
      },
    }),
    { headers: { 'content-type': 'application/json' } }
  );
}

function createLogger(): bunyan {
  return { info: jest.fn(), warn: jest.fn() } as unknown as bunyan;
}

function createAgentDeviceEvent(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    version: 1,
    ts: '2026-07-10T12:00:00.000Z',
    session: 'default',
    kind: 'request.started',
    summary: 'Started activity',
    ...overrides,
  };
}

async function waitForAsync(assertion: () => void): Promise<void> {
  const deadline = Date.now() + 2_000;
  for (;;) {
    try {
      assertion();
      return;
    } catch (err) {
      if (Date.now() >= deadline) {
        throw err;
      }
      await new Promise(resolve => setTimeout(resolve, 10));
    }
  }
}
