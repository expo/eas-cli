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
  PackageManager,
  resolveConfiguredPackageManager,
  resolvePackageExec,
} from '../../utils/packageManager';
import { resolveSimulatorPackageVersionAsync } from '../../utils/simulatorPackageVersion';
import { waitForWarmSimulatorCleanupAsync } from '../../utils/warmSimulatorCleanup';
import { buildLocalEgressSimulatorEnvironment, readLocalEgressHandoffAsync } from './localEgress';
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
  residentEgressVersion?: string;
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
  env,
  logger,
  signal,
  resolveBootLibrariesAsync,
  serveSimPackageVersion,
  adoptWarmSimulator = false,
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
  /**
   * Libraries to insert at boot after the libraries that the boot already
   * inserts. Called only when this startup boots a Simulator with an insert
   * list, which today only a local egress session has. launchd keeps the boot
   * value of `DYLD_INSERT_LIBRARIES`, so a later `launchctl setenv` of it does
   * not reach new processes: a library that must load into apps goes here.
   */
  resolveBootLibrariesAsync?: () => Promise<string[]>;
  serveSimPackageVersion?: string;
  adoptWarmSimulator?: boolean;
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
  if (adoptWarmSimulator) {
    return { launch, iosStartup: { iosSimulatorUdid, installAppPath } };
  }
  const handoff = await readLocalEgressHandoffAsync();
  signal?.throwIfAborted();
  const localEgress = handoff?.platform !== 'android' ? handoff : null;
  const retired = localEgress
    ? await waitForWarmSimulatorCleanupAsync(env, { signal, inspectRetiredWarmup: true })
    : undefined;
  const retiredVersion =
    retired && retired.udid.toUpperCase() === iosSimulatorUdid
      ? retired.serveSimVersion
      : undefined;
  if (retiredVersion && serveSimPackageVersion && retiredVersion !== serveSimPackageVersion) {
    throw new Error(
      `The iOS Simulator was prepared with serve-sim ${retiredVersion}. Set package_version to ${retiredVersion} to reuse it, or start a new Simulator with the requested version.`
    );
  }
  const residentEgressVersion = localEgress
    ? await tryResolveServeSimVersionForLocalEgressAsync(
        retiredVersion ?? serveSimPackageVersion ?? 'latest',
        {
          env,
          signal,
        }
      )
    : undefined;
  if (retiredVersion && !residentEgressVersion) {
    throw new Error(
      `Could not check iOS local egress support in serve-sim ${retiredVersion}, the version used to prepare this Simulator. Start a new Simulator and try again.`
    );
  }
  const bootEnv =
    residentEgressVersion && localEgress
      ? Object.fromEntries(
          Object.entries(buildLocalEgressSimulatorEnvironment(localEgress.port)).map(
            ([name, value]) => [`SIMCTL_CHILD_${name}`, value]
          )
        )
      : await resolveLocalEgressServeSimBootEnvironmentAsync();
  signal?.throwIfAborted();
  if (localEgress && !bootEnv) {
    throw new Error(
      'Local egress setup was missing when the iOS Simulator was about to start. Rerun the job to set up local egress again.'
    );
  }
  if (bootEnv && resolveBootLibrariesAsync) {
    const libraries = await resolveBootLibrariesAsync();
    signal?.throwIfAborted();
    if (libraries.length) {
      bootEnv.SERVE_SIM_ADDITIONAL_DYLIBS = [bootEnv.SERVE_SIM_ADDITIONAL_DYLIBS, ...libraries]
        .filter(Boolean)
        .join(':');
    }
  }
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
    if (!residentEgressVersion) {
      await startLocalEgressGuardRelayAsync({ logger });
    }
  }
  signal?.throwIfAborted();
  return {
    launch,
    iosStartup: {
      iosSimulatorUdid,
      installAppPath,
      bootEnv: bootEnv ?? undefined,
      ...(residentEgressVersion ? { residentEgressVersion } : {}),
    },
  };
}

/** Query the selected serve-sim CLI so older releases can use the legacy guard. */
async function tryResolveServeSimVersionForLocalEgressAsync(
  selector: string,
  { env, signal }: { env: BuildStepEnv; signal?: AbortSignal }
): Promise<string | undefined> {
  try {
    const version = await resolveSimulatorPackageVersionAsync('serve-sim', selector, {
      env,
      signal,
    });
    const { command, args } = resolvePackageExec(
      resolveConfiguredPackageManager(env, PackageManager.NPM),
      [`@expo/serve-sim@${version}`, '--egress-guard-support']
    );
    const { stdout } = await spawn(command, args, { env, signal, stdio: 'pipe', timeout: 30_000 });
    signal?.throwIfAborted();
    return stdout.trim() === 'resident-egress-v1' ? version : undefined;
  } catch {
    signal?.throwIfAborted();
    return undefined;
  }
}
