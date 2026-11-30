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
      `iOS Simulator UDIDs are not supported because they change when the Simulator images are updated. Use a Simulator name, such as "iPhone 17 Pro", instead of ${JSON.stringify(deviceIdentifier)}.`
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
  if (bootEnv) {
    const device = await IosSimulatorUtils.getDeviceAsync({ udid: iosSimulatorUdid, env });
    signal?.throwIfAborted();
    if (device && device.state !== 'Shutdown') {
      logger.info(`Shutting down ${iosSimulatorUdid} to apply the local egress guard at boot.`);
      try {
        await spawn('xcrun', ['simctl', 'shutdown', iosSimulatorUdid], { env, logger, signal });
      } catch (error) {
        signal?.throwIfAborted();
        throw error;
      }
    }
    signal?.throwIfAborted();
    await startLocalEgressGuardRelayAsync({ logger });
  }
  signal?.throwIfAborted();
  return {
    launch,
    iosStartup: { iosSimulatorUdid, installAppPath, bootEnv: bootEnv ?? undefined },
  };
}
