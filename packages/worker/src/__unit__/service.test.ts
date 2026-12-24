import { Datadog, Sentry } from '@expo/build-tools';
import { BuildMode, Builder, Job, errors } from '@expo/eas-build-job';
import spawn from '@expo/turtle-spawn';
import { vol } from 'memfs';
import path from 'path';

import { build } from '../build';
import { createBuildContext } from '../context';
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
      createLogMaskingStream: jest.fn(),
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
