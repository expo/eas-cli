import { UserError } from '@expo/eas-build-job';
import { type bunyan } from '@expo/logger';
import { BuildRuntimePlatform, type BuildStepEnv } from '@expo/steps';
import spawn from '@expo/turtle-spawn';
import { minBy } from 'lodash';

import {
  type IosSimulatorName,
  IosSimulatorUtils,
  type IosSimulatorUuid,
} from '../../utils/IosSimulatorUtils';
import { IOS_SIMULATOR_UDID_PATTERN } from '../../utils/iosSimulatorUdid';
import { waitForWarmSimulatorCleanupAsync } from '../../utils/warmSimulatorCleanup';
import {
  resolveLocalEgressServeSimBootEnvironmentAsync,
  startLocalEgressGuardRelayAsync,
} from './localEgressGuard';
import { readIosApplicationIdentifierAsync } from './iosAppArtifact';
import {
  type ServeSimLaunchOptions,
  parseServeSimLaunchInputs,
  validateServeSimLaunchOptions,
} from './remoteDeviceRunSession';

export type IosSessionStartup = {
  iosSimulatorUdid: string;
  installAppPath?: string;
  bootEnv?: Record<string, string>;
};

/**
 * The `device_identifier` input of a session. On iOS it is a Simulator name, such as
 * "iPhone 17 Pro". A UDID is rejected: the session images get new Simulator UDIDs each time
 * they are updated, so a caller cannot know one ahead of time.
 */
export function parseSessionDeviceIdentifierInput(
  value: unknown,
  { runtimePlatform }: { runtimePlatform: BuildRuntimePlatform }
): string | undefined {
  const deviceIdentifier = value as string | undefined;
  if (
    runtimePlatform === BuildRuntimePlatform.DARWIN &&
    deviceIdentifier &&
    IOS_SIMULATOR_UDID_PATTERN.test(deviceIdentifier.trim())
  ) {
    throw new UserError(
      'EAS_IOS_SIMULATOR_UDID_NOT_SUPPORTED',
      `iOS Simulator UDIDs are not supported. Use a Simulator name, such as "iPhone 17 Pro", instead of ${JSON.stringify(deviceIdentifier)}.`
    );
  }
  return deviceIdentifier;
}

export async function resolveIosSessionStartupAsync({
  runtimePlatform,
  bootSimulator,
  deviceIdentifier,
  installAppPath,
  launchAppIdentifier,
  launchArgs,
  openUrl,
  locale,
  env,
  logger,
  signal,
}: {
  runtimePlatform: BuildRuntimePlatform;
  bootSimulator?: boolean;
  deviceIdentifier?: string;
  installAppPath?: string;
  launchAppIdentifier?: unknown;
  launchArgs?: unknown;
  openUrl?: unknown;
  /** Canonical BCP 47 tag from `parseDeviceLocaleInput`, written before the Simulator boots. */
  locale?: string;
  env: BuildStepEnv;
  logger: bunyan;
  signal?: AbortSignal;
}): Promise<{ launch: ServeSimLaunchOptions; iosStartup?: IosSessionStartup }> {
  signal?.throwIfAborted();
  if ((bootSimulator || installAppPath) && runtimePlatform !== BuildRuntimePlatform.DARWIN) {
    throw new UserError(
      'EAS_LAUNCH_APPLICATION_INVALID_INPUT',
      'install_app_path is only supported for iOS Simulator sessions.'
    );
  }
  if (locale && runtimePlatform !== BuildRuntimePlatform.DARWIN) {
    throw new UserError(
      'EAS_DEVICE_LOCALE_INVALID_INPUT',
      'Input "locale" of this step sets the language of the iOS Simulator that it boots. On Android, set "locale" on the eas/start_android_emulator step that starts the emulator.'
    );
  }
  const applicationIdentifier =
    launchAppIdentifier ??
    (installAppPath
      ? await readIosApplicationIdentifierAsync({ artifactPath: installAppPath, env })
      : undefined);
  const launch = parseServeSimLaunchInputs(
    { launchAppIdentifier: applicationIdentifier, launchArgs, openUrl },
    { runtimePlatform }
  );
  if (
    runtimePlatform !== BuildRuntimePlatform.DARWIN ||
    (!bootSimulator && !deviceIdentifier && !installAppPath)
  ) {
    if (locale) {
      // The session attaches to a Simulator that an earlier step booted, so it is too late for a
      // locale, and the step must not pick another device for it.
      throw new UserError(
        'EAS_DEVICE_LOCALE_INVALID_INPUT',
        'Input "locale" needs a Simulator that this step boots. Set "boot_simulator: true", or set "locale" on the eas/start_ios_simulator step that boots the Simulator.'
      );
    }
    return { launch };
  }
  validateServeSimLaunchOptions(launch);
  signal?.throwIfAborted();
  let selectedIdentifier = (deviceIdentifier ?? undefined) as
    | IosSimulatorUuid
    | IosSimulatorName
    | undefined;
  if (selectedIdentifier === undefined) {
    const devices = await IosSimulatorUtils.getAvailableDevicesAsync({ env, filter: 'available' });
    selectedIdentifier = minBy(
      devices.filter(device => device.name.startsWith('iPhone')),
      device => device.name.length
    )?.udid;
  }
  if (!selectedIdentifier) {
    throw new Error('Could not find an iPhone among available simulator devices.');
  }
  const iosSimulatorUdid = (
    await IosSimulatorUtils.resolveUdidAsync({ deviceIdentifier: selectedIdentifier, env })
  ).toUpperCase() as IosSimulatorUuid;
  const bootEnv = await resolveLocalEgressServeSimBootEnvironmentAsync();
  signal?.throwIfAborted();
  if (locale) {
    // Warmup may still be shutting this Simulator down, so it is changed only after cleanup.
    await waitForWarmSimulatorCleanupAsync(env, { signal });
  }
  if (bootEnv || locale) {
    const device = await IosSimulatorUtils.getDeviceAsync({ udid: iosSimulatorUdid, env });
    signal?.throwIfAborted();
    if (device && device.state !== 'Shutdown') {
      logger.info(
        `Shutting down ${iosSimulatorUdid} to apply the ${bootEnv ? 'local egress guard' : 'device locale'} at boot.`
      );
      try {
        await spawn('xcrun', ['simctl', 'shutdown', iosSimulatorUdid], { env, logger, signal });
      } catch (error) {
        signal?.throwIfAborted();
        throw error;
      }
    }
  }
  if (locale) {
    signal?.throwIfAborted();
    logger.info(`Setting the locale of ${iosSimulatorUdid} to ${locale}.`);
    await IosSimulatorUtils.setLocaleAsync({
      deviceIdentifier: iosSimulatorUdid,
      locale,
      env,
      signal,
    });
  }
  if (bootEnv) {
    signal?.throwIfAborted();
    await startLocalEgressGuardRelayAsync({ logger });
  }
  signal?.throwIfAborted();
  return {
    launch,
    iosStartup: { iosSimulatorUdid, installAppPath, bootEnv: bootEnv ?? undefined },
  };
}
