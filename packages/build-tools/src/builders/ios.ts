import { IOSConfig } from '@expo/config-plugins';
import { BuildMode, BuildPhase, Ios, ManagedArtifactType, Workflow } from '@expo/eas-build-job';
import plist from '@expo/plist';
import fs from 'fs-extra';
import nullthrows from 'nullthrows';
import path from 'path';

import { runBuilderWorkflowAsync } from './builderWorkflow';
import { runBuilderWithHooksAsync } from './common';
import { runCustomBuildAsync } from './custom';
import { eagerBundleAsync, shouldUseEagerBundle } from '../common/eagerBundle';
import { prebuildAsync } from '../common/prebuild';
import { JobHooksRef, setupAsync } from '../common/setup';
import { Artifacts, BuildContext } from '../context';
import { configureXcodeProject } from '../ios/configure';
import CredentialsManager from '../ios/credentials/manager';
import { runFastlaneGym, runFastlaneResign } from '../ios/fastlane';
import { installPods } from '../ios/pod';
import { downloadApplicationArchiveAsync } from '../ios/resign';
import { resolveArtifactPath, resolveBuildConfiguration, resolveScheme } from '../ios/resolve';
import { getSwiftPMMarkerPath } from '../ios/swiftPM';
import { Sentry } from '../sentry';
import { parseAndReportXcactivitylog } from '../steps/utils/ios/xcactivitylog';
import {
  extractIosVersionAsync,
  updateResolvedVersionAsync,
} from '../steps/functions/updateResolvedVersion';
import {
  cacheStatsAsync,
  restoreCcacheAsync,
  restoreCocoapodsCacheAsync,
} from '../steps/functions/restoreBuildCache';
import { saveCcacheAsync, saveCocoapodsCacheAsync } from '../steps/functions/saveBuildCache';
import { uploadApplicationArchive } from '../utils/artifacts';
import {
  configureExpoUpdatesIfInstalledAsync,
  resolveRuntimeVersionForExpoUpdatesIfConfiguredAsync,
  updateBuildRuntimeVersionInDatabaseAsync,
} from '../utils/expoUpdates';
import {
  shouldUploadEmbeddedBundle,
  uploadEmbeddedBundleAsync,
} from '../utils/expoUpdatesEmbedded';
import { Hook, runHookIfPresent } from '../utils/hooks';
import { prepareExecutableAsync } from '../utils/prepareBuildExecutable';
import { getParentAndDescendantProcessPidsAsync } from '../utils/processes';
import { isSourceMapUploadEnabled, resolveIosSourceMapPathAsync } from '../utils/sourceMaps';

const INSTALL_PODS_WARN_TIMEOUT_MS = 15 * 60 * 1000; // 15 minutes
const INSTALL_PODS_KILL_TIMEOUT_MS = 30 * 60 * 1000; // 30 minutes

class InstallPodsTimeoutError extends Error {}

export default async function iosBuilder(ctx: BuildContext<Ios.Job>): Promise<Artifacts> {
  if (ctx.job.builder !== undefined) {
    return await runBuilderWorkflowAsync(ctx);
  }
  if (ctx.job.mode === BuildMode.BUILD) {
    await prepareExecutableAsync(ctx);
    return await runBuilderWithHooksAsync(ctx, buildAsync);
  } else if (ctx.job.mode === BuildMode.RESIGN) {
    return await resignAsync(ctx);
  } else if (ctx.job.mode === BuildMode.CUSTOM || ctx.job.mode === BuildMode.REPACK) {
    return await runCustomBuildAsync(ctx);
  } else {
    throw new Error('Not implemented');
  }
}

async function buildAsync(ctx: BuildContext<Ios.Job>): Promise<void> {
  const jobHooksRef: JobHooksRef = { current: null };
  try {
    await buildInnerAsync(ctx, jobHooksRef);
  } finally {
    // Native builds have no other drain path for the hook context's queued
    // step-metric uploads. Must wrap the WHOLE body — iOS's existing inner
    // try/finally only starts after setupAsync returns.
    await jobHooksRef.current?.customBuildContext.drainPendingMetricUploads();
  }
}

async function buildInnerAsync(
  ctx: BuildContext<Ios.Job>,
  jobHooksRef: JobHooksRef
): Promise<void> {
  await setupAsync(ctx, { jobHooksRef });
  const hasNativeCode = ctx.job.type === Workflow.GENERIC;
  const evictUsedBefore = new Date();
  const credentialsManager = new CredentialsManager(ctx);
  const workingDirectory = ctx.getReactNativeProjectDirectory();
  let fastlaneResult: { derivedDataPath: string; workspacePath: string } | undefined;
  try {
    const credentials = await ctx.runBuildPhase(BuildPhase.PREPARE_CREDENTIALS, async () => {
      return await credentialsManager.prepare();
    });

    await ctx.runBuildPhase(BuildPhase.PREBUILD, async () => {
      if (hasNativeCode) {
        ctx.markBuildPhaseSkipped();
        ctx.logger.info(
          'Skipped running "expo prebuild" because the "ios" directory already exists. Learn more about the build process: https://docs.expo.dev/build-reference/ios-builds/'
        );
        return;
      }
      const extraEnvs: Record<string, string> = credentials?.teamId
        ? { APPLE_TEAM_ID: credentials.teamId }
        : {};
      await prebuildAsync(ctx, {
        logger: ctx.logger,
        workingDir: ctx.getReactNativeProjectDirectory(),
        options: { extraEnvs },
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
        target: { platform: ctx.job.platform, simulator: ctx.job.simulator === true },
        env: ctx.env,
        secrets: ctx.job.secrets,
      });
      await restoreCocoapodsCacheAsync({
        logger: ctx.logger,
        workingDirectory,
        env: ctx.env,
        secrets: ctx.job.secrets,
      });
    });

    await ctx.runBuildPhase(BuildPhase.INSTALL_PODS, async () => {
      const swiftPMMarkerPath = getSwiftPMMarkerPath(path.join(workingDirectory, 'ios'));
      if (swiftPMMarkerPath) {
        ctx.markBuildPhaseSkipped();
        ctx.logger.info(
          `The iOS project uses Swift Package Manager (${path.relative(workingDirectory, swiftPMMarkerPath)} exists). Skipping "pod install".`
        );
        return;
      }
      await runInstallPodsAsync(ctx);
    });

    await ctx.runBuildPhase(BuildPhase.POST_INSTALL_HOOK, async () => {
      await runHookIfPresent(ctx, Hook.POST_INSTALL);
    });

    const resolvedExpoUpdatesRuntimeVersion = await ctx.runBuildPhase(
      BuildPhase.CALCULATE_EXPO_UPDATES_RUNTIME_VERSION,
      async () => {
        const resolved = await resolveRuntimeVersionForExpoUpdatesIfConfiguredAsync({
          cwd: ctx.getReactNativeProjectDirectory(),
          logger: ctx.logger,
          appConfig: await ctx.appConfig,
          platform: ctx.job.platform,
          workflow: ctx.job.type,
          env: ctx.env,
        });
        if (resolved?.runtimeVersion) {
          await updateBuildRuntimeVersionInDatabaseAsync(
            ctx,
            resolved.runtimeVersion,
            resolved.fingerprintSources
          );
        }
        return resolved;
      }
    );

    const buildConfiguration = resolveBuildConfiguration(ctx);
    if (credentials) {
      await ctx.runBuildPhase(BuildPhase.CONFIGURE_XCODE_PROJECT, async () => {
        await configureXcodeProject(ctx, { credentials, buildConfiguration });
      });
    }

    await ctx.runBuildPhase(BuildPhase.CONFIGURE_EXPO_UPDATES, async () => {
      await configureExpoUpdatesIfInstalledAsync(ctx, {
        resolvedRuntimeVersion: resolvedExpoUpdatesRuntimeVersion?.runtimeVersion ?? null,
        resolvedFingerprintSources: resolvedExpoUpdatesRuntimeVersion?.fingerprintSources ?? null,
      });
    });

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

    fastlaneResult = await ctx.runBuildPhase(BuildPhase.RUN_FASTLANE, async () => {
      const scheme = resolveScheme(ctx);
      const entitlements = await readEntitlementsAsync(ctx, { scheme, buildConfiguration });
      const sourceMapPath = isSourceMapUploadEnabled(ctx)
        ? await resolveIosSourceMapPathAsync(ctx)
        : null;
      return await runFastlaneGym(ctx, {
        credentials,
        scheme,
        buildConfiguration,
        entitlements,
        extraEnv: {
          ...(resolvedExpoUpdatesRuntimeVersion?.runtimeVersion
            ? {
                EXPO_UPDATES_FINGERPRINT_OVERRIDE:
                  resolvedExpoUpdatesRuntimeVersion?.runtimeVersion,
                EXPO_UPDATES_WORKFLOW_OVERRIDE: ctx.job.type,
              }
            : null),
          ...(sourceMapPath ? { SOURCEMAP_FILE: sourceMapPath } : null),
        },
      });
    });
  } finally {
    await ctx.runBuildPhase(BuildPhase.CLEAN_UP_CREDENTIALS, async () => {
      await credentialsManager.cleanUp();
    });
  }

  await ctx.runBuildPhase(BuildPhase.PARSE_XCACTIVITYLOG, async () => {
    if (ctx.isLocal) {
      ctx.logger.info('Local builds skip build performance analysis.');
      return;
    }
    try {
      const { derivedDataPath, workspacePath } = nullthrows(fastlaneResult);
      const { skipped } = await parseAndReportXcactivitylog({
        derivedDataPath,
        workspacePath,
        logger: ctx.logger,
        proxyBaseUrl: ctx.env.EAS_BUILD_COCOAPODS_CACHE_URL,
        env: ctx.env,
      });
      if (skipped) {
        ctx.markBuildPhaseSkipped();
      }
    } catch (err: any) {
      Sentry.capture('Failed to parse xcactivitylog', err);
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
      const { appVersion, appBuildVersion } = await extractIosVersionAsync(archivePath);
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
      target: { platform: ctx.job.platform, simulator: ctx.job.simulator === true },
      evictUsedBefore,
      env: ctx.env,
      secrets: ctx.job.secrets,
    });
    await saveCocoapodsCacheAsync({
      logger: ctx.logger,
      workingDirectory,
      env: ctx.env,
      secrets: ctx.job.secrets,
    });
  });

  await ctx.runBuildPhase(BuildPhase.CACHE_STATS, async () => {
    await cacheStatsAsync({
      logger: ctx.logger,
      env: ctx.env,
      secrets: ctx.job.secrets,
    });
  });
}

async function readEntitlementsAsync(
  ctx: BuildContext<Ios.Job>,
  { scheme, buildConfiguration }: { scheme: string; buildConfiguration: string }
): Promise<object | null> {
  try {
    const applicationTargetName =
      await IOSConfig.BuildScheme.getApplicationTargetNameForSchemeAsync(
        ctx.getReactNativeProjectDirectory(),
        scheme
      );
    const entitlementsPath = IOSConfig.Entitlements.getEntitlementsPath(
      ctx.getReactNativeProjectDirectory(),
      {
        buildConfiguration,
        targetName: applicationTargetName,
      }
    );
    if (!entitlementsPath) {
      return null;
    }
    const entitlementsRaw = await fs.readFile(entitlementsPath, 'utf8');
    return plist.parse(entitlementsRaw);
  } catch (err) {
    ctx.logger.warn({ err }, 'Failed to read entitlements');
    ctx.markBuildPhaseHasWarnings();
    return null;
  }
}

async function resignAsync(ctx: BuildContext<Ios.Job>): Promise<Artifacts> {
  const applicationArchivePath = await ctx.runBuildPhase(
    BuildPhase.DOWNLOAD_APPLICATION_ARCHIVE,
    async () => {
      return await downloadApplicationArchiveAsync(ctx);
    }
  );

  const credentialsManager = new CredentialsManager(ctx);
  try {
    const credentials = await ctx.runBuildPhase(BuildPhase.PREPARE_CREDENTIALS, async () => {
      return await credentialsManager.prepare();
    });

    await ctx.runBuildPhase(BuildPhase.RUN_FASTLANE, async () => {
      await runFastlaneResign(ctx, {
        credentials: nullthrows(credentials),
        ipaPath: applicationArchivePath,
      });
    });
  } finally {
    await ctx.runBuildPhase(BuildPhase.CLEAN_UP_CREDENTIALS, async () => {
      await credentialsManager.cleanUp();
    });
  }

  await ctx.runBuildPhase(BuildPhase.UPLOAD_APPLICATION_ARCHIVE, async () => {
    ctx.logger.info(`Application archive: ${applicationArchivePath}`);
    await ctx.uploadArtifact({
      artifact: {
        type: ManagedArtifactType.APPLICATION_ARCHIVE,
        paths: [applicationArchivePath],
      },
      logger: ctx.logger,
    });
  });

  return ctx.artifacts;
}

async function runInstallPodsAsync(ctx: BuildContext<Ios.Job>): Promise<void> {
  let warnTimeout: NodeJS.Timeout | undefined;
  let killTimeout: NodeJS.Timeout | undefined;
  let timedOutToKill: boolean = false;
  try {
    const installPodsSpawnPromise = (
      await installPods(ctx, {
        infoCallbackFn: () => {
          warnTimeout?.refresh();
          killTimeout?.refresh();
        },
      })
    ).spawnPromise;
    warnTimeout = setTimeout(() => {
      ctx.logger.warn(
        '"Install pods" phase takes longer then expected and it did not produce any logs in the past 15 minutes'
      );
    }, INSTALL_PODS_WARN_TIMEOUT_MS);

    killTimeout = setTimeout(async () => {
      timedOutToKill = true;
      ctx.logger.error(
        '"Install pods" phase takes a very long time and it did not produce any logs in the past 30 minutes. Most likely an unexpected error happened which caused the process to hang and it will be terminated'
      );
      const ppid = nullthrows(installPodsSpawnPromise.child.pid);
      const pids = await getParentAndDescendantProcessPidsAsync(ppid);
      pids.forEach(pid => {
        process.kill(pid);
      });
      ctx.reportError?.('"Install pods" phase takes a very long time', undefined, {
        extras: { buildId: ctx.env.EAS_BUILD_ID },
      });
    }, INSTALL_PODS_KILL_TIMEOUT_MS);

    await installPodsSpawnPromise;
  } catch (err: any) {
    if (timedOutToKill) {
      throw new InstallPodsTimeoutError('"Install pods" phase was inactive for over 30 minutes');
    }
    throw err;
  } finally {
    if (warnTimeout) {
      clearTimeout(warnTimeout);
    }
    if (killTimeout) {
      clearTimeout(killTimeout);
    }
  }
}
