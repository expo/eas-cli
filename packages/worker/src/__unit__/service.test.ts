import { Datadog, Sentry } from '@expo/build-tools';
import { BuildMode, Builder, Job, errors } from '@expo/eas-build-job';
import spawn from '@expo/turtle-spawn';
import http from 'http';
import { AddressInfo } from 'net';
import { vol } from 'memfs';
import path from 'path';

import { build } from '../build';
import { createBuildContext } from '../context';
import { LauncherMessage, WorkerMessage } from '../external/turtle';
import { createBuildLoggerWithSecretsFilter } from '../logger';
import BuildService, { getExpoPackageVersionAsync } from '../service';

jest.mock('fs');
jest.mock('timers/promises', () => ({ setTimeout: jest.fn(async () => {}) }));
jest.mock('@expo/build-tools', () => {
  const actual = jest.requireActual('@expo/build-tools');
  return {
    ...actual,
    uploadWithSignedUrl: jest.fn(),
    Datadog: {
      setup: jest.fn(),
      flushAsync: jest.fn(async () => {}),
    },
  };
});
jest.mock('@expo/turtle-spawn', () => jest.fn());
// finishError waits 5 seconds with timers/promises before the flush. The tests skip the wait.
jest.mock('timers/promises', () => ({
  setTimeout: jest.fn(async () => {}),
}));
jest.mock('../build', () => ({
  build: jest.fn(),
}));
jest.mock('../context', () => ({
  createBuildContext: jest.fn(async () => ({ job: {} })),
}));
jest.mock('../config', () => {
  const actual = jest.requireActual('../config').default;
  return {
    __esModule: true,
    default: { ...actual, buildId: 'build-id' },
  };
});
jest.mock('../logger', () => ({
  __esModule: true,
  default: {
    debug: jest.fn(),
    info: jest.fn(),
    warn: jest.fn(),
    error: jest.fn(),
    level: jest.fn(),
  },
  createBuildLoggerWithSecretsFilter: jest.fn(),
  maskJobSecrets: jest.fn((value: string) => value.replace('hunter2-secret', '******')),
}));

const buildMock = jest.mocked(build);
const createBuildContextMock = jest.mocked(createBuildContext);
const createBuildLoggerWithSecretsFilterMock = jest.mocked(createBuildLoggerWithSecretsFilter);
const datadogSetupMock = jest.mocked(Datadog.setup);
const datadogFlushAsyncMock = jest.mocked(Datadog.flushAsync);

describe(getExpoPackageVersionAsync, () => {
  const projectRoot = '/test-project';
  const expoPackageJsonPath = path.join(projectRoot, 'node_modules/expo/package.json');
  const buildContext = {
    env: { PATH: '/usr/bin' },
    getReactNativeProjectDirectory: () => projectRoot,
  } as any;

  beforeEach(() => {
    vol.reset();
    jest.clearAllMocks();
  });

  it('returns the exact installed expo package version', async () => {
    jest.mocked(spawn).mockResolvedValue({ stdout: Buffer.from(expoPackageJsonPath) } as any);
    vol.fromJSON({
      [expoPackageJsonPath]: JSON.stringify({ version: '55.0.17' }),
    });

    await expect(getExpoPackageVersionAsync(buildContext)).resolves.toBe('55.0.17');
    expect(spawn).toHaveBeenCalledWith(
      'node',
      ['--print', "require.resolve('expo/package.json')"],
      expect.objectContaining({
        cwd: projectRoot,
        env: buildContext.env,
      })
    );
  });

  it('throws a user error when expo package version resolution fails', async () => {
    jest.mocked(spawn).mockRejectedValue(new Error('Cannot find module expo/package.json'));

    await expect(getExpoPackageVersionAsync(buildContext)).rejects.toMatchObject({
      errorCode: 'EAS_BUILD_EXPO_PACKAGE_VERSION_NOT_FOUND',
    });
    await expect(getExpoPackageVersionAsync(buildContext)).rejects.toBeInstanceOf(errors.UserError);
  });

  it('throws a user error when the installed expo package version is not valid semver', async () => {
    jest.mocked(spawn).mockResolvedValue({ stdout: Buffer.from(expoPackageJsonPath) } as any);
    vol.fromJSON({
      [expoPackageJsonPath]: JSON.stringify({ version: 'invalid-version' }),
    });

    await expect(getExpoPackageVersionAsync(buildContext)).rejects.toMatchObject({
      errorCode: 'EAS_BUILD_EXPO_PACKAGE_VERSION_INVALID',
    });
    await expect(getExpoPackageVersionAsync(buildContext)).rejects.toBeInstanceOf(errors.UserError);
  });
});

describe('BuildService error report', () => {
  it('reports the output of a failed command that is a Buffer', async () => {
    const capture = jest.spyOn(Sentry, 'capture').mockImplementation(() => {});
    createBuildLoggerWithSecretsFilterMock.mockRejectedValue(
      Object.assign(new Error('command failed'), {
        stderr: Buffer.from('command output'),
      })
    );
    const service = new BuildService();
    service.finishError = jest.fn(async () => {});

    await (service as any).startBuildInternal({
      job: {} as Job,
      metadata: {},
      projectId: 'project-id',
      initiatingUserId: 'user-id',
    });

    expect(capture).toHaveBeenCalledWith(expect.any(String), expect.any(Error), {
      tags: expect.anything(),
      extras: expect.objectContaining({
        stderr: 'command output',
      }),
    });
    expect(service.finishError).toHaveBeenCalled();
    capture.mockRestore();
  });

  it.each([
    [
      'a build job with a builder',
      { mode: BuildMode.BUILD, builder: Builder.XCODE },
      errors.UnknownBuildError,
    ],
    [
      'a build job with a builder and steps',
      { mode: BuildMode.CUSTOM, builder: Builder.XCODE },
      errors.UnknownCustomBuildError,
    ],
  ])('reports an unknown error of %s as %p', async (_description, job, errorClass) => {
    const capture = jest.spyOn(Sentry, 'capture').mockImplementation(() => {});
    createBuildLoggerWithSecretsFilterMock.mockRejectedValue(new Error('A step failed.'));
    const service = new BuildService();
    service.finishError = jest.fn(async () => {});

    await (service as any).startBuildInternal({
      job: job as Job,
      metadata: {},
      projectId: 'project-id',
      initiatingUserId: 'user-id',
    });

    expect(service.finishError).toHaveBeenCalledWith(expect.any(errorClass), null);
    capture.mockRestore();
  });

  it('masks secrets in the error message that the launcher gets', async () => {
    const send = jest.fn();
    const service = new BuildService();
    service.setWS({ send } as any);
    service.checkForHangingWorker = jest.fn();

    await service.finishError(new errors.UserError('CODE', 'failed with hunter2-secret'), null);

    const externalBuildError = expect.objectContaining({ message: 'failed with ******' });
    expect(send).toHaveBeenCalledWith(expect.objectContaining({ externalBuildError }));
    expect((service as any).state.stateResponse()).toMatchObject({ externalBuildError });
  });
});

describe('BuildService Datadog setup', () => {
  const buildLogger = { child: jest.fn(() => buildLogger) } as any;

  beforeEach(() => {
    jest.clearAllMocks();
    buildMock.mockResolvedValue({});
    createBuildContextMock.mockResolvedValue({ job: {} } as any);
    createBuildLoggerWithSecretsFilterMock.mockResolvedValue({
      logger: buildLogger,
      addBuildLogMask: jest.fn(),
      cleanUp: jest.fn(async () => {}),
      logBuffer: { getLogs: () => [], getPhaseLogs: () => [] } as any,
      outputStream: {} as any,
    });
  });

  it('configures Datadog for build jobs', async () => {
    const service = new BuildService();
    service.checkForHangingWorker = jest.fn(async () => {});

    await (service as any).startBuildInternal({
      job: {
        platform: 'ios',
        secrets: { robotAccessToken: 'token-abc' },
      } as Job,
      metadata: {},
      projectId: 'project-id',
      initiatingUserId: 'user-id',
    });

    expect(datadogSetupMock).toHaveBeenCalledWith({
      expoApiV2BaseUrl: expect.any(String),
      robotAccessToken: 'token-abc',
      target: { kind: 'build', turtleBuildId: 'build-id' },
    });
    expect(createBuildContextMock).toHaveBeenCalled();
    expect(datadogFlushAsyncMock).toHaveBeenCalled();
  });

  it('configures Datadog for jobRun jobs with the turtle job run id', async () => {
    const service = new BuildService();
    service.checkForHangingWorker = jest.fn(async () => {});

    await (service as any).startBuildInternal({
      job: {
        secrets: { robotAccessToken: 'token-abc' },
      } as Job,
      metadata: {},
      projectId: 'project-id',
      initiatingUserId: 'user-id',
    });

    expect(datadogSetupMock).toHaveBeenCalledWith({
      expoApiV2BaseUrl: expect.any(String),
      robotAccessToken: 'token-abc',
      target: { kind: 'jobRun', turtleJobRunId: 'build-id' },
    });
    expect(createBuildContextMock).toHaveBeenCalled();
  });

  it('configures the sandbox worker router instead of job run metrics for sandbox jobs', async () => {
    const service = new BuildService();
    service.checkForHangingWorker = jest.fn(async () => {});

    await (service as any).startBuildInternal({
      job: {
        secrets: {
          robotAccessToken: 'sandbox-token',
          environmentSecrets: [
            { name: 'EAS_SANDBOX_WORKER_TOKEN', type: 'string', value: 'sandbox-token' },
          ],
        },
      } as Job,
      metadata: {},
      projectId: 'project-id',
      initiatingUserId: 'user-id',
    });

    expect(datadogSetupMock).toHaveBeenCalledWith({
      expoApiV2BaseUrl: expect.any(String),
      sandboxWorkerToken: 'sandbox-token',
      target: { kind: 'sandbox' },
    });
  });

  it('configures the device run session target when the job has a device run session token', async () => {
    const service = new BuildService();
    service.checkForHangingWorker = jest.fn(async () => {});

    await (service as any).startBuildInternal({
      job: {
        secrets: {
          robotAccessToken: 'token-abc',
          environmentSecrets: [
            { name: 'EAS_DEVICE_RUN_SESSION_TOKEN', type: 'string', value: 'session-token' },
          ],
        },
      } as Job,
      metadata: {},
      projectId: 'project-id',
      initiatingUserId: 'user-id',
    });

    expect(datadogSetupMock).toHaveBeenCalledWith({
      expoApiV2BaseUrl: expect.any(String),
      deviceRunSessionToken: 'session-token',
      target: { kind: 'deviceRunSession' },
    });
  });

  it('configures the device run session target without a robot access token', async () => {
    const service = new BuildService();
    service.checkForHangingWorker = jest.fn(async () => {});

    await (service as any).startBuildInternal({
      job: {
        secrets: {
          environmentSecrets: [
            { name: 'EAS_DEVICE_RUN_SESSION_TOKEN', type: 'string', value: 'session-token' },
          ],
        },
      } as Job,
      metadata: {},
      projectId: 'project-id',
      initiatingUserId: 'user-id',
    });

    expect(datadogSetupMock).toHaveBeenCalledWith({
      expoApiV2BaseUrl: expect.any(String),
      deviceRunSessionToken: 'session-token',
      target: { kind: 'deviceRunSession' },
    });
  });

  it('uses the last duplicate session token secret, like the build env', async () => {
    const service = new BuildService();
    service.checkForHangingWorker = jest.fn(async () => {});

    await (service as any).startBuildInternal({
      job: {
        secrets: {
          robotAccessToken: 'token-abc',
          environmentSecrets: [
            { name: 'EAS_DEVICE_RUN_SESSION_TOKEN', type: 'string', value: 'first-session-token' },
            { name: 'NGROK_AUTHTOKEN', type: 'string', value: 'ngrok' },
            { name: 'EAS_DEVICE_RUN_SESSION_TOKEN', type: 'string', value: 'last-session-token' },
          ],
        },
      } as Job,
      metadata: {},
      projectId: 'project-id',
      initiatingUserId: 'user-id',
    });

    expect(datadogSetupMock).toHaveBeenCalledWith({
      expoApiV2BaseUrl: expect.any(String),
      deviceRunSessionToken: 'last-session-token',
      target: { kind: 'deviceRunSession' },
    });
  });

  it('leaves Datadog unconfigured when the robot access token is unavailable', async () => {
    const service = new BuildService();
    service.checkForHangingWorker = jest.fn(async () => {});

    await (service as any).startBuildInternal({
      job: {
        platform: 'ios',
        secrets: {},
      } as Job,
      metadata: {},
      projectId: 'project-id',
      initiatingUserId: 'user-id',
    });

    expect(datadogSetupMock).not.toHaveBeenCalled();
  });
});

describe('BuildService result messages and the Datadog flush', () => {
  function createService(): { service: BuildService; send: jest.Mock } {
    const service = new BuildService();
    service.checkForHangingWorker = jest.fn(async () => {});
    const send = jest.fn();
    service.setWS({ send, close: jest.fn() } as any);
    return { service, send };
  }

  function holdFlush(): () => void {
    let release!: () => void;
    datadogFlushAsyncMock.mockImplementationOnce(
      () =>
        new Promise<void>(resolve => {
          release = resolve;
        })
    );
    return () => {
      release();
    };
  }

  beforeEach(() => {
    jest.clearAllMocks();
  });

  it('sends the success message only after the flush finishes', async () => {
    const { service, send } = createService();
    const releaseFlush = holdFlush();

    const finishing = service.finishSuccess({});
    await flushPromisesAsync();
    expect(datadogFlushAsyncMock).toHaveBeenCalledTimes(1);
    expect(send).not.toHaveBeenCalled();

    releaseFlush();
    await finishing;
    expect(send).toHaveBeenCalledWith(
      expect.objectContaining({ type: WorkerMessage.MessageType.SUCCESS })
    );
  });

  it('sends the error message only after the flush finishes', async () => {
    const { service, send } = createService();
    const releaseFlush = holdFlush();

    const finishing = service.finishError(new errors.UnknownError(), null);
    await flushPromisesAsync();
    expect(datadogFlushAsyncMock).toHaveBeenCalledTimes(1);
    expect(send).not.toHaveBeenCalled();

    releaseFlush();
    await finishing;
    expect(send).toHaveBeenCalledWith(
      expect.objectContaining({ type: WorkerMessage.MessageType.ERROR })
    );
  });

  it('sends the abort message only after the flush finishes', async () => {
    const { service, send } = createService();
    const releaseFlush = holdFlush();

    const finishing = service.finishAbort({
      type: LauncherMessage.MessageType.ABORT,
      reason: LauncherMessage.AbortReason.CANCEL,
    } as LauncherMessage.BuildAbort);
    await flushPromisesAsync();
    expect(datadogFlushAsyncMock).toHaveBeenCalledTimes(1);
    expect(send).not.toHaveBeenCalled();

    releaseFlush();
    await finishing;
    expect(send).toHaveBeenCalledWith({
      type: WorkerMessage.MessageType.ABORTED,
      reason: LauncherMessage.AbortReason.CANCEL,
    });
  });
});

describe('BuildService abort with the real Datadog sender', () => {
  // The real sender sends its batches to a local metrics route.
  const actualDatadog: typeof Datadog = jest.requireActual('@expo/build-tools').Datadog;
  let server: http.Server;
  const receivedMetricNames: string[][] = [];
  const heldResponses: http.ServerResponse[] = [];

  beforeAll(async () => {
    server = http.createServer((req, res) => {
      let body = '';
      req.on('data', chunk => {
        body += chunk;
      });
      req.on('end', () => {
        const { metrics } = JSON.parse(body) as { metrics: { name: string }[] };
        receivedMetricNames.push(metrics.map(metric => metric.name));
        heldResponses.push(res);
      });
    });
    await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve));
  });

  afterAll(async () => {
    await new Promise(resolve => server.close(resolve));
  });

  it('starts no upload for a sample that arrives after the abort froze the queue', async () => {
    const { port } = server.address() as AddressInfo;
    actualDatadog.setup({
      expoApiV2BaseUrl: `http://127.0.0.1:${port}/v2/`,
      deviceRunSessionToken: 'session-token',
      target: { kind: 'deviceRunSession' },
    });
    datadogFlushAsyncMock.mockImplementation(() => actualDatadog.flushAsync());
    const service = new BuildService();
    service.checkForHangingWorker = jest.fn(async () => {});
    const send = jest.fn();
    service.setWS({ send, close: jest.fn() } as any);

    actualDatadog.distribution('eas.example.before_abort', 1);
    const aborting = service.finishAbort({
      type: LauncherMessage.MessageType.ABORT,
      reason: LauncherMessage.AbortReason.TIMEOUT,
    } as LauncherMessage.BuildAbort);
    await waitForAsync(() => heldResponses.length === 1);

    // The job keeps running after the abort, so it can record a late sample.
    actualDatadog.distribution('eas.example.after_abort', 1);
    expect(send).not.toHaveBeenCalled();

    heldResponses[0].end('{}');
    await aborting;

    expect(send).toHaveBeenCalledWith({
      type: WorkerMessage.MessageType.ABORTED,
      reason: LauncherMessage.AbortReason.TIMEOUT,
    });
    expect(receivedMetricNames).toEqual([['eas.example.before_abort']]);
    expect(actualDatadog.getDroppedSampleCounts().after_flush).toBe(1);
  });
});

async function waitForAsync(condition: () => boolean): Promise<void> {
  for (let attempt = 0; attempt < 200; attempt++) {
    if (condition()) {
      return;
    }
    await new Promise(resolve => setTimeout(resolve, 10));
  }
  throw new Error('Condition not met in time.');
}

async function flushPromisesAsync(): Promise<void> {
  await new Promise(resolve => setImmediate(resolve));
}
