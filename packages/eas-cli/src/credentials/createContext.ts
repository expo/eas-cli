import { Platform } from '@expo/eas-build-job';
import { BuildProfile } from '@expo/eas-json';

import { CredentialsContext } from './context';
import { getAppFromContextAsync } from './ios/actions/BuildCredentialsUtils';
import { App, Target } from './ios/types';
import { CredentialsCommandContext, ManageOptions } from './manager/HelperActions';
import { SelectBuildProfileFromEasJson } from './manager/SelectBuildProfileFromEasJson';
import { evaluateConfigWithEnvVarsAsync } from '../build/evaluateConfigWithEnvVarsAsync';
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
