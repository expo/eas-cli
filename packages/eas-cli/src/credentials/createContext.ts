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
import { evaluateConfigWithEnvVarsAsync } from '../build/evaluateConfigWithEnvVarsAsync';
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
): Promise<{ ctx: CredentialsContext; buildProfile: BuildProfile<T> }> {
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
  return { ctx, buildProfile };
}

/** For a command that works on the Android app without the menu. */
export async function createAndroidAppContextAsync(
  commandContext: CredentialsCommandContext,
  options: ManageOptions
): Promise<{ ctx: CredentialsContext; app: AppLookupParams }> {
  const { ctx, buildProfile } = await createCredentialsContextAsync(
    commandContext,
    Platform.ANDROID,
    options
  );
  const gradleContext = await resolveGradleBuildContextAsync(
    ctx.projectDir,
    buildProfile,
    ctx.vcsClient
  );
  return { ctx, app: await getAppLookupParamsFromContextAsync(ctx, gradleContext) };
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
