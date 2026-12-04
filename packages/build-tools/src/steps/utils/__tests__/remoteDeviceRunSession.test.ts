import { SystemError, UserError } from '@expo/eas-build-job';
import { bunyan } from '@expo/logger';
import {
  BuildRuntimePlatform,
  BuildStepEnv,
  BuildStepInputValueTypeName,
  spawnAsync,
} from '@expo/steps';
import spawn from '@expo/turtle-spawn';
import * as ngrok from '@ngrok/ngrok';
import crypto from 'node:crypto';
import { EventEmitter } from 'node:events';
import { mkdirSync, writeFileSync } from 'node:fs';
import fs from 'node:fs/promises';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import {
  clearTimeout as clearTimeoutCallback,
  setTimeout as setTimeoutCallback,
} from 'node:timers';
import { setTimeout as setTimeoutAsync } from 'node:timers/promises';

import { createGlobalContextMock } from '../../../__tests__/utils/context';
import { CustomBuildContext } from '../../../customBuildContext';
import { Sentry } from '../../../sentry';
import { turtleFetch } from '../../../utils/turtleFetch';
import * as processes from '../../../utils/processes';
import {
  IosSimulatorRecordingUtils,
  SERVE_SIM_STOP_GRACE_PERIOD_MS,
} from '../IosSimulatorRecordingUtils';
import * as remoteDeviceRunSession from '../remoteDeviceRunSession';
import { readServeSimServersAsync } from '../serveSimMetricsRecorder';
import { endDeviceAppsAsync } from '../endDeviceApps';
import { sleepAsync } from '../../../utils/retry';
import { uploadDeviceRunSessionScreenRecordingsAsync } from '../deviceRunSessionScreenRecordings';
import { DEVICE_RUN_SESSION_TOKEN_HEADER } from '../deviceRunSessionWorkerApi';
import { recordUnexpectedAndroidEmulatorExit } from '../androidEmulatorExits';
import {
  NON_EPHEMERAL_PORT_MAX,
  NON_EPHEMERAL_PORT_MIN,
  TOOL_TUNNEL_TEARDOWN_OPTIONS,
  createCorsOriginsInputProvider,
  createFrameAncestorsInputProvider,
  createIosSessionStartupInputProviders,
  createPrivatePreviewUrlInputProvider,
  createPublicPreviewInputProvider,
  createServeSimLaunchInputProviders,
  describeServeSimLaunch,
  ensureFfmpegInstalledOnceAsync,
  fetchWebPreviewTurnArgsAsync,
  findAvailablePortAsync,
  finishRemoteSessionAsync,
  parseCorsOriginsInput,
  parseFrameAncestorsInput,
  parseServeSimLaunchInputs,
  selectXcodeDeveloperDirectoryAsync,
  spawnDetached,
  startNgrokTunnelAsync,
  turnIceServersToWebPreviewArgs,
  validateServeSimLaunchOptions,
  waitForDeviceRunSessionStoppedAsync,
} from '../remoteDeviceRunSession';

import {
  EXPO_DEVICE_HUB_STATE_DIR,
  corsOriginArgs,
  createExpoDeviceHubArgs,
  createServeSimArgs,
  frameAncestorArgs,
  simulatorPreviewPageUrl,
  startDeviceSessionHostAsync,
  waitForWebPreviewReadyAsync,
  websiteOrigin,
  websiteOriginArgs,
} from '../deviceSessionHost';
import { parseNetworkCaptureFieldsInput, parseNetworkCaptureInputs } from '../networkCaptureFields';

jest.mock('@expo/steps', () => ({
  ...jest.requireActual('@expo/steps'),
  spawnAsync: jest.fn(),
}));
jest.mock('@ngrok/ngrok');
jest.mock('../endDeviceApps');
jest.mock('../localEgress', () => ({
  ...jest.requireActual('../localEgress'),
  readLocalEgressHandoffAsync: jest.fn().mockResolvedValue(null),
}));
jest.mock('node:timers');
jest.mock('node:timers/promises');
jest.mock('../../../utils/turtleFetch');
jest.mock('../../../utils/retry', () => ({ sleepAsync: jest.fn() }));
jest.mock('../../../sentry');
jest.mock('@expo/turtle-spawn');
jest.mock('../deviceRunSessionScreenRecordings', () => ({
  ...jest.requireActual('../deviceRunSessionScreenRecordings'),
  uploadDeviceRunSessionScreenRecordingsAsync: jest.fn(),
}));
// Spyable so a test can stand in for the serve-sim state directory, which a local serve-sim owns.
jest.mock('../serveSimMetricsRecorder', () => {
  const actual = jest.requireActual('../serveSimMetricsRecorder');
  return { ...actual, readServeSimServersAsync: jest.fn(actual.readServeSimServersAsync) };
});

function createLoggerMock(): bunyan {
  return {
    info: jest.fn(),
    warn: jest.fn(),
    error: jest.fn(),
    debug: jest.fn(),
    child: jest.fn().mockReturnThis(),
  } as unknown as bunyan;
}

describe(spawnDetached, () => {
  function mockProcess(promise: Promise<unknown>): void {
    jest
      .mocked(spawn)
      .mockReturnValue(
        Object.assign(promise, { child: { pid: 1234, unref: jest.fn(), once: jest.fn() } }) as never
      );
  }

  it('observes exit without waiting for inherited output pipes to close', () => {
    const child = Object.assign(new EventEmitter(), { pid: 1234, unref: jest.fn() });
    jest.mocked(spawn).mockReturnValue(Object.assign(new Promise(() => {}), { child }) as never);
    const handle = spawnDetached({ command: 'server', args: [], env: {} });
    child.emit('exit', 1, null);
    expect(handle.getExitError()?.message).toContain('code 1');
    expect(child.listenerCount('exit')).toBe(0);
  });

  it('does not report an exit while the process is running', () => {
    mockProcess(new Promise(() => {}));
    const handle = spawnDetached({ command: 'server', args: [], env: {} });
    expect(handle.getExitError()).toBeUndefined();
  });

  it('reports a clean exit so startup does not keep waiting', async () => {
    const completion = Promise.resolve();
    mockProcess(completion);
    const handle = spawnDetached({ command: 'server', args: [], env: {} });
    await completion;
    expect(handle.getExitError()?.message).toContain('code 0');
  });

  it.each([0, 1])('observes a real subprocess exiting with code %s', async exitCode => {
    const actualSpawn =
      jest.requireActual<typeof import('@expo/turtle-spawn')>('@expo/turtle-spawn').default;
    let completion: ReturnType<typeof actualSpawn>;
    jest.mocked(spawn).mockImplementationOnce((...args) => {
      completion = actualSpawn(...args);
      return completion;
    });
    const handle = spawnDetached({
      command: process.execPath,
      args: ['-e', `console.error('startup-marker'); process.exit(${exitCode});`],
      env: {},
    });
    await completion!.catch(() => {});
    expect(handle.getExitError()).toBeInstanceOf(Error);
    expect(handle.getOutput()).toContain('startup-marker');
  });

  it.each(['spawn ENOENT', 'server exited with code 1', 'server terminated by SIGTERM'])(
    'preserves the process failure: %s',
    async message => {
      const error = new Error(message);
      const completion = Promise.reject(error);
      mockProcess(completion);
      const handle = spawnDetached({ command: 'server', args: [], env: {} });
      await completion.catch(() => {});
      expect(handle.getExitError()).toBe(error);
    }
  );

  it('waits for late stderr output to drain after exit before resolving waitForOutputDrainAsync', async () => {
    jest.useFakeTimers();
    try {
      const stderr = new EventEmitter();
      const child = Object.assign(new EventEmitter(), {
        pid: 1234,
        unref: jest.fn(),
        stderr,
      });
      jest.mocked(spawn).mockReturnValue(Object.assign(new Promise(() => {}), { child }) as never);

      const handle = spawnDetached({ command: 'server', args: [], env: {} });
      child.emit('exit', 1, null);
      expect(handle.getExitError()).toBeInstanceOf(Error);
      expect(handle.getOutput()).toBe('');

      let settled = false;
      const draining = handle.waitForOutputDrainAsync!({ timeoutMs: 1_000 }).then(() => {
        settled = true;
      });
      await jest.advanceTimersByTimeAsync(999);
      expect(settled).toBe(false);

      stderr.emit('data', 'Port 21001 is already in use — pick another with --port.\n');
      child.emit('close', 1, null);

      await draining;
      expect(settled).toBe(true);
      expect(handle.getOutput()).toContain('Port 21001 is already in use');
    } finally {
      jest.useRealTimers();
    }
  });

  it('resolves waitForOutputDrainAsync after the timeout when stdio pipes stay open', async () => {
    jest.useFakeTimers();
    try {
      const child = Object.assign(new EventEmitter(), { pid: 1234, unref: jest.fn() });
      jest.mocked(spawn).mockReturnValue(Object.assign(new Promise(() => {}), { child }) as never);

      const handle = spawnDetached({ command: 'server', args: [], env: {} });
      let settled = false;
      const draining = handle.waitForOutputDrainAsync!({ timeoutMs: 500 }).then(() => {
        settled = true;
      });
      await jest.advanceTimersByTimeAsync(499);
      expect(settled).toBe(false);

      await jest.advanceTimersByTimeAsync(1);
      await expect(draining).resolves.toBeUndefined();
      expect(settled).toBe(true);
    } finally {
      jest.useRealTimers();
    }
  });

  it('propagates signal abort reason from waitForOutputDrainAsync', async () => {
    const child = Object.assign(new EventEmitter(), { pid: 1234, unref: jest.fn() });
    jest.mocked(spawn).mockReturnValue(Object.assign(new Promise(() => {}), { child }) as never);

    const handle = spawnDetached({ command: 'server', args: [], env: {} });
    const controller = new AbortController();
    const stopReason = new Error('cancelled during output drain');
    const draining = handle.waitForOutputDrainAsync!({
      timeoutMs: 5_000,
      signal: controller.signal,
    });
    controller.abort(stopReason);
    await expect(draining).rejects.toBe(stopReason);
  });
});

const DEVICE_RUN_SESSION_TOKEN = 'device-run-session-token';
const DEVICE_RUN_SESSION_WORKER_URL = 'https://api.expo.test/v2/device-run-session-worker/';

function createCtxMock({ withToken = true }: { withToken?: boolean } = {}): CustomBuildContext {
  return {
    env: {
      __API_SERVER_URL: 'https://api.expo.test',
      ...(withToken ? { EAS_DEVICE_RUN_SESSION_TOKEN: DEVICE_RUN_SESSION_TOKEN } : {}),
    },
    expoApiV2BaseUrl: 'https://api.expo.test/v2/',
    job: {
      secrets: { robotAccessToken: 'robot-token' },
    },
  } as unknown as CustomBuildContext;
}

/** A successful device run session worker API response with the `{ data }` body. */
function workerApiResponse(data: unknown): Awaited<ReturnType<typeof turtleFetch>> {
  return {
    ok: true,
    status: 200,
    json: async () => ({ data }),
  } as unknown as Awaited<ReturnType<typeof turtleFetch>>;
}

/** The number of device run session worker API requests to the route. */
function workerApiCallCount(route: string): number {
  return jest
    .mocked(turtleFetch)
    .mock.calls.filter(([url]) => url === `${DEVICE_RUN_SESSION_WORKER_URL}${route}`).length;
}

/** The JSON body of each stop request the worker sent. */
function stopRequestBodies(): unknown[] {
  return jest
    .mocked(turtleFetch)
    .mock.calls.filter(([url]) => url === `${DEVICE_RUN_SESSION_WORKER_URL}stop`)
    .map(([, , options]) => (options as { json?: unknown } | undefined)?.json);
}

/**
 * Serves session status polls from `results` in order, and idle stops, through the device run
 * session worker API.
 */
function createStatusCtxMock(
  results: (
    | { status: 'new' | 'in-progress' | 'stopped' | 'errored' }
    | { error: Error }
    | { data: unknown }
  )[],
  { stopError }: { stopError?: Error } = {}
): CustomBuildContext {
  jest.mocked(turtleFetch).mockImplementation(async url => {
    if (url === `${DEVICE_RUN_SESSION_WORKER_URL}stop`) {
      if (stopError) {
        throw stopError;
      }
      return workerApiResponse({ id: 'drs-id', status: 'stopped' });
    }
    const result = results.shift();
    if (!result) {
      throw new Error('No mocked status result available');
    }
    if ('error' in result) {
      throw result.error;
    }
    if ('data' in result) {
      return workerApiResponse(result.data);
    }
    return workerApiResponse({ id: 'drs-id', status: result.status });
  });
  return createCtxMock();
}

function createEnvMock(): BuildStepEnv {
  return { DEVICE_RUN_SESSION_ID: 'drs-id' } as unknown as BuildStepEnv;
}

describe(finishRemoteSessionAsync, () => {
  const tunnelError = new Error('tunnel stop timed out');
  const serverError = new Error('server stop failed');
  const device = { runtimePlatform: BuildRuntimePlatform.DARWIN, env: createEnvMock() };

  beforeEach(() => {
    jest.mocked(Sentry).capture.mockReset();
    jest.mocked(endDeviceAppsAsync).mockReset().mockResolvedValue();
  });

  it('ends the device apps after every other task, and does not fail a session on it', async () => {
    const logger = { warn: jest.fn() } as unknown as bunyan;
    const order: string[] = [];
    let stopServer!: () => void;
    const server = new Promise<void>(resolve => {
      stopServer = resolve;
    }).then(() => {
      order.push('Appium server');
    });
    const appsError = new Error('simctl failed');
    jest.mocked(endDeviceAppsAsync).mockImplementation(async () => {
      order.push('device apps');
      throw appsError;
    });

    const finish = finishRemoteSessionAsync({
      logger,
      device,
      sessionFailed: false,
      teardown: [['Appium server', server]],
    });
    stopServer();

    await expect(finish).resolves.toBeUndefined();
    expect(order).toEqual(['Appium server', 'device apps']);
    expect(endDeviceAppsAsync).toHaveBeenCalledWith({ ...device, logger });
    expect(jest.mocked(Sentry).capture.mock.calls).toEqual([
      [
        'Could not stop the device apps after the remote session ended',
        appsError,
        { level: 'warning' },
      ],
    ]);
  });

  it('does not fail a successful session when only a tunnel cannot stop', async () => {
    const logger = { warn: jest.fn() } as unknown as bunyan;
    await expect(
      finishRemoteSessionAsync({
        logger,
        device,
        sessionFailed: false,
        teardown: [
          ['Appium tunnel', Promise.reject(tunnelError), TOOL_TUNNEL_TEARDOWN_OPTIONS],
          ['Appium server', Promise.resolve()],
        ],
      })
    ).resolves.toBeUndefined();
    expect(logger.warn).toHaveBeenCalledWith(
      { err: tunnelError },
      'Could not stop the Appium tunnel during remote session teardown.'
    );
    expect(jest.mocked(Sentry).capture.mock.calls).toEqual([
      [
        'Could not stop the Appium tunnel after the remote session ended',
        tunnelError,
        { level: 'warning' },
      ],
    ]);
  });

  it('fails a successful session with the first failure that fails the session', async () => {
    const logger = { warn: jest.fn() } as unknown as bunyan;
    await expect(
      finishRemoteSessionAsync({
        logger,
        device,
        sessionFailed: false,
        teardown: [
          ['Appium tunnel', Promise.reject(tunnelError), TOOL_TUNNEL_TEARDOWN_OPTIONS],
          ['Appium server', Promise.reject(serverError)],
        ],
      })
    ).rejects.toBe(serverError);
    expect(logger.warn).toHaveBeenCalledTimes(2);
    expect(jest.mocked(Sentry).capture.mock.calls).toEqual([
      [
        'Could not stop the Appium tunnel after the remote session ended',
        tunnelError,
        { level: 'warning' },
      ],
    ]);
  });

  it('reports every teardown failure to Sentry when the session failed', async () => {
    const logger = { warn: jest.fn() } as unknown as bunyan;
    await expect(
      finishRemoteSessionAsync({
        logger,
        device,
        sessionFailed: true,
        teardown: [
          ['Appium tunnel', Promise.reject(tunnelError), TOOL_TUNNEL_TEARDOWN_OPTIONS],
          ['Appium server', Promise.reject(serverError)],
          ['session host', undefined],
        ],
      })
    ).resolves.toBeUndefined();
    expect(jest.mocked(Sentry).capture.mock.calls).toEqual([
      [
        'Could not stop the Appium tunnel after the remote session failed',
        tunnelError,
        { level: 'warning' },
      ],
      [
        'Could not stop the Appium server after the remote session failed',
        serverError,
        { level: 'warning' },
      ],
    ]);
  });
});

describe(createIosSessionStartupInputProviders, () => {
  it('declares optional inputs so existing workflows do not opt into owned startup', () => {
    const inputs = createIosSessionStartupInputProviders().map(provider =>
      provider(createGlobalContextMock(), 'Test step')
    );
    expect(
      inputs.map(({ id, required, allowedValueTypeName }) => ({
        id,
        required,
        allowedValueTypeName,
      }))
    ).toEqual([
      {
        id: 'boot_simulator',
        required: false,
        allowedValueTypeName: BuildStepInputValueTypeName.BOOLEAN,
      },
      {
        id: 'device_identifier',
        required: false,
        allowedValueTypeName: BuildStepInputValueTypeName.STRING,
      },
      {
        id: 'install_app_path',
        required: false,
        allowedValueTypeName: BuildStepInputValueTypeName.STRING,
      },
    ]);
  });
});

describe(validateServeSimLaunchOptions, () => {
  it('accepts empty options and arguments at the count, character and byte limits', () => {
    expect(() => validateServeSimLaunchOptions({})).not.toThrow();
    expect(() => validateServeSimLaunchOptions({ launchArgs: Array(256).fill('a') })).not.toThrow();
    expect(() => validateServeSimLaunchOptions({ launchArgs: ['a'.repeat(8192)] })).not.toThrow();
    expect(() =>
      validateServeSimLaunchOptions({ launchArgs: Array(16).fill('a'.repeat(8191)) })
    ).not.toThrow();
    expect(() =>
      validateServeSimLaunchOptions({ openUrl: `https://${'a'.repeat(8184)}` })
    ).not.toThrow();
  });
});

describe(createServeSimLaunchInputProviders, () => {
  it('declares the launch inputs as optional', () => {
    const globalCtx = createGlobalContextMock();
    const inputs = createServeSimLaunchInputProviders().map(provider =>
      provider(globalCtx, 'Test step')
    );

    expect(
      inputs.map(({ id, required, allowedValueTypeName }) => ({
        id,
        required,
        allowedValueTypeName,
      }))
    ).toEqual([
      {
        id: 'launch_app_identifier',
        required: false,
        allowedValueTypeName: BuildStepInputValueTypeName.STRING,
      },
      {
        id: 'launch_args',
        required: false,
        allowedValueTypeName: BuildStepInputValueTypeName.JSON,
      },
      {
        id: 'open_url',
        required: false,
        allowedValueTypeName: BuildStepInputValueTypeName.STRING,
      },
    ]);
  });
});

describe(createPublicPreviewInputProvider, () => {
  it('preserves the native Share button for legacy jobs without the input', () => {
    const input = createPublicPreviewInputProvider()(createGlobalContextMock(), 'Test step');
    expect(input).toMatchObject({
      id: 'public_preview',
      required: false,
      defaultValue: true,
      allowedValueTypeName: BuildStepInputValueTypeName.BOOLEAN,
    });
  });
});

describe(createPrivatePreviewUrlInputProvider, () => {
  it('accepts an optional authenticated preview URL from the session job', () => {
    const provider = createPrivatePreviewUrlInputProvider();
    const input = provider(createGlobalContextMock(), 'step-id');
    expect(input.id).toBe('private_preview_url');
    expect(input.required).toBe(false);
    expect(input.allowedValueTypeName).toBe(BuildStepInputValueTypeName.STRING);
  });
});

describe(createFrameAncestorsInputProvider, () => {
  it('accepts an optional JSON list of origins from the session job', () => {
    const input = createFrameAncestorsInputProvider()(createGlobalContextMock(), 'step-id');
    expect(input).toMatchObject({
      id: 'frame_ancestors',
      required: false,
      allowedValueTypeName: BuildStepInputValueTypeName.JSON,
    });
  });
});

describe(parseFrameAncestorsInput, () => {
  it('defaults to no extra origins when the step declares nothing', () => {
    expect(parseFrameAncestorsInput(undefined)).toEqual([]);
  });

  it('returns the origins as given', () => {
    expect(
      parseFrameAncestorsInput(['https://embed.example.test', 'https://*.example.test'])
    ).toEqual(['https://embed.example.test', 'https://*.example.test']);
  });

  it.each([['https://embed.example.test'], [['https://embed.example.test', '']], [[1]]])(
    'rejects %j',
    value => {
      expect(() => parseFrameAncestorsInput(value)).toThrow(
        'Input "frame_ancestors" must be an array of non-empty strings, one origin each.'
      );
    }
  );
});

describe(createCorsOriginsInputProvider, () => {
  it('accepts an optional JSON list of origins from the session job', () => {
    const input = createCorsOriginsInputProvider()(createGlobalContextMock(), 'step-id');
    expect(input).toMatchObject({
      id: 'cors_origins',
      required: false,
      allowedValueTypeName: BuildStepInputValueTypeName.JSON,
    });
  });
});

describe(parseCorsOriginsInput, () => {
  it('defaults to no extra origins and returns the origins as given', () => {
    expect(parseCorsOriginsInput(undefined)).toEqual([]);
    expect(parseCorsOriginsInput(['https://app.example.test'])).toEqual([
      'https://app.example.test',
    ]);
  });

  it('rejects anything but a list of non-empty strings', () => {
    expect(() => parseCorsOriginsInput(['https://app.example.test', ''])).toThrow(
      'Input "cors_origins" must be an array of non-empty strings, one origin each.'
    );
  });
});

describe(corsOriginArgs, () => {
  it('repeats the flag once per origin', () => {
    expect(corsOriginArgs(['https://a.example.test', 'https://b.example.test'])).toEqual([
      '--cors-origin',
      'https://a.example.test',
      '--cors-origin',
      'https://b.example.test',
    ]);
    expect(corsOriginArgs([])).toEqual([]);
  });
});

describe(frameAncestorArgs, () => {
  it('repeats the flag once per origin', () => {
    expect(frameAncestorArgs(['https://a.example.test', 'https://b.example.test'])).toEqual([
      '--frame-ancestor',
      'https://a.example.test',
      '--frame-ancestor',
      'https://b.example.test',
    ]);
    expect(frameAncestorArgs([])).toEqual([]);
  });
});

describe(parseServeSimLaunchInputs, () => {
  const darwin = { runtimePlatform: BuildRuntimePlatform.DARWIN };

  it('reads the launch identifier, arguments and URL', () => {
    expect(
      parseServeSimLaunchInputs(
        {
          launchAppIdentifier: 'host.exp.Exponent',
          launchArgs: ['-EXDevMenuIsOnboardingFinished', '1'],
          openUrl: 'exp://127.0.0.1:8081',
        },
        darwin
      )
    ).toEqual({
      launchAppIdentifier: 'host.exp.Exponent',
      launchArgs: ['-EXDevMenuIsOnboardingFinished', '1'],
      openUrl: 'exp://127.0.0.1:8081',
    });
  });

  it('defaults to no launch when the step declares nothing', () => {
    expect(parseServeSimLaunchInputs({}, { runtimePlatform: BuildRuntimePlatform.LINUX })).toEqual({
      launchAppIdentifier: undefined,
      launchArgs: [],
      openUrl: undefined,
    });
  });

  it('rejects launch arguments that are not a list', () => {
    expect(() =>
      parseServeSimLaunchInputs(
        {
          launchAppIdentifier: 'host.exp.Exponent',
          launchArgs: 'oops',
        },
        darwin
      )
    ).toThrow('must be an array of strings');
  });

  it('rejects launch arguments that are not all strings', () => {
    expect(() =>
      parseServeSimLaunchInputs(
        {
          launchAppIdentifier: 'host.exp.Exponent',
          launchArgs: ['-flag', 1],
        },
        darwin
      )
    ).toThrow('must be an array of strings');
  });

  it('rejects launch arguments with no application to launch', () => {
    expect(() => parseServeSimLaunchInputs({ launchArgs: ['-flag'] }, darwin)).toThrow(
      'Pass "launch_app_identifier"'
    );
  });

  it('rejects a URL with no application to open it in', () => {
    expect(() => parseServeSimLaunchInputs({ openUrl: 'exp://127.0.0.1:8081' }, darwin)).toThrow(
      'Pass "launch_app_identifier"'
    );
  });

  it('rejects an identifier that resolved to an empty string', () => {
    expect(() => parseServeSimLaunchInputs({ launchAppIdentifier: '' }, darwin)).toThrow(
      'must be a non-empty string'
    );
  });

  it('rejects a URL that is not a URL', () => {
    expect(() =>
      parseServeSimLaunchInputs(
        { launchAppIdentifier: 'host.exp.Exponent', openUrl: 'not a url' },
        darwin
      )
    ).toThrow('must be a valid URL');
  });

  it('raises a user error, not a platform error', () => {
    expect(() => parseServeSimLaunchInputs({ launchAppIdentifier: '' }, darwin)).toThrow(UserError);
    try {
      parseServeSimLaunchInputs({ launchAppIdentifier: '' }, darwin);
    } catch (error) {
      expect((error as UserError).errorCode).toBe('EAS_LAUNCH_APPLICATION_INVALID_INPUT');
    }
  });

  it('rejects a launch on a session that does not run an iOS simulator', () => {
    expect(() =>
      parseServeSimLaunchInputs(
        { launchAppIdentifier: 'host.exp.Exponent' },
        { runtimePlatform: BuildRuntimePlatform.LINUX }
      )
    ).toThrow('runs on linux');
  });
});

describe(describeServeSimLaunch, () => {
  it('says nothing when there is no application to launch', () => {
    expect(describeServeSimLaunch({ launchArgs: [] })).toBeNull();
  });

  it('names only the application when there are no arguments or URL', () => {
    expect(describeServeSimLaunch({ launchAppIdentifier: 'host.exp.Exponent' })).toBe(
      'serve-sim will launch host.exp.Exponent.'
    );
  });

  it('names the application, its arguments and the URL', () => {
    expect(
      describeServeSimLaunch({
        launchAppIdentifier: 'host.exp.Exponent',
        launchArgs: ['-flag', '1'],
        openUrl: 'exp://127.0.0.1:8081',
      })
    ).toBe(
      'serve-sim will launch host.exp.Exponent with arguments ["-flag","1"], then open exp://127.0.0.1:8081.'
    );
  });
});

it('only pins hosts when a valid device ID is supplied', () => {
  const udid = 'AAAAAAAA-AAAA-AAAA-AAAA-AAAAAAAAAAAA';
  expect(createServeSimArgs({ port: 4321, iosSimulatorUdid: udid })).toEqual(
    expect.arrayContaining(['--single-device', udid])
  );
  for (const iosSimulatorUdid of [undefined, '', 'booted', 'iPhone 17']) {
    expect(createServeSimArgs({ port: 4321, iosSimulatorUdid })).not.toContain('--single-device');
  }
  expect(createExpoDeviceHubArgs({ port: 4321, device: 'emulator-5554' })).toEqual(
    expect.arrayContaining(['--single-device', 'emulator-5554'])
  );
  for (const device of [undefined, '', 'all', 'booted', 'invalid serial']) {
    expect(createExpoDeviceHubArgs({ port: 4321, device })).not.toContain('--single-device');
  }
});

describe(createServeSimArgs, () => {
  it('uses the latest Expo package and applies the EAS streaming policy', () => {
    expect(
      createServeSimArgs({
        port: 4321,
        turnArgs: ['--turn-url', 'turns:turn.example.test:443'],
      })
    ).toEqual([
      '@expo/serve-sim@latest',
      '--port',
      '4321',
      '--host',
      '127.0.0.1',
      '--require-token',
      '--transport',
      'webrtc',
      '--webrtc-codec',
      'h264',
      '--max-dimension',
      '1600',
      '--mjpeg-quality',
      '0.55',
      '--video-bitrate',
      '10000000',
      '--video-fps',
      '60',
      '--turn-url',
      'turns:turn.example.test:443',
    ]);
  });

  it('appends the website args after the TURN args when provided', () => {
    const args = createServeSimArgs({
      port: 4321,
      turnArgs: ['--turn-url', 'turns:turn.example.test:443'],
      websiteArgs: ['--cors-origin', 'https://expo.dev'],
    });
    expect(args.slice(-4)).toEqual([
      '--turn-url',
      'turns:turn.example.test:443',
      '--cors-origin',
      'https://expo.dev',
    ]);
  });

  it('appends the session frame ancestors after the website args', () => {
    const args = createServeSimArgs({
      port: 4321,
      websiteArgs: ['--frame-ancestor', 'https://expo.dev'],
      frameAncestorArgs: ['--frame-ancestor', 'https://embed.example.test'],
      corsOriginArgs: ['--cors-origin', 'https://app.example.test'],
      shareUrl: 'https://expo.dev/simulator-preview/preview-id',
    });
    expect(args.slice(-8)).toEqual([
      '--frame-ancestor',
      'https://expo.dev',
      '--frame-ancestor',
      'https://embed.example.test',
      '--cors-origin',
      'https://app.example.test',
      '--share-url',
      'https://expo.dev/simulator-preview/preview-id',
    ]);
  });

  it('pins the requested package version', () => {
    expect(createServeSimArgs({ port: 4321, packageVersion: '0.1.38' })[0]).toBe(
      '@expo/serve-sim@0.1.38'
    );
  });

  it('pins a dist-tag', () => {
    expect(createServeSimArgs({ port: 4321, packageVersion: 'next' })[0]).toBe(
      '@expo/serve-sim@next'
    );
  });

  it('appends --share-url after the website args', () => {
    const args = createServeSimArgs({
      port: 4321,
      websiteArgs: ['--cors-origin', 'https://expo.dev', '--frame-ancestor', 'https://expo.dev'],
      shareUrl: 'https://expo.dev/simulator-preview/abc',
    });
    expect(args.slice(-4)).toEqual([
      '--frame-ancestor',
      'https://expo.dev',
      '--share-url',
      'https://expo.dev/simulator-preview/abc',
    ]);
  });

  it('disables the native Share button only when requested', () => {
    expect(createServeSimArgs({ port: 4321, disableShare: true })).toContain('--disable-share');
    expect(createServeSimArgs({ port: 4321, disableShare: false })).not.toContain(
      '--disable-share'
    );
    expect(createServeSimArgs({ port: 4321 })).not.toContain('--disable-share');
  });

  it('appends the launch flags after the streaming policy', () => {
    const args = createServeSimArgs({
      port: 4321,
      launchAppIdentifier: 'host.exp.Exponent',
      launchArgs: ['-EXDevMenuIsOnboardingFinished', '1'],
      openUrl: 'exp://127.0.0.1:8081',
    });
    expect(args.slice(-8)).toEqual([
      '--launch-app-identifier',
      'host.exp.Exponent',
      '--launch-arg',
      '-EXDevMenuIsOnboardingFinished',
      '--launch-arg',
      '1',
      '--open-url',
      'exp://127.0.0.1:8081',
    ]);
  });

  it('omits the launch flags when there is no application to launch', () => {
    const args = createServeSimArgs({ port: 4321 });
    expect(args.some(argument => argument.startsWith('--launch'))).toBe(false);
    expect(args).not.toContain('--open-url');
  });

  it('omits --network-capture by default', () => {
    expect(createServeSimArgs({ port: 4321 })).not.toContain('--network-capture');
    expect(createServeSimArgs({ port: 4321, networkCapture: false })).not.toContain(
      '--network-capture'
    );
  });

  it('passes a capture proxy as one argument, including when capture will be enabled later', () => {
    const proxy = 'http://user:p%40ss%20word@proxy.example:8899';
    const args = createServeSimArgs({ port: 4321, networkCaptureProxy: proxy });
    expect(args.slice(-2)).toEqual(['--network-capture-proxy', proxy]);
    expect(args).not.toContain('--network-capture');
    expect(createServeSimArgs({ port: 4321 })).not.toContain('--network-capture-proxy');
  });

  it('appends --network-capture when enabled, which also covers an already booted simulator', () => {
    const args = createServeSimArgs({ port: 4321, networkCapture: true });
    expect(args).toContain('--network-capture');
    expect(args).not.toContain('--enable');
  });

  it('repeats --network-capture-field once per requested field', () => {
    expect(
      createServeSimArgs({
        port: 4321,
        networkCapture: true,
        networkCaptureFields: ['header', 'query'],
      })
    ).toEqual(
      expect.arrayContaining([
        '--network-capture',
        '--network-capture-field',
        'header',
        '--network-capture-field',
        'query',
      ])
    );
  });

  it('keeps capture metadata-only when no field is requested', () => {
    expect(createServeSimArgs({ port: 4321, networkCapture: true })).not.toContain(
      '--network-capture-field'
    );
  });

  it('does not pass fields when capture itself is off', () => {
    expect(
      createServeSimArgs({ port: 4321, networkCapture: false, networkCaptureFields: ['header'] })
    ).not.toContain('--network-capture-field');
  });

  it('rejects network capture on a runtime that has no serve-sim', () => {
    expect(() =>
      parseNetworkCaptureInputs(
        { networkCapture: true },
        { runtimePlatform: BuildRuntimePlatform.LINUX }
      )
    ).toThrow('this session runs on linux');
    expect(() =>
      parseNetworkCaptureInputs(
        { networkCaptureFields: ['header'] },
        { runtimePlatform: BuildRuntimePlatform.DARWIN }
      )
    ).toThrow('needs "network_capture: true"');
    expect(parseNetworkCaptureInputs({}, { runtimePlatform: BuildRuntimePlatform.LINUX })).toEqual({
      networkCapture: false,
      networkCaptureFields: [],
    });
    expect(
      parseNetworkCaptureInputs(
        { networkCapture: true, networkCaptureFields: ['header'] },
        { runtimePlatform: BuildRuntimePlatform.DARWIN }
      )
    ).toEqual({ networkCapture: true, networkCaptureFields: ['header'] });
  });

  it('rejects a step input that is not an array of strings', () => {
    // A JSON step input is whatever the workflow author wrote, so the shape has to be checked.
    expect(() => parseNetworkCaptureFieldsInput('header,query')).toThrow(UserError);
    expect(() => parseNetworkCaptureFieldsInput('header,query')).toThrow(
      /must be an array of strings/
    );
    expect(() => parseNetworkCaptureFieldsInput([1, 2])).toThrow(UserError);
    expect(parseNetworkCaptureFieldsInput(undefined)).toEqual([]);
    expect(parseNetworkCaptureFieldsInput(['header'])).toEqual(['header']);
  });
});

describe(createExpoDeviceHubArgs, () => {
  it('opts in to recording only when a directory is provided', () => {
    expect(createExpoDeviceHubArgs({ port: 4321 })).not.toContain('--android-recording-directory');
    expect(
      createExpoDeviceHubArgs({ port: 4321, recordingDirectory: '/tmp/recordings' }).slice(-2)
    ).toEqual(['--android-recording-directory', '/tmp/recordings']);
  });
  it('uses the latest Expo package and applies the EAS Android streaming policy', () => {
    expect(
      createExpoDeviceHubArgs({
        port: 4321,
        turnArgs: ['--turn-url', 'turns:turn.example.test:443'],
      })
    ).toEqual([
      'expo-device-hub@latest',
      '--port',
      '4321',
      '--host',
      '127.0.0.1',
      '--require-token',
      '--platform',
      'android',
      '--transport',
      'webrtc',
      '--webrtc-codec',
      'h264',
      '--webrtc-ice-policy',
      'all',
      '--max-dimension',
      '960',
      '--video-bitrate',
      '6000000',
      '--video-fps',
      '60',
      '--hide-sidebar',
      '--hide-boot-device',
      '--turn-url',
      'turns:turn.example.test:443',
    ]);
  });

  // The same website flags as serve-sim, after the TURN args.
  it('appends the website args after the TURN args when provided', () => {
    const args = createExpoDeviceHubArgs({
      port: 4321,
      turnArgs: ['--turn-url', 'turns:turn.example.test:443'],
      websiteArgs: ['--cors-origin', 'https://expo.dev', '--frame-ancestor', 'https://expo.dev'],
    });
    expect(args.slice(-6)).toEqual([
      '--turn-url',
      'turns:turn.example.test:443',
      '--cors-origin',
      'https://expo.dev',
      '--frame-ancestor',
      'https://expo.dev',
    ]);
  });

  it('appends the session frame ancestors after the website args', () => {
    const args = createExpoDeviceHubArgs({
      port: 4321,
      websiteArgs: ['--frame-ancestor', 'https://expo.dev'],
      frameAncestorArgs: ['--frame-ancestor', 'https://embed.example.test'],
      corsOriginArgs: ['--cors-origin', 'https://app.example.test'],
    });
    expect(args.slice(-6)).toEqual([
      '--frame-ancestor',
      'https://expo.dev',
      '--frame-ancestor',
      'https://embed.example.test',
      '--cors-origin',
      'https://app.example.test',
    ]);
  });

  it('pins the requested package version', () => {
    expect(createExpoDeviceHubArgs({ port: 4321, packageVersion: '0.7.0' })[0]).toBe(
      'expo-device-hub@0.7.0'
    );
  });
});

describe(websiteOriginArgs, () => {
  it('names only the production website by default', () => {
    expect(websiteOriginArgs({} as BuildStepEnv)).toEqual([
      '--cors-origin',
      'https://expo.dev',
      '--frame-ancestor',
      'https://expo.dev',
    ]);
  });

  it('names staging, its deploy previews and local website subdomains on staging', () => {
    const args = websiteOriginArgs({ EXPO_STAGING: '1' } as BuildStepEnv);
    expect(args).toEqual([
      '--cors-origin',
      'https://staging.expo.dev',
      '--frame-ancestor',
      'https://staging.expo.dev',
      '--cors-origin',
      'https://*.expo.dev',
      '--frame-ancestor',
      'https://*.expo.dev',
      '--cors-origin',
      'https://expo.test',
      '--frame-ancestor',
      'https://expo.test',
      '--cors-origin',
      'https://*.expo.test',
      '--frame-ancestor',
      'https://*.expo.test',
    ]);
  });

  it('names only https origins', () => {
    for (const env of [{}, { EXPO_STAGING: '1' }, { EXPO_LOCAL: '1' }]) {
      const args = websiteOriginArgs(env as BuildStepEnv);
      expect(args.filter(value => value.startsWith('http://'))).toEqual([]);
    }
  });

  it('names local website subdomains without the deploy-preview wildcard on local', () => {
    for (const env of [{ EXPO_LOCAL: '1' }, { EXPO_LOCAL: '1', EXPO_STAGING: '1' }]) {
      expect(websiteOriginArgs(env as BuildStepEnv)).toEqual([
        '--cors-origin',
        'https://expo.test',
        '--frame-ancestor',
        'https://expo.test',
        '--cors-origin',
        'https://*.expo.test',
        '--frame-ancestor',
        'https://*.expo.test',
      ]);
    }
  });
});

describe(waitForWebPreviewReadyAsync, () => {
  beforeEach(() => {
    jest.mocked(turtleFetch).mockReset();
    jest.mocked(sleepAsync).mockReset();
    jest.mocked(sleepAsync).mockResolvedValue(undefined);
  });

  it('waits for the stable readiness endpoint', async () => {
    jest
      .mocked(turtleFetch)
      .mockRejectedValueOnce(new Error('not ready'))
      .mockResolvedValueOnce({
        ok: true,
        status: 200,
        json: async () => ({ status: 'ready', device: 'DEVICE-A' }),
      } as unknown as Awaited<ReturnType<typeof turtleFetch>>);

    await waitForWebPreviewReadyAsync({
      previewServer: { pid: undefined, getOutput: () => '' },
      serverName: 'expo-device-hub',
      port: 4321,
      timeoutMs: 10_000,
    });

    expect(jest.mocked(turtleFetch)).toHaveBeenCalledTimes(2);
    expect(jest.mocked(turtleFetch)).toHaveBeenLastCalledWith(
      'http://127.0.0.1:4321/readyz',
      'GET',
      expect.objectContaining({ retries: 0 })
    );
    expect(sleepAsync).toHaveBeenCalledTimes(1);
    expect(sleepAsync).toHaveBeenCalledWith(250);
  });
});

describe(startNgrokTunnelAsync, () => {
  it.each(['rejected', 'stalled'] as const)(
    'bounds %s listener retirement and reuses the stop promise',
    async mode => {
      jest.useFakeTimers();
      try {
        const failure = new Error('close failed');
        const close = jest
          .fn()
          .mockImplementation(() =>
            mode === 'rejected' ? Promise.reject(failure) : new Promise<void>(() => {})
          );
        jest.mocked(ngrok.forward).mockResolvedValue({
          url: () => 'https://web-preview.example.test',
          close,
        } as never);
        const tunnel = await startNgrokTunnelAsync({
          port: 4321,
          subdomainPrefix: 'web-preview',
          baseDomain: 'eas-simulator.ngrok.dev',
          authtoken: 'token',
          logger: createLoggerMock(),
        });
        const stopping = tunnel.stopAsync();
        const assertion = expect(stopping).rejects.toThrow(/stop timed out after 4000ms/);
        expect(tunnel.stopAsync()).toBe(stopping);
        await jest.advanceTimersByTimeAsync(4_000);
        await assertion;
        await expect(tunnel.stopAsync()).rejects.toThrow();
        expect(close).toHaveBeenCalled();
      } finally {
        jest.useRealTimers();
      }
    }
  );

  it('uses a 128-bit capability hostname and exposes explicit cleanup', async () => {
    const close = jest.fn().mockResolvedValue(undefined);
    jest.mocked(ngrok.forward).mockResolvedValue({
      url: () => 'https://web-preview.example.test',
      close,
    } as never);

    const tunnel = await startNgrokTunnelAsync({
      port: 4321,
      subdomainPrefix: 'web-preview',
      baseDomain: 'eas-simulator.ngrok.dev',
      authtoken: 'token',
      logger: createLoggerMock(),
    });

    expect(ngrok.forward).toHaveBeenCalledWith(
      expect.objectContaining({
        addr: expect.any(Number),
        authtoken: 'token',
        domain: expect.stringMatching(/^web-preview-[a-f0-9]{32}\.eas-simulator\.ngrok\.dev$/),
      })
    );
    expect(tunnel.url).toBe('https://web-preview.example.test');
    expect(ngrok.forward).toHaveBeenCalledWith(
      expect.objectContaining({
        domain: `web-preview-${tunnel.subdomainId}.eas-simulator.ngrok.dev`,
      })
    );
    await tunnel.stopAsync();
    await tunnel.stopAsync();
    expect(close).toHaveBeenCalledTimes(1);
  });
});

describe('spawnDetached process group shutdown', () => {
  const env = {} as BuildStepEnv;

  beforeEach(() => {
    const spawned = Object.assign(Promise.resolve(undefined), {
      child: {
        pid: 4321,
        unref: jest.fn(),
        once: jest.fn((event, callback) => {
          if (event === 'close') {
            queueMicrotask(callback);
          }
        }),
      },
    });
    jest.mocked(spawn).mockReturnValue(spawned as never);
  });

  afterEach(() => {
    jest.restoreAllMocks();
  });

  it('waits for a detached child after its package-manager wrapper exits', async () => {
    let groupChecks = 0;
    const kill = jest.spyOn(process, 'kill').mockImplementation((pid, signal) => {
      if (pid === -4321 && signal === 0) {
        groupChecks += 1;
        if (groupChecks < 4) {
          return true;
        }
        throw new Error('Process group exited');
      }
      if (pid === -4321 && signal === 'SIGTERM') {
        return true;
      }
      throw new Error(`Unexpected process signal: ${pid} ${signal}`);
    });

    const detached = spawnDetached({ command: 'npx', args: [], env, stopGracePeriodMs: 90_000 });
    await detached.stopAsync();

    expect(jest.mocked(sleepAsync)).toHaveBeenCalledWith(100);
    expect(kill).toHaveBeenCalledWith(-4321, 'SIGTERM');
    expect(kill).not.toHaveBeenCalledWith(-4321, 'SIGKILL');
    expect(kill).not.toHaveBeenCalledWith(4321, 0);
  });

  it('kills a detached child that outlives the shutdown deadline', async () => {
    let killed = false;
    const kill = jest.spyOn(process, 'kill').mockImplementation((pid, signal) => {
      if (pid === -4321 && signal === 'SIGKILL') {
        killed = true;
      }
      if (killed && signal === 0) {
        throw Object.assign(new Error('Process group exited'), { code: 'ESRCH' });
      }
      return true;
    });

    const detached = spawnDetached({ command: 'npx', args: [], env, stopGracePeriodMs: 0 });
    await detached.stopAsync();

    expect(kill).toHaveBeenCalledWith(-4321, 'SIGTERM');
    expect(kill).toHaveBeenCalledWith(-4321, 'SIGKILL');
  });
});

describe(startDeviceSessionHostAsync, () => {
  const baseDomain = 'eas-simulator.ngrok.dev';
  const turnArgs = [
    '--turn-url',
    'turns:turn.example.test:443',
    '--turn-username',
    'turn-user',
    '--turn-credential',
    'turn-credential',
  ];
  const websiteArgs = ['--cors-origin', 'https://expo.dev', '--frame-ancestor', 'https://expo.dev'];
  const authtoken = 'ngrok-token';
  const env = {
    DEVICE_RUN_SESSION_ID: 'drs-id',
  } as unknown as BuildStepEnv;
  const hubStateFiles: string[] = [];

  beforeEach(() => {
    jest.mocked(uploadDeviceRunSessionScreenRecordingsAsync).mockReset();
    jest.mocked(spawn).mockReset();
    jest
      .mocked(ngrok.forward)
      .mockReset()
      .mockResolvedValue({
        url: () => 'https://preview.example.test',
        close: jest.fn().mockResolvedValue(undefined),
      } as never);
    jest.mocked(turtleFetch).mockReset();
    jest
      .mocked(readServeSimServersAsync)
      .mockResolvedValue([{ udid: 'device-id', url: 'http://127.0.0.1:1', token: 'tok-1' }]);

    const spawnPromise = Object.assign(Promise.resolve(undefined), {
      child: {
        pid: undefined,
        unref: jest.fn(),
        once: jest.fn((event, callback) => {
          if (event === 'close') {
            queueMicrotask(callback);
          }
        }),
      },
    });
    // expo-device-hub records its session token in `server-<port>.json` before it is ready.
    jest.mocked(spawn).mockImplementation(((_command: string, args: string[] = []) => {
      if (args.includes('--platform')) {
        const port = args[args.indexOf('--port') + 1];
        const file = path.join(EXPO_DEVICE_HUB_STATE_DIR, `server-${port}.json`);
        mkdirSync(EXPO_DEVICE_HUB_STATE_DIR, { recursive: true });
        writeFileSync(file, JSON.stringify({ pid: 1, port: Number(port), token: 'hub-token' }));
        hubStateFiles.push(file);
      }
      return spawnPromise;
    }) as never);

    jest.mocked(turtleFetch).mockImplementation(async url => {
      if (url.endsWith('/turn-ice-servers')) {
        return {
          ok: true,
          status: 200,
          json: async () => ({
            data: {
              iceServers: [
                {
                  urls: ['turns:turn.example.test:443'],
                  username: 'turn-user',
                  credential: 'turn-credential',
                },
              ],
            },
          }),
        } as unknown as Awaited<ReturnType<typeof turtleFetch>>;
      }
      return {
        ok: true,
        status: 200,
        json: async () => ({ status: 'ready', device: 'device-id' }),
      } as unknown as Awaited<ReturnType<typeof turtleFetch>>;
    });
  });

  afterEach(async () => {
    jest.restoreAllMocks();
    await Promise.all(hubStateFiles.splice(0).map(file => fs.rm(file, { force: true })));
  });

  it('gives serve-sim its recording grace period on shutdown', async () => {
    const spawnDetachedSpy = jest.spyOn(remoteDeviceRunSession, 'spawnDetached');
    const host = await startDeviceSessionHostAsync(createCtxMock(), {
      preview: { baseDomain, authtoken },
      runtimePlatform: BuildRuntimePlatform.DARWIN,
      env,
      logger: createLoggerMock(),
      timeoutMs: 10_000,
    });

    expect(spawnDetachedSpy).toHaveBeenCalledWith(
      expect.objectContaining({ stopGracePeriodMs: SERVE_SIM_STOP_GRACE_PERIOD_MS })
    );
    expect(spawnDetachedSpy.mock.calls[0][0].stopGracePeriodMs).toBeGreaterThanOrEqual(120_000);
    await host.finishAsync();
  });

  it.each([undefined, 'latest', '1.2.3'])(
    'passes private sharing flags directly to serve-sim version %s',
    async packageVersion => {
      const host = await startDeviceSessionHostAsync(createCtxMock(), {
        preview: { baseDomain, authtoken },
        runtimePlatform: BuildRuntimePlatform.DARWIN,
        env,
        logger: createLoggerMock(),
        timeoutMs: 10_000,
        packageVersion,
        disableShare: true,
      });

      const serveSimCalls = jest
        .mocked(spawn)
        .mock.calls.filter(([, args]) =>
          args.includes(`@expo/serve-sim@${packageVersion ?? 'latest'}`)
        );
      expect(serveSimCalls).toHaveLength(1);
      expect(serveSimCalls[0][1]).toContain('--disable-share');
      expect(serveSimCalls[0][1]).not.toContain('--share-url');
      await host.finishAsync();
    }
  );

  it('keeps the authenticated link out of serve-sim while retaining the public frame URL', async () => {
    jest.mocked(ngrok.forward).mockResolvedValue({
      url: () => 'https://preview.example.test',
      close: jest.fn().mockResolvedValue(undefined),
    } as never);
    const privatePreviewUrl =
      'https://expo.dev/accounts/owner/projects/app/simulator-sessions/session-id/preview';
    const host = await startDeviceSessionHostAsync(createCtxMock(), {
      preview: { baseDomain, authtoken },
      runtimePlatform: BuildRuntimePlatform.DARWIN,
      env,
      logger: createLoggerMock(),
      timeoutMs: 10_000,
      disableShare: true,
      privatePreviewUrl,
    });
    const preview = await host.openPreviewAsync();

    const serveSimArgs = jest
      .mocked(spawn)
      .mock.calls.find(([, args]) => args.includes('@expo/serve-sim@latest'))![1];
    expect(serveSimArgs).not.toContain('--share-url');
    expect(serveSimArgs).toContain('--disable-share');
    expect(preview.sharePageUrl).toBe(privatePreviewUrl);
    expect(preview.previewPageUrl).toMatch(
      /^https:\/\/expo\.dev\/simulator-preview\/[a-f0-9]{32}$/
    );
    await host.finishAsync();
  });

  it('does not expose a public share URL when a private job omits its authenticated URL', async () => {
    jest.mocked(ngrok.forward).mockResolvedValue({
      url: () => 'https://preview.example.test',
      close: jest.fn().mockResolvedValue(undefined),
    } as never);
    const host = await startDeviceSessionHostAsync(createCtxMock(), {
      preview: { baseDomain, authtoken },
      runtimePlatform: BuildRuntimePlatform.DARWIN,
      env,
      logger: createLoggerMock(),
      timeoutMs: 10_000,
      disableShare: true,
    });
    const preview = await host.openPreviewAsync();

    const serveSimArgs = jest
      .mocked(spawn)
      .mock.calls.find(([, args]) => args.includes('@expo/serve-sim@latest'))![1];
    expect(serveSimArgs).not.toContain('--share-url');
    expect(preview.sharePageUrl).toBeUndefined();
    expect(preview.previewPageUrl).toMatch(
      /^https:\/\/expo\.dev\/simulator-preview\/[a-f0-9]{32}$/
    );
    await host.finishAsync();
  });

  it('installs ffmpeg before starting expo-device-hub for Linux', async () => {
    const packageVersion = '1.2.3';
    const close = jest.fn().mockResolvedValue(undefined);
    jest.mocked(ngrok.forward).mockResolvedValue({
      url: () => 'https://android-preview.example.test',
      close,
    } as never);
    // `env` has no PATH, so the host installs ffmpeg.
    jest
      .mocked(spawn)
      .mockReturnValueOnce(Promise.resolve({}) as unknown as ReturnType<typeof spawn>)
      .mockReturnValueOnce(Promise.resolve({}) as unknown as ReturnType<typeof spawn>);

    const host = await startDeviceSessionHostAsync(createCtxMock(), {
      preview: { baseDomain, authtoken },
      runtimePlatform: BuildRuntimePlatform.LINUX,
      env,
      logger: createLoggerMock(),
      timeoutMs: 10_000,
      packageVersion,
    });
    const preview = await host.openPreviewAsync();

    const spawnCalls = jest.mocked(spawn).mock.calls;
    expect(spawnCalls[0]).toEqual([
      'sudo',
      ['apt-get', 'update'],
      expect.objectContaining({
        env: expect.objectContaining({ DEBIAN_FRONTEND: 'noninteractive' }),
      }),
    ]);
    expect(spawnCalls[1]).toEqual([
      'sudo',
      ['apt-get', 'install', '-y', 'ffmpeg'],
      expect.objectContaining({
        env: expect.objectContaining({ DEBIAN_FRONTEND: 'noninteractive' }),
      }),
    ]);
    expect(spawnCalls[2]).toEqual(['ffmpeg', ['-version'], { env }]);
    const expoDeviceHubCallIndex = spawnCalls.findIndex(([command]) => command === 'npx');
    expect(expoDeviceHubCallIndex).toBeGreaterThan(2);
    expect(jest.mocked(spawn).mock.invocationCallOrder[1]).toBeLessThan(
      jest.mocked(spawn).mock.invocationCallOrder[expoDeviceHubCallIndex]
    );
    const [command, args] = spawnCalls[expoDeviceHubCallIndex];
    const port = Number(args[args.indexOf('--port') + 1]);
    expect(port).toBeGreaterThan(0);
    expect(command).toBe('npx');
    expect(args).toContain('--android-recording-directory');
    const recordingDirectory = args[args.indexOf('--android-recording-directory') + 1];
    expect(args).toEqual([
      '--yes',
      ...createExpoDeviceHubArgs({
        port,
        turnArgs,
        websiteArgs,
        packageVersion,
        recordingDirectory,
      }),
    ]);
    expect(ngrok.forward).toHaveBeenCalledWith(
      expect.objectContaining({ addr: expect.any(Number) })
    );
    expect(ngrok.forward).not.toHaveBeenCalledWith(expect.objectContaining({ addr: port }));
    expect(preview.apiUrl).toBe('https://android-preview.example.test');

    await host.finishAsync();
    await fs.rm(recordingDirectory, { recursive: true, force: true });
    expect(close).toHaveBeenCalledTimes(1);
  });

  it('carries the serve-sim session token for Darwin', async () => {
    jest.mocked(ngrok.forward).mockResolvedValue({
      url: () => 'https://preview.example.test',
      close: jest.fn().mockResolvedValue(undefined),
    } as never);

    const host = await startDeviceSessionHostAsync(createCtxMock(), {
      preview: { baseDomain, authtoken },
      runtimePlatform: BuildRuntimePlatform.DARWIN,
      env,
      logger: createLoggerMock(),
      timeoutMs: 10_000,
    });
    const preview = await host.openPreviewAsync();

    expect(preview.previewToken).toBe('tok-1');
    expect(preview.apiUrl).toBe('https://preview.example.test');
    expect(preview.sharePageUrl).toBe(preview.previewPageUrl);
    const serveSimArgs = jest
      .mocked(spawn)
      .mock.calls.find(([, args]) => args.includes('@expo/serve-sim@latest'))![1];
    expect(serveSimArgs[serveSimArgs.indexOf('--share-url') + 1]).toBe(preview.previewPageUrl);
    expect(serveSimArgs).not.toContain('--disable-share');
  });

  it.each([
    [{}, 'https://expo.dev'],
    [{ EXPO_STAGING: '1' }, 'https://staging.expo.dev'],
    [{ EXPO_LOCAL: '1' }, 'https://expo.test'],
  ])('points the preview page at the website for the stage the worker runs in', (stage, origin) => {
    expect(websiteOrigin({ ...env, ...stage })).toBe(origin);
    expect(simulatorPreviewPageUrl({ ...env, ...stage }, 'abc')).toBe(
      `${origin}/simulator-preview/abc`
    );
  });

  it('points the preview URL at the website page for the tunnel', async () => {
    jest.mocked(ngrok.forward).mockResolvedValue({
      url: () => 'https://preview.example.test',
      close: jest.fn().mockResolvedValue(undefined),
    } as never);

    const host = await startDeviceSessionHostAsync(createCtxMock(), {
      preview: { baseDomain, authtoken },
      runtimePlatform: BuildRuntimePlatform.DARWIN,
      env: { ...env, EXPO_STAGING: '1' },
      logger: createLoggerMock(),
      timeoutMs: 10_000,
    });
    const preview = await host.openPreviewAsync();

    expect(preview.previewPageUrl).toMatch(
      /^https:\/\/staging\.expo\.dev\/simulator-preview\/[a-f0-9]{32}$/
    );
    const previewId = preview.previewPageUrl.split('/').at(-1);
    expect(ngrok.forward).toHaveBeenCalledWith(
      expect.objectContaining({ domain: `web-preview-${previewId}.${baseDomain}` })
    );
  });

  // serve-sim is always launched with --require-token, so a missing token means it is running
  // ungated on a public tunnel. Failing beats handing out a preview that is dead or unprotected.
  it('fails for Darwin when serve-sim reports no token', async () => {
    jest
      .mocked(readServeSimServersAsync)
      .mockResolvedValue([{ udid: 'device-id', url: 'http://127.0.0.1:1' }]);

    await expect(
      startDeviceSessionHostAsync(createCtxMock(), {
        preview: { baseDomain, authtoken },
        runtimePlatform: BuildRuntimePlatform.DARWIN,
        env,
        logger: createLoggerMock(),
        timeoutMs: 10_000,
      })
    ).rejects.toThrow(/wrote no session token/);
  });

  // expo-device-hub records its token in a state file, as serve-sim does.
  it('carries the expo-device-hub session token for Linux', async () => {
    jest.mocked(readServeSimServersAsync).mockResolvedValue([]);
    jest.mocked(ngrok.forward).mockResolvedValue({
      url: () => 'https://android-preview.example.test',
      close: jest.fn().mockResolvedValue(undefined),
    } as never);

    const host = await startDeviceSessionHostAsync(createCtxMock(), {
      preview: { baseDomain, authtoken },
      runtimePlatform: BuildRuntimePlatform.LINUX,
      env,
      logger: createLoggerMock(),
      timeoutMs: 10_000,
    });
    const preview = await host.openPreviewAsync();

    expect(preview.previewToken).toBe('hub-token');
    const [, args] = jest.mocked(spawn).mock.calls.find(([command]) => command === 'npx')!;
    expect(args).toContain('--require-token');
    await host.finishAsync();
  });

  it('starts serve-sim for Darwin with its metrics policy and cleans up the preview resources', async () => {
    const packageVersion = '4.5.6';
    const close = jest.fn().mockResolvedValue(undefined);
    jest.mocked(ngrok.forward).mockResolvedValue({
      url: () => 'https://ios-preview.example.test',
      close,
    } as never);

    const host = await startDeviceSessionHostAsync(createCtxMock(), {
      preview: { baseDomain, authtoken },
      runtimePlatform: BuildRuntimePlatform.DARWIN,
      env,
      logger: createLoggerMock(),
      timeoutMs: 10_000,
      packageVersion,
    });
    const preview = await host.openPreviewAsync();

    const [command, args] = jest.mocked(spawn).mock.calls[0];
    const port = Number(args[args.indexOf('--port') + 1]);
    expect(port).toBeGreaterThan(0);
    expect(command).toBe('npx');
    expect(args).toEqual([
      '--yes',
      ...createServeSimArgs({
        port,
        turnArgs,
        websiteArgs,
        shareUrl: preview.previewPageUrl,
        packageVersion,
      }),
    ]);
    expect(ngrok.forward).toHaveBeenCalledWith(
      expect.objectContaining({ addr: expect.any(Number) })
    );
    expect(ngrok.forward).not.toHaveBeenCalledWith(expect.objectContaining({ addr: port }));
    expect(preview.apiUrl).toBe('https://ios-preview.example.test');

    await host.finishAsync();
    expect(close).toHaveBeenCalledTimes(1);
  });

  it('launches serve-sim with bun x when EAS_OVERRIDE_PACKAGE_MANAGER is bun', async () => {
    const usePackage = jest.spyOn(IosSimulatorRecordingUtils, 'useServeSimPackage');
    const close = jest.fn().mockResolvedValue(undefined);
    jest.mocked(ngrok.forward).mockResolvedValue({
      url: () => 'https://ios-preview.example.test',
      close,
    } as never);

    const bunEnv = { ...env, EAS_OVERRIDE_PACKAGE_MANAGER: 'bun' };
    const host = await startDeviceSessionHostAsync(createCtxMock(), {
      preview: { baseDomain, authtoken },
      runtimePlatform: BuildRuntimePlatform.DARWIN,
      env: bunEnv,
      logger: createLoggerMock(),
      timeoutMs: 10_000,
      packageVersion: '4.5.6',
    });
    const preview = await host.openPreviewAsync();

    const [command, args] = jest.mocked(spawn).mock.calls[0];
    const port = Number(args[args.indexOf('--port') + 1]);
    expect(command).toBe('bun');
    expect(args).toEqual([
      'x',
      ...createServeSimArgs({
        port,
        turnArgs,
        websiteArgs,
        shareUrl: preview.previewPageUrl,
        packageVersion: '4.5.6',
      }),
    ]);
    expect(usePackage).toHaveBeenCalledWith('@expo/serve-sim@4.5.6');

    await host.finishAsync();
    expect(close).toHaveBeenCalledTimes(1);
  });

  it('launches serve-sim with bun x when EAS_FALLBACK_PACKAGE_MANAGER is bun', async () => {
    const close = jest.fn().mockResolvedValue(undefined);
    jest.mocked(ngrok.forward).mockResolvedValue({
      url: () => 'https://ios-preview.example.test',
      close,
    } as never);

    const host = await startDeviceSessionHostAsync(createCtxMock(), {
      preview: { baseDomain, authtoken },
      runtimePlatform: BuildRuntimePlatform.DARWIN,
      env: { ...env, EAS_FALLBACK_PACKAGE_MANAGER: 'bun' },
      logger: createLoggerMock(),
      timeoutMs: 10_000,
    });
    const preview = await host.openPreviewAsync();

    const [command, args] = jest.mocked(spawn).mock.calls[0];
    const port = Number(args[args.indexOf('--port') + 1]);
    expect(command).toBe('bun');
    expect(args).toEqual([
      'x',
      ...createServeSimArgs({
        port,
        turnArgs,
        websiteArgs,
        shareUrl: preview.previewPageUrl,
      }),
    ]);

    await host.finishAsync();
    expect(close).toHaveBeenCalledTimes(1);
  });

  it('hands the launch options to serve-sim on Darwin', async () => {
    jest.mocked(ngrok.forward).mockResolvedValue({
      url: () => 'https://ios-preview.example.test',
      close: jest.fn().mockResolvedValue(undefined),
    } as never);

    const host = await startDeviceSessionHostAsync(createCtxMock(), {
      preview: { baseDomain, authtoken },
      runtimePlatform: BuildRuntimePlatform.DARWIN,
      env,
      logger: createLoggerMock(),
      timeoutMs: 10_000,
      launchAppIdentifier: 'host.exp.Exponent',
      launchArgs: ['-EXDevMenuIsOnboardingFinished', '1'],
      openUrl: 'exp://127.0.0.1:8081',
    });
    await host.finishAsync();

    const [, args] = jest.mocked(spawn).mock.calls[0];
    expect(args.slice(-8)).toEqual([
      '--launch-app-identifier',
      'host.exp.Exponent',
      '--launch-arg',
      '-EXDevMenuIsOnboardingFinished',
      '--launch-arg',
      '1',
      '--open-url',
      'exp://127.0.0.1:8081',
    ]);
  });

  it('refuses to launch an application on Linux, where expo-device-hub cannot', async () => {
    await expect(
      startDeviceSessionHostAsync(createCtxMock(), {
        preview: { baseDomain, authtoken },
        runtimePlatform: BuildRuntimePlatform.LINUX,
        env,
        logger: createLoggerMock(),
        timeoutMs: 10_000,
        launchAppIdentifier: 'host.exp.Exponent',
      })
    ).rejects.toThrow('Cannot launch host.exp.Exponent');
    expect(spawn).not.toHaveBeenCalled();
  });
});

describe(turnIceServersToWebPreviewArgs, () => {
  it('returns no args for an empty ICE server list', () => {
    expect(turnIceServersToWebPreviewArgs([])).toEqual([]);
  });

  it('builds --stun-url and --turn-url flags from Cloudflare ICE servers', () => {
    expect(
      turnIceServersToWebPreviewArgs([
        { urls: ['stun:stun.cloudflare.com:3478', 'stun:stun.cloudflare.com:53'] },
        {
          urls: [
            'turn:turn.cloudflare.com:3478?transport=udp',
            'turns:turn.cloudflare.com:443?transport=tcp',
          ],
          username: 'user-123',
          credential: 'cred-456',
        },
      ])
    ).toEqual([
      '--stun-url',
      'stun:stun.cloudflare.com:3478,stun:stun.cloudflare.com:53',
      '--turn-url',
      'turn:turn.cloudflare.com:3478?transport=udp,turns:turn.cloudflare.com:443?transport=tcp',
      '--turn-username',
      'user-123',
      '--turn-credential',
      'cred-456',
    ]);
  });

  it('emits only --turn-url flags when no credential-less (STUN) entry is present', () => {
    expect(
      turnIceServersToWebPreviewArgs([
        {
          urls: ['turns:turn.cloudflare.com:443?transport=tcp'],
          username: 'u',
          credential: 'c',
        },
      ])
    ).toEqual([
      '--turn-url',
      'turns:turn.cloudflare.com:443?transport=tcp',
      '--turn-username',
      'u',
      '--turn-credential',
      'c',
    ]);
  });

  it('emits only --stun-url when there is no credentialed TURN entry', () => {
    expect(turnIceServersToWebPreviewArgs([{ urls: ['stun:stun.cloudflare.com:3478'] }])).toEqual([
      '--stun-url',
      'stun:stun.cloudflare.com:3478',
    ]);
  });
});

describe(fetchWebPreviewTurnArgsAsync, () => {
  beforeEach(() => {
    jest.mocked(turtleFetch).mockReset();
  });

  it('requests TURN ICE servers from the device run session worker API and returns web preview args', async () => {
    jest.mocked(turtleFetch).mockResolvedValue(
      workerApiResponse({
        iceServers: [
          { urls: ['stun:stun.cloudflare.com:3478'] },
          {
            urls: ['turns:turn.cloudflare.com:443?transport=tcp'],
            username: 'u',
            credential: 'c',
          },
        ],
      })
    );

    const args = await fetchWebPreviewTurnArgsAsync(createCtxMock(), {
      logger: createLoggerMock(),
    });

    expect(args).toEqual([
      '--stun-url',
      'stun:stun.cloudflare.com:3478',
      '--turn-url',
      'turns:turn.cloudflare.com:443?transport=tcp',
      '--turn-username',
      'u',
      '--turn-credential',
      'c',
    ]);
    expect(jest.mocked(turtleFetch)).toHaveBeenCalledWith(
      `${DEVICE_RUN_SESSION_WORKER_URL}turn-ice-servers`,
      'POST',
      expect.objectContaining({
        headers: { [DEVICE_RUN_SESSION_TOKEN_HEADER]: DEVICE_RUN_SESSION_TOKEN },
      })
    );
  });

  it('returns [] and warns when the request fails so the web preview falls back to P2P/STUN', async () => {
    jest.mocked(turtleFetch).mockRejectedValue(new Error('boom'));
    const logger = createLoggerMock();

    const args = await fetchWebPreviewTurnArgsAsync(createCtxMock(), { logger });

    expect(args).toEqual([]);
    expect(logger.warn).toHaveBeenCalled();
    expect(jest.mocked(Sentry).capture).toHaveBeenCalled();
  });

  it('returns [] and warns when the job has no device run session token', async () => {
    const logger = createLoggerMock();

    const args = await fetchWebPreviewTurnArgsAsync(createCtxMock({ withToken: false }), {
      logger,
    });

    expect(args).toEqual([]);
    expect(logger.warn).toHaveBeenCalledWith(
      {
        err: expect.objectContaining({
          message: expect.stringMatching(
            /^This device run session job has no EAS_DEVICE_RUN_SESSION_TOKEN secret\./
          ),
        }),
      },
      'Could not fetch Cloudflare TURN ICE servers; the web preview will fall back to P2P/STUN.'
    );
    expect(jest.mocked(turtleFetch)).not.toHaveBeenCalled();
  });
});

describe(waitForDeviceRunSessionStoppedAsync, () => {
  const durationTimeout = {} as NodeJS.Timeout;

  beforeEach(() => {
    jest.mocked(Sentry).capture.mockReset();
    jest.mocked(setTimeoutCallback).mockReset();
    jest.mocked(setTimeoutCallback).mockReturnValue(durationTimeout);
    jest.mocked(clearTimeoutCallback).mockReset();
    jest.mocked(setTimeoutAsync).mockReset();
    jest.mocked(setTimeoutAsync).mockResolvedValue(undefined);
  });

  it('continues polling until the device run session is stopped', async () => {
    const ctx = createStatusCtxMock([{ status: 'in-progress' }, { status: 'stopped' }]);
    const logger = createLoggerMock();

    await waitForDeviceRunSessionStoppedAsync({
      ctx,
      deviceRunSessionId: 'drs-id',
      logger,
    });

    expect(workerApiCallCount('session')).toBe(2);
    expect(logger.info).toHaveBeenCalledWith('Device run session drs-id was stopped.');
    expect(setTimeoutCallback).not.toHaveBeenCalled();
  });

  it('polls the session status through the worker API with the abort signal', async () => {
    const ctx = createStatusCtxMock([{ status: 'stopped' }]);

    await waitForDeviceRunSessionStoppedAsync({
      ctx,
      deviceRunSessionId: 'drs-id',
      logger: createLoggerMock(),
    });

    expect(jest.mocked(turtleFetch)).toHaveBeenCalledWith(
      `${DEVICE_RUN_SESSION_WORKER_URL}session`,
      'GET',
      expect.objectContaining({
        headers: { [DEVICE_RUN_SESSION_TOKEN_HEADER]: DEVICE_RUN_SESSION_TOKEN },
        signal: expect.any(AbortSignal),
        timeout: 30_000,
      })
    );
  });

  it('keeps polling while the session status is new', async () => {
    const ctx = createStatusCtxMock([{ status: 'new' }, { status: 'stopped' }]);

    await waitForDeviceRunSessionStoppedAsync({
      ctx,
      deviceRunSessionId: 'drs-id',
      logger: createLoggerMock(),
    });

    expect(workerApiCallCount('session')).toBe(2);
  });

  it('fails with a system error when the job has no device run session token', async () => {
    const error = await waitForDeviceRunSessionStoppedAsync({
      ctx: createCtxMock({ withToken: false }),
      deviceRunSessionId: 'drs-id',
      logger: createLoggerMock(),
    }).catch(err => err);

    expect(error).toBeInstanceOf(SystemError);
    expect(error.message).toMatch(
      /^This device run session job has no EAS_DEVICE_RUN_SESSION_TOKEN secret\./
    );
    expect(jest.mocked(turtleFetch)).not.toHaveBeenCalled();
  });

  it('stops the session with max_duration when the maximum duration elapses', async () => {
    const ctx = createStatusCtxMock([{ status: 'in-progress' }]);
    const logger = createLoggerMock();
    const waitPromise = waitForDeviceRunSessionStoppedAsync({
      ctx,
      deviceRunSessionId: 'drs-id',
      logger,
      maxDurationSeconds: 1,
    });

    expect(setTimeoutCallback).toHaveBeenCalledWith(expect.any(Function), 1_000);
    const durationTimeoutCallback = jest.mocked(setTimeoutCallback).mock.calls[0][0];
    durationTimeoutCallback();
    await waitPromise;

    expect(workerApiCallCount('session')).toBe(1);
    expect(logger.info).toHaveBeenCalledWith(
      'Device run session drs-id reached its maximum duration.'
    );
    expect(stopRequestBodies()).toEqual([{ reason: 'max_duration' }]);
    expect(clearTimeoutCallback).toHaveBeenCalledWith(durationTimeout);
  });

  it('stops with max_duration when the maximum duration interrupts a status poll', async () => {
    const ctx = createStatusCtxMock([{ error: new Error('The operation was aborted.') }]);
    const waitPromise = waitForDeviceRunSessionStoppedAsync({
      ctx,
      deviceRunSessionId: 'drs-id',
      logger: createLoggerMock(),
      maxDurationSeconds: 1,
    });

    jest.mocked(setTimeoutCallback).mock.calls[0][0]();
    await waitPromise;

    expect(stopRequestBodies()).toEqual([{ reason: 'max_duration' }]);
  });

  it('does not stop the session when the build step is canceled', async () => {
    const ctx = createStatusCtxMock([{ status: 'in-progress' }]);
    const abortController = new AbortController();
    const waitPromise = waitForDeviceRunSessionStoppedAsync({
      ctx,
      deviceRunSessionId: 'drs-id',
      logger: createLoggerMock(),
      maxDurationSeconds: 1,
      signal: abortController.signal,
    });

    abortController.abort();
    jest.mocked(setTimeoutCallback).mock.calls[0][0]();
    await waitPromise;

    expect(workerApiCallCount('stop')).toBe(0);
  });

  it('clears the duration timeout when the session stops first', async () => {
    await waitForDeviceRunSessionStoppedAsync({
      ctx: createStatusCtxMock([{ status: 'stopped' }]),
      deviceRunSessionId: 'drs-id',
      logger: createLoggerMock(),
      maxDurationSeconds: 30,
    });

    expect(clearTimeoutCallback).toHaveBeenCalledWith(durationTimeout);
  });

  it('does not poll when the build step is already aborted', async () => {
    const ctx = createStatusCtxMock([]);
    const abortController = new AbortController();
    abortController.abort();

    await waitForDeviceRunSessionStoppedAsync({
      ctx,
      deviceRunSessionId: 'drs-id',
      logger: createLoggerMock(),
      maxDurationSeconds: 30,
      signal: abortController.signal,
    });

    expect(workerApiCallCount('session')).toBe(0);
    expect(setTimeoutCallback).not.toHaveBeenCalled();
  });

  it('throws when the device run session errors', async () => {
    const ctx = createStatusCtxMock([{ status: 'errored' }]);

    await expect(
      waitForDeviceRunSessionStoppedAsync({
        ctx,
        deviceRunSessionId: 'drs-id',
        logger: createLoggerMock(),
        maxDurationSeconds: 30,
      })
    ).rejects.toThrow('Device run session drs-id errored.');
    expect(clearTimeoutCallback).toHaveBeenCalledWith(durationTimeout);
  });

  it('preserves an errored status when the duration timer fires during the response', async () => {
    const ctx = createStatusCtxMock([]);
    jest.mocked(turtleFetch).mockImplementationOnce(async () => {
      (jest.mocked(setTimeoutCallback).mock.calls[0][0] as () => void)();
      return workerApiResponse({ id: 'drs-id', status: 'errored' });
    });
    await expect(
      waitForDeviceRunSessionStoppedAsync({
        ctx,
        deviceRunSessionId: 'drs-id',
        logger: createLoggerMock(),
        maxDurationSeconds: 30,
      })
    ).rejects.toThrow('Device run session drs-id errored.');
    expect(clearTimeoutCallback).toHaveBeenCalledWith(durationTimeout);
  });

  it('ends with a system error when an Android Emulator of the job exits during the wait', async () => {
    const ctx = createCtxMock();
    let markRequested!: () => void;
    const requested = new Promise<void>(resolve => (markRequested = resolve));
    jest.mocked(turtleFetch).mockImplementation(async (_url, _method, options) => {
      markRequested();
      return await new Promise((_resolve, reject) => {
        options!.signal!.addEventListener('abort', () => reject(new Error('request aborted')), {
          once: true,
        });
      });
    });
    const waiting = waitForDeviceRunSessionStoppedAsync({
      ctx,
      deviceRunSessionId: 'drs-id',
      logger: createLoggerMock(),
      maxDurationSeconds: 30,
    }).catch(err => err);
    await requested;

    recordUnexpectedAndroidEmulatorExit(ctx, {
      emulator: 'emulator-5554',
      code: null,
      signal: 'SIGKILL',
      exitedAt: new Date(),
    });
    const error = await waiting;

    expect(error).toBeInstanceOf(SystemError);
    expect(error.trackingCode).toBe('EAS_ANDROID_EMULATOR_EXITED_UNEXPECTEDLY');
    expect(error.message).toBe(
      'Android Emulator emulator-5554 exited unexpectedly (exit code: none, signal: SIGKILL). The session cannot continue without it.'
    );
    // The job error ends the session in www, so the worker does not stop it.
    expect(workerApiCallCount('stop')).toBe(0);
    expect(clearTimeoutCallback).toHaveBeenCalledWith(durationTimeout);
  });

  it('ends at once when an Android Emulator of the job exited before the wait', async () => {
    // Without the exit, the wait would poll twice and resolve.
    const ctx = createStatusCtxMock([{ status: 'in-progress' }, { status: 'stopped' }]);
    recordUnexpectedAndroidEmulatorExit(ctx, {
      emulator: 'EasAndroidDevice01',
      code: 1,
      signal: null,
      exitedAt: new Date(),
    });

    await expect(
      waitForDeviceRunSessionStoppedAsync({
        ctx,
        deviceRunSessionId: 'drs-id',
        logger: createLoggerMock(),
      })
    ).rejects.toThrow(
      'Android Emulator EasAndroidDevice01 exited unexpectedly (exit code: 1, signal: none).'
    );
    expect(workerApiCallCount('session')).toBe(0);
  });

  it('ignores an Android Emulator exit of another job', async () => {
    const ctx = createStatusCtxMock([{ status: 'stopped' }]);
    recordUnexpectedAndroidEmulatorExit(createCtxMock(), {
      emulator: 'emulator-5554',
      code: null,
      signal: 'SIGKILL',
      exitedAt: new Date(),
    });

    await waitForDeviceRunSessionStoppedAsync({
      ctx,
      deviceRunSessionId: 'drs-id',
      logger: createLoggerMock(),
    });

    expect(workerApiCallCount('session')).toBe(1);
  });

  it('clears the duration timeout when the build step is aborted', async () => {
    const ctx = createStatusCtxMock([{ status: 'in-progress' }]);
    const abortController = new AbortController();
    const waitPromise = waitForDeviceRunSessionStoppedAsync({
      ctx,
      deviceRunSessionId: 'drs-id',
      logger: createLoggerMock(),
      maxDurationSeconds: 30,
      signal: abortController.signal,
    });

    abortController.abort();
    await waitPromise;

    expect(workerApiCallCount('session')).toBe(1);
    expect(clearTimeoutCallback).toHaveBeenCalledWith(durationTimeout);
  });

  it('does not warn when retiring a watch aborts its pending status request', async () => {
    const controller = new AbortController();
    const logger = createLoggerMock();
    const ctx = createCtxMock();
    ctx.env.EAS_DEVICE_RUN_SESSION_TOKEN = 'worker-token';
    jest.mocked(turtleFetch).mockImplementation(
      async (_url, _method, options) =>
        new Promise((_resolve, reject) => {
          options!.signal!.addEventListener('abort', () => reject(new Error('request aborted')), {
            once: true,
          });
        })
    );
    const waiting = waitForDeviceRunSessionStoppedAsync({
      ctx,
      deviceRunSessionId: 'drs-id',
      logger,
      signal: controller.signal,
    });

    controller.abort();
    await waiting;

    expect(logger.warn).not.toHaveBeenCalled();
    expect(Sentry.capture).not.toHaveBeenCalled();
  });

  it('logs and retries transient polling errors', async () => {
    const ctx = createStatusCtxMock([{ error: new Error('network down') }, { status: 'stopped' }]);
    const logger = createLoggerMock();

    await waitForDeviceRunSessionStoppedAsync({
      ctx,
      deviceRunSessionId: 'drs-id',
      logger,
    });

    expect(workerApiCallCount('session')).toBe(2);
    expect(logger.warn).toHaveBeenCalledWith(
      expect.objectContaining({ failedStatusPollCount: 1 }),
      'Could not poll device run session status; will retry.'
    );
    expect(jest.mocked(Sentry).capture).toHaveBeenCalledWith(
      'Could not poll device run session status',
      expect.any(Error),
      { level: 'warning' }
    );
  });

  it('logs and retries when the status response does not match the route contract', async () => {
    const ctx = createStatusCtxMock([{ data: { id: 'drs-id' } }, { status: 'stopped' }]);
    const logger = createLoggerMock();

    await waitForDeviceRunSessionStoppedAsync({
      ctx,
      deviceRunSessionId: 'drs-id',
      logger,
    });

    expect(workerApiCallCount('session')).toBe(2);
    expect(logger.warn).toHaveBeenCalledWith(
      expect.objectContaining({ failedStatusPollCount: 1 }),
      'Could not poll device run session status; will retry.'
    );
    expect(jest.mocked(Sentry).capture).toHaveBeenCalledWith(
      'Could not poll device run session status',
      expect.objectContaining({
        message: expect.stringContaining(
          'GET /v2/device-run-session-worker/session returned an unexpected response'
        ),
      }),
      { level: 'warning' }
    );
  });

  describe('with an idle timeout', () => {
    beforeEach(() => {
      // Fake timers make Date.now() advance by exactly the poll interval per
      // loop iteration, so idle time accumulates deterministically.
      jest.useFakeTimers();
      jest.mocked(setTimeoutAsync).mockImplementation(async delayMs => {
        jest.advanceTimersByTime(delayMs ?? 0);
        return undefined;
      });
    });

    afterEach(() => {
      jest.useRealTimers();
    });

    function manyInProgressStatuses(): { status: 'in-progress' }[] {
      return Array.from({ length: 20 }, () => ({ status: 'in-progress' as const }));
    }

    it('stops the session when no activity is observed within the max idle time', async () => {
      const ctx = createStatusCtxMock(manyInProgressStatuses());
      const logger = createLoggerMock();

      await waitForDeviceRunSessionStoppedAsync({
        ctx,
        deviceRunSessionId: 'drs-id',
        logger,
        idleTimeout: {
          maxIdleTimeMinutes: 1,
          getLastEventObservedAt: () => undefined,
        },
      });

      // One minute at the 5-second poll interval is 12 status polls.
      expect(workerApiCallCount('session')).toBe(12);
      expect(workerApiCallCount('stop')).toBe(1);
      expect(stopRequestBodies()).toEqual([{ reason: 'idle_timeout' }]);
      expect(logger.info).toHaveBeenCalledWith(
        'Device run session drs-id had no activity for 1 minute(s) (max idle time). Stopping the session.'
      );
    });

    it('keeps the session alive while events keep arriving', async () => {
      const ctx = createStatusCtxMock([...manyInProgressStatuses(), { status: 'stopped' }]);
      const logger = createLoggerMock();

      await waitForDeviceRunSessionStoppedAsync({
        ctx,
        deviceRunSessionId: 'drs-id',
        logger,
        idleTimeout: {
          maxIdleTimeMinutes: 1,
          // Fresh activity on every check; 20 polls exceed one minute, so the
          // session would have been stopped without these events.
          getLastEventObservedAt: () => new Date(),
        },
      });

      expect(workerApiCallCount('session')).toBe(21);
      expect(workerApiCallCount('stop')).toBe(0);
      expect(logger.info).toHaveBeenCalledWith('Device run session drs-id was stopped.');
    });

    it('keeps the session alive while preview input keeps arriving', async () => {
      const ctx = createStatusCtxMock([...manyInProgressStatuses(), { status: 'stopped' }]);
      const logger = createLoggerMock();

      await waitForDeviceRunSessionStoppedAsync({
        ctx,
        deviceRunSessionId: 'drs-id',
        logger,
        idleTimeout: {
          maxIdleTimeMinutes: 1,
          getLastEventObservedAt: () => undefined,
          getLastPreviewActivityAt: () => new Date(),
        },
      });

      expect(workerApiCallCount('session')).toBe(21);
      expect(workerApiCallCount('stop')).toBe(0);
    });

    it('counts idle time from the later of automation and preview activity', async () => {
      const ctx = createStatusCtxMock(manyInProgressStatuses());
      const logger = createLoggerMock();
      const previewInputAt = new Date(Date.now() + 30_000);

      await waitForDeviceRunSessionStoppedAsync({
        ctx,
        deviceRunSessionId: 'drs-id',
        logger,
        idleTimeout: {
          maxIdleTimeMinutes: 1,
          getLastEventObservedAt: () => undefined,
          getLastPreviewActivityAt: () =>
            Date.now() >= previewInputAt.getTime() ? previewInputAt : undefined,
        },
      });

      // Idle from 30 s, so the stop comes at 90 s: 18 polls.
      expect(workerApiCallCount('session')).toBe(18);
      expect(workerApiCallCount('stop')).toBe(1);
    });

    it('still returns when the session cannot be marked stopped', async () => {
      const ctx = createStatusCtxMock(manyInProgressStatuses(), {
        stopError: new Error('forbidden'),
      });
      const logger = createLoggerMock();

      await waitForDeviceRunSessionStoppedAsync({
        ctx,
        deviceRunSessionId: 'drs-id',
        logger,
        idleTimeout: {
          maxIdleTimeMinutes: 1,
          getLastEventObservedAt: () => undefined,
        },
      });

      expect(workerApiCallCount('stop')).toBe(1);
      expect(logger.warn).toHaveBeenCalledWith(
        { err: expect.any(Error) },
        'Could not mark device run session drs-id as stopped. The session job ends anyway.'
      );
      expect(jest.mocked(Sentry).capture).toHaveBeenCalledWith(
        'Could not mark device run session as stopped',
        expect.any(Error),
        { level: 'warning', extras: { deviceRunSessionId: 'drs-id', reason: 'idle_timeout' } }
      );
    });
  });
});

describe('remote configuration cancellation', () => {
  beforeEach(() => jest.mocked(turtleFetch).mockReset());

  it('does not report readiness for an already stopped startup', async () => {
    const controller = new AbortController();
    const stopped = new Error('startup stopped');
    controller.abort(stopped);

    await expect(
      remoteDeviceRunSession.uploadRemoteSessionConfigAsync({
        ctx: createCtxMock(),
        deviceRunSessionId: 'drs-id',
        remoteConfig: {},
        logger: createLoggerMock(),
        signal: controller.signal,
      })
    ).rejects.toBe(stopped);
    expect(turtleFetch).not.toHaveBeenCalled();
  });

  it('forwards cancellation to the in-flight readiness HTTP request', async () => {
    const controller = new AbortController();
    const ctx = createCtxMock();
    ctx.env.EAS_DEVICE_RUN_SESSION_TOKEN = 'worker-token';
    const stopped = new Error('session cancelled');
    let entered!: () => void;
    const requested = new Promise<void>(resolve => {
      entered = resolve;
    });
    let requestAborted = false;
    jest.mocked(turtleFetch).mockImplementation(
      async (_url, _method, options) =>
        new Promise((_resolve, reject) => {
          entered();
          options!.signal!.addEventListener(
            'abort',
            () => {
              requestAborted = true;
              reject(new Error('ready request aborted'));
            },
            { once: true }
          );
        })
    );
    const reporting = remoteDeviceRunSession.uploadRemoteSessionConfigAsync({
      ctx,
      deviceRunSessionId: 'drs-id',
      remoteConfig: {},
      logger: createLoggerMock(),
      signal: controller.signal,
    });
    await requested;
    controller.abort(stopped);

    await expect(reporting).rejects.toBe(stopped);
    expect(requestAborted).toBe(true);
  });
});

describe(ensureFfmpegInstalledOnceAsync, () => {
  const spawnMock = jest.mocked(spawn);
  let binDirectory: string;

  function spawnResolved(): ReturnType<typeof spawn> {
    return Promise.resolve({}) as unknown as ReturnType<typeof spawn>;
  }

  function spawnRejected(): ReturnType<typeof spawn> {
    return Promise.reject(new Error('boom')) as unknown as ReturnType<typeof spawn>;
  }

  function spawnPending(): ReturnType<typeof spawn> {
    return new Promise(() => {}) as unknown as ReturnType<typeof spawn>;
  }

  async function installFakeFfmpegAsync({ mode }: { mode: number }): Promise<string> {
    const ffmpegPath = path.join(binDirectory, 'ffmpeg');
    await fs.writeFile(ffmpegPath, '#!/bin/sh\n');
    await fs.chmod(ffmpegPath, mode);
    return ffmpegPath;
  }

  function createPathEnv(): BuildStepEnv {
    return { ...createEnvMock(), PATH: binDirectory };
  }

  const warmUpCall = ['ffmpeg', ['-version'], expect.anything()];

  beforeEach(async () => {
    spawnMock.mockReset();
    jest.mocked(Sentry).capture.mockReset();
    binDirectory = await fs.mkdtemp(path.join(os.tmpdir(), 'ffmpeg-path-'));
  });

  afterEach(async () => {
    await fs.rm(binDirectory, { recursive: true, force: true });
  });

  it('finds ffmpeg on PATH without waiting for it to run, then warms it up', async () => {
    const ffmpegPath = await installFakeFfmpegAsync({ mode: 0o755 });
    spawnMock.mockReturnValueOnce(spawnPending());
    const logger = createLoggerMock();

    await ensureFfmpegInstalledOnceAsync({
      runtimePlatform: BuildRuntimePlatform.DARWIN,
      env: createPathEnv(),
      logger,
    });

    expect(spawnMock).toHaveBeenCalledTimes(1);
    expect(spawnMock).toHaveBeenCalledWith(...warmUpCall);
    expect(logger.info).toHaveBeenCalledWith(`ffmpeg is already installed at ${ffmpegPath}.`);
  });

  it('installs ffmpeg when the file on PATH is not executable', async () => {
    await installFakeFfmpegAsync({ mode: 0o644 });
    spawnMock.mockReturnValue(spawnResolved());

    await ensureFfmpegInstalledOnceAsync({
      runtimePlatform: BuildRuntimePlatform.DARWIN,
      env: createPathEnv(),
      logger: createLoggerMock(),
    });

    expect(spawnMock).toHaveBeenCalledWith('brew', ['install', 'ffmpeg'], expect.anything());
  });

  it('installs ffmpeg when the ffmpeg entry on PATH is a directory', async () => {
    await fs.mkdir(path.join(binDirectory, 'ffmpeg'));
    spawnMock.mockReturnValue(spawnResolved());

    await ensureFfmpegInstalledOnceAsync({
      runtimePlatform: BuildRuntimePlatform.DARWIN,
      env: createPathEnv(),
      logger: createLoggerMock(),
    });

    expect(spawnMock).toHaveBeenCalledWith('brew', ['install', 'ffmpeg'], expect.anything());
  });

  it('treats an empty PATH entry as the current directory', async () => {
    await installFakeFfmpegAsync({ mode: 0o755 });
    jest.spyOn(process, 'cwd').mockReturnValue(binDirectory);
    spawnMock.mockReturnValue(spawnResolved());

    try {
      await ensureFfmpegInstalledOnceAsync({
        runtimePlatform: BuildRuntimePlatform.DARWIN,
        env: { ...createEnvMock(), PATH: `${path.delimiter}/nonexistent` },
        logger: createLoggerMock(),
      });
    } finally {
      jest.mocked(process.cwd).mockRestore();
    }

    expect(spawnMock).toHaveBeenCalledTimes(1);
    expect(spawnMock).toHaveBeenCalledWith(...warmUpCall);
  });

  it('installs ffmpeg with Homebrew on darwin when it is missing, then warms it up', async () => {
    spawnMock.mockReturnValue(spawnResolved());

    await ensureFfmpegInstalledOnceAsync({
      runtimePlatform: BuildRuntimePlatform.DARWIN,
      env: createPathEnv(),
      logger: createLoggerMock(),
    });

    expect(spawnMock).toHaveBeenNthCalledWith(
      1,
      'brew',
      ['install', 'ffmpeg'],
      expect.objectContaining({
        env: expect.objectContaining({ HOMEBREW_NO_AUTO_UPDATE: '1' }),
      })
    );
    expect(spawnMock).toHaveBeenLastCalledWith(...warmUpCall);
  });

  it('installs ffmpeg with apt on linux when it is missing', async () => {
    spawnMock.mockReturnValue(spawnResolved());

    await ensureFfmpegInstalledOnceAsync({
      runtimePlatform: BuildRuntimePlatform.LINUX,
      env: createPathEnv(),
      logger: createLoggerMock(),
    });

    expect(spawnMock).toHaveBeenNthCalledWith(
      1,
      'sudo',
      ['apt-get', 'update'],
      expect.objectContaining({
        env: expect.objectContaining({ DEBIAN_FRONTEND: 'noninteractive' }),
      })
    );
    expect(spawnMock).toHaveBeenNthCalledWith(
      2,
      'sudo',
      ['apt-get', 'install', '-y', 'ffmpeg'],
      expect.objectContaining({
        env: expect.objectContaining({ DEBIAN_FRONTEND: 'noninteractive' }),
      })
    );
    expect(spawnMock).toHaveBeenLastCalledWith(...warmUpCall);
  });

  it('shares an in-flight ffmpeg setup between callers', async () => {
    let finishInstall: (() => void) | undefined;
    const pendingInstall = new Promise<void>(resolve => {
      finishInstall = resolve;
    });
    spawnMock
      .mockReturnValueOnce(spawnResolved()) // apt-get update
      .mockReturnValueOnce(pendingInstall as unknown as ReturnType<typeof spawn>) // apt-get install
      .mockReturnValueOnce(spawnResolved()); // ffmpeg -version warm-up
    const options = {
      runtimePlatform: BuildRuntimePlatform.LINUX,
      env: createPathEnv(),
      logger: createLoggerMock(),
    };

    const firstSetup = ensureFfmpegInstalledOnceAsync(options);
    await new Promise<void>(resolve => setImmediate(resolve));
    expect(spawnMock).toHaveBeenCalledTimes(2);

    const secondSetup = ensureFfmpegInstalledOnceAsync(options);
    expect(spawnMock).toHaveBeenCalledTimes(2);

    finishInstall?.();
    await Promise.all([firstSetup, secondSetup]);
    expect(spawnMock).toHaveBeenCalledTimes(3);
  });

  it('retries one aborted FFmpeg install for two surviving shared callers after it drains', async () => {
    const controller = new AbortController();
    const error = new Error('Simulator startup failed');
    const child = { pid: 12345, kill: jest.fn() };
    let closeInstaller!: (error: Error) => void;
    spawnMock.mockReturnValueOnce(
      Object.assign(
        new Promise((_resolve, reject) => {
          closeInstaller = reject;
        }),
        { child }
      ) as never
    );
    let finishReplacement!: () => void;
    spawnMock.mockReturnValueOnce(
      new Promise<void>(resolve => {
        finishReplacement = resolve;
      }) as never
    );
    spawnMock.mockReturnValue(spawnResolved());
    const killGroup = jest.spyOn(processes, 'killProcessGroup').mockImplementation(() => {});
    const options = {
      runtimePlatform: BuildRuntimePlatform.DARWIN,
      env: createPathEnv(),
      logger: createLoggerMock(),
    };
    const owner = ensureFfmpegInstalledOnceAsync({ ...options, signal: controller.signal });
    const surviving = [
      ensureFfmpegInstalledOnceAsync(options),
      ensureFfmpegInstalledOnceAsync({ ...options, signal: new AbortController().signal }),
    ];
    const settled = jest.fn();
    const observed = owner.then(settled, settled);
    const borrowersSettled = jest.fn();
    const observedBorrowers = Promise.all(surviving).then(borrowersSettled, borrowersSettled);
    try {
      await new Promise<void>(resolve => setImmediate(resolve));
      controller.abort(error);
      expect(killGroup).toHaveBeenCalledWith(child, 'SIGKILL');
      expect(settled).not.toHaveBeenCalled();
      expect(spawnMock).toHaveBeenCalledTimes(1);
      closeInstaller(new Error('brew interrupted'));
      await expect(owner).rejects.toBe(error);
      await new Promise<void>(resolve => setImmediate(resolve));
      expect(spawnMock).toHaveBeenCalledTimes(2);
      expect(borrowersSettled).not.toHaveBeenCalled();
      finishReplacement();
      await expect(Promise.all(surviving)).resolves.toEqual([undefined, undefined]);
      expect(spawnMock).toHaveBeenCalledTimes(3);
      expect(spawnMock).toHaveBeenLastCalledWith(...warmUpCall);
      expect(options.logger.warn).not.toHaveBeenCalled();
    } finally {
      closeInstaller?.(error);
      finishReplacement();
      await Promise.all([observed, observedBorrowers]);
      killGroup.mockRestore();
    }
  });

  it('stops an aborted shared waiter without cancelling the installer owner', async () => {
    let finishInstall!: () => void;
    spawnMock.mockReturnValueOnce(
      new Promise<void>(resolve => {
        finishInstall = resolve;
      }) as never
    );
    spawnMock.mockReturnValue(spawnResolved());
    const killGroup = jest.spyOn(processes, 'killProcessGroup').mockImplementation(() => {});
    const controller = new AbortController();
    const error = new Error('Appium startup failed');
    const options = {
      runtimePlatform: BuildRuntimePlatform.DARWIN,
      env: createPathEnv(),
      logger: createLoggerMock(),
    };
    const owner = ensureFfmpegInstalledOnceAsync(options);
    let ownerFinished = false;
    const observedOwner = owner.then(() => {
      ownerFinished = true;
    });
    const waiter = ensureFfmpegInstalledOnceAsync({ ...options, signal: controller.signal });
    const observedWaiter = waiter.catch(() => {});
    try {
      await new Promise<void>(resolve => setImmediate(resolve));
      controller.abort(error);
      await expect(waiter).rejects.toBe(error);
      expect(ownerFinished).toBe(false);
      expect(killGroup).not.toHaveBeenCalled();
      expect(spawnMock).toHaveBeenCalledTimes(1);
      finishInstall();
      await expect(owner).resolves.toBeUndefined();
      expect(spawnMock).toHaveBeenLastCalledWith(...warmUpCall);
    } finally {
      finishInstall();
      await Promise.all([observedOwner, observedWaiter]);
      killGroup.mockRestore();
    }
  });

  it('still installs on linux when the apt index refresh fails', async () => {
    spawnMock
      .mockReturnValueOnce(spawnRejected()) // apt-get update
      .mockReturnValue(spawnResolved());
    const logger = createLoggerMock();

    await ensureFfmpegInstalledOnceAsync({
      runtimePlatform: BuildRuntimePlatform.LINUX,
      env: createPathEnv(),
      logger,
    });

    expect(spawnMock).toHaveBeenCalledWith(
      'sudo',
      ['apt-get', 'install', '-y', 'ffmpeg'],
      expect.anything()
    );
    expect(logger.warn).not.toHaveBeenCalled();
  });

  it('warns and resolves when the install fails, so the session still starts', async () => {
    spawnMock.mockReturnValueOnce(spawnRejected());
    const logger = createLoggerMock();

    await expect(
      ensureFfmpegInstalledOnceAsync({
        runtimePlatform: BuildRuntimePlatform.DARWIN,
        env: createPathEnv(),
        logger,
      })
    ).resolves.toBeUndefined();

    expect(spawnMock).toHaveBeenCalledTimes(1);
    expect(logger.warn).toHaveBeenCalled();
    expect(jest.mocked(Sentry).capture).toHaveBeenCalled();
  });

  it('does not retry an ordinary shared FFmpeg install failure', async () => {
    let failInstall!: (error: Error) => void;
    spawnMock.mockReturnValueOnce(
      new Promise((_resolve, reject) => {
        failInstall = reject;
      }) as never
    );
    const options = {
      runtimePlatform: BuildRuntimePlatform.DARWIN,
      env: createPathEnv(),
      logger: createLoggerMock(),
    };
    const callers = [
      ensureFfmpegInstalledOnceAsync(options),
      ensureFfmpegInstalledOnceAsync(options),
      ensureFfmpegInstalledOnceAsync({ ...options, signal: new AbortController().signal }),
    ];
    await new Promise<void>(resolve => setImmediate(resolve));
    failInstall(new Error('Homebrew unavailable'));
    await expect(Promise.all(callers)).resolves.toEqual([undefined, undefined, undefined]);
    expect(spawnMock).toHaveBeenCalledTimes(1);
    expect(options.logger.warn).toHaveBeenCalledTimes(1);
  });

  // The caller runs this with `void` and the worker installs no unhandledRejection
  // handler, so a rejection here would crash the process. `spawn` is not async and
  // can throw synchronously, which `asyncResult` cannot catch.
  it('resolves when the install throws synchronously', async () => {
    spawnMock.mockImplementationOnce(() => {
      throw new Error('sync spawn failure');
    });
    const logger = createLoggerMock();

    await expect(
      ensureFfmpegInstalledOnceAsync({
        runtimePlatform: BuildRuntimePlatform.DARWIN,
        env: createPathEnv(),
        logger,
      })
    ).resolves.toBeUndefined();

    expect(logger.warn).toHaveBeenCalled();
    expect(jest.mocked(Sentry).capture).toHaveBeenCalled();
  });

  it.each([
    ['rejects', () => spawnRejected()],
    [
      'throws synchronously',
      () => {
        throw new Error('sync spawn failure');
      },
    ],
  ])('ignores a warm-up that %s', async (_, warmUp) => {
    await installFakeFfmpegAsync({ mode: 0o755 });
    spawnMock.mockImplementationOnce(warmUp as () => ReturnType<typeof spawn>);
    const logger = createLoggerMock();

    await expect(
      ensureFfmpegInstalledOnceAsync({
        runtimePlatform: BuildRuntimePlatform.DARWIN,
        env: createPathEnv(),
        logger,
      })
    ).resolves.toBeUndefined();
    await new Promise<void>(resolve => setImmediate(resolve));

    expect(logger.warn).not.toHaveBeenCalled();
  });
});

describe(findAvailablePortAsync, () => {
  const servers: net.Server[] = [];

  function loadFreshFindAvailablePortAsync(): typeof findAvailablePortAsync {
    let loaded!: typeof findAvailablePortAsync;
    jest.isolateModules(() => {
      ({ findAvailablePortAsync: loaded } =
        require('../remoteDeviceRunSession') as typeof import('../remoteDeviceRunSession'));
    });
    return loaded;
  }

  async function occupyPortAsync(port = 0): Promise<{ server: net.Server; port: number }> {
    const server = net.createServer();
    server.unref();
    await new Promise<void>((resolve, reject) => {
      server.once('error', reject);
      server.listen(port, '127.0.0.1', () => resolve());
    });
    servers.push(server);
    const address = server.address();
    if (!address || typeof address === 'string') {
      throw new Error('Expected TCP address');
    }
    return { server, port: address.port };
  }

  afterEach(async () => {
    jest.restoreAllMocks();
    await Promise.all(
      servers
        .splice(0)
        .map(server =>
          server.listening
            ? new Promise<void>(resolve => server.close(() => resolve()))
            : Promise.resolve()
        )
    );
  });

  it('allocates bindable ports in 20000-31999, excluding fetch-blocked 10080 and OS ephemeral ranges', async () => {
    expect(NON_EPHEMERAL_PORT_MIN).toBe(20_000);
    expect(NON_EPHEMERAL_PORT_MAX).toBe(31_999);
    // Node's built-in fetch blocks port 10080 (bad port), which preview activity polling must reach.
    expect(NON_EPHEMERAL_PORT_MIN).toBeGreaterThan(10_080);

    const findPort = loadFreshFindAvailablePortAsync();
    for (let i = 0; i < 20; i++) {
      const port = await findPort();
      expect(Number.isInteger(port)).toBe(true);
      expect(port).toBeGreaterThanOrEqual(20_000);
      expect(port).toBeLessThanOrEqual(31_999);
      expect(port).not.toBe(10_080);
      // Linux default ephemeral range starts at 32768; macOS starts at 49152.
      expect(port).toBeLessThan(32_768);
    }
  });

  it('skips occupied ports in the preferred range and returns a free port', async () => {
    const findPort = loadFreshFindAvailablePortAsync();
    const busy = await occupyPortAsync(0);
    const free = await occupyPortAsync(0);
    await new Promise<void>(resolve => free.server.close(() => resolve()));

    const randomIntSpy = jest
      .spyOn(crypto, 'randomInt')
      .mockReturnValueOnce(busy.port as never)
      .mockReturnValueOnce(free.port as never);

    const selected = await findPort({
      minPort: Math.min(busy.port, free.port),
      maxPort: Math.max(busy.port, free.port),
      maxAttempts: 5,
    });
    expect(selected).toBe(free.port);
    expect(randomIntSpy).toHaveBeenCalledTimes(2);
  });

  it('does not return the same port twice across consecutive calls', async () => {
    const findPort = loadFreshFindAvailablePortAsync();
    const first = await occupyPortAsync(0);
    const second = await occupyPortAsync(0);
    await Promise.all([
      new Promise<void>(resolve => first.server.close(() => resolve())),
      new Promise<void>(resolve => second.server.close(() => resolve())),
    ]);
    const minPort = Math.min(first.port, second.port);
    const maxPort = Math.max(first.port, second.port);
    const randomIntSpy = jest
      .spyOn(crypto, 'randomInt')
      .mockReturnValueOnce(first.port as never)
      .mockReturnValueOnce(first.port as never)
      .mockReturnValueOnce(second.port as never);

    const allocatedFirst = await findPort({ minPort, maxPort, maxAttempts: 5 });
    const allocatedSecond = await findPort({ minPort, maxPort, maxAttempts: 5 });
    expect(allocatedFirst).toBe(first.port);
    expect(allocatedSecond).toBe(second.port);
    expect(randomIntSpy).toHaveBeenCalledTimes(3);
  });

  it('falls back to OS port 0 when all probed non-ephemeral ports are busy', async () => {
    const findPort = loadFreshFindAvailablePortAsync();
    const busy = await occupyPortAsync(0);

    const fallbackPort = await findPort({
      minPort: busy.port,
      maxPort: busy.port,
      maxAttempts: 5,
    });
    expect(fallbackPort).toBeGreaterThan(0);
    expect(fallbackPort).not.toBe(busy.port);
  });

  it('retries EACCES without probing the same port twice and falls back to port 0', async () => {
    const findPort = loadFreshFindAvailablePortAsync();
    const attemptedPorts: number[] = [];
    jest.spyOn(net, 'createServer').mockImplementation(() => {
      const emitter = new EventEmitter() as net.Server;
      let boundPort = 0;
      let listening = false;
      Object.defineProperty(emitter, 'listening', { get: () => listening });
      emitter.unref = jest.fn(() => emitter);
      emitter.address = jest.fn(() => ({ address: '127.0.0.1', family: 'IPv4', port: boundPort }));
      emitter.close = jest.fn((cb?: (err?: Error) => void) => {
        listening = false;
        cb?.();
        return emitter;
      }) as net.Server['close'];
      emitter.listen = jest.fn((port?: unknown) => {
        const numericPort = Number(port);
        attemptedPorts.push(numericPort);
        queueMicrotask(() => {
          if (numericPort !== 0) {
            emitter.emit(
              'error',
              Object.assign(new Error('permission denied'), { code: 'EACCES' })
            );
          } else {
            boundPort = 41_234;
            listening = true;
            emitter.emit('listening');
          }
        });
        return emitter;
      }) as net.Server['listen'];
      return emitter;
    });

    const port = await findPort({
      minPort: 20_000,
      maxPort: 20_004,
      maxAttempts: 10,
    });

    expect(port).toBe(41_234);
    const probed = attemptedPorts.slice(0, -1);
    expect(probed).toHaveLength(5);
    expect(new Set(probed).size).toBe(5);
    expect(attemptedPorts.at(-1)).toBe(0);
  });

  it('rethrows unexpected bind errors immediately without falling back', async () => {
    const findPort = loadFreshFindAvailablePortAsync();
    const attemptedPorts: number[] = [];
    jest.spyOn(net, 'createServer').mockImplementation(() => {
      const emitter = new EventEmitter() as net.Server;
      Object.defineProperty(emitter, 'listening', { get: () => false });
      emitter.unref = jest.fn(() => emitter);
      emitter.listen = jest.fn((port?: unknown) => {
        attemptedPorts.push(Number(port));
        queueMicrotask(() => {
          emitter.emit(
            'error',
            Object.assign(new Error('cannot assign requested address'), { code: 'EADDRNOTAVAIL' })
          );
        });
        return emitter;
      }) as net.Server['listen'];
      return emitter;
    });

    await expect(findPort({ maxAttempts: 5 })).rejects.toMatchObject({
      code: 'EADDRNOTAVAIL',
    });
    expect(attemptedPorts).toHaveLength(1);
  });
});

describe(selectXcodeDeveloperDirectoryAsync, () => {
  const originalEnvironment = process.env.ENVIRONMENT;

  beforeEach(() => {
    delete process.env.ENVIRONMENT;
    jest.mocked(spawnAsync).mockReset();
  });

  afterEach(() => {
    if (originalEnvironment === undefined) {
      delete process.env.ENVIRONMENT;
    } else {
      process.env.ENVIRONMENT = originalEnvironment;
    }
  });

  it('skips checking and selecting Xcode in development', async () => {
    process.env.ENVIRONMENT = 'development';
    const logger = createLoggerMock();

    await selectXcodeDeveloperDirectoryAsync({ env: { PATH: '/usr/bin' }, logger });

    expect(spawnAsync).not.toHaveBeenCalled();
  });

  it.each([
    '/Applications/Xcode.app/Contents/Developer\n',
    '/Applications/Xcode.app/Contents/Developer/\n',
  ])('skips sudo xcode-select when active developer directory is already %j', async stdout => {
    const logger = createLoggerMock();
    const controller = new AbortController();
    jest.mocked(spawnAsync).mockResolvedValueOnce({ stdout } as never);

    await selectXcodeDeveloperDirectoryAsync({
      env: {
        PATH: '/usr/bin',
        DEVELOPER_DIR: '/Applications/Xcode.app/Contents/Developer',
      },
      logger,
      signal: controller.signal,
    });

    expect(spawnAsync).toHaveBeenCalledTimes(1);
    expect(spawnAsync).toHaveBeenCalledWith('xcode-select', ['-p'], {
      env: { PATH: '/usr/bin' },
      stdio: ['ignore', 'pipe', 'pipe'],
      timeout: 5_000,
      signal: controller.signal,
    });
  });

  it('runs sudo xcode-select when active developer directory differs', async () => {
    const logger = createLoggerMock();
    const env = {
      PATH: '/usr/bin',
      DEVELOPER_DIR: '/Applications/Xcode.app/Contents/Developer',
    };
    jest
      .mocked(spawnAsync)
      .mockResolvedValueOnce({ stdout: '/Library/Developer/CommandLineTools\n' } as never)
      .mockResolvedValueOnce({ stdout: '' } as never);

    await selectXcodeDeveloperDirectoryAsync({ env, logger });

    expect(spawnAsync).toHaveBeenNthCalledWith(1, 'xcode-select', ['-p'], {
      env: { PATH: '/usr/bin' },
      stdio: ['ignore', 'pipe', 'pipe'],
      timeout: 5_000,
    });
    expect(spawnAsync).toHaveBeenNthCalledWith(
      2,
      'sudo',
      ['xcode-select', '-s', '/Applications/Xcode.app/Contents/Developer'],
      {
        env,
        logger,
        stdio: ['ignore', 'pipe', 'pipe'],
      }
    );
  });

  it.each([
    {
      name: 'rejects asynchronously',
      setup: () =>
        jest
          .mocked(spawnAsync)
          .mockRejectedValueOnce(new Error('unable to get active developer directory')),
    },
    {
      name: 'times out',
      setup: () =>
        jest
          .mocked(spawnAsync)
          .mockRejectedValueOnce(new Error('xcode-select -p exited with signal: SIGTERM')),
    },
    {
      name: 'throws synchronously',
      setup: () =>
        jest.mocked(spawnAsync).mockImplementationOnce(() => {
          throw new Error('spawn ENOENT');
        }),
    },
  ])('falls back to sudo xcode-select when xcode-select -p $name', async ({ setup }) => {
    const logger = createLoggerMock();
    const env = { PATH: '/usr/bin' };
    setup().mockResolvedValueOnce({ stdout: '' } as never);

    await selectXcodeDeveloperDirectoryAsync({ env, logger });

    expect(spawnAsync).toHaveBeenCalledTimes(2);
    expect(spawnAsync).toHaveBeenNthCalledWith(
      2,
      'sudo',
      ['xcode-select', '-s', '/Applications/Xcode.app/Contents/Developer'],
      {
        env,
        logger,
        stdio: ['ignore', 'pipe', 'pipe'],
      }
    );
  });

  it('propagates abort immediately without running sudo when signal is already aborted', async () => {
    const logger = createLoggerMock();
    const stopReason = new Error('session stopped');
    const controller = new AbortController();
    controller.abort(stopReason);

    await expect(
      selectXcodeDeveloperDirectoryAsync({
        env: { PATH: '/usr/bin' },
        logger,
        signal: controller.signal,
      })
    ).rejects.toBe(stopReason);
    expect(spawnAsync).not.toHaveBeenCalled();
  });

  it('propagates abort and skips sudo when signal aborts during xcode-select -p', async () => {
    const logger = createLoggerMock();
    const stopReason = new Error('session stopped during probe');
    const controller = new AbortController();
    jest.mocked(spawnAsync).mockImplementationOnce(() => {
      controller.abort(stopReason);
      return Promise.reject(new Error('The operation was aborted')) as never;
    });

    await expect(
      selectXcodeDeveloperDirectoryAsync({
        env: { PATH: '/usr/bin' },
        logger,
        signal: controller.signal,
      })
    ).rejects.toBe(stopReason);
    expect(spawnAsync).toHaveBeenCalledTimes(1);
  });
});
