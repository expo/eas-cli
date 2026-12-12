import fs from 'node:fs';

import { turtleFetch } from '../../../utils/turtleFetch';
import { startAppiumEventCollectionAsync } from '../appiumEvents';
import { startDeviceRunSessionEventCollectionAsync } from '../deviceRunSessionEvents';

jest.mock('../../../utils/turtleFetch');
jest.mock('../deviceRunSessionEvents', () => ({
  startDeviceRunSessionEventCollectionAsync: jest.fn(async () => ({
    getLastEventObservedAt: () => undefined,
    stopAsync: async () => undefined,
  })),
}));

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

  it('reports driver startup events once per Appium session', async () => {
    const sessionsResponse = response({ value: [{ id: 'appium-session-id' }] });
    const eventsResponse = response({
      value: {
        commands: [],
        wdaStarted: [1_786_693_027_000],
        xcodeDetailsRetrieved: [1_786_693_000_600],
        simStarted: [1_786_693_009_700],
        wdaStartAttempted: [1_786_693_018_400],
        unrelatedSetting: 'not a timestamp list',
      },
    });
    jest
      .mocked(turtleFetch)
      .mockImplementation(async url =>
        String(url).endsWith('/appium/events') ? eventsResponse : sessionsResponse
      );

    const collection = await startAppiumEventCollectionAsync({
      ctx: {} as never,
      deviceRunSessionId: 'device-session-id',
      appiumUrl: 'http://127.0.0.1:4723/',
      logger: { warn: jest.fn() } as never,
      pollIntervalMs: 1,
    });
    const source = jest
      .mocked(startDeviceRunSessionEventCollectionAsync)
      .mock.calls.at(-1)![0].source;
    const [eventFile] = await source.findEventFilesAsync();
    const countEventPolls = (): number =>
      jest.mocked(turtleFetch).mock.calls.filter(([url]) => String(url).endsWith('/appium/events'))
        .length;
    // Later polls return the same events; they must not report the startup again.
    await waitForAsync(async () => {
      expect(countEventPolls()).toBeGreaterThanOrEqual(3);
    });
    const lines = (await fs.promises.readFile(eventFile, 'utf8')).trim().split('\n');
    await collection.stopAsync();

    expect(lines).toHaveLength(1);
    expect(
      source.parseLine({
        line: lines[0],
        sourceKey: source.sourceKeyForFile(eventFile),
        sequenceNumber: 1,
        deviceRunSessionId: 'device-session-id',
      })
    ).toMatchObject({
      event: {
        producer: 'appium',
        type: 'operation.completed',
        ts: new Date(1_786_693_027_000).toISOString(),
        durationMs: 26_400,
        summary: 'Prepared the session',
        data: {
          appiumSessionId: 'appium-session-id',
          startupSteps: [
            { name: 'xcodeDetailsRetrieved', elapsedMs: 0 },
            { name: 'simStarted', elapsedMs: 9_100 },
            { name: 'wdaStartAttempted', elapsedMs: 17_800 },
            { name: 'wdaStarted', elapsedMs: 26_400 },
          ],
        },
      },
    });
  });
});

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
