import { Platform } from '@expo/eas-build-job';
import { BuildProfile } from '@expo/eas-json';

import { getAppLookupParamsFromContextAsync } from './android/actions/BuildCredentialsUtils';
import { AppLookupParams } from './android/api/GraphqlClient';
import { CredentialsContext } from './context';
import { InsufficientAuthenticationNonInteractiveError } from './errors';
import { getAppFromContextAsync } from './ios/actions/BuildCredentialsUtils';
import { AppleTeamType, AuthenticationMode } from './ios/appstore/authenticateTypes';
import { resolveAppleTeamTypeFromEnvironment } from './ios/appstore/resolveCredentials';
import { App, Target } from './ios/types';
import { CredentialsCommandContext, ManageOptions } from './manager/HelperActions';
import { SelectBuildProfileFromEasJson } from './manager/SelectBuildProfileFromEasJson';
import { SelectIosDistributionTypeGraphqlFromBuildProfile } from './manager/SelectIosDistributionTypeGraphqlFromBuildProfile';
import { evaluateConfigWithEnvVarsAsync } from '../build/evaluateConfigWithEnvVarsAsync';
import { EasCommandError } from '../commandUtils/errors';
import { IosDistributionType } from '../graphql/generated';
import { RequestedPlatform, selectRequestedPlatformAsync } from '../platform';
import { resolveGradleBuildContextAsync } from '../project/android/gradle';
import { resolveXcodeBuildContextAsync } from '../project/ios/scheme';
import { resolveTargetsAsync } from '../project/ios/target';

/**
 * Selects the build profile and evaluates the app config with the environment that `eas build` uses
 * for this profile: its EAS environment variables and its `env`.
 */
export async function createCredentialsContextAsync<T extends Platform>(
  {
    loggedIn: { actor, graphqlClient },
    getDynamicPrivateProjectConfigAsync,
    analytics,
    vcsClient,
  }: CredentialsCommandContext,
  platform: T,
  options: ManageOptions
): Promise<{ ctx: CredentialsContext; buildProfile: BuildProfile<T>; buildProfileName: string }> {
  const { buildProfile, buildProfileName } = await new SelectBuildProfileFromEasJson(
    process.cwd(),
    platform,
    options
  ).runAsync();
  const { exp, projectId, env } = await evaluateConfigWithEnvVarsAsync({
    buildProfile,
    buildProfileName,
    graphqlClient,
    getProjectConfig: getDynamicPrivateProjectConfigAsync,
    opts: { env: buildProfile.env },
  });
  const ctx = new CredentialsContext({
    projectDir: process.cwd(),
    projectInfo: { exp, projectId },
    user: actor,
    graphqlClient,
    analytics,
    vcsClient,
    env,
    nonInteractive: options.nonInteractive ?? false,
  });
  return { ctx, buildProfile, buildProfileName };
}

/** For a command that works on the Android app without the menu. */
export async function createAndroidAppContextAsync(
  commandContext: CredentialsCommandContext,
  options: ManageOptions
): Promise<{ ctx: CredentialsContext; app: AppLookupParams; buildProfileName: string }> {
  const { ctx, buildProfile, buildProfileName } = await createCredentialsContextAsync(
    commandContext,
    Platform.ANDROID,
    options
  );
  const gradleContext = await resolveGradleBuildContextAsync(
    ctx.projectDir,
    buildProfile,
    ctx.vcsClient
  );
  const app = await getAppLookupParamsFromContextAsync(ctx, gradleContext);
  return { ctx, app, buildProfileName };
}

/** For a command that works on the iOS app without the menu. It does not log in to Apple. */
export async function createIosAppContextAsync(
  commandContext: CredentialsCommandContext,
  options: ManageOptions
): Promise<{
  ctx: CredentialsContext;
  buildProfile: BuildProfile<Platform.IOS>;
  app: App;
  targets: Target[];
}> {
  const { ctx, buildProfile } = await createCredentialsContextAsync(
    commandContext,
    Platform.IOS,
    options
  );
  return { ctx, buildProfile, ...(await resolveIosAppAndTargetsAsync(ctx, buildProfile)) };
}

/**
 * Logs in to Apple before a command starts its work. In non-interactive mode, this needs an App Store
 * Connect API key from the environment variables, and a missing value is an error, not a question.
 */
export async function authenticateAppStoreAsync(
  ctx: CredentialsContext,
  { enterpriseProvisioning }: BuildProfile<Platform.IOS>
): Promise<void> {
  if (!ctx.nonInteractive) {
    await ctx.bestEffortAppStoreAuthenticateAsync();
    return;
  }
  const missingVariables = [
    'EXPO_ASC_API_KEY_PATH',
    'EXPO_ASC_KEY_ID',
    'EXPO_ASC_ISSUER_ID',
    'EXPO_APPLE_TEAM_ID',
  ].filter(name => !process.env[name]);
  if (missingVariables.length > 0) {
    throw new InsufficientAuthenticationNonInteractiveError(
      `Authentication with an App Store Connect API key is required in non-interactive mode. Set these environment variables: ${missingVariables.join(', ')}.`
    );
  }
  const teamTypeFromBuildProfile =
    enterpriseProvisioning === 'universal'
      ? AppleTeamType.IN_HOUSE
      : AppleTeamType.COMPANY_OR_ORGANIZATION;
  await ctx.appStore.ensureAuthenticatedAsync({
    mode: AuthenticationMode.API_KEY,
    teamType: resolveAppleTeamTypeFromEnvironment() ?? teamTypeFromBuildProfile,
  });
}

/**
 * For a command with `--platform`. It creates the context of each selected platform before the first
 * change, so that a missing app identifier fails early. `name` is a name of Android build credentials.
 */
export async function createPlatformContextsAsync(
  commandContext: CredentialsCommandContext,
  { platform: platformFlag, name }: { platform?: string; name?: string },
  options: ManageOptions
): Promise<{
  android: Awaited<ReturnType<typeof createAndroidAppContextAsync>> | null;
  ios:
    | (Awaited<ReturnType<typeof createIosAppContextAsync>> & {
        distributionType: IosDistributionType;
      })
    | null;
}> {
  if (!platformFlag && options.nonInteractive) {
    throw new EasCommandError('--platform is required in non-interactive mode.');
  }
  if (name === '') {
    throw new EasCommandError(
      'The name argument is empty. Remove it, or set it to the name of Android build credentials.'
    );
  }
  const platform = await selectRequestedPlatformAsync(platformFlag);
  if (name !== undefined && platform === RequestedPlatform.Ios) {
    throw new EasCommandError(
      'The name argument is the name of Android build credentials. Remove it, or use --platform android or all.'
    );
  }

  const android =
    platform === RequestedPlatform.Ios
      ? null
      : await createAndroidAppContextAsync(commandContext, options);
  if (platform === RequestedPlatform.Android) {
    return { android, ios: null };
  }
  const ios = await createIosAppContextAsync(commandContext, {
    ...options,
    // With `all`, iOS uses the build profile that Android used, so that the user selects it one time.
    profileNameFromFlag: android?.buildProfileName ?? options.profileNameFromFlag,
  });
  const distributionType = await new SelectIosDistributionTypeGraphqlFromBuildProfile(
    ios.buildProfile
  ).runAsync(ios.ctx);
  return { android, ios: { ...ios, distributionType } };
}

export async function resolveIosAppAndTargetsAsync(
  ctx: CredentialsContext,
  buildProfile: BuildProfile<Platform.IOS>
): Promise<{ app: App; targets: Target[] }> {
  const app = await getAppFromContextAsync(ctx);
  const exp = await ctx.getExpoConfigAsync();
  const { projectDir, nonInteractive, env, vcsClient } = ctx;
  const xcodeBuildContext = await resolveXcodeBuildContextAsync(
    { projectDir, nonInteractive, exp, vcsClient },
    buildProfile
  );
  const targets = await resolveTargetsAsync({ exp, projectDir, xcodeBuildContext, env, vcsClient });
  return { app, targets };
}
