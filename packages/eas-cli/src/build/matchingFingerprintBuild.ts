import { ExpoConfig } from '@expo/config';
import { Env, Platform } from '@expo/eas-build-job';
import chalk from 'chalk';

import { resolveRuntimeVersionAndFingerprintAsync } from './runtimeAndFingerprint';
import { getBuildLogsUrl } from './utils/url';
import { ExpoGraphqlClient } from '../commandUtils/context/contextUtils/createGraphqlClient';
import {
  BuildFilterInput,
  BuildFragment,
  BuildStatus,
  DistributionType,
} from '../graphql/generated';
import { BuildQuery } from '../graphql/queries/BuildQuery';
import { toAppPlatform } from '../graphql/types/AppPlatform';
import Log, { link } from '../log';
import { appPlatformDisplayNames, appPlatformEmojis } from '../platform';
import { resolveWorkflowAsync } from '../project/workflow';
import { ProfileData } from '../utils/profiles';
import { Client } from '../vcs/vcs';

const ACTIVE_BUILD_STATUSES = [BuildStatus.New, BuildStatus.InQueue, BuildStatus.InProgress];

/**
 * Computes the project fingerprint for the build profile's platform and looks for a build to
 * reuse instead of starting a new one. Returns null when a new build should be started.
 */
export async function findBuildToReuseForFingerprintAsync({
  graphqlClient,
  vcsClient,
  projectDir,
  projectId,
  buildProfile,
  exp,
  env,
}: {
  graphqlClient: ExpoGraphqlClient;
  vcsClient: Client;
  projectDir: string;
  projectId: string;
  buildProfile: ProfileData<'build'>;
  exp: ExpoConfig;
  env: Env;
}): Promise<BuildFragment | null> {
  const platform = buildProfile.platform;
  const workflow = await resolveWorkflowAsync(projectDir, platform, vcsClient);
  const { fingerprint } = await resolveRuntimeVersionAndFingerprintAsync({
    exp,
    platform,
    workflow,
    projectDir,
    env,
  });
  if (!fingerprint) {
    const appPlatform = toAppPlatform(platform);
    Log.warn(
      `${appPlatformEmojis[appPlatform]} ${
        appPlatformDisplayNames[appPlatform]
      }: could not compute the project fingerprint, so there is no build to compare against. Starting a new build. Fingerprints require Expo SDK 52 or higher, and EAS_SKIP_AUTO_FINGERPRINT must not be set.`
    );
    return null;
  }

  const build = await findBuildWithMatchingFingerprintAsync(graphqlClient, {
    projectId,
    buildProfile,
    fingerprintHash: fingerprint.hash,
  });
  if (build) {
    logReusedBuild(build, fingerprint.hash);
  } else {
    logNoBuildToReuse(platform, fingerprint.hash);
  }
  return build;
}

/**
 * Finds a build that can be reused instead of starting a new build for the same fingerprint.
 *
 * A build matches if it was created for the same platform, build profile, distribution and
 * channel (when the profile sets one), and records the same fingerprint hash. Of the matching
 * builds:
 * - the latest finished build is reused, even if its artifacts have expired: a binary with this
 *   fingerprint has already been built (and possibly shipped), so a new one would be identical,
 * - otherwise, the latest build that is waiting to enter the queue, queued or in progress is
 *   reused,
 * - otherwise, there is nothing to reuse: failed and canceled builds are never reused.
 */
export async function findBuildWithMatchingFingerprintAsync(
  graphqlClient: ExpoGraphqlClient,
  {
    projectId,
    buildProfile,
    fingerprintHash,
  }: {
    projectId: string;
    buildProfile: ProfileData<'build'>;
    fingerprintHash: string;
  }
): Promise<BuildFragment | null> {
  const filter: BuildFilterInput = {
    platforms: [toAppPlatform(buildProfile.platform)],
    fingerprintHash,
    buildProfile: buildProfile.profileName,
    distributions: [
      buildProfile.profile.distribution === 'internal'
        ? DistributionType.Internal
        : DistributionType.Store,
    ],
    ...(buildProfile.profile.channel ? { channel: buildProfile.profile.channel } : {}),
  };

  // Look up active builds first, so that a build which finishes between the two queries is
  // still found by the second one.
  const activeBuild = await BuildQuery.latestBuildOnAppAsync(graphqlClient, {
    appId: projectId,
    filter: { ...filter, statuses: ACTIVE_BUILD_STATUSES },
  });
  const finishedBuild = await BuildQuery.latestBuildOnAppAsync(graphqlClient, {
    appId: projectId,
    filter: { ...filter, statuses: [BuildStatus.Finished] },
  });

  return finishedBuild ?? activeBuild ?? null;
}

export function isBuildExpired(build: BuildFragment, now: Date = new Date()): boolean {
  if (build.expirationDate) {
    return new Date(build.expirationDate).getTime() <= now.getTime();
  }
  return !build.artifacts?.applicationArchiveUrl;
}

export function logReusedBuild(build: BuildFragment, fingerprintHash: string): void {
  const platformName = `${appPlatformEmojis[build.platform]} ${
    appPlatformDisplayNames[build.platform]
  }`;
  const state =
    build.status === BuildStatus.Finished ? 'a finished build' : 'a build that is still running';
  Log.withTick(
    `${platformName}: found ${state} with matching fingerprint ${chalk.bold(
      fingerprintHash
    )}. Skipping the new build and reusing ${link(getBuildLogsUrl(build))}`
  );
  if (build.status === BuildStatus.Finished && isBuildExpired(build)) {
    Log.log(
      `  The artifacts of this build have expired and can no longer be downloaded. It is reused because its fingerprint matches.`
    );
  }
}

export function logNoBuildToReuse(platform: Platform, fingerprintHash: string): void {
  const appPlatform = toAppPlatform(platform);
  Log.log(
    `${appPlatformEmojis[appPlatform]} ${
      appPlatformDisplayNames[appPlatform]
    }: no finished or running build with matching fingerprint ${chalk.bold(
      fingerprintHash
    )} found. Starting a new build.`
  );
}
