import { ExpoConfig } from '@expo/config';
import { Env, Platform, Workflow } from '@expo/eas-build-job';
import {
  AppVersionSource,
  EasJson,
  EasJsonAccessor,
  EasJsonUtils,
  ResourceClass,
  SubmitProfile,
} from '@expo/eas-json';
import { LoggerLevel } from '@expo/logger';
import assert from 'assert';
import chalk from 'chalk';
import { pathExists } from 'fs-extra';
import nullthrows from 'nullthrows';

import { prepareAndroidBuildAsync } from './android/build';
import { BuildRequestSender, MaybeBuildFragment, waitForBuildEndAsync } from './build';
import { ensureProjectConfiguredAsync } from './configure';
import { BuildContext } from './context';
import { createBuildContextAsync } from './createContext';
import { evaluateConfigWithEnvVarsAsync } from './evaluateConfigWithEnvVarsAsync';
import { prepareIosBuildAsync } from './ios/build';
import { LocalBuildMode, LocalBuildOptions } from './local';
import { findBuildToReuseForFingerprintAsync } from './matchingFingerprintBuild';
import { ensureLockfileExistsAsync } from './validateLockfile';
import { ensureExpoDevClientInstalledForDevClientBuildsAsync } from './utils/devClient';
import {
  getFreeTierNearLimitAgentUpdatesTipExperiment,
  maybeSuggestEASUpdateToAgentNearFreeTierLimitAsync,
} from './freeTierNearLimitAgentUpdatesTip';
import { printBuildResults, printLogsUrls } from './utils/printBuildInfo';
import { ensureRepoIsCleanAsync } from './utils/repository';
import { Analytics } from '../analytics/AnalyticsManager';
import { createAndLinkChannelAsync, doesChannelExistAsync } from '../channel/queries';
import { DynamicConfigContextFn } from '../commandUtils/context/DynamicProjectConfigContextField';
import { ExpoGraphqlClient } from '../commandUtils/context/contextUtils/createGraphqlClient';
import { LazyExperimentationClient } from '../experimentation/LazyExperimentationClient';
import { LoggedInAuthenticationInfo } from '../user/SessionManager';
import {
  AppPlatform,
  BuildFragment,
  BuildStatus,
  SubmissionFragment,
} from '../graphql/generated';
import { BuildQuery, BuildWithSubmissions } from '../graphql/queries/BuildQuery';
import { toAppPlatform, toPlatform } from '../graphql/types/AppPlatform';
import Log, { learnMore } from '../log';
import {
  RequestedPlatform,
  appPlatformDisplayNames,
  appPlatformEmojis,
  toPlatforms,
} from '../platform';
import {
  CustomBuildConfigMetadata,
  validateCustomBuildConfigAsync,
} from '../project/customBuildConfig';
import { discourageExpoGoForProdAsync } from '../project/discourageExpoGoForProdAsync';
import { checkExpoSdkIsSupportedAsync } from '../project/expoSdk';
import { getApplePlatformFromTarget } from '../project/ios/target';
import { validateMetroConfigForManagedWorkflowAsync } from '../project/metroConfig';
import {
  isExpoUpdatesInstalledAsDevDependency,
  isExpoUpdatesInstalledOrAvailable,
  isUsingEASUpdate,
} from '../project/projectUtils';
import {
  ensureAppVersionSourceIsSetAsync,
  validateAppConfigForRemoteVersionSource,
  validateBuildProfileVersionSettingsAsync,
} from '../project/remoteVersionSource';
import { confirmAsync } from '../prompts';
import { getEasBuildRunCachedAppPath, runAsync } from '../run/run';
import { SimulatorRunTarget } from '../run/ios/run';
import { isRunnableOnSimulatorOrEmulator } from '../run/utils';
import { createSubmissionContextAsync } from '../submit/context';
import {
  exitWithNonZeroCodeIfSomeSubmissionsDidntFinish,
  submitAsync,
  waitToCompleteAsync as waitForSubmissionsToCompleteAsync,
} from '../submit/submit';
import { printSubmissionDetailsUrls } from '../submit/utils/urls';
import { ensureEASUpdateIsConfiguredAsync } from '../update/configure';
import { Actor } from '../user/User';
import { downloadAndMaybeExtractAppAsync } from '../utils/download';
import { truthy } from '../utils/expodash/filter';
import { printJsonOnlyOutput } from '../utils/json';
import { ProfileData, getProfilesAsync } from '../utils/profiles';
import { maybeWarnAboutUsageOveragesAsync } from '../utils/usage/checkForOverages';
import { Client } from '../vcs/vcs';

let metroConfigValidated = false;
let sdkVersionChecked = false;
let lockfileChecked = false;
let hasWarnedAboutUsageOverages = false;

export interface BuildFlags {
  requestedPlatform: RequestedPlatform;
  profile?: string;
  nonInteractive: boolean;
  wait: boolean;
  clearCache: boolean;
  json: boolean;
  autoSubmit: boolean;
  submitProfile?: string;
  localBuildOptions: LocalBuildOptions;
  resourceClass?: ResourceClass;
  message?: string;
  buildLoggerLevel?: LoggerLevel;
  freezeCredentials: boolean;
  refreshAdHocProvisioningProfile?: boolean;
  isVerboseLoggingEnabled?: boolean;
  whatToTest?: string;
  simulator?: SimulatorRunTarget;
  /**
   * Reuse an existing finished (even with expired artifacts) or still running build with the same
   * fingerprint, build profile, distribution and channel instead of starting a new build. Each
   * platform is checked separately.
   */
  skipOnMatchingFingerprint?: boolean;
}

export async function runBuildAndSubmitAsync({
  graphqlClient,
  analytics,
  vcsClient,
  projectDir,
  flags,
  actor,
  getDynamicPrivateProjectConfigAsync,
  downloadSimBuildAutoConfirm,
  evaluatedConfig,
  experimentation,
  authenticationInfo,
}: {
  graphqlClient: ExpoGraphqlClient;
  analytics: Analytics;
  vcsClient: Client;
  projectDir: string;
  flags: BuildFlags;
  actor: Actor;
  getDynamicPrivateProjectConfigAsync: DynamicConfigContextFn;
  downloadSimBuildAutoConfirm?: boolean;
  evaluatedConfig?: { env: Env; exp: ExpoConfig; projectId: string };
  /** Enables the Free plan limit experiments on the build request error path. */
  experimentation?: LazyExperimentationClient;
  /** Lets the Free plan limit checkout experiment create a checkout session. */
  authenticationInfo?: LoggedInAuthenticationInfo;
}): Promise<{
  buildIds: string[];
  buildProfiles?: ProfileData<'build'>[];
  builds?: MaybeBuildFragment[];
}> {
  await vcsClient.ensureRepoExistsAsync();
  await ensureRepoIsCleanAsync(vcsClient, flags.nonInteractive);

  await ensureProjectConfiguredAsync({
    projectDir,
    nonInteractive: flags.nonInteractive,
    vcsClient,
  });
  const easJsonAccessor = EasJsonAccessor.fromProjectPath(projectDir);
  const easJsonCliConfig: EasJson['cli'] =
    (await EasJsonUtils.getCliConfigAsync(easJsonAccessor)) ?? {};

  const platforms = toPlatforms(flags.requestedPlatform);
  const buildProfiles = await getProfilesAsync({
    type: 'build',
    easJsonAccessor,
    platforms,
    profileName: flags.profile ?? undefined,
    projectDir,
  });

  await discourageExpoGoForProdAsync(buildProfiles, projectDir, vcsClient);

  for (const buildProfile of buildProfiles) {
    if (buildProfile.profile.image && ['default', 'stable'].includes(buildProfile.profile.image)) {
      Log.warn(
        `The "image" field in the build profile "${buildProfile.profileName}" is set to "${buildProfile.profile.image}". This tag is deprecated and will be removed in the future. Use other images or tags listed here: https://docs.expo.dev/build-reference/infrastructure/`
      );
    } else if (
      buildProfile.profile.image &&
      [
        'ubuntu-20.04-jdk-11-ndk-r19c',
        'ubuntu-20.04-jdk-8-ndk-r19c',
        'ubuntu-20.04-jdk-11-ndk-r21e',
        'ubuntu-20.04-jdk-8-ndk-r21e',
        'ubuntu-22.04-jdk-8-ndk-r21e',
        'ubuntu-20.04-jdk-11-ndk-r23b',
      ].includes(buildProfile.profile.image)
    ) {
      Log.warn(
        `The "image" field in the build profile "${buildProfile.profileName}" is set to "${
          buildProfile.profile.image
        }". This image is deprecated and will be removed on September 1st, 2024. ${learnMore(
          'https://expo.dev/changelog/2024/07-12-eas-build-upcoming-android-images-updates'
        )}`
      );
    }
  }

  await ensureExpoDevClientInstalledForDevClientBuildsAsync({
    projectDir,
    nonInteractive: flags.nonInteractive,
    buildProfiles,
    vcsClient,
  });

  const customBuildConfigMetadataByPlatform: { [p in AppPlatform]?: CustomBuildConfigMetadata } =
    {};
  for (const buildProfile of buildProfiles) {
    await validateBuildProfileVersionSettingsAsync(
      buildProfile,
      easJsonCliConfig,
      projectDir,
      flags
    );
    const maybeMetadata = await validateCustomBuildConfigAsync({
      projectDir,
      profile: buildProfile.profile,
      vcsClient,
    });
    if (maybeMetadata) {
      customBuildConfigMetadataByPlatform[toAppPlatform(buildProfile.platform)] = maybeMetadata;
    }
  }

  const startedBuilds: {
    build: BuildWithSubmissions | BuildFragment;
    buildProfile: ProfileData<'build'>;
    /** The build already existed on EAS and was reused because its fingerprint matches. */
    reused: boolean;
  }[] = [];
  const buildCtxByPlatform: { [p in AppPlatform]?: BuildContext<Platform> } = {};

  for (const buildProfile of buildProfiles) {
    const platform = toAppPlatform(buildProfile.platform);

    const { env, exp, projectId } =
      evaluatedConfig ??
      (await evaluateConfigWithEnvVarsAsync({
        buildProfile: buildProfile.profile,
        buildProfileName: buildProfile.profileName,
        graphqlClient,
        getProjectConfig: getDynamicPrivateProjectConfigAsync,
        opts: { env: buildProfile.profile.env },
      }));

    if (flags.skipOnMatchingFingerprint) {
      const reusedBuild = await findBuildToReuseForFingerprintAsync({
        graphqlClient,
        vcsClient,
        projectDir,
        projectId,
        buildProfile,
        exp,
        env,
      });
      if (reusedBuild) {
        startedBuilds.push({ build: reusedBuild, buildProfile, reused: true });
        continue;
      }
    }

    const { build: maybeBuild, buildCtx } = await prepareAndStartBuildAsync({
      projectDir,
      flags,
      moreBuilds: platforms.length > 1,
      buildProfile,
      easJsonCliConfig,
      actor,
      graphqlClient,
      analytics,
      vcsClient,
      exp,
      projectId,
      customBuildConfigMetadata: customBuildConfigMetadataByPlatform[platform],
      env,
      easJsonAccessor,
      experimentation,
      authenticationInfo,
    });
    if (maybeBuild) {
      startedBuilds.push({ build: maybeBuild, buildProfile, reused: false });
    }
    buildCtxByPlatform[platform] = buildCtx;
  }

  if (flags.localBuildOptions.localBuildMode === LocalBuildMode.LOCAL_BUILD_PLUGIN) {
    return {
      buildIds: startedBuilds.map(({ build }) => build.id),
    };
  }

  if (flags.localBuildOptions.localBuildMode === LocalBuildMode.INTERNAL) {
    const startedBuild = await BuildQuery.byIdAsync(
      graphqlClient,
      nullthrows(process.env.EAS_BUILD_ID, 'EAS_BUILD_ID is not defined')
    );
    startedBuilds.push({ build: startedBuild, buildProfile: buildProfiles[0], reused: false });
  }

  if (!flags.localBuildOptions.localBuildMode) {
    Log.newLine();
    printLogsUrls(startedBuilds.map(startedBuild => startedBuild.build));
    Log.newLine();
  }

  const submissions: SubmissionFragment[] = [];
  if (flags.autoSubmit) {
    const submitProfiles = await getProfilesAsync({
      easJsonAccessor,
      platforms,
      profileName: flags.submitProfile,
      type: 'submit',
      projectDir,
    });
    const buildsToSubmit = startedBuilds.filter(({ reused }) => !reused);
    for (const reusedBuild of startedBuilds.filter(({ reused }) => reused)) {
      Log.log(
        `${appPlatformEmojis[reusedBuild.build.platform]} Skipping the ${
          appPlatformDisplayNames[reusedBuild.build.platform]
        } submission, because the build was reused instead of started by this command.`
      );
    }
    for (const startedBuild of buildsToSubmit) {
      const submitProfile = nullthrows(
        submitProfiles.find(
          ({ platform }) => toAppPlatform(platform) === startedBuild.build.platform
        )
      ).profile;
      const submission = await prepareAndStartAutoSubmissionAsync({
        build: startedBuild.build,
        buildCtx: nullthrows(buildCtxByPlatform[startedBuild.build.platform]),
        moreBuilds: buildsToSubmit.length > 1,
        projectDir,
        submitProfile,
        nonInteractive: flags.nonInteractive,
        selectedSubmitProfileName: flags.submitProfile,
      });
      startedBuild.build = await BuildQuery.withSubmissionsByIdAsync(
        graphqlClient,
        startedBuild.build.id
      );
      submissions.push(submission);
    }

    if (!flags.localBuildOptions.localBuildMode && submissions.length > 0) {
      Log.newLine();
      printSubmissionDetailsUrls(submissions);
      Log.newLine();
    }
  }

  if (flags.localBuildOptions.localBuildMode) {
    return {
      buildIds: startedBuilds.map(({ build }) => build.id),
    };
  }

  const reusedBuildIds = new Set(
    startedBuilds.filter(({ reused }) => reused).map(({ build }) => build.id)
  );
  // With --skip-on-matching-fingerprint, every build in the JSON output says whether it was reused
  // or started by this command. A reused build is otherwise reported like a started one.
  const formatBuildsForJson = (builds: ({ id: string } | null)[]): object =>
    flags.skipOnMatchingFingerprint
      ? builds.map(
          build => build && { ...build, reusedExistingBuild: reusedBuildIds.has(build.id) }
        )
      : builds;

  if (!flags.wait) {
    if (flags.json) {
      printJsonOnlyOutput(formatBuildsForJson(startedBuilds.map(buildInfo => buildInfo.build)));
    }
    return {
      buildIds: startedBuilds.map(({ build }) => build.id),
    };
  }

  // Builds reused with --skip-on-matching-fingerprint can already be finished; there is nothing
  // to wait for when no build is still running.
  const builds: MaybeBuildFragment[] = startedBuilds.every(
    ({ build }) => build.status === BuildStatus.Finished
  )
    ? startedBuilds.map(({ build }) => build)
    : await waitForBuildEndAsync(graphqlClient, {
        buildIds: startedBuilds.map(({ build }) => build.id),
        accountName:
          Object.values(buildCtxByPlatform)[0]?.accountName ??
          startedBuilds[0].build.app.ownerAccount.name,
      });
  if (!flags.json) {
    printBuildResults(builds);
  }
  await maybeSuggestEASUpdateToAgentNearFreeTierLimitAsync(
    builds.filter(build => !build || !reusedBuildIds.has(build.id)),
    getFreeTierNearLimitAgentUpdatesTipExperiment(buildCtxByPlatform, { json: flags.json })
  );

  const haveAllBuildsFailedOrCanceled = builds.every(
    build =>
      build?.status &&
      [BuildStatus.Errored, BuildStatus.Canceled, BuildStatus.PendingCancel].includes(build?.status)
  );

  await maybeDownloadAndRunSimulatorBuildsAsync(builds, flags, downloadSimBuildAutoConfirm);

  if (haveAllBuildsFailedOrCanceled || !flags.autoSubmit) {
    if (flags.json) {
      printJsonOnlyOutput(formatBuildsForJson(builds));
    }
    exitWithNonZeroCodeIfSomeBuildsFailed(builds);
  } else {
    // There is nothing to wait for when every build was reused with --skip-on-matching-fingerprint.
    const completedSubmissions =
      submissions.length > 0
        ? await waitForSubmissionsToCompleteAsync(graphqlClient, submissions)
        : [];
    if (flags.json) {
      printJsonOnlyOutput(
        formatBuildsForJson(
          await Promise.all(
            builds
              .filter((i): i is BuildWithSubmissions => !!i)
              .map(build => BuildQuery.withSubmissionsByIdAsync(graphqlClient, build.id))
          )
        )
      );
    }
    exitWithNonZeroCodeIfSomeSubmissionsDidntFinish(completedSubmissions);
  }
  return {
    buildIds: startedBuilds.map(({ build }) => build.id),
    buildProfiles,
    builds,
  };
}

async function prepareAndStartBuildAsync({
  projectDir,
  flags,
  moreBuilds,
  buildProfile,
  easJsonCliConfig,
  actor,
  graphqlClient,
  analytics,
  vcsClient,
  exp,
  projectId,
  customBuildConfigMetadata,
  env,
  easJsonAccessor,
  experimentation,
  authenticationInfo,
}: {
  projectDir: string;
  flags: BuildFlags;
  moreBuilds: boolean;
  buildProfile: ProfileData<'build'>;
  easJsonCliConfig: EasJson['cli'];
  actor: Actor;
  graphqlClient: ExpoGraphqlClient;
  analytics: Analytics;
  vcsClient: Client;
  exp: ExpoConfig;
  projectId: string;
  customBuildConfigMetadata?: CustomBuildConfigMetadata;
  easJsonAccessor: EasJsonAccessor;
  env: Env;
  experimentation?: LazyExperimentationClient;
  authenticationInfo?: LoggedInAuthenticationInfo;
}): Promise<{ build: BuildFragment | undefined; buildCtx: BuildContext<Platform> }> {
  const buildCtx = await createBuildContextAsync({
    buildProfileName: buildProfile.profileName,
    resourceClassFlag: flags.resourceClass,
    clearCache: flags.clearCache,
    buildProfile: buildProfile.profile,
    nonInteractive: flags.nonInteractive,
    noWait: !flags.wait,
    platform: buildProfile.platform,
    projectDir,
    localBuildOptions: flags.localBuildOptions,
    easJsonCliConfig,
    message: flags.message,
    actor,
    graphqlClient,
    analytics,
    vcsClient,
    exp,
    projectId,
    customBuildConfigMetadata,
    buildLoggerLevel: flags.buildLoggerLevel ?? (Log.isDebug ? LoggerLevel.DEBUG : undefined),
    freezeCredentials: flags.freezeCredentials,
    refreshAdHocProvisioningProfile: flags.refreshAdHocProvisioningProfile,
    isVerboseLoggingEnabled: flags.isVerboseLoggingEnabled ?? false,
    whatToTest: flags.whatToTest,
    env,
    experimentation,
    authenticationInfo,
  });

  if (!lockfileChecked && !flags.localBuildOptions.localBuildMode) {
    if (!process.env.EAS_BUILD_SKIP_LOCKFILE_CHECK) {
      await ensureLockfileExistsAsync(projectDir);
    }
    lockfileChecked = true;
  }

  if (!hasWarnedAboutUsageOverages && !flags.localBuildOptions.localBuildMode) {
    hasWarnedAboutUsageOverages = true;
    Log.newLine();
    await maybeWarnAboutUsageOveragesAsync({ graphqlClient, accountId: buildCtx.accountId });
    if (!moreBuilds) {
      Log.newLine();
    }
  }

  if (moreBuilds) {
    Log.newLine();
    const appPlatform = toAppPlatform(buildProfile.platform);
    Log.log(
      `${appPlatformEmojis[appPlatform]} ${chalk.bold(
        `${appPlatformDisplayNames[appPlatform]} build`
      )}`
    );
  }

  if (buildProfile.profile.channel) {
    await validateExpoUpdatesInstalledAsProjectDependencyAsync({
      exp: buildCtx.exp,
      projectId: buildCtx.projectId,
      projectDir,
      vcsClient: buildCtx.vcsClient,
      sdkVersion: buildCtx.exp.sdkVersion,
      nonInteractive: flags.nonInteractive,
      buildProfile,
      env: buildProfile.profile.env,
      easJsonAccessor,
    });
    const easJsonCliConfig: EasJson['cli'] =
      (await EasJsonUtils.getCliConfigAsync(easJsonAccessor)) ?? {};

    if (
      isUsingEASUpdate(
        buildCtx.exp,
        buildCtx.projectId,
        easJsonCliConfig.updateManifestHostOverride ?? null
      )
    ) {
      const doesChannelExist = await doesChannelExistAsync(graphqlClient, {
        appId: buildCtx.projectId,
        channelName: buildProfile.profile.channel,
      });
      if (!doesChannelExist) {
        await createAndLinkChannelAsync(graphqlClient, {
          appId: buildCtx.projectId,
          channelName: buildProfile.profile.channel,
        });
      }
    }
  }

  if (
    easJsonCliConfig?.appVersionSource === undefined &&
    buildProfile.profile.autoIncrement !== 'version'
  ) {
    if (buildProfile.profile.autoIncrement !== true) {
      Log.warn(
        `The field "cli.appVersionSource" is not set, but it will be required in the future. ${learnMore(
          'https://docs.expo.dev/build-reference/app-versions/'
        )}`
      );
    } else {
      const easJsonAccessor = EasJsonAccessor.fromProjectPath(projectDir);
      easJsonCliConfig = await ensureAppVersionSourceIsSetAsync(
        easJsonAccessor,
        easJsonCliConfig,
        flags.nonInteractive
      );
    }
  }
  if (easJsonCliConfig?.appVersionSource === AppVersionSource.REMOTE) {
    validateAppConfigForRemoteVersionSource(buildCtx.exp, buildProfile.platform);
  }
  // Custom builds run the steps from the profile's config file instead of the
  // standard managed pipeline, so the managed-workflow checks do not apply.
  const isCustomBuild = !!buildProfile.profile.config;
  if (buildCtx.workflow === Workflow.MANAGED && !isCustomBuild) {
    if (!sdkVersionChecked) {
      await checkExpoSdkIsSupportedAsync(buildCtx);
      sdkVersionChecked = true;
    }
    if (!metroConfigValidated) {
      await validateMetroConfigForManagedWorkflowAsync(buildCtx);
      metroConfigValidated = true;
    }
  }

  const build = await startBuildAsync(buildCtx);
  return {
    build,
    buildCtx,
  };
}

async function startBuildAsync(ctx: BuildContext<Platform>): Promise<BuildFragment | undefined> {
  let sendBuildRequestAsync: BuildRequestSender;
  if (ctx.platform === Platform.ANDROID) {
    sendBuildRequestAsync = await prepareAndroidBuildAsync(ctx as BuildContext<Platform.ANDROID>);
  } else {
    sendBuildRequestAsync = await prepareIosBuildAsync(ctx as BuildContext<Platform.IOS>);
  }
  return await sendBuildRequestAsync();
}

async function prepareAndStartAutoSubmissionAsync({
  build,
  buildCtx,
  moreBuilds,
  projectDir,
  submitProfile,
  selectedSubmitProfileName,
  nonInteractive,
}: {
  build: BuildFragment;
  buildCtx: BuildContext<Platform>;
  moreBuilds: boolean;
  projectDir: string;
  submitProfile: SubmitProfile;
  selectedSubmitProfileName?: string;
  nonInteractive: boolean;
}): Promise<SubmissionFragment> {
  const platform = toPlatform(build.platform);
  const submissionCtx = await createSubmissionContextAsync({
    platform,
    projectDir,
    profile: submitProfile,
    archiveFlags: { id: build.id },
    nonInteractive,
    env: buildCtx.env,
    credentialsCtx: buildCtx.credentialsCtx,
    applicationIdentifier: buildCtx.android?.applicationId ?? buildCtx.ios?.bundleIdentifier,
    applePlatform: buildCtx.ios
      ? getApplePlatformFromTarget(buildCtx.ios.applicationTarget)
      : undefined,
    actor: buildCtx.user,
    graphqlClient: buildCtx.graphqlClient,
    analytics: buildCtx.analytics,
    projectId: buildCtx.projectId,
    exp: buildCtx.exp,
    vcsClient: buildCtx.vcsClient,
    isVerboseFastlaneEnabled: false,
    specifiedProfile: selectedSubmitProfileName,
    groups: undefined, // use groups from submit profile
    whatToTest: buildCtx.whatToTest,
  });

  if (moreBuilds) {
    Log.newLine();
    Log.log(
      `${appPlatformEmojis[build.platform]} ${chalk.bold(
        `${appPlatformDisplayNames[build.platform]} submission`
      )}`
    );
  }

  return await submitAsync(submissionCtx);
}

function exitWithNonZeroCodeIfSomeBuildsFailed(maybeBuilds: (BuildFragment | null)[]): void {
  const failedBuilds = (maybeBuilds.filter(i => i) as BuildFragment[]).filter(
    i => i.status === BuildStatus.Errored
  );
  if (failedBuilds.length > 0) {
    process.exit(1);
  }
}

export async function downloadAndRunAsync(
  build: BuildFragment,
  simulator?: SimulatorRunTarget
): Promise<void> {
  assert(build.artifacts?.applicationArchiveUrl);
  const cachedAppPath = getEasBuildRunCachedAppPath(build.app.id, build.id, build.platform);

  if (await pathExists(cachedAppPath)) {
    Log.newLine();
    Log.log(`Using cached app...`);
    await runAsync(cachedAppPath, build.platform, simulator);
    return;
  }

  const buildPath = await downloadAndMaybeExtractAppAsync(
    build.artifacts.applicationArchiveUrl,
    build.platform,
    cachedAppPath
  );
  await runAsync(buildPath, build.platform, simulator);
}

async function maybeDownloadAndRunSimulatorBuildsAsync(
  builds: MaybeBuildFragment[],
  flags: BuildFlags,
  autoConfirm?: boolean
): Promise<void> {
  const simBuilds = builds.filter(truthy).filter(isRunnableOnSimulatorOrEmulator);

  if (simBuilds.length > 0 && !flags.autoSubmit && !flags.nonInteractive) {
    for (const simBuild of simBuilds) {
      if (simBuild.platform === AppPlatform.Android || process.platform === 'darwin') {
        Log.newLine();
        const confirm =
          autoConfirm ??
          (await confirmAsync({
            message: `Install and run the ${
              simBuild.platform === AppPlatform.Android ? 'Android' : 'iOS'
            } build on ${
              simBuild.platform === AppPlatform.Android ? 'an emulator' : 'a simulator'
            }?`,
        }));
        if (confirm) {
          await downloadAndRunAsync(simBuild, flags.simulator);
        }
      }
    }
  }
}

async function validateExpoUpdatesInstalledAsProjectDependencyAsync({
  exp,
  projectId,
  projectDir,
  vcsClient,
  buildProfile,
  nonInteractive,
  sdkVersion,
  env,
  easJsonAccessor,
}: {
  exp: ExpoConfig;
  projectId: string;
  projectDir: string;
  vcsClient: Client;
  buildProfile: ProfileData<'build'>;
  nonInteractive: boolean;
  sdkVersion?: string;
  env: Env | undefined;
  easJsonAccessor: EasJsonAccessor;
}): Promise<void> {
  if (isExpoUpdatesInstalledOrAvailable(projectDir, sdkVersion)) {
    return;
  }

  if (isExpoUpdatesInstalledAsDevDependency(projectDir)) {
    Log.warn(
      `The build profile "${buildProfile.profileName}" uses the channel "${buildProfile.profile.channel}", but you've added "expo-updates" as a dev dependency. To make channels work for your builds, move "expo-updates" from dev dependencies to the main dependencies in your project.`
    );
  } else if (nonInteractive) {
    Log.warn(
      `The build profile "${buildProfile.profileName}" has specified the channel "${buildProfile.profile.channel}", but the "expo-updates" package hasn't been installed. To use channels for your builds, install the "expo-updates" package by running "npx expo install expo-updates" followed by "eas update:configure".`
    );
  } else {
    Log.warn(
      `The build profile "${buildProfile.profileName}" specifies the channel "${buildProfile.profile.channel}", but the "expo-updates" package is missing. To use channels in your builds, install the "expo-updates" package and run "eas update:configure".`
    );
    const installExpoUpdates = await confirmAsync({
      message: `Would you like to install the "expo-updates" package and configure EAS Update now?`,
    });
    if (installExpoUpdates) {
      const easJsonCliConfig: EasJson['cli'] =
        (await EasJsonUtils.getCliConfigAsync(easJsonAccessor)) ?? {};

      await ensureEASUpdateIsConfiguredAsync({
        exp,
        projectId,
        projectDir,
        platform: RequestedPlatform.All,
        vcsClient,
        env,
        manifestHostOverride: easJsonCliConfig.updateManifestHostOverride ?? null,
      });
      Log.withTick('Installed expo-updates and configured EAS Update.');
      throw new Error('Command must be re-run to pick up new updates configuration.');
    }
  }
}
