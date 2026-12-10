import { getIosUrlSchemeApprovalCommand, quoteAndroidShellCommand } from '@expo/eas-build-job';
import * as fs from 'fs-extra';
import path from 'path';
import { v4 as uuidv4 } from 'uuid';

import { getExpoApiBaseUrl } from '../../api';
import { getLatestBuildAsync } from '../../build/queries';
import { ExpoGraphqlClient } from '../../commandUtils/context/contextUtils/createGraphqlClient';
import fetch from '../../fetch';
import { AppPlatform, BuildFragment, BuildStatus } from '../../graphql/generated';
import { BuildQuery } from '../../graphql/queries/BuildQuery';
import Log from '../../log';
import { adbAsync } from '../../run/android/adb';
import { getAptParametersAsync } from '../../run/android/aapt';
import { getAppBundleIdentifierAsync } from '../../run/ios/run';
import { simctlAsync } from '../../run/ios/simctl';
import { getEasBuildRunCachedAppPath } from '../../run/run';
import { isRunnableOnSimulatorOrEmulator } from '../../run/utils';
import {
  downloadAndMaybeExtractAppAsync,
  downloadFileWithProgressTrackerAsync,
  tarExtractAsync,
} from '../../utils/download';
import { getTmpDirectory } from '../../utils/paths';
import { LocalPlatform } from './session';

export type LocalAppSource =
  | { kind: 'build-id'; buildId: string }
  | { kind: 'build-fingerprint'; fingerprint: string }
  | { kind: 'archive-url'; url: string }
  | { kind: 'expo-go'; sdkVersion: string };

/** Resolves the project of an EAS build; only build sources call it. */
export type GetEasBuildContextAsync = () => Promise<{
  graphqlClient: ExpoGraphqlClient;
  projectId: string;
}>;

/** Returns a local path to the app (`.app` folder or `.apk` file) of the source. */
export async function resolveLocalAppPathAsync(
  source: LocalAppSource,
  platform: LocalPlatform,
  getEasBuildContextAsync: GetEasBuildContextAsync
): Promise<string> {
  const appPlatform = platform === 'ios' ? AppPlatform.Ios : AppPlatform.Android;
  switch (source.kind) {
    case 'build-id':
    case 'build-fingerprint': {
      const { graphqlClient, projectId } = await getEasBuildContextAsync();
      const build = await findEasBuildAsync(graphqlClient, projectId, source, appPlatform);
      return await downloadEasBuildAsync(build, projectId, appPlatform);
    }
    case 'archive-url':
      return await downloadAndMaybeExtractAppAsync(source.url, appPlatform);
    case 'expo-go':
      return await downloadExpoGoAsync(source.sdkVersion, platform);
  }
}

async function findEasBuildAsync(
  graphqlClient: ExpoGraphqlClient,
  projectId: string,
  source: Extract<LocalAppSource, { kind: 'build-id' | 'build-fingerprint' }>,
  platform: AppPlatform
): Promise<BuildFragment> {
  const build =
    source.kind === 'build-id'
      ? await BuildQuery.byIdAsync(graphqlClient, source.buildId)
      : await findLatestBuildWithFingerprintAsync(graphqlClient, projectId, source, platform);
  if (build.platform !== platform) {
    throw new Error(
      `Build ${build.id} is for ${build.platform}, but the session runs ${platform}.`
    );
  }
  if (!isRunnableOnSimulatorOrEmulator(build)) {
    throw new Error(
      `Build ${build.id} cannot run on a local ${platform === AppPlatform.Ios ? 'Simulator' : 'emulator'}. It is not finished, its artifacts expired, or it is not a simulator or emulator build.`
    );
  }
  return build;
}

async function findLatestBuildWithFingerprintAsync(
  graphqlClient: ExpoGraphqlClient,
  projectId: string,
  { fingerprint }: { fingerprint: string },
  platform: AppPlatform
): Promise<BuildFragment> {
  const build = await getLatestBuildAsync(graphqlClient, {
    projectId,
    filter: {
      platform,
      status: BuildStatus.Finished,
      fingerprintHash: fingerprint,
      ...(platform === AppPlatform.Ios ? { simulator: true } : {}),
    },
  });
  if (!build) {
    throw new Error(
      `No finished ${platform === AppPlatform.Ios ? 'iOS Simulator' : 'Android'} build has the fingerprint ${fingerprint}.`
    );
  }
  return build;
}

async function downloadEasBuildAsync(
  build: BuildFragment,
  projectId: string,
  platform: AppPlatform
): Promise<string> {
  const cachedAppPath = getEasBuildRunCachedAppPath(projectId, build.id, platform);
  if (await fs.pathExists(cachedAppPath)) {
    Log.log(`Using the cached app of build ${build.id}.`);
    return cachedAppPath;
  }
  // isRunnableOnSimulatorOrEmulator checked that the archive URL exists.
  return await downloadAndMaybeExtractAppAsync(
    build.artifacts!.applicationArchiveUrl!,
    platform,
    cachedAppPath
  );
}

type VersionsResponse = {
  sdkVersions?: Record<string, { iosClientUrl?: string; androidClientUrl?: string }>;
};

async function downloadExpoGoAsync(sdkVersion: string, platform: LocalPlatform): Promise<string> {
  const response = await fetch(`${getExpoApiBaseUrl()}/v2/versions`);
  const versions = (await response.json()) as VersionsResponse;
  const sdk = versions.sdkVersions?.[sdkVersion];
  const url = platform === 'ios' ? sdk?.iosClientUrl : sdk?.androidClientUrl;
  if (!url) {
    throw new Error(`Expo Go for SDK ${sdkVersion} has no ${platform} download.`);
  }
  if (platform === 'android') {
    return await downloadAndMaybeExtractAppAsync(url, AppPlatform.Android);
  }
  // The iOS archive holds the contents of the app bundle, not the bundle folder itself.
  const workDir = path.join(getTmpDirectory(), uuidv4());
  const archivePath = path.join(workDir, 'expo-go.tar.gz');
  const appPath = path.join(workDir, 'ExpoGo.app');
  await fs.mkdirp(appPath);
  await downloadFileWithProgressTrackerAsync(
    url,
    archivePath,
    () => `Downloading Expo Go for SDK ${sdkVersion}`,
    `Downloaded Expo Go for SDK ${sdkVersion}`
  );
  await tarExtractAsync(archivePath, appPath);
  return appPath;
}

type LaunchOptions = {
  launchArgs: string[];
  openUrl?: string;
};

/**
 * Installs the app on the device and launches it. Returns its bundle identifier or package name.
 * On Android, launch arguments go to `am start` before the component, as in remote sessions.
 */
export async function installAndLaunchLocalAppAsync(
  platform: LocalPlatform,
  deviceId: string,
  appPath: string,
  { launchArgs, openUrl }: LaunchOptions
): Promise<string> {
  if (platform === 'ios') {
    const bundleIdentifier = await getAppBundleIdentifierAsync(appPath);
    await simctlAsync(['install', deviceId, appPath]);
    await simctlAsync(['launch', deviceId, bundleIdentifier, ...launchArgs]);
    if (openUrl) {
      await approveIosUrlSchemeAsync(deviceId, bundleIdentifier, openUrl);
      await simctlAsync(['openurl', deviceId, openUrl]);
    }
    return bundleIdentifier;
  }
  const { packageName, activityName } = await getAptParametersAsync(appPath);
  await adbAsync('-s', deviceId, 'install', '-r', '-d', appPath);
  await adbAsync(
    '-s',
    deviceId,
    'shell',
    ...quoteAndroidShellCommand([
      'am',
      'start',
      ...launchArgs,
      '-n',
      `${packageName}/${activityName}`,
    ])
  );
  if (openUrl) {
    await adbAsync(
      '-s',
      deviceId,
      'shell',
      ...quoteAndroidShellCommand([
        'am',
        'start',
        '-a',
        'android.intent.action.VIEW',
        '-d',
        openUrl,
      ])
    );
  }
  return packageName;
}

/** Approves the URL scheme for the app, so the Simulator opens the URL without a prompt. */
async function approveIosUrlSchemeAsync(
  deviceId: string,
  applicationIdentifier: string,
  openUrl: string
): Promise<void> {
  const approval = getIosUrlSchemeApprovalCommand({ applicationIdentifier, openUrl });
  if (!approval) {
    return;
  }
  try {
    await simctlAsync(['spawn', deviceId, ...approval.command]);
  } catch (err) {
    Log.warn(
      `Could not approve the ${approval.urlScheme} URL scheme for ${applicationIdentifier}. Opening the URL anyway; the Simulator may ask you to confirm. ${err}`
    );
  }
}
