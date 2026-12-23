import { Platform } from '@expo/eas-build-job';

import { GradleBuildContext, resolveGradleBuildContextAsync } from '../../project/android/gradle';
import { CredentialsContext } from '../context';
import { CredentialsCommandContext } from '../manager/HelperActions';
import { ProjectContextOptions, createCredentialsContextAsync } from '../projectContext';

export interface AndroidProjectContext {
  ctx: CredentialsContext;
  gradleContext?: GradleBuildContext;
}

/**
 * Selects the build profile and resolves the Android project with the environment of that profile.
 * Pass the result to `getAppLookupParamsFromContextAsync` to identify the app on EAS servers.
 */
export async function createAndroidProjectContextAsync(
  commandContext: CredentialsCommandContext,
  options: ProjectContextOptions
): Promise<AndroidProjectContext> {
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
  return { ctx, gradleContext };
}
