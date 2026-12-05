import { RuntimeSettings, Sentry } from '@expo/build-tools';
import {
  setWarmSimulatorStop,
  waitForWarmSimulatorCleanupAsync,
} from '@expo/build-tools/dist/utils/warmSimulatorCleanup';
import { ManagedArtifactType, Platform, Workflow } from '@expo/eas-build-job';

import config from '../config';
import { createBuildContext } from '../context';
import { getBuildEnv } from '../env';
import { maybeStopWarmSimulatorAsync } from '../warmSimulator';
import { prepareRuntimeEnvironmentConfigFiles } from '../runtimeEnvironment';
import {
  uploadDebugSymbolsAsync,
  uploadSourceMapAsync,
  uploadWorkflowArtifactAsync,
} from '../upload';

jest.mock('../warmSimulator');
jest.mock('../env', () => ({
  getBuildEnv: jest.fn(() => ({
    __API_SERVER_URL: 'http://api.expo.test',
    PATH: '/usr/bin',
  })),
}));
jest.mock('../runtimeEnvironment', () => ({
  prepareRuntimeEnvironmentConfigFiles: jest.fn(async () => {}),
}));
jest.mock('../upload', () => ({
  ...jest.requireActual('../upload'),
  uploadWorkflowArtifactAsync: jest.fn(async () => ({ artifactId: 'artifact-id' })),
  uploadSourceMapAsync: jest.fn(async () => ({ filename: null })),
  uploadDebugSymbolsAsync: jest.fn(async () => ({ filename: null })),
  uploadWithAnalyticsAsync: jest.fn(async fn => await fn()),
}));

describe(createBuildContext.name, () => {
  const platform = Object.getOwnPropertyDescriptor(process, 'platform')!;
  const childLogger = {
    error: jest.fn(),
    info: jest.fn(),
    warn: jest.fn(),
  } as any;
  const buildLogger = {
    child: jest.fn(() => childLogger),
  } as any;
  const baseOptions = {
    logBuffer: { getLogs: () => [], getPhaseLogs: () => [] },
    analytics: {} as any,
    metadata: {},
    projectId: 'project-id',
    buildId: 'build-id',
    buildLogger,
    addBuildLogMask: jest.fn(),
  };

  beforeEach(() => {
    jest.clearAllMocks();
    jest.mocked(maybeStopWarmSimulatorAsync).mockReset().mockResolvedValue(undefined);
    jest.mocked(prepareRuntimeEnvironmentConfigFiles).mockReset().mockResolvedValue();
    jest.spyOn(RuntimeSettings, 'loadAsync').mockResolvedValue();
  });

  afterEach(() => {
    setWarmSimulatorStop(undefined);
    Object.defineProperty(process, 'platform', platform);
    jest.restoreAllMocks();
  });

  it('starts shutdown after runtime settings without blocking setup or context creation', async () => {
    let finishStop!: () => void;
    let failStop!: (error: Error) => void;
    const stopping = new Promise<void>((resolve, reject) => {
      finishStop = resolve;
      failStop = reject;
    });
    jest.mocked(maybeStopWarmSimulatorAsync).mockReturnValue(stopping);
    const job = { platform: Platform.IOS } as any;
    let created = false;
    const creating = createBuildContext({ ...baseOptions, job }).then(ctx => {
      created = true;
      return ctx;
    });
    try {
      for (let turn = 0; turn < 20 && !created; turn++) {
        await Promise.resolve();
      }
      expect(created).toBe(true);
      expect(maybeStopWarmSimulatorAsync).toHaveBeenCalledWith(job);
      expect(jest.mocked(RuntimeSettings.loadAsync).mock.invocationCallOrder[0]).toBeLessThan(
        jest.mocked(maybeStopWarmSimulatorAsync).mock.invocationCallOrder[0]
      );
      expect(prepareRuntimeEnvironmentConfigFiles).toHaveBeenCalledTimes(1);
      const error = new Error('Late Simulator shutdown failure');
      failStop(error);
      await new Promise(resolve => setImmediate(resolve));
      expect(childLogger.warn).toHaveBeenCalledWith(
        { status: undefined },
        'Could not stop warm Simulator services. Attempting cold Simulator startup.'
      );
    } finally {
      finishStop();
      await creating;
    }
  });

  it('warns and continues setup when shutdown rejects immediately', async () => {
    Object.defineProperty(process, 'platform', { value: 'darwin' });
    const warning = '[WARM_SIMULATOR_CLEANUP_UNCONFIRMED] Sent SIGKILL to two recorded processes.';
    const error = Object.assign(new Error('Simulator stop failed'), {
      status: 1,
      stderr: `${warning}\n`,
    });
    jest.mocked(maybeStopWarmSimulatorAsync).mockRejectedValue(error);
    await createBuildContext({ ...baseOptions, job: { platform: Platform.IOS } as any });
    await expect(waitForWarmSimulatorCleanupAsync({})).resolves.toBe('unconfirmed');
    expect(childLogger.warn).toHaveBeenCalledWith(
      { status: 1 },
      `${warning} Attempting cold Simulator startup.`
    );
    expect(prepareRuntimeEnvironmentConfigFiles).toHaveBeenCalledTimes(1);
    expect(getBuildEnv).toHaveBeenCalledTimes(1);
  });

  it('preserves an unrelated setup failure even if background shutdown also fails', async () => {
    const stopError = new Error('Simulator stop failed');
    const setupError = new Error('Could not prepare runtime config');
    jest.mocked(maybeStopWarmSimulatorAsync).mockRejectedValue(stopError);
    jest.mocked(prepareRuntimeEnvironmentConfigFiles).mockRejectedValueOnce(setupError);
    await expect(
      createBuildContext({ ...baseOptions, job: { platform: Platform.IOS } as any })
    ).rejects.toBe(setupError);
    expect(childLogger.warn).toHaveBeenCalledWith(
      { status: undefined },
      'Could not stop warm Simulator services. Attempting cold Simulator startup.'
    );
    expect(getBuildEnv).not.toHaveBeenCalled();
  });

  it('loads runtime settings with the job environment before creating build env', async () => {
    const env = { EAS_USE_NPM_CACHE: '1' };

    await createBuildContext({
      ...baseOptions,
      job: {
        platform: Platform.IOS,
        type: Workflow.GENERIC,
        secrets: { environmentSecrets: [] },
        builderEnvironment: { env },
        environment: 'preview',
      } as any,
    });

    expect(RuntimeSettings.loadAsync).toHaveBeenCalledWith({
      environment: config.env,
      env,
    });
    expect(prepareRuntimeEnvironmentConfigFiles).toHaveBeenCalled();
    expect(jest.mocked(RuntimeSettings.loadAsync).mock.invocationCallOrder[0]).toBeLessThan(
      jest.mocked(getBuildEnv).mock.invocationCallOrder[0]
    );
  });

  it('loads runtime settings without job env when the job has no builder environment', async () => {
    await createBuildContext({
      ...baseOptions,
      job: {
        platform: Platform.ANDROID,
        type: Workflow.GENERIC,
        secrets: { environmentSecrets: [] },
      } as any,
    });

    expect(RuntimeSettings.loadAsync).toHaveBeenCalledWith(
      expect.objectContaining({
        environment: config.env,
        env: undefined,
      })
    );
  });

  it('adds the MCP server URL to the build context', async () => {
    const ctx = await createBuildContext({
      ...baseOptions,
      job: {
        platform: Platform.ANDROID,
        type: Workflow.GENERIC,
        secrets: { environmentSecrets: [] },
      } as any,
    });

    expect(ctx.mcpServerUrl).toBe(config.mcpServerUrl);
  });

  it('routes managed source maps to the source-map uploader', async () => {
    const ctx = await createBuildContext({
      ...baseOptions,
      job: {
        platform: Platform.ANDROID,
        type: Workflow.GENERIC,
        secrets: { environmentSecrets: [] },
      } as any,
    });

    await ctx.uploadArtifact({
      artifact: {
        type: ManagedArtifactType.SOURCE_MAP,
        paths: ['/workingdir/observe-source-maps/android.map'],
      },
      logger: childLogger,
    });

    expect(uploadSourceMapAsync).toHaveBeenCalledWith(ctx, {
      sourceMapPath: '/workingdir/observe-source-maps/android.map',
      buildId: baseOptions.buildId,
      logger: childLogger,
    });
  });
  it('routes managed debug symbols to the debug symbols uploader', async () => {
    const ctx = await createBuildContext({
      ...baseOptions,
      job: {
        platform: Platform.IOS,
        type: Workflow.GENERIC,
        secrets: { environmentSecrets: [] },
      } as any,
    });

    await ctx.uploadArtifact({
      artifact: {
        type: ManagedArtifactType.DEBUG_SYMBOLS,
        paths: ['/workingdir/ios/build/Remember.app.dSYM.zip'],
      },
      logger: childLogger,
    });

    expect(uploadDebugSymbolsAsync).toHaveBeenCalledWith(ctx, {
      debugSymbolsPath: '/workingdir/ios/build/Remember.app.dSYM.zip',
      logger: childLogger,
    });
  });

  it('uploads named artifacts to workflow storage and returns their ID', async () => {
    const ctx = await createBuildContext({
      ...baseOptions,
      job: {
        type: Workflow.GENERIC,
        secrets: { environmentSecrets: [] },
      } as any,
    });
    const metadata = { kind: 'maestro-report' };

    const result = await ctx.uploadArtifact({
      artifact: { type: null, name: 'Report', paths: ['/workingdir/report'], metadata },
      logger: childLogger,
    });

    expect(uploadWorkflowArtifactAsync).toHaveBeenCalledWith(ctx, {
      artifactPaths: ['/workingdir/report'],
      name: 'Report',
      metadata,
      logger: childLogger,
    });
    expect(result).toEqual({ artifactId: 'artifact-id' });
    expect(ctx.artifacts).toEqual({});
  });

  describe('Sentry tags', () => {
    const sessionTokenSecret = {
      name: 'EAS_DEVICE_RUN_SESSION_TOKEN',
      type: 'string',
      value: 'session-token',
    };

    beforeEach(() => {
      jest.spyOn(Sentry, 'setTags').mockImplementation(() => {});
    });

    it('tags Sentry events with the device run session and job run of a session job', async () => {
      await createBuildContext({
        ...baseOptions,
        job: {
          type: Workflow.GENERIC,
          secrets: { environmentSecrets: [sessionTokenSecret] },
          builderEnvironment: { env: { DEVICE_RUN_SESSION_ID: 'session-id' } },
        } as any,
      });

      expect(Sentry.setTags).toHaveBeenCalledWith({
        deviceRunSessionId: 'session-id',
        jobRunId: 'build-id',
      });
    });

    it.each([
      {
        name: 'a build job',
        job: {
          platform: Platform.IOS,
          secrets: { environmentSecrets: [sessionTokenSecret] },
          builderEnvironment: { env: { DEVICE_RUN_SESSION_ID: 'session-id' } },
        },
      },
      {
        name: 'a job run without a session token',
        job: {
          secrets: { environmentSecrets: [] },
          builderEnvironment: { env: { DEVICE_RUN_SESSION_ID: 'session-id' } },
        },
      },
      {
        name: 'a job run without a session ID',
        job: {
          secrets: { environmentSecrets: [sessionTokenSecret] },
          builderEnvironment: { env: {} },
        },
      },
    ])('does not tag Sentry events for $name', async ({ job }) => {
      await createBuildContext({ ...baseOptions, job: { type: Workflow.GENERIC, ...job } as any });

      expect(Sentry.setTags).not.toHaveBeenCalled();
    });
  });
});
