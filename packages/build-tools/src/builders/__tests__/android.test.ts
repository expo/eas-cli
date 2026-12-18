import { Android, BuildPhase, BuildPhaseResult } from '@expo/eas-build-job';
import { vol } from 'memfs';

import { prepareCacheSeedAsync } from '../../android/cacheSeed';
import { runGradleCommand } from '../../android/gradle';
import { cacheStatsAsync, restoreCcacheAsync } from '../../steps/functions/restoreBuildCache';
import { saveCcacheAsync } from '../../steps/functions/saveBuildCache';
import { createTestAndroidJob } from '../../__tests__/utils/job';
import { createMockLogger } from '../../__tests__/utils/logger';
import { BuildContext } from '../../context';
import { Datadog } from '../../datadog';
import { restoreCredentials } from '../../android/credentials';
import { uploadEmbeddedBundleAsync } from '../../utils/expoUpdatesEmbedded';
import androidBuilder from '../android';
import { runBuilderWithHooksAsync } from '../common';
import { setupAsync } from '../../common/setup';
import {
  injectConfigureVersionGradleConfig,
  injectCredentialsGradleConfig,
} from '../../steps/utils/android/gradleConfig';

jest.mock('../common', () => ({
  runBuilderWithHooksAsync: jest.fn(async (ctx, buildFn) => {
    await buildFn(ctx);
    return ctx.artifacts;
  }),
}));
jest.mock('../custom', () => ({
  runCustomBuildAsync: jest.fn(),
}));
jest.mock('../../android/cacheSeed');
jest.mock('../../android/credentials');
jest.mock('../../android/gradle', () => ({
  ensureLFLineEndingsInGradlewScript: jest.fn(),
  resolveGradleCommand: jest.fn(() => ':app:bundleRelease'),
  runGradleCommand: jest.fn(),
}));
jest.mock('../../common/eagerBundle', () => ({
  eagerBundleAsync: jest.fn(),
  shouldUseEagerBundle: jest.fn(() => false),
}));
jest.mock('../../common/prebuild', () => ({
  prebuildAsync: jest.fn(),
}));
jest.mock('../../common/setup', () => ({
  setupAsync: jest.fn(),
}));
jest.mock('../../steps/functions/restoreBuildCache', () => ({
  cacheStatsAsync: jest.fn(),
  restoreCcacheAsync: jest.fn(),
  restoreGradleCacheAsync: jest.fn(),
}));
jest.mock('../../steps/functions/saveBuildCache', () => ({
  saveCcacheAsync: jest.fn(),
  saveGradleCacheAsync: jest.fn(),
}));
jest.mock('../../steps/utils/android/gradleConfig', () => ({
  ...jest.requireActual('../../steps/utils/android/gradleConfig'),
  injectConfigureVersionGradleConfig: jest.fn(),
  injectCredentialsGradleConfig: jest.fn(),
}));
jest.mock('../../utils/artifacts', () => ({
  uploadApplicationArchive: jest.fn(async () => []),
}));
jest.mock('../../utils/expoUpdates', () => ({
  configureExpoUpdatesIfInstalledAsync: jest.fn(),
  resolveRuntimeVersionForExpoUpdatesIfConfiguredAsync: jest.fn(async () => null),
}));
jest.mock('../../utils/expoUpdatesEmbedded', () => ({
  ...jest.requireActual('../../utils/expoUpdatesEmbedded'),
  uploadEmbeddedBundleAsync: jest.fn(async () => ({ status: 'uploaded' })),
}));
jest.mock('../../utils/hooks', () => ({
  Hook: {
    POST_INSTALL: 'POST_INSTALL',
    PRE_UPLOAD_ARTIFACTS: 'PRE_UPLOAD_ARTIFACTS',
  },
  runHookIfPresent: jest.fn(),
}));
jest.mock('../../utils/prepareBuildExecutable', () => ({
  prepareExecutableAsync: jest.fn(),
}));

const datadogDistributionMock = jest.spyOn(Datadog, 'distribution');

describe(androidBuilder, () => {
  beforeEach(() => {
    jest.clearAllMocks();
    vol.fromJSON(
      {
        '/workingdir/env/.gitkeep': '',
        '/workingdir/build/package.json': JSON.stringify({
          name: 'test-app',
          version: '1.0.0',
        }),
      },
      '/'
    );
  });

  it('applies the selected seed only to Gradle and compiler stats, leaving private saves disabled', async () => {
    const ctx = new BuildContext(createTestAndroidJob(), {
      workingdir: '/workingdir',
      logger: createMockLogger(),
      uploadArtifact: jest.fn(),
      logBuffer: { getLogs: () => [], getPhaseLogs: () => [] },
      env: {
        __API_SERVER_URL: 'http://api.expo.test',
        EAS_BUILD_RUNNER: 'eas-build',
        EAS_USE_PUBLIC_CACHE: '1',
        EAS_USE_CACHE: '0',
      },
    });
    const seeded = {
      CCACHE_DIR: '/home/expo/.cache/ccache',
      GRADLE_RO_DEP_CACHE: '/tmp/seed/deps',
    };
    jest
      .mocked(prepareCacheSeedAsync)
      .mockResolvedValueOnce({ args: ' --build-cache', env: seeded });
    await androidBuilder(ctx);
    expect(restoreCcacheAsync).toHaveBeenCalledWith(
      expect.objectContaining({
        env: expect.objectContaining({ EAS_USE_PUBLIC_CACHE: '0' }),
      })
    );
    expect(prepareCacheSeedAsync).toHaveBeenCalledWith(ctx, ':app:bundleRelease');
    expect(runGradleCommand).toHaveBeenCalledWith(
      ctx,
      expect.objectContaining({
        gradleCommand: ':app:bundleRelease --build-cache',
        extraEnv: expect.objectContaining(seeded),
      })
    );
    expect(cacheStatsAsync).toHaveBeenCalledWith(
      expect.objectContaining({
        env: expect.objectContaining({ ...seeded, EAS_RESTORE_CACHE: '1' }),
      })
    );
    expect(saveCcacheAsync).toHaveBeenCalledWith(expect.objectContaining({ env: ctx.env }));
    expect(ctx.env.CCACHE_DIR).toBeUndefined();
    expect(ctx.env.EAS_USE_CACHE).toBe('0');
  });

  it('passes a hooks ref to setupAsync', async () => {
    const ctx = new BuildContext(createTestAndroidJob(), {
      workingdir: '/workingdir',
      logBuffer: { getLogs: () => [], getPhaseLogs: () => [] },
      logger: createMockLogger(),
      env: { __API_SERVER_URL: 'http://api.expo.test' },
      uploadArtifact: jest.fn(),
    });

    await androidBuilder(ctx);

    expect(setupAsync).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({
        jobHooksRef: expect.objectContaining({ current: null }),
      })
    );
  });

  it('drains queued hook metric uploads even when setup fails after assigning the ref', async () => {
    const drainPendingMetricUploads = jest.fn();
    jest.mocked(setupAsync).mockImplementationOnce(async (_ctx, { jobHooksRef }) => {
      // A before-hook can queue a metric upload and then fail setup; the drain
      // must still run.
      jobHooksRef.current = {
        customBuildContext: { drainPendingMetricUploads },
      } as never;
      throw new Error('setup boom');
    });
    const ctx = new BuildContext(createTestAndroidJob(), {
      workingdir: '/workingdir',
      logBuffer: { getLogs: () => [], getPhaseLogs: () => [] },
      logger: createMockLogger(),
      env: { __API_SERVER_URL: 'http://api.expo.test' },
      uploadArtifact: jest.fn(),
    });

    await expect(androidBuilder(ctx)).rejects.toThrow('setup boom');
    expect(drainPendingMetricUploads).toHaveBeenCalled();
  });

  it('injects Android version config without build credentials', async () => {
    const job: Android.Job = {
      ...createTestAndroidJob(),
      secrets: {
        buildCredentials: undefined,
      },
      version: {
        versionCode: '42',
        versionName: '1.2.3',
      },
    };
    const ctx = new BuildContext(job, {
      workingdir: '/workingdir',
      logBuffer: { getLogs: () => [], getPhaseLogs: () => [] },
      logger: createMockLogger(),
      env: {
        __API_SERVER_URL: 'http://api.expo.test',
      },
      uploadArtifact: jest.fn(),
    });

    await androidBuilder(ctx);

    expect(injectConfigureVersionGradleConfig).toHaveBeenCalledWith(
      expect.anything(),
      '/workingdir/build',
      {
        versionCode: '42',
        versionName: '1.2.3',
      }
    );
    expect(injectCredentialsGradleConfig).not.toHaveBeenCalled();
    expect(restoreCredentials).not.toHaveBeenCalled();
  });

  it('injects Android credentials config when build credentials are present', async () => {
    const ctx = new BuildContext(createTestAndroidJob(), {
      workingdir: '/workingdir',
      logBuffer: { getLogs: () => [], getPhaseLogs: () => [] },
      logger: createMockLogger(),
      env: {
        __API_SERVER_URL: 'http://api.expo.test',
      },
      uploadArtifact: jest.fn(),
    });

    await androidBuilder(ctx);

    expect(injectCredentialsGradleConfig).toHaveBeenCalledWith(
      expect.anything(),
      '/workingdir/build'
    );
    expect(restoreCredentials).toHaveBeenCalledWith(ctx);
    expect(injectConfigureVersionGradleConfig).not.toHaveBeenCalled();
  });

  it('marks the configure Android version phase as warning for legacy eas-build.gradle', async () => {
    const job: Android.Job = {
      ...createTestAndroidJob(),
      secrets: {
        buildCredentials: undefined,
      },
      version: {
        versionCode: '42',
        versionName: '1.2.3',
      },
    };
    const ctx = new BuildContext(job, {
      workingdir: '/workingdir',
      logBuffer: { getLogs: () => [], getPhaseLogs: () => [] },
      logger: createMockLogger(),
      env: {
        __API_SERVER_URL: 'http://api.expo.test',
      },
      uploadArtifact: jest.fn(),
    });
    vol.mkdirSync('/workingdir/build/android/app', { recursive: true });
    vol.writeFileSync('/workingdir/build/android/app/eas-build.gradle', '// Legacy content');

    await androidBuilder(ctx);

    expect(datadogDistributionMock).toHaveBeenCalledWith(
      'eas.build.phase_duration',
      expect.any(Number),
      expect.objectContaining({
        build_phase: BuildPhase.CONFIGURE_ANDROID_VERSION.toLowerCase(),
        result: BuildPhaseResult.WARNING,
      })
    );
  });

  it('marks the prepare credentials phase as warning for legacy eas-build.gradle', async () => {
    const ctx = new BuildContext(createTestAndroidJob(), {
      workingdir: '/workingdir',
      logBuffer: { getLogs: () => [], getPhaseLogs: () => [] },
      logger: createMockLogger(),
      env: {
        __API_SERVER_URL: 'http://api.expo.test',
      },
      uploadArtifact: jest.fn(),
    });
    vol.mkdirSync('/workingdir/build/android/app', { recursive: true });
    vol.writeFileSync('/workingdir/build/android/app/eas-build.gradle', '// Legacy content');

    await androidBuilder(ctx);

    expect(datadogDistributionMock).toHaveBeenCalledWith(
      'eas.build.phase_duration',
      expect.any(Number),
      expect.objectContaining({
        build_phase: BuildPhase.PREPARE_CREDENTIALS.toLowerCase(),
        result: BuildPhaseResult.WARNING,
      })
    );
  });

  it('injects credentials and version config when both are configured', async () => {
    const job: Android.Job = {
      ...createTestAndroidJob(),
      version: {
        versionCode: '42',
        versionName: '1.2.3',
      },
    };
    const ctx = new BuildContext(job, {
      workingdir: '/workingdir',
      logBuffer: { getLogs: () => [], getPhaseLogs: () => [] },
      logger: createMockLogger(),
      env: {
        __API_SERVER_URL: 'http://api.expo.test',
      },
      uploadArtifact: jest.fn(),
    });
    vol.mkdirSync('/workingdir/build/android/app', { recursive: true });
    vol.writeFileSync('/workingdir/build/android/app/eas-build.gradle', '// Legacy content');

    await androidBuilder(ctx);

    expect(injectCredentialsGradleConfig).toHaveBeenCalledWith(
      expect.anything(),
      '/workingdir/build'
    );
    expect(restoreCredentials).toHaveBeenCalledWith(ctx);
    expect(injectConfigureVersionGradleConfig).toHaveBeenCalledWith(
      expect.anything(),
      '/workingdir/build',
      {
        versionCode: '42',
        versionName: '1.2.3',
      }
    );
    expect(datadogDistributionMock).toHaveBeenCalledWith(
      'eas.build.phase_duration',
      expect.any(Number),
      expect.objectContaining({
        build_phase: BuildPhase.PREPARE_CREDENTIALS.toLowerCase(),
        result: BuildPhaseResult.WARNING,
      })
    );
    expect(datadogDistributionMock).toHaveBeenCalledWith(
      'eas.build.phase_duration',
      expect.any(Number),
      expect.objectContaining({
        build_phase: BuildPhase.CONFIGURE_ANDROID_VERSION.toLowerCase(),
        result: BuildPhaseResult.WARNING,
      })
    );
  });

  it('runs the builder through hooks', async () => {
    const ctx = new BuildContext(createTestAndroidJob(), {
      workingdir: '/workingdir',
      logBuffer: { getLogs: () => [], getPhaseLogs: () => [] },
      logger: createMockLogger(),
      env: {
        __API_SERVER_URL: 'http://api.expo.test',
      },
      uploadArtifact: jest.fn(),
    });

    await androidBuilder(ctx);

    expect(runBuilderWithHooksAsync).toHaveBeenCalledWith(ctx, expect.any(Function));
  });

  describe('embedded bundle upload phase', () => {
    function createContext({
      env = {},
      sdkVersion,
    }: {
      env?: Record<string, string>;
      sdkVersion?: string;
    }): BuildContext<Android.Job> {
      return new BuildContext(createTestAndroidJob(), {
        workingdir: '/workingdir',
        logBuffer: { getLogs: () => [], getPhaseLogs: () => [] },
        logger: createMockLogger(),
        env: {
          __API_SERVER_URL: 'http://api.expo.test',
          ...env,
        },
        uploadArtifact: jest.fn(),
        metadata: sdkVersion ? { sdkVersion } : undefined,
      });
    }

    it('runs by default on SDK 58 and later', async () => {
      const ctx = createContext({ sdkVersion: '58.0.0' });

      await androidBuilder(ctx);

      expect(uploadEmbeddedBundleAsync).toHaveBeenCalledWith(
        expect.objectContaining({ job: ctx.job, env: ctx.env, projectDir: '/workingdir/build' })
      );
    });

    it.each([
      ['uploaded', BuildPhaseResult.SUCCESS],
      ['skipped', BuildPhaseResult.SKIPPED],
      ['failed', BuildPhaseResult.WARNING],
    ] as const)('marks the phase from the %s result', async (uploadResult, phaseResult) => {
      jest.mocked(uploadEmbeddedBundleAsync).mockResolvedValueOnce({ status: uploadResult });
      const ctx = createContext({ sdkVersion: '58.0.0' });

      await androidBuilder(ctx);

      expect(datadogDistributionMock).toHaveBeenCalledWith(
        'eas.build.phase_duration',
        expect.any(Number),
        expect.objectContaining({
          build_phase: BuildPhase.UPLOAD_EMBEDDED_BUNDLE.toLowerCase(),
          result: phaseResult,
        })
      );
    });

    it('skips by default on SDK 57 and earlier', async () => {
      const ctx = createContext({ sdkVersion: '57.0.0' });

      await androidBuilder(ctx);

      expect(uploadEmbeddedBundleAsync).not.toHaveBeenCalled();
    });

    it('skips by default when the SDK version is unknown', async () => {
      const ctx = createContext({});

      await androidBuilder(ctx);

      expect(uploadEmbeddedBundleAsync).not.toHaveBeenCalled();
    });

    it('runs on SDK 57 and earlier when EAS_UPDATE_UPLOAD_EMBEDDED_BUNDLE is 1', async () => {
      const ctx = createContext({
        sdkVersion: '57.0.0',
        env: { EAS_UPDATE_UPLOAD_EMBEDDED_BUNDLE: '1' },
      });

      await androidBuilder(ctx);

      expect(uploadEmbeddedBundleAsync).toHaveBeenCalledWith(
        expect.objectContaining({ job: ctx.job })
      );
    });

    it('skips on SDK 58 and later when EAS_UPDATE_UPLOAD_EMBEDDED_BUNDLE is 0', async () => {
      const ctx = createContext({
        sdkVersion: '58.0.0',
        env: { EAS_UPDATE_UPLOAD_EMBEDDED_BUNDLE: '0' },
      });

      await androidBuilder(ctx);

      expect(uploadEmbeddedBundleAsync).not.toHaveBeenCalled();
    });

    it('runs on SDK 57 and earlier when the experimental EAS_UPDATE_EXPERIMENTAL_UPLOAD_EMBEDDED_BUNDLE is 1', async () => {
      const ctx = createContext({
        sdkVersion: '57.0.0',
        env: { EAS_UPDATE_EXPERIMENTAL_UPLOAD_EMBEDDED_BUNDLE: '1' },
      });

      await androidBuilder(ctx);

      expect(uploadEmbeddedBundleAsync).toHaveBeenCalledWith(
        expect.objectContaining({ job: ctx.job })
      );
    });
  });
});
