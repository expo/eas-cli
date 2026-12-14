import { RuntimeSettings, Sentry } from '@expo/build-tools';
import { ManagedArtifactType, Platform, Workflow } from '@expo/eas-build-job';

import config from '../config';
import { createBuildContext } from '../context';
import { getBuildEnv } from '../env';
import logger from '../logger';
import { prepareRuntimeEnvironmentConfigFiles } from '../runtimeEnvironment';
import {
  uploadDebugSymbolsAsync,
  uploadSourceMapAsync,
  uploadWorkflowArtifactAsync,
} from '../upload';
import { maybeStopWarmSimulatorAsync } from '../warmSimulator';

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
    jest.mocked(maybeStopWarmSimulatorAsync).mockReset().mockResolvedValue(false);
    jest.mocked(prepareRuntimeEnvironmentConfigFiles).mockReset().mockResolvedValue();
    jest.spyOn(RuntimeSettings, 'loadAsync').mockResolvedValue();
    jest.spyOn(logger, 'info').mockImplementation((() => {}) as never);
    jest.spyOn(logger, 'warn').mockImplementation((() => {}) as never);
    jest.spyOn(Sentry, 'capture').mockImplementation(() => {});
  });

  afterEach(() => {
    Object.defineProperty(process, 'platform', platform);
    jest.restoreAllMocks();
  });

  it('starts shutdown after runtime settings without blocking setup or context creation', async () => {
    let finishStop!: (stopped: boolean) => void;
    let failStop!: (error: Error) => void;
    const stopping = new Promise<boolean>((resolve, reject) => {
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
      const error = Object.assign(new Error('Late Simulator shutdown failure'), {
        status: null,
        signal: 'SIGKILL',
        stderr: 'bun x stalled',
      });
      failStop(error);
      await new Promise(resolve => setImmediate(resolve));
      expect(logger.warn).toHaveBeenCalledWith(
        expect.objectContaining({
          buildId: 'build-id',
          err: error,
          status: null,
          signal: 'SIGKILL',
          warmSimulatorStopOutcome: 'error',
          warmSimulatorStopDurationMs: expect.any(Number),
        }),
        'Could not stop warm Simulator services.'
      );
      expect(childLogger.warn).not.toHaveBeenCalled();
      expect(Sentry.capture).toHaveBeenCalledWith(
        'Could not stop warm Simulator services.',
        error,
        {
          level: 'warning',
          tags: { warmSimulatorCleanup: 'error' },
          extras: expect.objectContaining({
            buildId: 'build-id',
            status: null,
            signal: 'SIGKILL',
            stderr: 'bun x stalled',
            warmSimulatorStopDurationMs: expect.any(Number),
          }),
        }
      );
    } finally {
      finishStop(false);
      await creating;
    }
  });

  it('logs recovery timing internally without alerting Sentry when stop confirms cleanup', async () => {
    jest.mocked(maybeStopWarmSimulatorAsync).mockResolvedValue(true);
    await createBuildContext({ ...baseOptions, job: { platform: Platform.IOS } as any });
    await new Promise(resolve => setImmediate(resolve));
    expect(logger.info).toHaveBeenCalledWith(
      expect.objectContaining({
        buildId: 'build-id',
        warmSimulatorStopOutcome: 'disabled',
        warmSimulatorStopDurationMs: expect.any(Number),
      }),
      'Stopped warm Simulator services.'
    );
    expect(childLogger.info).not.toHaveBeenCalled();
    expect(Sentry.capture).not.toHaveBeenCalled();
  });

  it('does not log warm Simulator stop telemetry when stop is skipped', async () => {
    jest.mocked(maybeStopWarmSimulatorAsync).mockResolvedValue(false);
    await createBuildContext({ ...baseOptions, job: { platform: Platform.IOS } as any });
    await new Promise(resolve => setImmediate(resolve));
    expect(logger.info).not.toHaveBeenCalled();
    expect(logger.warn).not.toHaveBeenCalled();
    expect(Sentry.capture).not.toHaveBeenCalled();
  });

  it('warns internally, captures Sentry, and continues setup on forced-stop unconfirmed error', async () => {
    const warning = '[WARM_SIMULATOR_CLEANUP_UNCONFIRMED] Sent SIGKILL to two recorded processes.';
    const error = Object.assign(new Error('Simulator stop failed'), {
      status: 1,
      stderr: `${warning}\n`,
    });
    jest.mocked(maybeStopWarmSimulatorAsync).mockRejectedValue(error);
    await createBuildContext({ ...baseOptions, job: { platform: Platform.IOS } as any });
    await new Promise(resolve => setImmediate(resolve));
    expect(logger.warn).toHaveBeenCalledWith(
      expect.objectContaining({
        buildId: 'build-id',
        status: 1,
        warmSimulatorStopOutcome: 'forced_stop',
        warmSimulatorStopDurationMs: expect.any(Number),
      }),
      `${warning} Attempting cold Simulator startup.`
    );
    expect(childLogger.warn).not.toHaveBeenCalled();
    expect(Sentry.capture).toHaveBeenCalledWith(`${warning} Attempting cold Simulator startup.`, {
      level: 'warning',
      tags: { warmSimulatorCleanup: 'unconfirmed' },
      extras: expect.objectContaining({
        buildId: 'build-id',
        status: 1,
        warmSimulatorStopDurationMs: expect.any(Number),
      }),
    });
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
    expect(logger.warn).toHaveBeenCalledWith(
      expect.objectContaining({
        buildId: 'build-id',
        err: stopError,
        warmSimulatorStopOutcome: 'error',
        warmSimulatorStopDurationMs: expect.any(Number),
      }),
      'Could not stop warm Simulator services.'
    );
    expect(childLogger.warn).not.toHaveBeenCalled();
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
