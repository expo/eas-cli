import { Platform } from '@expo/eas-build-job';
import { BuildProfile } from '@expo/eas-json';

import { CredentialsContext } from './context';
import { CredentialsCommandContext } from './manager/HelperActions';
import { SelectBuildProfileFromEasJson } from './manager/SelectBuildProfileFromEasJson';
import { evaluateConfigWithEnvVarsAsync } from '../build/evaluateConfigWithEnvVarsAsync';

export interface ProjectContextOptions {
  projectDir: string;
  /** Value of the `--profile` flag. */
  profileName?: string;
  nonInteractive: boolean;
}

/**
 * Selects the build profile and creates the credentials context with the environment that `eas build`
 * uses for that profile: the EAS environment variables and the `env` of the profile.
 */
export async function createCredentialsContextAsync<T extends Platform>(
  commandContext: CredentialsCommandContext,
  platform: T,
  { projectDir, profileName, nonInteractive }: ProjectContextOptions
): Promise<{ ctx: CredentialsContext; buildProfile: BuildProfile<T> }> {
  const { buildProfile, buildProfileName } = await new SelectBuildProfileFromEasJson(
    projectDir,
    platform,
    { profileName, nonInteractive }
  ).runAsync();
  const { exp, projectId, env } = await evaluateConfigWithEnvVarsAsync({
    buildProfile,
    buildProfileName,
    graphqlClient: commandContext.graphqlClient,
    getProjectConfig: commandContext.getDynamicPrivateProjectConfigAsync,
    opts: { env: buildProfile.env },
  });
  const ctx = new CredentialsContext({
    projectDir,
    projectInfo: { exp, projectId },
    user: commandContext.actor,
    graphqlClient: commandContext.graphqlClient,
    analytics: commandContext.analytics,
    env,
    nonInteractive,
    vcsClient: commandContext.vcsClient,
  });
  return { ctx, buildProfile };
}
