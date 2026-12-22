import { Platform } from '@expo/eas-build-job';
import { BuildProfile } from '@expo/eas-json';

import { CredentialsContext } from './context';
import { CredentialsCommandContext } from './manager/HelperActions';
import { SelectBuildProfileFromEasJson } from './manager/SelectBuildProfileFromEasJson';

export interface ProjectContextOptions {
  projectDir: string;
  /** Value of the `--profile` flag. */
  profileName?: string;
  nonInteractive: boolean;
}

/** Selects the build profile and creates the credentials context with the env of that profile. */
export async function createCredentialsContextAsync<T extends Platform>(
  commandContext: CredentialsCommandContext,
  platform: T,
  { projectDir, profileName, nonInteractive }: ProjectContextOptions
): Promise<{ ctx: CredentialsContext; buildProfile: BuildProfile<T> }> {
  const buildProfile = await new SelectBuildProfileFromEasJson(projectDir, platform, {
    profileName,
    nonInteractive,
  }).runAsync();
  const { exp, projectId } = await commandContext.getDynamicPrivateProjectConfigAsync({
    env: buildProfile.env,
  });
  const ctx = new CredentialsContext({
    projectDir,
    projectInfo: { exp, projectId },
    user: commandContext.actor,
    graphqlClient: commandContext.graphqlClient,
    analytics: commandContext.analytics,
    env: buildProfile.env,
    nonInteractive,
    vcsClient: commandContext.vcsClient,
  });
  return { ctx, buildProfile };
}
