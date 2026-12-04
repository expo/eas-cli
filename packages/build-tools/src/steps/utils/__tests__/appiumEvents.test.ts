import { BuildRuntimePlatform } from '@expo/steps';
import fs from 'node:fs';
import { type Readable } from 'node:stream';

import { type CustomBuildContext } from '../../../customBuildContext';
import { uploadWithSignedUrl } from '../../../storage/uploadWithSignedUrl';
import { turtleFetch } from '../../../utils/turtleFetch';
import { startAppiumEventCollectionAsync } from '../appiumEvents';
import {
  type DeviceRunSessionEvent,
  startDeviceRunSessionEventCollectionAsync,
} from '../deviceRunSessionEvents';

const mockRealtimeWrites: Record<string, unknown>[] = [];

jest.mock('../../../utils/turtleFetch');
jest.mock('../deviceRunSessionEvents', () => ({
  ...jest.requireActual('../deviceRunSessionEvents'),
  startDeviceRunSessionEventCollectionAsync: jest.fn(async () => ({
    getLastEventObservedAt: () => undefined,
    stopAsync: async () => undefined,
    writeHealthEvent: () => undefined,
  })),
}));
jest.mock('../../../logging/HttpLogStream', () => ({
  __esModule: true,
  default: jest.fn(() => ({
    write: (record: Record<string, unknown>) => mockRealtimeWrites.push(record),
    cleanUp: async () => undefined,
  })),
}));
jest.mock('../../../storage/uploadWithSignedUrl');
jest.mock('../../../sentry');
// graceful-fs cannot create read streams under Jest. The artifact upload reads its file with one,
// so it uses the in-memory file system's read stream, like every other file access in these tests.
jest.mock('fs-extra', () => {
  const { fs: memfs } = jest.requireActual('memfs');
  return { ...jest.requireActual('fs-extra'), createReadStream: memfs.createReadStream };
});

describe(startAppiumEventCollectionAsync, () => {
  it('writes new Appium Event Timings commands to a normal event file', async () => {
    jest
      .mocked(turtleFetch)
      .mockResolvedValueOnce(response({ value: [{ id: 'appium-session-id' }] }))
      .mockResolvedValueOnce(
        response({
          value: {
            commands: [
              { cmd: 'getOrientation', startTime: 1_786_693_000_000, endTime: 1_786_693_000_025 },
              { cmd: 'getLogEvents', startTime: 1_786_693_000_026, endTime: 1_786_693_000_027 },
            ],
          },
        })
      )
      .mockResolvedValueOnce(response({ value: [] }));

    const collection = await startAppiumEventCollectionAsync({
      ctx: {} as never,
      deviceRunSessionId: 'device-session-id',
      appiumUrl: 'http://127.0.0.1:4723/',
      logger: { warn: jest.fn() } as never,
      pollIntervalMs: 60_000,
    });
    const source = jest.mocked(startDeviceRunSessionEventCollectionAsync).mock.calls[0][0].source;
    const [eventFile] = await source.findEventFilesAsync();
    let contents = '';
    await waitForAsync(async () => {
      contents = await fs.promises.readFile(eventFile, 'utf8');
      expect(contents).toContain('getOrientation');
    });
    const lines = contents.trim().split('\n');
    expect(lines).toHaveLength(1);
    const [line] = lines;
    expect(
      source.parseLine({
        line,
        eventFile,
        sourceKey: source.sourceKeyForFile(eventFile),
        sequenceNumber: 1,
        deviceRunSessionId: 'device-session-id',
      })
    ).toMatchObject({
      event: {
        producer: 'appium',
        type: 'operation.completed',
        durationMs: 25,
        summary: 'Read the screen orientation',
        data: {
          command: 'getOrientation',
        },
      },
    });

    // Appium 3 removed GET /sessions; session discovery must use /appium/sessions.
    expect(turtleFetch).toHaveBeenCalledWith(
      'http://127.0.0.1:4723/appium/sessions',
      'GET',
      expect.anything()
    );
    expect(turtleFetch).toHaveBeenCalledWith(
      'http://127.0.0.1:4723/session/appium-session-id/appium/events',
      'POST',
      expect.anything()
    );

    await collection.stopAsync();
  });

  it('writes health events and commands, including the final poll, to one artifact and once to the live stream', async () => {
    mockRealtimeWrites.length = 0;
    const artifactUploads: DeviceRunSessionEvent[][] = [];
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
    const { startDeviceRunSessionEventCollectionAsync: actualStartAsync } = jest.requireActual<
      typeof import('../deviceRunSessionEvents')
    >('../deviceRunSessionEvents');
    jest.mocked(startDeviceRunSessionEventCollectionAsync).mockImplementationOnce(actualStartAsync);
    let commands = [
      { cmd: 'getOrientation', startTime: 1_786_693_000_000, endTime: 1_786_693_000_025 },
    ];
    jest.mocked(turtleFetch).mockImplementation(async url => {
      if (String(url).endsWith('/event-log-upload-session')) {
        return {
          ok: true,
          status: 200,
          json: async () => ({
            data: { uploadSession: { url: 'https://uploads.expo.test/events', headers: {} } },
          }),
        } as never;
      }
      if (String(url).endsWith('/appium/sessions')) {
        return response({ value: [{ id: 'appium-session-id' }] });
      }
      return response({ value: { commands } });
    });

    // Long poll intervals: only the first poll and the final poll at stop run.
    const collection = await startAppiumEventCollectionAsync({
      ctx: createContext(),
      deviceRunSessionId: 'device-session-id',
      appiumUrl: 'http://127.0.0.1:4723/',
      logger: { info: jest.fn(), warn: jest.fn(), error: jest.fn() } as never,
      pollIntervalMs: 60_000,
    });
    const source = jest.mocked(startDeviceRunSessionEventCollectionAsync).mock.calls[0][0].source;
    const [eventFile] = await source.findEventFilesAsync();
    await waitForAsync(async () => {
      expect(await fs.promises.readFile(eventFile, 'utf8')).toContain('getOrientation');
    });
    collection.writeHealthEvent({ type: 'tool.exited', summary: 'The tool exited.' });
    commands = [
      ...commands,
      { cmd: 'findElement', startTime: 1_786_693_000_030, endTime: 1_786_693_000_050 },
    ];
    collection.writeHealthEvent({ type: 'tunnel.local_unhealthy', summary: 'Unhealthy.' });
    await collection.stopAsync();

    const finalArtifact = artifactUploads.at(-1) ?? [];
    expect(finalArtifact.map(({ producer, type }) => `${producer}:${type}`).sort()).toEqual([
      'appium:operation.completed',
      'appium:operation.completed',
      'eas:tool.exited',
      'eas:tunnel.local_unhealthy',
    ]);
    // The second command finished after the first poll, so only the final poll found it.
    expect(finalArtifact.map(event => event.data?.command).filter(Boolean)).toEqual([
      'getOrientation',
      'findElement',
    ]);
    const liveIds = mockRealtimeWrites.map(record => record.logId);
    expect(liveIds).toHaveLength(4);
    expect(new Set(liveIds)).toEqual(new Set(finalArtifact.map(event => event.eventId)));
  });
});

function createContext(): CustomBuildContext {
  return {
    env: {
      EAS_DEVICE_RUN_SESSION_TOKEN: 'device-run-session-token',
      EXPO_STAGING: '1',
      EAS_BUILD_ID: 'job-run-id',
    },
    expoApiV2BaseUrl: 'https://api.expo.test/v2/',
    job: { secrets: { robotAccessToken: 'robot-access-token' } },
    runtimePlatform: BuildRuntimePlatform.LINUX,
  } as unknown as CustomBuildContext;
}

async function readStreamAsync(stream: Readable): Promise<string> {
  const chunks: Buffer[] = [];
  for await (const chunk of stream) {
    chunks.push(Buffer.from(chunk));
  }
  return Buffer.concat(chunks).toString('utf8');
}

async function waitForAsync(assertion: () => Promise<void>): Promise<void> {
  for (let attempt = 0; attempt < 20; attempt += 1) {
    try {
      await assertion();
      return;
    } catch {
      await new Promise(resolve => setTimeout(resolve, 10));
    }
  }
  await assertion();
}

function response(value: unknown): Awaited<ReturnType<typeof turtleFetch>> {
  return { json: async () => value } as never;
}
