import { Platform } from '@expo/eas-build-job';
import { BuildProfile } from '@expo/eas-json';

import { getAppFromContextAsync } from './actions/BuildCredentialsUtils';
import { App, Target } from './types';
import { resolveXcodeBuildContextAsync } from '../../project/ios/scheme';
import { resolveTargetsAsync } from '../../project/ios/target';
import { CredentialsContext } from '../context';

/**
 * Resolves the app on EAS servers, and the application target and its extensions. This needs the
 * installed dependencies of the project, but no login to Apple.
 */
export async function resolveIosAppAndTargetsAsync(
  ctx: CredentialsContext,
  buildProfile: BuildProfile<Platform.IOS>
): Promise<{ app: App; targets: Target[] }> {
  const app = await getAppFromContextAsync(ctx);
  const exp = await ctx.getExpoConfigAsync();
  const { projectDir, nonInteractive, vcsClient } = ctx;
  const xcodeBuildContext = await resolveXcodeBuildContextAsync(
    { projectDir, nonInteractive, exp, vcsClient },
    buildProfile
  );
  const targets = await resolveTargetsAsync({
    exp,
    projectDir,
    xcodeBuildContext,
    env: buildProfile.env,
    vcsClient,
  });
  return { app, targets };
}
