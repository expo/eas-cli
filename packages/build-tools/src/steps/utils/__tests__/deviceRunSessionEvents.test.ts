import { type bunyan } from '@expo/logger';
import * as ngrok from '@ngrok/ngrok';
import { BuildRuntimePlatform } from '@expo/steps';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { type Readable } from 'node:stream';

import { type CustomBuildContext } from '../../../customBuildContext';
import { Datadog } from '../../../datadog';
import { uploadWithSignedUrl } from '../../../storage/uploadWithSignedUrl';
import { turtleFetch } from '../../../utils/turtleFetch';
import {
  DEVICE_RUN_SESSION_HEALTH_EVENT_TYPES,
  type DeviceRunSessionHealthEventType,
} from '../commandMetrics';
import {
  type DeviceRunSessionEvent,
  type DeviceRunSessionEventCollection,
  type DeviceRunSessionEventSource,
  type DeviceRunSessionHealthEventInput,
  HEALTH_EVENT_PRODUCER,
  createDeviceRunSessionHealthEventChannel,
  startDeviceRunSessionEventCollectionAsync,
} from '../deviceRunSessionEvents';
import {
  type TunnelActivityRecorder,
  createTunnelActivityRecorder,
  ngrokTunnelTestHooks,
  startNgrokTunnelAsync,
} from '../ngrokTunnel';
import { waitForDeviceRunSessionStoppedAsync } from '../remoteDeviceRunSession';

const mockRealtimeWrites: Record<string, unknown>[] = [];
jest.mock('../../../logging/HttpLogStream', () => ({
  __esModule: true,
  default: jest.fn(() => ({
    write: (record: Record<string, unknown>) => mockRealtimeWrites.push(record),
    cleanUp: async () => undefined,
  })),
}));
jest.mock('../../../storage/uploadWithSignedUrl');
jest.mock('@ngrok/ngrok');
// graceful-fs cannot create read streams under Jest. The artifact upload reads its file with one,
// so it uses the in-memory file system's read stream, like every other file access in these tests.
jest.mock('fs-extra', () => {
  const { fs: memfs } = jest.requireActual('memfs');
  return { ...jest.requireActual('fs-extra'), createReadStream: memfs.createReadStream };
});
jest.mock('../../../sentry');
jest.mock('../../../utils/turtleFetch');
// The device run session status poll waits 5 s between polls. The fake clock moves by the same
// amount instead, so idle time accumulates deterministically. Every other wait is real.
jest.mock('node:timers/promises', () => {
  const actual = jest.requireActual('node:timers/promises');
  return {
    ...actual,
    setTimeout: jest.fn(async (delayMs: number, value: unknown, options?: object) => {
      if (delayMs === 5_000) {
        jest.setSystemTime(Date.now() + delayMs);
        return value;
      }
      return await actual.setTimeout(delayMs, value, options);
    }),
  };
});

const WORKER_URL = 'https://api.expo.test/v2/device-run-session-worker/';
const SESSION_ID = 'session-id';
const START_TIME = new Date('2026-12-01T12:00:00.000Z');

/** Fakes only `Date`. Timers stay real, so the collection's polls and uploads run as usual. */
function useFakeDate(): void {
  jest.useFakeTimers({
    doNotFake: [
      'hrtime',
      'nextTick',
      'performance',
      'queueMicrotask',
      'requestAnimationFrame',
      'cancelAnimationFrame',
      'requestIdleCallback',
      'cancelIdleCallback',
      'setImmediate',
      'clearImmediate',
      'setInterval',
      'clearInterval',
      'setTimeout',
      'clearTimeout',
    ],
    now: START_TIME,
  });
}

/** Every artifact upload, read back as the list of events it holds. */
let artifactUploads: DeviceRunSessionEvent[][] = [];

describe(startDeviceRunSessionEventCollectionAsync, () => {
  let eventDirectory: string;
  let eventFile: string;

  beforeEach(async () => {
    jest.clearAllMocks();
    mockRealtimeWrites.length = 0;
    artifactUploads = [];
    jest.mocked(uploadWithSignedUrl).mockImplementation(async ({ srcGeneratorAsync }) => {
      const text = await readStreamAsync(await srcGeneratorAsync());
      artifactUploads.push(
        text
          .split('\n')
          .filter(Boolean)
          .map(line => JSON.parse(line))
      );
      return {} as never;
    });
    mockWorkerApi();
    eventDirectory = await fs.promises.mkdtemp(path.join(os.tmpdir(), 'session-events-test-'));
    eventFile = path.join(eventDirectory, 'events.ndjson');
    await fs.promises.writeFile(eventFile, '');
  });

  afterEach(async () => {
    jest.useRealTimers();
    jest.restoreAllMocks();
    await fs.promises.rm(eventDirectory, { recursive: true, force: true });
  });

  async function startCollectionAsync(): Promise<DeviceRunSessionEventCollection> {
    return await startDeviceRunSessionEventCollectionAsync({
      ctx: createContext(),
      deviceRunSessionId: SESSION_ID,
      source: createTestSource(eventFile),
      logger: createLogger(),
      pollIntervalMs: 10,
    });
  }

  it('keeps interleaved command and health events through the final artifact upload, once each in the live stream', async () => {
    const collection = await startCollectionAsync();

    await appendCommandAsync(eventFile, { outcome: 'success', durationMs: 25 });
    await waitForAsync(() => expect(collection.getLastEventObservedAt()).toBeDefined());
    collection.writeHealthEvent({
      type: 'tool.exited',
      summary: 'The tool exited.',
      outcome: 'failure',
      data: { exitCode: 1 },
    });
    await appendCommandAsync(eventFile, { outcome: 'failure', durationMs: 40 });
    collection.writeHealthEvent({
      type: 'tunnel.connection_errors',
      summary: 'Connections to the tool failed.',
      count: 3,
    });
    await collection.stopAsync();

    const finalArtifact = artifactUploads.at(-1) ?? [];
    expect(finalArtifact.map(event => event.eventId).sort()).toEqual(
      [
        'test:session-id:events:1',
        'test:session-id:events:2',
        expect.stringMatching(/^eas:session-id:[0-9a-f]+:1$/),
        expect.stringMatching(/^eas:session-id:[0-9a-f]+:2$/),
      ].sort()
    );
    expect(new Set(finalArtifact.map(event => event.eventId)).size).toBe(4);
    expect(finalArtifact.filter(event => event.producer === HEALTH_EVENT_PRODUCER)).toEqual([
      expect.objectContaining({
        v: 1,
        type: 'tool.exited',
        outcome: 'failure',
        summary: 'The tool exited.',
        data: { exitCode: 1 },
      }),
      expect.objectContaining({
        v: 1,
        type: 'tunnel.connection_errors',
        summary: 'Connections to the tool failed.',
        data: { count: 3 },
      }),
    ]);

    const liveIds = mockRealtimeWrites.map(record => record.logId);
    expect(liveIds).toHaveLength(4);
    expect(new Set(liveIds)).toEqual(new Set(finalArtifact.map(event => event.eventId)));
  });

  it('drops health events after the writer closes', async () => {
    const collection = await startCollectionAsync();
    await collection.stopAsync();

    collection.writeHealthEvent({ type: 'tool.exited', summary: 'The tool exited.' });

    expect(artifactUploads.at(-1)).toEqual([]);
    expect(mockRealtimeWrites).toEqual([]);
  });

  it('keeps the fresh-clock fallback and ignores health events when collection is disabled', async () => {
    jest.mocked(turtleFetch).mockRejectedValue(new Error('unavailable'));
    const distribution = jest.spyOn(Datadog, 'distribution');

    const collection = await startCollectionAsync();
    collection.writeHealthEvent({ type: 'tool.exited', summary: 'The tool exited.' });
    await collection.stopAsync();

    // Each read returns the current time, so idle time never accumulates.
    useFakeDate();
    expect(collection.getLastEventObservedAt()).toEqual(START_TIME);
    jest.setSystemTime(START_TIME.getTime() + 10 * 60_000);
    expect(collection.getLastEventObservedAt()).toEqual(
      new Date(START_TIME.getTime() + 10 * 60_000)
    );
    expect(mockRealtimeWrites).toEqual([]);
    expect(distribution).toHaveBeenCalledWith(
      'eas.device_run_session.event_collection.started',
      1,
      {
        producer: 'agent-device',
        platform: 'ios',
        status: 'unavailable',
      }
    );
    expect(distribution).not.toHaveBeenCalledWith(
      'eas.device_run_session.health_event.count',
      expect.anything(),
      expect.anything()
    );
  });

  it('reports command metrics only for accepted operation.completed records with valid durations', async () => {
    const distribution = jest.spyOn(Datadog, 'distribution');
    const collection = await startCollectionAsync();

    await appendCommandAsync(eventFile, { outcome: 'success', durationMs: 25 });
    await appendCommandAsync(eventFile, { outcome: 'failure', durationMs: -1 });
    await appendCommandAsync(eventFile, { durationMs: Number.MAX_VALUE * 10 });
    await appendCommandAsync(eventFile, { type: 'operation.started', durationMs: 5 });
    await waitForAsync(() => expect(mockRealtimeWrites).toHaveLength(4));
    collection.writeHealthEvent({ type: 'tunnel.connection_errors', summary: 'x', count: 10 });
    await collection.stopAsync();

    const calls = distribution.mock.calls;
    expect(calls).toContainEqual([
      'eas.device_run_session.event_collection.started',
      1,
      { producer: 'agent-device', platform: 'ios', status: 'available' },
    ]);
    expect(calls.filter(([name]) => name === 'eas.device_run_session.command.observed')).toEqual([
      [
        'eas.device_run_session.command.observed',
        1,
        { producer: 'agent-device', platform: 'ios', outcome: 'success' },
      ],
      [
        'eas.device_run_session.command.observed',
        1,
        { producer: 'agent-device', platform: 'ios', outcome: 'failure' },
      ],
      [
        'eas.device_run_session.command.observed',
        1,
        { producer: 'agent-device', platform: 'ios', outcome: 'unknown' },
      ],
    ]);
    // Only the finite, non-negative duration is reported.
    expect(calls.filter(([name]) => name === 'eas.device_run_session.command.duration_ms')).toEqual(
      [
        [
          'eas.device_run_session.command.duration_ms',
          25,
          { producer: 'agent-device', platform: 'ios', outcome: 'success' },
        ],
      ]
    );
    expect(calls).toContainEqual([
      'eas.device_run_session.health_event.count',
      10,
      { type: 'tunnel.connection_errors', platform: 'ios' },
    ]);
  });

  it('writes a health event with an unregistered type but never sends that type as a tag', async () => {
    const distribution = jest.spyOn(Datadog, 'distribution');
    const collection = await startCollectionAsync();

    // Only an unchecked cast can pass an unregistered type.
    const unregisteredType = 'unregistered.type' as DeviceRunSessionHealthEventType;
    collection.writeHealthEvent({ type: unregisteredType, summary: 'Unregistered.' });
    collection.writeHealthEvent({ type: 'tool.absent', summary: 'The tool is absent.' });
    await collection.stopAsync();

    expect((artifactUploads.at(-1) ?? []).map(event => event.type)).toEqual([
      'unregistered.type',
      'tool.absent',
    ]);
    expect(mockRealtimeWrites.map(record => record.type)).toEqual([
      'unregistered.type',
      'tool.absent',
    ]);
    const healthEventCalls = distribution.mock.calls.filter(
      ([name]) => name === 'eas.device_run_session.health_event.count'
    );
    expect(healthEventCalls).toEqual([
      ['eas.device_run_session.health_event.count', 1, { type: 'tool.absent', platform: 'ios' }],
    ]);
    expect(
      distribution.mock.calls.some(([, , tags]) =>
        Object.values(tags ?? {}).includes('unregistered.type')
      )
    ).toBe(false);
  });

  it('accepts only registered health event types at compile time', () => {
    const registered: DeviceRunSessionHealthEventInput[] =
      DEVICE_RUN_SESSION_HEALTH_EVENT_TYPES.map(type => ({ type, summary: 'A registered type.' }));
    const unregistered: DeviceRunSessionHealthEventInput = {
      // @ts-expect-error A type that is not in DEVICE_RUN_SESSION_HEALTH_EVENT_TYPES does not compile.
      type: 'unregistered.type',
      summary: 'An unregistered type.',
    };

    expect(registered.map(({ type }) => type)).toEqual([
      'tool.exited',
      'tool.absent',
      'tunnel.local_unhealthy',
      'tunnel.local_recovered',
      'tunnel.reopened',
      'tunnel.connection_errors',
      'health_events.dropped',
      'agent_device.daemon_fatal',
      'agent_device.rpc_flow_failed',
      'agent_device.metadata_lost',
      'agent_device.png_worker_unavailable',
      'agent_device.shutdown_issue',
      'agent_device.shutdown_orphaned_claims',
      'agent_device.shutdown_unattributable_claims',
      'agent_device.shutdown_pending_releases',
    ]);
    expect(unregistered.type).toBe('unregistered.type');
  });

  it('writes the final aggregate of the recorder that the real tunnel startup creates, before its periodic flush', async () => {
    const close = jest.fn().mockResolvedValue(undefined);
    jest
      .mocked(ngrok.forward)
      .mockResolvedValue({ url: () => 'https://tool-fixed.example.test', close } as never);
    const healthEvents = createDeviceRunSessionHealthEventChannel();
    const recorders: TunnelActivityRecorder[] = [];
    ngrokTunnelTestHooks.onActivityRecorderCreated = recorder => recorders.push(recorder);
    let tunnel: Awaited<ReturnType<typeof startNgrokTunnelAsync>>;
    try {
      // The production wiring of a tool session: the tunnel gets the channel; the collector
      // attaches later.
      tunnel = await startNgrokTunnelAsync({
        port: 4321,
        subdomainPrefix: 'tool',
        subdomainId: 'fixed',
        baseDomain: 'example.test',
        authtoken: 'token',
        logger: createLogger(),
        activitySink: healthEvents,
      });
    } finally {
      delete ngrokTunnelTestHooks.onActivityRecorderCreated;
    }
    expect(ngrok.forward).toHaveBeenCalledTimes(1);
    expect(recorders).toHaveLength(1);
    const collection = await startCollectionAsync();
    healthEvents.attach(collection);

    recorders[0].increment('upstream:refused', {
      type: 'tunnel.connection_errors',
      summary: 'Connections to the tool failed.',
      data: { side: 'upstream', family: 'refused' },
    });
    // The increment stays in memory until a flush.
    expect(mockRealtimeWrites).toEqual([]);
    // The session stops observing before the collector closes, long before the 30 s flush.
    healthEvents.stopObserving();
    await collection.stopAsync();
    await tunnel.stopAsync();

    const finalArtifact = artifactUploads.at(-1) ?? [];
    expect(finalArtifact).toEqual([
      expect.objectContaining({
        producer: HEALTH_EVENT_PRODUCER,
        type: 'tunnel.connection_errors',
        summary: 'Connections to the tool failed.',
        data: { side: 'upstream', family: 'refused', count: 1 },
      }),
    ]);
    expect(mockRealtimeWrites).toEqual([
      expect.objectContaining({
        type: 'tunnel.connection_errors',
        logId: finalArtifact[0].eventId,
        data: { side: 'upstream', family: 'refused', count: 1 },
      }),
    ]);
    expect(close).toHaveBeenCalledTimes(1);
  });

  it('writes a tunnel aggregate through the health event channel, and a stop before the periodic flush keeps it', async () => {
    const healthEvents = createDeviceRunSessionHealthEventChannel();
    // The production wiring: the tunnel gets the channel; the collector attaches later.
    const recorder = createTunnelActivityRecorder({
      sink: healthEvents,
      logger: createLogger(),
      flushIntervalMs: 60_000,
    });
    healthEvents.onStopObserving(recorder.stopObserving);
    recorder.record({ type: 'tunnel.local_unhealthy', summary: 'The tool stopped responding.' });
    recorder.increment('client:reset', {
      type: 'tunnel.connection_errors',
      summary: 'Connections to the tool failed.',
      data: { side: 'client', family: 'reset' },
    });
    const collection = await startCollectionAsync();
    healthEvents.attach(collection);
    recorder.increment('client:reset', {
      type: 'tunnel.connection_errors',
      summary: 'Connections to the tool failed.',
      data: { side: 'client', family: 'reset' },
    });

    // The session stops observing before the collector closes, long before the periodic flush.
    healthEvents.stopObserving();
    await collection.stopAsync();
    recorder.record({ type: 'tunnel.reopened', summary: 'late' });

    expect((artifactUploads.at(-1) ?? []).map(({ type, data }) => ({ type, data }))).toEqual([
      { type: 'tunnel.local_unhealthy', data: undefined },
      { type: 'tunnel.connection_errors', data: { side: 'client', family: 'reset', count: 2 } },
    ]);
  });

  describe('idle clock', () => {
    beforeEach(() => {
      useFakeDate();
    });

    async function waitForIdleStopAsync(
      collection: DeviceRunSessionEventCollection,
      onStatusPoll: (elapsedMs: number) => Promise<void>
    ): Promise<{ statusPolls: number; stopReasons: unknown[] }> {
      const startedAt = Date.now();
      let statusPolls = 0;
      const stopReasons: unknown[] = [];
      jest.mocked(turtleFetch).mockImplementation(async (url, _method, options) => {
        if (url === `${WORKER_URL}stop`) {
          stopReasons.push((options as { json?: unknown }).json);
          return workerApiResponse({ id: SESSION_ID, status: 'stopped' });
        }
        statusPolls += 1;
        await onStatusPoll(Date.now() - startedAt);
        // A session nobody stops ends after 30 polls.
        return workerApiResponse({
          id: SESSION_ID,
          status: statusPolls > 30 ? 'stopped' : 'in-progress',
        });
      });
      await waitForDeviceRunSessionStoppedAsync({
        ctx: createContext(),
        deviceRunSessionId: SESSION_ID,
        logger: createLogger(),
        idleTimeout: {
          maxIdleTimeMinutes: 1,
          getLastEventObservedAt: collection.getLastEventObservedAt,
        },
      });
      return { statusPolls, stopReasons };
    }

    it('does not extend the session for a health event just before expiry', async () => {
      const collection = await startCollectionAsync();

      const result = await waitForIdleStopAsync(collection, async elapsedMs => {
        if (elapsedMs === 55_000) {
          collection.writeHealthEvent({ type: 'tool.exited', summary: 'The tool exited.' });
        }
      });
      await collection.stopAsync();

      // Idle from the start: the stop comes at 60 s, after 12 status polls.
      expect(result).toEqual({ statusPolls: 12, stopReasons: [{ reason: 'idle_timeout' }] });
      expect(collection.getLastEventObservedAt()).toBeUndefined();
      expect((artifactUploads.at(-1) ?? []).map(event => event.type)).toEqual(['tool.exited']);
    });

    it('extends the session for a tool event just before expiry', async () => {
      const collection = await startCollectionAsync();

      const result = await waitForIdleStopAsync(collection, async elapsedMs => {
        if (elapsedMs === 55_000) {
          await appendCommandAsync(eventFile, { outcome: 'success', durationMs: 1 });
          await waitForAsync(() => expect(collection.getLastEventObservedAt()).toBeDefined());
        }
      });
      await collection.stopAsync();

      // Idle from 55 s: the stop comes at 115 s, after 23 status polls.
      expect(result).toEqual({ statusPolls: 23, stopReasons: [{ reason: 'idle_timeout' }] });
    });
  });
});

describe(createDeviceRunSessionHealthEventChannel, () => {
  it('keeps records until a collection attaches, then forwards in order', () => {
    const channel = createDeviceRunSessionHealthEventChannel();
    const target = { writeHealthEvent: jest.fn() };

    channel.writeHealthEvent({ type: 'tunnel.local_unhealthy', summary: 'A' });
    channel.attach(target);
    channel.writeHealthEvent({ type: 'tunnel.local_recovered', summary: 'B' });

    expect(target.writeHealthEvent.mock.calls.map(([event]) => event.type)).toEqual([
      'tunnel.local_unhealthy',
      'tunnel.local_recovered',
    ]);
    // A kept record keeps the time it happened.
    expect(target.writeHealthEvent.mock.calls[0][0].observedAt).toBeInstanceOf(Date);
  });

  it('counts records over the limit before attach', () => {
    const channel = createDeviceRunSessionHealthEventChannel();
    const target = { writeHealthEvent: jest.fn() };

    for (let i = 0; i < 105; i += 1) {
      channel.writeHealthEvent({ type: 'tunnel.reopened', summary: 'A' });
    }
    channel.attach(target);

    expect(target.writeHealthEvent).toHaveBeenCalledTimes(101);
    expect(target.writeHealthEvent).toHaveBeenLastCalledWith(
      expect.objectContaining({ type: 'health_events.dropped', count: 5 })
    );
  });

  it('runs final flushes once at stopObserving, then drops records', () => {
    const channel = createDeviceRunSessionHealthEventChannel();
    const target = { writeHealthEvent: jest.fn() };
    channel.attach(target);
    channel.onStopObserving(() =>
      channel.writeHealthEvent({ type: 'tunnel.connection_errors', summary: 'F' })
    );

    channel.stopObserving();
    channel.stopObserving();
    channel.writeHealthEvent({ type: 'tool.exited', summary: 'L' });

    expect(target.writeHealthEvent.mock.calls.map(([event]) => event.type)).toEqual([
      'tunnel.connection_errors',
    ]);
  });
});

function createTestSource(eventFile: string): DeviceRunSessionEventSource {
  return {
    producer: 'agent-device',
    findEventFilesAsync: async () => [eventFile],
    sourceKeyForFile: file => path.basename(file, path.extname(file)),
    parseLine: ({ line, sourceKey, sequenceNumber, deviceRunSessionId }) => {
      if (!line.trim()) {
        return {};
      }
      const record = JSON.parse(line) as {
        type: string;
        outcome?: 'success' | 'failure';
        durationMs?: number;
      };
      return {
        event: {
          v: 1,
          eventId: `test:${deviceRunSessionId}:${sourceKey}:${sequenceNumber}`,
          ts: new Date().toISOString(),
          producer: 'agent-device',
          type: record.type,
          ...(record.outcome ? { outcome: record.outcome } : {}),
          ...(record.durationMs !== undefined ? { durationMs: record.durationMs } : {}),
          summary: 'A command',
        },
      };
    },
  };
}

async function appendCommandAsync(
  eventFile: string,
  {
    type = 'operation.completed',
    outcome,
    durationMs,
  }: { type?: string; outcome?: 'success' | 'failure'; durationMs?: number }
): Promise<void> {
  // JSON has no infinity; a huge number parses back as Infinity.
  const duration =
    durationMs !== undefined && !Number.isFinite(durationMs) ? '1e999' : String(durationMs);
  const fields = [
    `"type":${JSON.stringify(type)}`,
    ...(outcome ? [`"outcome":${JSON.stringify(outcome)}`] : []),
    ...(durationMs !== undefined ? [`"durationMs":${duration}`] : []),
  ];
  await fs.promises.appendFile(eventFile, `{${fields.join(',')}}\n`);
}

function mockWorkerApi(): void {
  jest.mocked(turtleFetch).mockImplementation(async url => {
    if (url === `${WORKER_URL}event-log-upload-session`) {
      return workerApiResponse({
        uploadSession: { url: 'https://uploads.expo.test/events', headers: {} },
      });
    }
    throw new Error(`Unexpected request to ${String(url)}`);
  });
}

function workerApiResponse(data: unknown): Awaited<ReturnType<typeof turtleFetch>> {
  return {
    ok: true,
    status: 200,
    json: async () => ({ data }),
  } as unknown as Awaited<ReturnType<typeof turtleFetch>>;
}

function createContext(): CustomBuildContext {
  return {
    env: {
      EAS_DEVICE_RUN_SESSION_TOKEN: 'device-run-session-token',
      EXPO_STAGING: '1',
      EAS_BUILD_ID: 'job-run-id',
    },
    expoApiV2BaseUrl: 'https://api.expo.test/v2/',
    job: { secrets: { robotAccessToken: 'robot-access-token' } },
    runtimePlatform: BuildRuntimePlatform.DARWIN,
  } as unknown as CustomBuildContext;
}

function createLogger(): bunyan {
  return { info: jest.fn(), warn: jest.fn(), error: jest.fn() } as unknown as bunyan;
}

async function readStreamAsync(stream: Readable): Promise<string> {
  const chunks: Buffer[] = [];
  for await (const chunk of stream) {
    chunks.push(Buffer.from(chunk));
  }
  return Buffer.concat(chunks).toString('utf8');
}

async function waitForAsync(assertion: () => void): Promise<void> {
  for (let attempt = 0; ; attempt += 1) {
    try {
      assertion();
      return;
    } catch (err) {
      if (attempt >= 200) {
        throw err;
      }
      await new Promise(resolve => setTimeout(resolve, 10));
    }
  }
}
