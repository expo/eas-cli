import { Android, BuildMode, BuildPhase, Workflow } from '@expo/eas-build-job';
import nullthrows from 'nullthrows';
import path from 'path';

import { runBuilderWithHooksAsync } from './common';
import { runCustomBuildAsync } from './custom';
import { runGradleBuildAsync } from './gradle';
import { prepareCacheSeedAsync } from '../android/cacheSeed';
import { restoreCredentials } from '../android/credentials';
import {
  ensureLFLineEndingsInGradlewScript,
  resolveGradleCommand,
  runGradleCommand,
} from '../android/gradle';
import { formatGradleProfileReport, parseGradleProfile } from '../android/gradleProfile';
import { resolveArtifactPath } from '../android/resolve';
import { Sentry } from '../sentry';
import { eagerBundleAsync, shouldUseEagerBundle } from '../common/eagerBundle';
import { prebuildAsync } from '../common/prebuild';
import { JobHooksRef, setupAsync } from '../common/setup';
import { Artifacts, BuildContext, SkipNativeBuildError } from '../context';
import {
  extractAndroidVersionAsync,
  updateResolvedVersionAsync,
} from '../steps/functions/updateResolvedVersion';
import {
  cacheStatsAsync,
  restoreCcacheAsync,
  restoreGradleCacheAsync,
} from '../steps/functions/restoreBuildCache';
import { saveCcacheAsync, saveGradleCacheAsync } from '../steps/functions/saveBuildCache';
import {
  injectConfigureVersionGradleConfig,
  injectCredentialsGradleConfig,
  warnIfLegacyEasBuildGradleExists,
} from '../steps/utils/android/gradleConfig';
import { uploadApplicationArchive } from '../utils/artifacts';
import {
  configureExpoUpdatesIfInstalledAsync,
  resolveRuntimeVersionForExpoUpdatesIfConfiguredAsync,
} from '../utils/expoUpdates';
import {
  shouldUploadEmbeddedBundle,
  uploadEmbeddedBundleAsync,
} from '../utils/expoUpdatesEmbedded';
import { Hook, runHookIfPresent } from '../utils/hooks';
import { prepareExecutableAsync } from '../utils/prepareBuildExecutable';

export default async function androidBuilder(ctx: BuildContext<Android.Job>): Promise<Artifacts> {
  if (ctx.job.builder !== undefined) {
    return await runGradleBuildAsync(ctx);
  }
  if (ctx.job.mode === BuildMode.BUILD) {
    await prepareExecutableAsync(ctx);
    return await runBuilderWithHooksAsync(ctx, buildAsync);
  } else if (ctx.job.mode === BuildMode.RESIGN) {
    throw new Error('Not implemented');
  } else if (ctx.job.mode === BuildMode.CUSTOM || ctx.job.mode === BuildMode.REPACK) {
    return await runCustomBuildAsync(ctx);
  } else {
    throw new Error('Not implemented');
  }
}

async function buildAsync(ctx: BuildContext<Android.Job>): Promise<void> {
  const jobHooksRef: JobHooksRef = { current: null };
  try {
    await buildInnerAsync(ctx, jobHooksRef);
  } finally {
    // Native builds have no other drain path for the hook context's queued
    // step-metric uploads.
    await jobHooksRef.current?.customBuildContext.drainPendingMetricUploads();
  }
}

async function buildInnerAsync(
  ctx: BuildContext<Android.Job>,
  jobHooksRef: JobHooksRef
): Promise<void> {
  await setupAsync(ctx, { jobHooksRef });
  const evictUsedBefore = new Date();
  const workingDirectory = ctx.getReactNativeProjectDirectory();
  const hasNativeCode = ctx.job.type === Workflow.GENERIC;

  if (hasNativeCode) {
    await ctx.runBuildPhase(BuildPhase.FIX_GRADLEW, async () => {
      await ensureLFLineEndingsInGradlewScript(ctx);
    });
  }

  await ctx.runBuildPhase(BuildPhase.PREBUILD, async () => {
    if (hasNativeCode) {
      ctx.markBuildPhaseSkipped();
      ctx.logger.info(
        'Skipped running "expo prebuild" because the "android" directory already exists. Learn more about the build process: https://docs.expo.dev/build-reference/android-builds/'
      );
      return;
    }
    await prebuildAsync(ctx, {
      logger: ctx.logger,
      workingDir: ctx.getReactNativeProjectDirectory(),
    });
  });

  await ctx.runBuildPhase(BuildPhase.RESTORE_CACHE, async () => {
    if (ctx.isLocal) {
      ctx.logger.info('Local builds do not support restoring cache');
      return;
    }
    await ctx.cacheManager?.restoreCache(ctx);
    await restoreCcacheAsync({
      logger: ctx.logger,
      workingDirectory,
      target: { platform: ctx.job.platform },
      // This builder selects public seeds after post-install. Disable the old prefix fallback here.
      env: { ...ctx.env, EAS_USE_PUBLIC_CACHE: '0' },
      secrets: ctx.job.secrets,
    });
    await restoreGradleCacheAsync({
      logger: ctx.logger,
      workingDirectory,
      env: ctx.env,
      secrets: ctx.job.secrets,
    });
  });

  await ctx.runBuildPhase(BuildPhase.POST_INSTALL_HOOK, async () => {
    await runHookIfPresent(ctx, Hook.POST_INSTALL);
  });

  const resolvedExpoUpdatesRuntimeVersion = await ctx.runBuildPhase(
    BuildPhase.CALCULATE_EXPO_UPDATES_RUNTIME_VERSION,
    async () => {
      return await resolveRuntimeVersionForExpoUpdatesIfConfiguredAsync({
        cwd: ctx.getReactNativeProjectDirectory(),
        logger: ctx.logger,
        appConfig: await ctx.appConfig,
        platform: ctx.job.platform,
        workflow: ctx.job.type,
        env: ctx.env,
      });
    }
  );

  if (
    nullthrows(ctx.job.secrets, 'Secrets must be defined for non-custom builds').buildCredentials
  ) {
    await ctx.runBuildPhase(BuildPhase.PREPARE_CREDENTIALS, async () => {
      await warnIfLegacyEasBuildGradleExists(ctx);
      await restoreCredentials(ctx);
      await injectCredentialsGradleConfig(ctx.logger, ctx.getReactNativeProjectDirectory());
    });
  }

  if (ctx.job.version?.versionCode || ctx.job.version?.versionName) {
    await ctx.runBuildPhase(BuildPhase.CONFIGURE_ANDROID_VERSION, async () => {
      await warnIfLegacyEasBuildGradleExists(ctx);
      await injectConfigureVersionGradleConfig(ctx.logger, ctx.getReactNativeProjectDirectory(), {
        versionCode: ctx.job.version?.versionCode,
        versionName: ctx.job.version?.versionName,
      });
    });
  }

  await ctx.runBuildPhase(BuildPhase.CONFIGURE_EXPO_UPDATES, async () => {
    await configureExpoUpdatesIfInstalledAsync(ctx, {
      resolvedRuntimeVersion: resolvedExpoUpdatesRuntimeVersion?.runtimeVersion ?? null,
      resolvedFingerprintSources: resolvedExpoUpdatesRuntimeVersion?.fingerprintSources ?? null,
    });
  });

  if (ctx.skipNativeBuild) {
    throw new SkipNativeBuildError('Skipping Gradle build');
  }

  if (!ctx.env.EAS_BUILD_DISABLE_BUNDLE_JAVASCRIPT_STEP && shouldUseEagerBundle(ctx.metadata)) {
    await ctx.runBuildPhase(BuildPhase.EAGER_BUNDLE, async () => {
      await eagerBundleAsync({
        platform: ctx.job.platform,
        workingDir: ctx.getReactNativeProjectDirectory(),
        logger: ctx.logger,
        env: {
          ...ctx.env,
          ...(resolvedExpoUpdatesRuntimeVersion?.runtimeVersion
            ? {
                EXPO_UPDATES_FINGERPRINT_OVERRIDE:
                  resolvedExpoUpdatesRuntimeVersion?.runtimeVersion,
                EXPO_UPDATES_WORKFLOW_OVERRIDE: ctx.job.type,
              }
            : null),
        },
        packageManager: ctx.packageManager,
      });
    });
  }

  const seedEnv = await ctx.runBuildPhase(BuildPhase.RUN_GRADLEW, async () => {
    const gradleCommand = resolveGradleCommand(ctx.job);
    const seed = await prepareCacheSeedAsync(ctx, gradleCommand);
    await runGradleCommand(ctx, {
      logger: ctx.logger,
      gradleCommand: gradleCommand + (seed?.args ?? ''),
      androidDir: path.join(ctx.getReactNativeProjectDirectory(), 'android'),
      extraEnv: {
        ...seed?.env,
        ...(resolvedExpoUpdatesRuntimeVersion?.runtimeVersion
          ? {
              EXPO_UPDATES_FINGERPRINT_OVERRIDE: resolvedExpoUpdatesRuntimeVersion.runtimeVersion,
              EXPO_UPDATES_WORKFLOW_OVERRIDE: ctx.job.type,
            }
          : null),
      },
    });
    return seed?.env;
  });

  await ctx.runBuildPhase(BuildPhase.GRADLE_BUILD_PROFILE, async () => {
    try {
      const androidDir = path.join(ctx.getReactNativeProjectDirectory(), 'android');
      const profileTasks = await parseGradleProfile(androidDir);
      if (profileTasks.length > 0) {
        const report = formatGradleProfileReport(profileTasks);
        ctx.logger.info(report);
      }
    } catch (err: any) {
      Sentry.capture('Failed to parse Gradle build profile', err);
      ctx.markBuildPhaseSkipped();
    }
  });

  await ctx.runBuildPhase(BuildPhase.PRE_UPLOAD_ARTIFACTS_HOOK, async () => {
    await runHookIfPresent(ctx, Hook.PRE_UPLOAD_ARTIFACTS);
  });

  await ctx.runBuildPhase(BuildPhase.UPLOAD_APPLICATION_ARCHIVE, async () => {
    const [archivePath] = await uploadApplicationArchive(ctx, {
      patternOrPath: resolveArtifactPath(ctx.job),
      rootDir: ctx.getReactNativeProjectDirectory(),
      logger: ctx.logger,
    });
    const buildId = ctx.env.EAS_BUILD_ID;
    if (!archivePath || !buildId) {
      return;
    }
    try {
      const { appVersion, appBuildVersion } = await extractAndroidVersionAsync(archivePath);
      if (appVersion || appBuildVersion) {
        await updateResolvedVersionAsync(ctx.graphqlClient, buildId, {
          appVersion,
          appBuildVersion,
        });
        ctx.logger.info(
          `Updated resolved version: ${appVersion ?? 'N/A'} (${appBuildVersion ?? 'N/A'})`
        );
      }
    } catch (err: any) {
      Sentry.capture('Failed to update resolved version', err);
      ctx.logger.warn({ err }, 'Failed to update resolved version (non-fatal)');
    }
  });

  if (shouldUploadEmbeddedBundle(ctx)) {
    await ctx.runBuildPhase(BuildPhase.UPLOAD_EMBEDDED_BUNDLE, async () => {
      const { status } = await uploadEmbeddedBundleAsync({
        job: ctx.job,
        env: ctx.env,
        logger: ctx.logger,
        projectDir: ctx.getReactNativeProjectDirectory(),
        appConfig: await ctx.appConfig,
      });
      if (status === 'skipped') {
        ctx.markBuildPhaseSkipped();
      } else if (status === 'failed') {
        ctx.markBuildPhaseHasWarnings();
      }
    });
  }

  await ctx.runBuildPhase(BuildPhase.SAVE_CACHE, async () => {
    if (ctx.isLocal) {
      ctx.logger.info('Local builds do not support saving cache.');
      return;
    }
    await ctx.cacheManager?.saveCache(ctx);
    await saveCcacheAsync({
      logger: ctx.logger,
      workingDirectory,
      target: { platform: ctx.job.platform },
      evictUsedBefore,
      env: ctx.env,
      secrets: ctx.job.secrets,
    });
    await saveGradleCacheAsync({
      logger: ctx.logger,
      workingDirectory,
      env: ctx.env,
      secrets: ctx.job.secrets,
    });
  });

  await ctx.runBuildPhase(BuildPhase.CACHE_STATS, async () => {
    await cacheStatsAsync({
      logger: ctx.logger,
      // Report compiler hits for shared restores without enabling private cache saves.
      env: seedEnv ? { ...ctx.env, ...seedEnv, EAS_RESTORE_CACHE: '1' } : ctx.env,
      secrets: ctx.job.secrets,
    });
  });
}
