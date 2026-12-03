import { Config } from '@oclif/core';
import chalk from 'chalk';
import { stripVTControlCharacters } from 'node:util';

import { ExpoGraphqlClient } from '../../../commandUtils/context/contextUtils/createGraphqlClient';
import { AppPlatform, DeviceRunSessionStatus } from '../../../graphql/generated';
import { DeviceRunSessionQuery } from '../../../graphql/queries/DeviceRunSessionQuery';
import { downloadSimulatorArtifactAsync } from '../../../simulator/artifacts';
import Log from '../../../log';
import { ora } from '../../../ora';
import { loadSimulatorEnvAsync } from '../../../simulator/env';
import {
  downloadNetworkCaptureAsync,
  getNetworkRequestAsync,
  listNetworkRequestsAsync,
  streamNetworkRequestsAsync,
} from '../../../simulator/networkRequests';
import { resolveSimulatorPreviewAsync } from '../../../simulator/preview';
import { enableJsonOutput, printJsonOnlyOutput } from '../../../utils/json';
import SimulatorNetworkRequests from '../network-requests';

jest.mock('../../../log');
jest.mock('../../../graphql/queries/DeviceRunSessionQuery');
jest.mock('../../../simulator/artifacts', () => ({
  ...jest.requireActual('../../../simulator/artifacts'),
  downloadSimulatorArtifactAsync: jest.fn(),
}));
jest.mock('../../../ora', () => ({
  ora: jest.fn(() => {
    const spinner = {
      fail: jest.fn(),
      start: jest.fn(),
      succeed: jest.fn(),
    };
    spinner.start.mockReturnValue(spinner);
    return spinner;
  }),
}));
jest.mock('../../../simulator/env', () => ({
  ...jest.requireActual('../../../simulator/env'),
  loadSimulatorEnvAsync: jest.fn(),
}));
jest.mock('../../../simulator/networkRequests', () => ({
  ...jest.requireActual('../../../simulator/networkRequests'),
  downloadNetworkCaptureAsync: jest.fn(),
  getNetworkRequestAsync: jest.fn(),
  listNetworkRequestsAsync: jest.fn(),
  streamNetworkRequestsAsync: jest.fn(),
}));
jest.mock('../../../simulator/preview', () => ({
  ...jest.requireActual('../../../simulator/preview'),
  resolveSimulatorPreviewAsync: jest.fn(),
}));
jest.mock('../../../utils/json');

const mockLoadSimulatorEnvAsync = jest.mocked(loadSimulatorEnvAsync);
const mockOra = jest.mocked(ora);
const mockResolvePreviewAsync = jest.mocked(resolveSimulatorPreviewAsync);
const mockGetRequestAsync = jest.mocked(getNetworkRequestAsync);
const mockListRequestsAsync = jest.mocked(listNetworkRequestsAsync);
const mockDownloadCaptureAsync = jest.mocked(downloadNetworkCaptureAsync);
const mockStreamRequestsAsync = jest.mocked(streamNetworkRequestsAsync);
const mockEnableJsonOutput = jest.mocked(enableJsonOutput);
const mockPrintJsonOnlyOutput = jest.mocked(printJsonOnlyOutput);
const mockLog = jest.mocked(Log.log);
const originalColorLevel = chalk.level;
const graphqlClient = {} as ExpoGraphqlClient;
const projectDir = '/test/project';
const preview = {
  deviceRunSessionId: 'session-id',
  baseUrl: new URL('https://preview.test'),
  token: 'preview-token',
};
const requestSummary = {
  id: 'request-id',
  startedAt: Date.parse('2026-10-05T12:00:00.000Z'),
  startedDateTime: '2026-10-05T12:00:00.000Z',
  method: 'POST',
  url: 'https://example.test/posts',
  status: 201,
  duration: 50,
  requestSize: 100,
  responseSize: 200,
};
const request = {
  _captureId: 'request-id',
  startedDateTime: '2026-10-05T12:00:00.000Z',
  time: 50,
  request: {
    method: 'POST',
    url: 'https://example.test/posts',
    bodySize: 100,
    headers: [{ name: 'Content-Type', value: 'application/json' }],
    postData: { mimeType: 'application/json', text: '{"title":"Coin Flip"}' },
  },
  response: {
    status: 201,
    bodySize: 200,
    content: { mimeType: 'application/json', text: '{"id":101}' },
  },
};

function getMockOclifConfig(): Config {
  const config = new Config({ root: __dirname });
  config.runHook = async () => ({ failures: [], successes: [] });
  return config;
}

describe(SimulatorNetworkRequests, () => {
  beforeEach(() => {
    jest.clearAllMocks();
    process.env.EAS_SIMULATOR_SESSION_ID = 'session-id';
    chalk.level = 0;
    mockLoadSimulatorEnvAsync.mockResolvedValue();
    jest
      .mocked(DeviceRunSessionQuery.byIdAsync)
      .mockResolvedValue({ id: 'session-id', status: DeviceRunSessionStatus.InProgress } as Awaited<
        ReturnType<typeof DeviceRunSessionQuery.byIdAsync>
      >);
    mockResolvePreviewAsync.mockResolvedValue(preview);
    mockListRequestsAsync.mockResolvedValue([]);
    mockDownloadCaptureAsync.mockResolvedValue('/test/capture.har');
  });

  afterEach(() => {
    delete process.env.EAS_SIMULATOR_SESSION_ID;
    chalk.level = originalColorLevel;
  });

  it('rejects live capture on Android without requesting preview access', async () => {
    jest.mocked(DeviceRunSessionQuery.byIdAsync).mockResolvedValue({
      id: 'session-id',
      status: DeviceRunSessionStatus.InProgress,
      platform: AppPlatform.Android,
    } as Awaited<ReturnType<typeof DeviceRunSessionQuery.byIdAsync>>);
    await expect(createCommand([]).runAsync()).rejects.toThrow('only available for iOS');
    expect(mockResolvePreviewAsync).not.toHaveBeenCalled();
  });

  it.each([DeviceRunSessionStatus.Stopped, DeviceRunSessionStatus.Errored])(
    'downloads the capture for a %s session without preview',
    async status => {
      const session = { id: 'session-id', status } as Awaited<
        ReturnType<typeof DeviceRunSessionQuery.byIdAsync>
      >;
      jest.mocked(DeviceRunSessionQuery.byIdAsync).mockResolvedValue(session);
      await createCommand(['--artifact', '2', '--output', 'capture.har', '--json']).runAsync();
      expect(downloadSimulatorArtifactAsync).toHaveBeenCalledWith(session, 'network-capture', {
        artifact: 2,
        output: 'capture.har',
        nonInteractive: true,
        json: true,
      });
      expect(mockResolvePreviewAsync).not.toHaveBeenCalled();
      expect(DeviceRunSessionQuery.byIdAsync).toHaveBeenCalledTimes(1);
    }
  );

  it.each([['--follow'], ['--request-id', 'r1']])(
    'rejects live inspection of a stopped session %s',
    async (...args) => {
      jest
        .mocked(DeviceRunSessionQuery.byIdAsync)
        .mockResolvedValue({ id: 'session-id', status: DeviceRunSessionStatus.Stopped } as Awaited<
          ReturnType<typeof DeviceRunSessionQuery.byIdAsync>
        >);
      await expect(createCommand(args).runAsync()).rejects.toThrow('Use --output <path>');
      expect(mockResolvePreviewAsync).not.toHaveBeenCalled();
    }
  );

  it('rejects artifact selection on a running session', async () => {
    await expect(createCommand(['--artifact', '1']).runAsync()).rejects.toThrow(
      'only available for stopped sessions'
    );
    expect(mockListRequestsAsync).not.toHaveBeenCalled();
  });

  it('prints a JSON list for an explicit session with the default limit', async () => {
    mockListRequestsAsync.mockResolvedValue([requestSummary]);

    await createCommand(['--id', 'session-id', '--json']).runAsync();

    expect(mockEnableJsonOutput).toHaveBeenCalled();
    expect(DeviceRunSessionQuery.byIdAsync).toHaveBeenCalledWith(graphqlClient, 'session-id');
    expect(mockResolvePreviewAsync).toHaveBeenCalledWith(
      expect.objectContaining({ id: 'session-id' })
    );
    expect(mockListRequestsAsync).toHaveBeenCalledWith(preview, { limit: 100 });
    expect(mockGetRequestAsync).not.toHaveBeenCalled();
    expect(mockPrintJsonOnlyOutput).toHaveBeenCalledWith(
      { deviceRunSessionId: 'session-id', requests: [requestSummary] },
      { preserveNulls: true }
    );
    expect(mockLog).not.toHaveBeenCalled();
    expect(mockDownloadCaptureAsync).not.toHaveBeenCalled();
  });

  it('prints a full request detail including captured headers and bodies as JSON', async () => {
    mockGetRequestAsync.mockResolvedValue(request);

    await createCommand(['--request-id', 'request-id', '--json']).runAsync();

    expect(mockGetRequestAsync).toHaveBeenCalledWith(preview, 'request-id');
    expect(mockListRequestsAsync).not.toHaveBeenCalled();
    expect(mockPrintJsonOnlyOutput).toHaveBeenCalledWith(
      {
        deviceRunSessionId: 'session-id',
        request,
      },
      { preserveNulls: true }
    );
    expect(mockLog).not.toHaveBeenCalled();
  });

  it('downloads a HAR and prints only the resulting file metadata as JSON', async () => {
    await createCommand(['--output', './capture.har', '--json']).runAsync();

    expect(mockDownloadCaptureAsync).toHaveBeenCalledWith(preview, './capture.har');
    expect(mockPrintJsonOnlyOutput).toHaveBeenCalledWith({
      deviceRunSessionId: 'session-id',
      filePath: '/test/capture.har',
    });
    expect(mockListRequestsAsync).not.toHaveBeenCalled();
    expect(mockLog).not.toHaveBeenCalled();
    expect(mockOra).not.toHaveBeenCalled();
  });

  it('shows a spinner with the saved path for human output', async () => {
    await createCommand(['-o', './capture.har']).runAsync();

    const spinner = mockOra.mock.results[0].value;
    expect(mockOra).toHaveBeenCalledWith('Saving network capture');
    expect(spinner.succeed).toHaveBeenCalledWith('Saved network capture to /test/capture.har');
    expect(mockPrintJsonOnlyOutput).not.toHaveBeenCalled();
    expect(mockListRequestsAsync).not.toHaveBeenCalled();
  });

  it('forwards an explicit limit and uses the dotenv session ID', async () => {
    mockListRequestsAsync.mockResolvedValue([requestSummary]);
    mockLoadSimulatorEnvAsync.mockImplementation(async () => {
      process.env.EAS_SIMULATOR_SESSION_ID = 'dotenv-id';
    });

    await createCommand(['--limit', '3']).runAsync();

    expect(mockLoadSimulatorEnvAsync).toHaveBeenCalledWith(projectDir);
    expect(DeviceRunSessionQuery.byIdAsync).toHaveBeenCalledWith(graphqlClient, 'dotenv-id');
    expect(mockListRequestsAsync).toHaveBeenCalledWith(preview, { limit: 3 });
    expect(mockLog).toHaveBeenCalledWith(
      'request-id  POST    https://example.test/posts  201  50ms'
    );
  });

  it('sanitizes terminal controls in human request summaries', async () => {
    mockListRequestsAsync.mockResolvedValue([
      { ...requestSummary, url: '\u001b[31mhttps://example.test/posts\u001b[0m\u0007' },
    ]);

    await createCommand([]).runAsync();

    expect(mockLog).toHaveBeenCalledWith(
      'request-id  POST    https://example.test/posts  201  50ms'
    );
  });

  it('rounds floating-point HAR timing noise only in human summaries', async () => {
    const summary = { ...requestSummary, duration: 2.8999999999999995 };
    mockListRequestsAsync.mockResolvedValue([summary]);

    await createCommand([]).runAsync();

    expect(mockLog).toHaveBeenCalledWith(
      'request-id  POST    https://example.test/posts  201  2.9ms'
    );

    await createCommand(['--json']).runAsync();

    expect(mockPrintJsonOnlyOutput).toHaveBeenCalledWith(
      {
        deviceRunSessionId: 'session-id',
        requests: [summary],
      },
      { preserveNulls: true }
    );
  });

  it('adds intentional colors after sanitizing remote text and preserves full URLs', async () => {
    chalk.level = 1;
    const url = `https://example.test/${'long-path/'.repeat(30)}`;
    mockListRequestsAsync.mockResolvedValue([
      {
        ...requestSummary,
        id: '\u001b[35mr1\u001b[0m\u0007',
        startedDateTime: '\u001b[35m2026-10-05T12:00:00.000Z\u001b[0m\u0007',
        method: '\u001b[35mGET\u001b[0m\u0007',
        url: `\u001b[35m${url}\u001b[0m\u0007`,
      },
    ]);

    await createCommand(['--timestamp']).runAsync();

    const output = mockLog.mock.calls[0][0] as string;
    expect(output).toBe(
      [
        chalk.dim('2026-10-05T12:00:00.000Z'),
        chalk.dim('#1   '),
        chalk.bold.cyan('GET   '),
        url,
        chalk.green('201'),
        chalk.dim('50ms'),
      ].join('  ')
    );
    expect(output).toContain('\u001b[1m\u001b[36mGET   ');
    expect(output).not.toContain('\u001b[35m');
    expect(output).not.toContain('\u0007');
    expect(stripVTControlCharacters(output)).toBe(
      `2026-10-05T12:00:00.000Z  #1     GET     ${url}  201  50ms`
    );
  });

  it.each([
    [200, '\u001b[32m'],
    [299, '\u001b[32m'],
    [301, '\u001b[36m'],
    [399, '\u001b[36m'],
    [404, '\u001b[33m'],
    [499, '\u001b[33m'],
    [500, '\u001b[31m'],
    [599, '\u001b[31m'],
    [0, '\u001b[31m'],
  ])('colors numeric status %i by response class', async (status, color) => {
    chalk.level = 1;
    mockListRequestsAsync.mockResolvedValue([{ ...requestSummary, status }]);

    await createCommand([]).runAsync();

    expect(mockLog.mock.calls[0][0]).toContain(`${color}${status}\u001b[39m`);
  });

  it('leaves JSON data untouched when terminal color is enabled', async () => {
    chalk.level = 1;
    const summary = { ...requestSummary, id: 'r1' };
    mockListRequestsAsync.mockResolvedValue([summary]);

    await createCommand(['--json']).runAsync();

    expect(mockPrintJsonOnlyOutput).toHaveBeenCalledWith(
      {
        deviceRunSessionId: 'session-id',
        requests: [summary],
      },
      { preserveNulls: true }
    );
    expect(JSON.stringify(mockPrintJsonOnlyOutput.mock.calls[0][0])).not.toContain('\\u001b');
    expect(mockLog).not.toHaveBeenCalled();
  });

  it('shows request start timestamps only when requested in human output', async () => {
    mockListRequestsAsync.mockResolvedValue([requestSummary]);

    await createCommand(['--timestamp']).runAsync();

    expect(mockLog).toHaveBeenCalledWith(
      '2026-10-05T12:00:00.000Z  request-id  POST    https://example.test/posts  201  50ms'
    );
  });

  it.each(['--follow', '-f'])(
    'streams human summaries with %s without fetching a finite list',
    async follow => {
      mockStreamRequestsAsync.mockImplementation(async (_preview, onRequest) => {
        onRequest({ ...requestSummary, id: 'r19' });
      });

      await createCommand([follow, '--timestamp']).runAsync();

      expect(mockStreamRequestsAsync).toHaveBeenCalledWith(
        preview,
        expect.any(Function),
        expect.any(AbortSignal)
      );
      expect(mockLog).toHaveBeenCalledWith(
        '2026-10-05T12:00:00.000Z  #19    POST    https://example.test/posts  201  50ms'
      );
      expect(mockListRequestsAsync).not.toHaveBeenCalled();
      expect(mockDownloadCaptureAsync).not.toHaveBeenCalled();
      expect(mockPrintJsonOnlyOutput).not.toHaveBeenCalled();
    }
  );

  it('stops following on Ctrl+C and removes its interrupt handler', async () => {
    const listeners = process.listeners('SIGINT');
    let signal: AbortSignal | undefined;
    mockStreamRequestsAsync.mockImplementation(async (_preview, _onRequest, followSignal) => {
      signal = followSignal;
      process.emit('SIGINT');
    });

    await createCommand(['--follow']).runAsync();

    expect(signal?.aborted).toBe(true);
    expect(process.listeners('SIGINT')).toEqual(listeners);
  });

  it.each([
    { options: ['--json'] },
    { options: ['--limit', '1'] },
    { options: ['--request-id', 'r1'] },
    { options: ['--output', 'capture.har'] },
  ])('rejects incompatible follow options $options before session access', async ({ options }) => {
    await expect(createCommand(['--follow', ...options]).runAsync()).rejects.toThrow();

    expect(mockResolvePreviewAsync).not.toHaveBeenCalled();
    expect(mockStreamRequestsAsync).not.toHaveBeenCalled();
  });

  it('enables JSON output before rejecting JSON follow output', async () => {
    await expect(createCommand(['--json', '--follow']).runAsync()).rejects.toThrow(
      '--json=true cannot also be provided when using --follow'
    );

    expect(mockEnableJsonOutput).toHaveBeenCalled();
    expect(mockLoadSimulatorEnvAsync).not.toHaveBeenCalled();
  });

  it('prints a full request detail for human output', async () => {
    mockGetRequestAsync.mockResolvedValue(request);

    await createCommand(['--request-id', 'request-id']).runAsync();

    expect(mockLog).toHaveBeenCalledWith(JSON.stringify(request, null, 2));
    expect(mockPrintJsonOnlyOutput).not.toHaveBeenCalled();
  });

  it('explains the initial-launch limitation when the capture is empty', async () => {
    await createCommand([]).runAsync();

    expect(mockLog).toHaveBeenCalledWith(
      'No completed network requests were captured. Initial-launch requests may have been missed.'
    );
  });

  it('rejects combining a request detail and HAR output before resolving a session', async () => {
    await expect(
      createCommand(['--request-id', 'request-id', '--output', './capture.har']).runAsync()
    ).rejects.toThrow();

    expect(mockResolvePreviewAsync).not.toHaveBeenCalled();
    expect(mockListRequestsAsync).not.toHaveBeenCalled();
    expect(mockDownloadCaptureAsync).not.toHaveBeenCalled();
  });

  it('rejects a nonpositive request limit', async () => {
    await expect(createCommand(['--limit', '0']).runAsync()).rejects.toThrow();

    expect(mockResolvePreviewAsync).not.toHaveBeenCalled();
  });

  it.each([
    ['--request-id', 'Pass a request ID'],
    ['--output', 'Pass a file path'],
  ])('rejects an empty %s before looking up a session', async (flag, message) => {
    await expect(createCommand([flag, '', '--json']).runAsync()).rejects.toThrow(message);
    expect(DeviceRunSessionQuery.byIdAsync).not.toHaveBeenCalled();
    expect(mockPrintJsonOnlyOutput).not.toHaveBeenCalled();
  });

  it('propagates a missing capture error without printing an empty list', async () => {
    mockListRequestsAsync.mockRejectedValue(
      new Error('No network capture was found. Start the session with --network-capture.')
    );

    await expect(createCommand([]).runAsync()).rejects.toThrow(
      'Start the session with --network-capture.'
    );

    expect(mockLog).not.toHaveBeenCalled();
    expect(mockPrintJsonOnlyOutput).not.toHaveBeenCalled();
  });

  it('propagates HAR download failures without claiming a file was saved', async () => {
    mockDownloadCaptureAsync.mockRejectedValue(new Error('The output file already exists.'));

    await expect(createCommand(['--output', './capture.har', '--json']).runAsync()).rejects.toThrow(
      'The output file already exists.'
    );

    expect(mockPrintJsonOnlyOutput).not.toHaveBeenCalled();
    expect(mockLog).not.toHaveBeenCalled();
    expect(mockListRequestsAsync).not.toHaveBeenCalled();
  });

  it('fails the spinner when the HAR download fails', async () => {
    mockDownloadCaptureAsync.mockRejectedValue(new Error('The output file already exists.'));

    await expect(createCommand(['--output', './capture.har']).runAsync()).rejects.toThrow(
      'The output file already exists.'
    );

    const spinner = mockOra.mock.results[0].value;
    expect(spinner.fail).toHaveBeenCalledWith('Failed to save network capture');
    expect(spinner.succeed).not.toHaveBeenCalled();
  });

  it('stops before reading traffic when there is no simulator session', async () => {
    delete process.env.EAS_SIMULATOR_SESSION_ID;

    await expect(createCommand([]).runAsync()).rejects.toThrow('No simulator session ID provided.');

    expect(mockResolvePreviewAsync).not.toHaveBeenCalled();
    expect(mockListRequestsAsync).not.toHaveBeenCalled();
    expect(mockDownloadCaptureAsync).not.toHaveBeenCalled();
  });
});

function createCommand(args: string[]): SimulatorNetworkRequests {
  const command = new SimulatorNetworkRequests(args, getMockOclifConfig());
  // @ts-expect-error getContextAsync is protected
  jest.spyOn(command, 'getContextAsync').mockResolvedValue({
    loggedIn: { graphqlClient },
    projectDir,
  });
  return command;
}
