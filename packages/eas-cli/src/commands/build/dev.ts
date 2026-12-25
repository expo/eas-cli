import { Platform } from '@expo/eas-build-job';
import { BuildProfile, EasJsonAccessor } from '@expo/eas-json';
import { Errors, Flags } from '@oclif/core';
import chalk from 'chalk';

import { waitForBuildEndAsync } from '../../build/build';
import {
  createBuildProfileAsync,
  doesBuildProfileExistAsync,
  ensureProjectConfiguredAsync,
} from '../../build/configure';
import { evaluateConfigWithEnvVarsAsync } from '../../build/evaluateConfigWithEnvVarsAsync';
import { downloadAndRunAsync, runBuildAndSubmitAsync } from '../../build/runBuildAndSubmit';
import { ensureRepoIsCleanAsync } from '../../build/utils/repository';
import EasCommand from '../../commandUtils/EasCommand';
import { preprocessBuildCommandArgs } from '../../commandUtils/buildFlags';
import { createFingerprintAsync } from '../../fingerprint/cli';
import { BuildFilterInput, BuildStatus, DistributionType } from '../../graphql/generated';
import { BuildQuery } from '../../graphql/queries/BuildQuery';
import { toAppPlatform } from '../../graphql/types/AppPlatform';
import Log from '../../log';
import { RequestedPlatform } from '../../platform';
import { resolveWorkflowAsync } from '../../project/workflow';
import { confirmAsync, promptAsync } from '../../prompts';
import { expoCommandAsync } from '../../utils/expoCli';
import { ProfileData, getProfilesAsync } from '../../utils/profiles';
import { Client } from '../../vcs/vcs';

const DEFAULT_EAS_BUILD_RUN_PROFILE_NAME = 'development-simulator';

export default class BuildDev extends EasCommand {
  static override hidden: true;

  static override description =
    'run dev client simulator/emulator build with matching fingerprint or create a new one';

  static override flags = {
    platform: Flags.option({
      char: 'p',
      options: [Platform.IOS, Platform.ANDROID] as const,
    })(),
    profile: Flags.string({
      char: 'e',
      description: `Name of the build profile from eas.json. It must be a profile allowing to create emulator/simulator internal distribution dev client builds. The "${DEFAULT_EAS_BUILD_RUN_PROFILE_NAME}" build profile will be selected by default.`,
      helpValue: 'PROFILE_NAME',
    }),
    'skip-build-if-not-found': Flags.boolean({
      description: 'Skip build if no successful build with matching fingerprint is found.',
      default: false,
    }),
    'skip-bundler': Flags.boolean({
      description: 'Install and run the development build without starting the bundler server.',
      default: false,
    }),
    simulator: Flags.string({
      description:
        'iOS simulator name or UDID to install and run the development build on. If no value is provided, you will be prompted to select a simulator.',
      multiple: false,
    }),
  };

  static override contextDefinition = {
    ...this.ContextOptions.LoggedIn,
    ...this.ContextOptions.DynamicProjectConfig,
    ...this.ContextOptions.ProjectDir,
    ...this.ContextOptions.Vcs,
    ...this.ContextOptions.Analytics,
    ...this.ContextOptions.ProjectId,
  };

  protected override async runAsync(): Promise<any> {
    const { flags } = await this.parse(BuildDev, preprocessBuildCommandArgs(this.argv));

    const {
      loggedIn: { actor, graphqlClient },
      getDynamicPrivateProjectConfigAsync,
      projectDir,
      analytics,
      vcsClient,
      projectId,
    } = await this.getContextAsync(BuildDev, {
      nonInteractive: false,
      withServerSideEnvironment: null,
    });

    const platform = await this.selectPlatformAsync(flags.platform);
    if (process.platform !== 'darwin' && platform === Platform.IOS) {
      Errors.error('Running iOS builds in simulator is only supported on macOS.', { exit: 1 });
    }
    if (flags.simulator && platform !== Platform.IOS) {
      Errors.error('The --simulator flag can only be used with --platform ios.', { exit: 1 });
    }
    const simulator = flags.simulator === '' ? true : flags.simulator;

    await vcsClient.ensureRepoExistsAsync();
    await ensureRepoIsCleanAsync(vcsClient, flags.nonInteractive);
    await ensureProjectConfiguredAsync({
      projectDir,
      nonInteractive: false,
      vcsClient,
    });

    const buildProfile = await this.ensureValidBuildRunProfileExistsAsync({
      projectDir,
      platform,
      selectedBuildProfileName: flags.profile,
      vcsClient,
    });

    const workflow = await resolveWorkflowAsync(projectDir, platform, vcsClient);

    const evaluatedConfig = await evaluateConfigWithEnvVarsAsync({
      buildProfile: buildProfile.profile,
      buildProfileName: buildProfile.profileName,
      graphqlClient,
      getProjectConfig: getDynamicPrivateProjectConfigAsync,
      opts: { env: buildProfile.profile.env },
    });

    const fingerprint = await createFingerprintAsync(projectDir, {
      env: evaluatedConfig.env,
      workflow,
      platforms: [platform],
    });
    if (!fingerprint) {
      Errors.error('Failed to calculate fingerprint', { exit: 1 });
    }
    Log.log(`✨ Calculated fingerprint hash: ${fingerprint.hash}`);
    Log.newLine();

    const filter: BuildFilterInput = {
      platforms: [toAppPlatform(platform)],
      simulator: platform === Platform.IOS ? true : undefined,
      distributions: platform === Platform.ANDROID ? [DistributionType.Internal] : undefined,
      developmentClient: true,
      buildProfile: buildProfile.profileName,
    };
    const matchingFilter = { ...filter, fingerprintHash: fingerprint.hash };
    // Check active builds first so a build finishing between the two queries is still found.
    const active = flags['skip-build-if-not-found']
      ? undefined
      : await BuildQuery.latestBuildOnAppAsync(graphqlClient, {
          appId: projectId,
          filter: {
            ...matchingFilter,
            statuses: [BuildStatus.New, BuildStatus.InQueue, BuildStatus.InProgress],
          },
        });
    let build = await BuildQuery.latestBuildOnAppAsync(graphqlClient, {
      appId: projectId,
      filter: { ...matchingFilter, statuses: [BuildStatus.Finished], expired: false },
    });
    if (!build?.artifacts?.applicationArchiveUrl && active) {
      Log.log('Found an active development build with matching fingerprint.');
      const [completed] = await waitForBuildEndAsync(graphqlClient, {
        buildIds: [active.id],
        accountName: active.app.ownerAccount.name,
      });
      if (
        completed?.status !== BuildStatus.Finished ||
        !completed.artifacts?.applicationArchiveUrl
      ) {
        throw new Error(
          `Development build ${active.id} did not finish with an installable artifact.`
        );
      }
      build = completed;
    }
    if (build?.artifacts?.applicationArchiveUrl) {
      Log.succeed(
        '🎯 Found successful build with matching fingerprint on EAS servers. Running it...'
      );
      await downloadAndRunAsync(build, simulator);
      if (!flags['skip-bundler']) {
        await this.startDevServerAsync({ projectDir, platform });
      }
      return;
    }

    if (flags['skip-build-if-not-found']) {
      Log.log('No successful build with matching fingerprint found. Skipping build.');
      return;
    }

    Log.log('🚀 No successful build with matching fingerprint found. Starting a new build...');

    const previousBuild = await BuildQuery.latestBuildOnAppAsync(graphqlClient, {
      appId: projectId,
      filter: { ...filter, statuses: [BuildStatus.Finished] },
    });
    if (previousBuild?.metrics?.buildDuration) {
      Log.log(
        `🕒 Previous build for "${buildProfile.profileName}" profile completed in ${Math.floor(
          previousBuild.metrics.buildDuration / 60000
        )} minutes.`
      );
    }

    await runBuildAndSubmitAsync({
      graphqlClient,
      analytics,
      vcsClient,
      projectDir,
      flags: {
        requestedPlatform:
          platform === Platform.ANDROID ? RequestedPlatform.Android : RequestedPlatform.Ios,
        nonInteractive: false,
        freezeCredentials: false,
        wait: true,
        clearCache: false,
        json: false,
        autoSubmit: false,
        localBuildOptions: {},
        profile: flags.profile ?? DEFAULT_EAS_BUILD_RUN_PROFILE_NAME,
        simulator,
      },
      actor,
      getDynamicPrivateProjectConfigAsync,
      downloadSimBuildAutoConfirm: true,
      evaluatedConfig,
    });
    if (!flags['skip-bundler']) {
      await this.startDevServerAsync({ projectDir, platform });
    }
  }

  private async selectPlatformAsync(platform?: Platform): Promise<Platform> {
    if (platform) {
      return platform;
    }
    const { resolvedPlatform } = await promptAsync({
      type: 'select',
      message: 'Select platform',
      name: 'resolvedPlatform',
      choices: [
        { title: 'Android', value: Platform.ANDROID },
        { title: 'iOS', value: Platform.IOS },
      ],
    });
    return resolvedPlatform;
  }

  private async validateBuildRunProfileAsync({
    platform,
    buildProfile,
    buildProfileName,
  }: {
    platform: Platform;
    buildProfile: BuildProfile;
    buildProfileName: string;
  }): Promise<void> {
    if (buildProfile.developmentClient !== true) {
      Errors.error(
        `Profile "${buildProfileName}" must specify "developmentClient: true" to create a dev client build. Select a different profile or update the profile in eas.json.`,
        { exit: 1 }
      );
    }
    if (buildProfile.distribution !== 'internal') {
      Errors.error(
        `Profile "${buildProfileName}" must specify "distribution: internal" in order to work with eas build:dev command. Select a different profile or update the profile in eas.json.`,
        { exit: 1 }
      );
    }

    if (platform === Platform.IOS) {
      const iosProfile = buildProfile as BuildProfile<Platform.IOS>;
      if (iosProfile.simulator !== true && iosProfile.withoutCredentials !== true) {
        Errors.error(
          `Profile "${buildProfileName}" must specify "ios.simulator: true" or "withoutCredentials: true" to create an iOS simulator build. Select a different profile or update the profile in eas.json.`,
          { exit: 1 }
        );
      }
    } else {
      const androidProfile = buildProfile as BuildProfile<Platform.ANDROID>;
      if (
        androidProfile.distribution !== 'internal' &&
        androidProfile.withoutCredentials !== true
      ) {
        Errors.error(
          `Profile "${buildProfileName}" must specify "distribution: internal" or "withoutCredentials: true" to create an Android emulator build. Select a different profile or update the profile in eas.json.`,
          { exit: 1 }
        );
      }
    }
  }

  private async ensureValidBuildRunProfileExistsAsync({
    projectDir,
    platform,
    selectedBuildProfileName,
    vcsClient,
  }: {
    projectDir: string;
    platform: Platform;
    selectedBuildProfileName?: string;
    vcsClient: Client;
  }): Promise<ProfileData<'build'>> {
    if (
      !!selectedBuildProfileName ||
      (await doesBuildProfileExistAsync({
        projectDir,
        profileName: DEFAULT_EAS_BUILD_RUN_PROFILE_NAME,
      }))
    ) {
      const easJsonAccessor = EasJsonAccessor.fromProjectPath(projectDir);
      const [buildProfile] = await getProfilesAsync({
        type: 'build',
        easJsonAccessor,
        platforms: [platform],
        profileName: selectedBuildProfileName ?? DEFAULT_EAS_BUILD_RUN_PROFILE_NAME,
        projectDir,
      });
      await this.validateBuildRunProfileAsync({
        buildProfileName: selectedBuildProfileName ?? DEFAULT_EAS_BUILD_RUN_PROFILE_NAME,
        platform,
        buildProfile: buildProfile.profile,
      });
    } else {
      const createBuildProfile = await confirmAsync({
        message: `We want to go ahead and generate "${DEFAULT_EAS_BUILD_RUN_PROFILE_NAME}" build profile for you, that matches eas build:dev criteria. Do you want to proceed?`,
      });
      if (!createBuildProfile) {
        Errors.error(
          'Come back later or specify different build compliant with eas build:dev requirements by using "--profile" flag.',
          { exit: 1 }
        );
      }
      await createBuildProfileAsync({
        projectDir,
        profileName: DEFAULT_EAS_BUILD_RUN_PROFILE_NAME,
        profileContents: {
          developmentClient: true,
          distribution: 'internal',
          ios: {
            simulator: true,
          },
          environment: 'development',
        },
        nonInteractive: false,
        vcsClient,
      });
    }

    const easJsonAccessor = EasJsonAccessor.fromProjectPath(projectDir);
    const [buildProfile] = await getProfilesAsync({
      type: 'build',
      easJsonAccessor,
      platforms: [platform],
      profileName: selectedBuildProfileName ?? DEFAULT_EAS_BUILD_RUN_PROFILE_NAME,
      projectDir,
    });
    return buildProfile;
  }

  private async startDevServerAsync({
    projectDir,
    platform,
  }: {
    projectDir: string;
    platform: Platform;
  }): Promise<void> {
    Log.newLine();
    Log.log(
      `Starting development server: ${chalk.dim(
        `npx expo start --dev-client ${platform === Platform.IOS ? '--ios' : '--android'}`
      )}`
    );
    await expoCommandAsync(projectDir, [
      'start',
      '--dev-client',
      platform === Platform.IOS ? '--ios' : '--android',
    ]);
  }
}
