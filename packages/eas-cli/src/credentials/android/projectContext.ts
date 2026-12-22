import { Platform } from '@expo/eas-build-job';

import { GradleBuildContext, resolveGradleBuildContextAsync } from '../../project/android/gradle';
import { CredentialsContext } from '../context';
import { CredentialsCommandContext } from '../manager/HelperActions';
import { SelectBuildProfileFromEasJson } from '../manager/SelectBuildProfileFromEasJson';

export interface AndroidProjectContext {
  ctx: CredentialsContext;
  gradleContext?: GradleBuildContext;
}

/**
 * Selects the build profile and resolves the Android project with the env of that profile.
 * Pass the result to `getAppLookupParamsFromContextAsync` to identify the app on EAS servers.
 */
export async function createAndroidProjectContextAsync(
  commandContext: CredentialsCommandContext,
  options: {
    projectDir: string;
    /** Value of the `--profile` flag. */
    profileName?: string;
    nonInteractive: boolean;
  }
): Promise<AndroidProjectContext> {
  const { actor, graphqlClient, analytics, vcsClient } = commandContext;
  const { projectDir, nonInteractive } = options;
  const buildProfile = await new SelectBuildProfileFromEasJson(
    projectDir,
    Platform.ANDROID,
    options
  ).runAsync();
  const { exp, projectId } = await commandContext.getDynamicPrivateProjectConfigAsync({
    env: buildProfile.env,
  });
  const ctx = new CredentialsContext({
    projectDir,
    projectInfo: { exp, projectId },
    user: actor,
    graphqlClient,
    analytics,
    env: buildProfile.env,
    nonInteractive,
    vcsClient,
  });
  const gradleContext = await resolveGradleBuildContextAsync(projectDir, buildProfile, vcsClient);
  return { ctx, gradleContext };
}
