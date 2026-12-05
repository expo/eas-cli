import { ExpoError, SystemError, UserError } from '@expo/eas-build-job';
import { type bunyan } from '@expo/logger';
import spawn, { SpawnPromise, SpawnResult } from '@expo/turtle-spawn';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { setTimeout } from 'node:timers/promises';
import semver from 'semver';
import { z } from 'zod';

import { IOS_SIMULATOR_UDID_PATTERN } from './iosSimulatorUdid';
import { retryAsync } from './retry';
import { waitForWarmSimulatorCleanupAsync } from './warmSimulatorCleanup';

const RUNNING_APP_LABEL = /\tUIKitApplication:([^[\s]+)\[/;

export type IosSimulatorUuid = string & z.BRAND<'IosSimulatorUuid'>;
export type IosSimulatorName = string & z.BRAND<'IosSimulatorName'>;

export namespace IosSimulatorUtils {
  type XcrunSimctlDevice = {
    availabilityError?: string;
    /** e.g. /Users/sjchmiela/Library/Developer/CoreSimulator/Devices/8272DEB1-42B5-4F78-AB2D-0BC5F320B822/data */
    dataPath: string;
    /** e.g. 18341888 */
    dataPathSize: number;
    /** e.g. /Users/sjchmiela/Library/Logs/CoreSimulator/8272DEB1-42B5-4F78-AB2D-0BC5F320B822 */
    logPath: string;
    /** e.g. 8272DEB1-42B5-4F78-AB2D-0BC5F320B822 */
    udid: IosSimulatorUuid;
    isAvailable: boolean;
    /** e.g. com.apple.CoreSimulator.SimDeviceType.iPhone-13-mini */
    deviceTypeIdentifier: string;
    state: 'Shutdown' | 'Booted';
    /** e.g. iPhone 15 */
    name: IosSimulatorName;
    /** e.g. 2024-01-22T19:28:56Z */
    lastBootedAt?: string;
  };

  type SimulatorDevice = XcrunSimctlDevice & {
    runtime: string;
    runtimeDisplayName: string;
    displayName: string;
  };

  type XcrunSimctlListDevicesJsonOutput = {
    devices: {
      [runtime: string]: XcrunSimctlDevice[];
    };
  };

  export type IosSimulatorRuntime = {
    identifier: string;
    isAvailable?: boolean;
    version?: string;
  };

  type XcrunSimctlListRuntimesJsonOutput = {
    runtimes: (Omit<IosSimulatorRuntime, 'identifier'> & { identifier?: string })[];
  };

  export async function getAvailableRuntimesAsync({
    env,
    signal,
  }: {
    env: NodeJS.ProcessEnv;
    signal?: AbortSignal;
  }): Promise<IosSimulatorRuntime[]> {
    const { stdout } = await spawn('xcrun', ['simctl', 'list', 'runtimes', '--json'], {
      env,
      signal,
    });
    const { runtimes } = JSON.parse(stdout) as XcrunSimctlListRuntimesJsonOutput;

    return runtimes.flatMap(runtime =>
      runtime.isAvailable !== false &&
      runtime.identifier?.startsWith('com.apple.CoreSimulator.SimRuntime.iOS-')
        ? [{ ...runtime, identifier: runtime.identifier }]
        : []
    );
  }

  export async function getAvailableDevicesAsync({
    env,
    filter,
    signal,
  }: {
    env: NodeJS.ProcessEnv;
    filter: 'available' | 'booted';
    signal?: AbortSignal;
  }): Promise<SimulatorDevice[]> {
    const result = await spawn(
      'xcrun',
      ['simctl', 'list', 'devices', '--json', '--no-escape-slashes', filter],
      { env, signal }
    );
    const xcrunData = JSON.parse(result.stdout) as XcrunSimctlListDevicesJsonOutput;

    const allAvailableDevices: SimulatorDevice[] = [];
    for (const [runtime, devices] of Object.entries(xcrunData.devices)) {
      allAvailableDevices.push(
        ...devices.map(device => ({
          ...device,
          runtime,
          runtimeDisplayName: formatRuntimeDisplayName(runtime),
          displayName: `${device.name} (${device.udid}) on ${runtime}`,
        }))
      );
    }

    return allAvailableDevices;
  }

  export async function terminateUserAppsAsync({
    udid,
    env,
    logger,
    signal,
  }: {
    udid: IosSimulatorUuid;
    env: NodeJS.ProcessEnv;
    logger: bunyan;
    signal?: AbortSignal;
  }): Promise<void> {
    const { stdout } = await spawn('xcrun', ['simctl', 'spawn', udid, 'launchctl', 'list'], {
      env,
      signal,
    });
    const apps = new Set(
      stdout
        .split('\n')
        .map(line => RUNNING_APP_LABEL.exec(line)?.[1])
        .filter((app): app is string => !!app && !app.startsWith('com.apple.'))
    );
    for (const app of apps) {
      try {
        await spawn('xcrun', ['simctl', 'terminate', udid, app], { env, signal });
        logger.info(`Ended ${app} on the Simulator ${udid}.`);
      } catch (err) {
        signal?.throwIfAborted();
        // The app exited between the list and the terminate.
        if (!(err as { stderr?: string }).stderr?.includes('found nothing to terminate')) {
          throw err;
        }
      }
    }
  }

  export async function getDeviceAsync({
    udid,
    env,
    signal,
  }: {
    env: NodeJS.ProcessEnv;
    udid: IosSimulatorUuid;
    signal?: AbortSignal;
  }): Promise<SimulatorDevice | null> {
    const devices = await getAvailableDevicesAsync({ env, filter: 'available', signal });
    return devices.find(device => device.udid === udid) ?? null;
  }

  export async function cloneAsync({
    sourceDeviceIdentifier,
    destinationDeviceName,
    env,
    signal,
  }: {
    sourceDeviceIdentifier: IosSimulatorName | IosSimulatorUuid;
    destinationDeviceName: IosSimulatorName;
    env: NodeJS.ProcessEnv;
    signal?: AbortSignal;
  }): Promise<void> {
    await waitForWarmSimulatorCleanupAsync(env, { signal });
    signal?.throwIfAborted();
    await spawn('xcrun', ['simctl', 'clone', sourceDeviceIdentifier, destinationDeviceName], {
      env,
      signal,
    });
  }

  export async function enableAccessibilitySettingsAsync({
    deviceIdentifier,
    env,
  }: {
    deviceIdentifier: IosSimulatorUuid | IosSimulatorName;
    env: NodeJS.ProcessEnv;
  }): Promise<void> {
    await waitForWarmSimulatorCleanupAsync(env);
    try {
      const devices = await getAvailableDevicesAsync({ env, filter: 'available' });
      const device = devices.find(
        device =>
          device.isAvailable &&
          (device.udid === deviceIdentifier || device.name === deviceIdentifier)
      );
      if (!device) {
        throw new UserError(
          'EAS_IOS_SIMULATOR_NOT_FOUND',
          `Failed to find available iOS Simulator "${deviceIdentifier}" to update accessibility settings.`
        );
      }
      if (device.state !== 'Shutdown') {
        throw new UserError(
          'EAS_IOS_SIMULATOR_NOT_SHUTDOWN',
          `Expected iOS Simulator "${deviceIdentifier}" to be shutdown before updating accessibility settings, but it is ${device.state}.`
        );
      }

      const plistPath = path.join(
        device.dataPath,
        'Library',
        'Preferences',
        'com.apple.Accessibility.plist'
      );
      await fs.promises.mkdir(path.dirname(plistPath), { recursive: true });

      const plistExists = await fs.promises
        .access(plistPath)
        .then(() => true)
        .catch(() => false);
      if (!plistExists) {
        await spawn('plutil', ['-create', 'binary1', plistPath], { env });
      }

      for (const key of [
        'AutomationEnabled',
        'IgnoreAXServerEntitlements',
        'AccessibilityEnabled',
        'ApplicationAccessibilityEnabled',
      ]) {
        await spawn('plutil', ['-replace', key, '-bool', 'true', plistPath], { env });
      }
    } catch (err) {
      if (err instanceof ExpoError) {
        throw err;
      }
      throw new SystemError('Failed to update iOS Simulator accessibility settings.', {
        cause: err,
      });
    }
  }

  /**
   * The UDID for a device name or UDID. A name picks the first available
   * device with that name, as `simctl` itself does.
   */
  export async function resolveUdidAsync({
    deviceIdentifier,
    env,
  }: {
    deviceIdentifier: IosSimulatorUuid | IosSimulatorName;
    env: NodeJS.ProcessEnv;
  }): Promise<IosSimulatorUuid> {
    if (IOS_SIMULATOR_UDID_PATTERN.test(deviceIdentifier)) {
      return deviceIdentifier.toUpperCase() as IosSimulatorUuid;
    }
    const devices = await getAvailableDevicesAsync({ env, filter: 'available' });
    const device = devices.find(candidate => candidate.name === deviceIdentifier);
    if (!device) {
      throw new UserError(
        'EAS_IOS_SIMULATOR_NOT_FOUND',
        `No available iOS Simulator is named "${deviceIdentifier}". Run \`xcrun simctl list devices available\` on the device host to see the devices it offers.`
      );
    }
    return device.udid;
  }

  /**
   * Start booting without waiting for boot to complete; follow with
   * `startAsync` to wait for it. `launchdEnvironment` is handed to the
   * simulator's launchd before it spawns anything: `simctl` forwards every
   * `SIMCTL_CHILD_`-prefixed variable of its own environment to the process
   * it starts, and for `boot` that process is launchd itself. This is the only
   * way to give the first processes of a boot an environment; `launchctl
   * setenv` after boot only reaches processes started later. A device that is
   * already booted keeps its environment.
   */
  export async function bootAsync({
    deviceIdentifier,
    env,
    launchdEnvironment = {},
    signal,
  }: {
    deviceIdentifier: IosSimulatorUuid | IosSimulatorName;
    env: NodeJS.ProcessEnv;
    launchdEnvironment?: Record<string, string>;
    signal?: AbortSignal;
  }): Promise<void> {
    await waitForWarmSimulatorCleanupAsync(env, { signal });
    signal?.throwIfAborted();
    const bootEnv = { ...env };
    for (const [name, value] of Object.entries(launchdEnvironment)) {
      bootEnv[`SIMCTL_CHILD_${name}`] = value;
    }
    try {
      await spawn('xcrun', ['simctl', 'boot', deviceIdentifier], {
        env: bootEnv,
        stdio: 'pipe',
        signal,
      });
    } catch (err) {
      signal?.throwIfAborted();
      const failed = err as { stderr?: string };
      if (/current state: Booted/.test(failed.stderr ?? '')) {
        return;
      }
      throw err;
    }
  }

  export async function startAsync({
    deviceIdentifier,
    env,
    signal,
  }: {
    deviceIdentifier: IosSimulatorUuid | IosSimulatorName;
    env: NodeJS.ProcessEnv;
    signal?: AbortSignal;
  }): Promise<{ udid: IosSimulatorUuid }> {
    await waitForWarmSimulatorCleanupAsync(env, { signal });
    signal?.throwIfAborted();
    const bootstatusResult = await spawn(
      'xcrun',
      ['simctl', 'bootstatus', deviceIdentifier, '-b'],
      { env, signal }
    );

    const udid = parseUdidFromBootstatusStdout(bootstatusResult.stdout);
    if (!udid) {
      throw new Error('Failed to parse UDID from bootstatus result.');
    }

    return { udid };
  }

  export async function waitForReadyAsync({
    udid,
    env,
    signal,
  }: {
    udid: IosSimulatorUuid;
    env: NodeJS.ProcessEnv;
    signal?: AbortSignal;
  }): Promise<void> {
    const readinessScreenshotPath = path.join(os.tmpdir(), 'eas-simulator-readiness.png');
    await retryAsync(
      async () => {
        const { stdout: enumerateStdout } = await spawn(
          'xcrun',
          ['simctl', 'io', udid, 'enumerate'],
          { env, signal }
        );
        signal?.throwIfAborted();
        await spawn(
          'xcrun',
          [
            'simctl',
            'io',
            udid,
            'screenshot',
            ...displayFlagForScreenshot(enumerateStdout),
            readinessScreenshotPath,
          ],
          { env, signal }
        );
      },
      {
        retryOptions: {
          // There's 30 * 60 seconds in 30 minutes, which is the timeout.
          retries: 30 * 60,
          retryIntervalMs: 1_000,
        },
        signal,
      }
    );
    await fs.promises.rm(readinessScreenshotPath, { force: true });

    signal?.throwIfAborted();
    const device = await getDeviceAsync({ udid, env, signal });
    signal?.throwIfAborted();
    const runtimes = await getAvailableRuntimesAsync({ env, signal });
    const iosVersion = semver.coerce(
      runtimes.find(runtime => runtime.identifier === device?.runtime)?.version
    );
    // From iOS 27.2 on, `com.apple.datamigrator` stays resident after the boot's data migration, so
    // waiting for it to exit never ends; earlier runtimes exit it within about a minute of boot.
    if (!iosVersion || semver.lt(iosVersion, '27.2.0')) {
      // Based on WebKit's approach: https://trac.webkit.org/changeset/231452/webkit
      await retryAsync(
        async () => {
          const isDataMigrating = await isDataMigratorProcessRunning({ env, signal });
          if (isDataMigrating) {
            throw new Error('com.apple.datamigrator still running');
          }
        },
        {
          retryOptions: {
            retries: 30 * 60,
            retryIntervalMs: 1_000,
          },
          signal,
        }
      );
    }
  }

  export async function disableApsdAsync({
    udid,
    env,
    signal,
  }: {
    udid: IosSimulatorUuid;
    env: NodeJS.ProcessEnv;
    signal?: AbortSignal;
  }): Promise<void> {
    const launchctlDomains = ['user/foreground', 'system'];
    let lastError: unknown;

    for (const domain of launchctlDomains) {
      signal?.throwIfAborted();
      const service = `${domain}/com.apple.apsd`;
      try {
        await spawn('xcrun', ['simctl', 'spawn', udid, 'launchctl', 'disable', service], {
          env,
          signal,
        });
        signal?.throwIfAborted();

        try {
          await spawn('xcrun', ['simctl', 'spawn', udid, 'launchctl', 'bootout', service], {
            env,
            signal,
          });
        } catch (err) {
          // bootout can fail when apsd is already gone; verify the service state below.
          lastError = err;
        }

        signal?.throwIfAborted();
        if (
          !(await isLaunchctlServiceLoadedAsync({
            udid,
            env,
            signal,
            serviceLabel: 'com.apple.apsd',
          }))
        ) {
          return;
        }
      } catch (err) {
        lastError = err;
      }
    }

    signal?.throwIfAborted();
    throw lastError ?? new SystemError('Unable to disable apsd in the Simulator.');
  }

  /**
   * Set environment variables in the Simulator's launchd. Every process that
   * launchd spawns afterwards inherits them: apps launched by SpringBoard
   * (deep links, taps, WebDriverAgent) as well as by `simctl launch`.
   * Processes that are already running keep their environment.
   */
  export async function setLaunchdEnvironmentAsync({
    udid,
    env,
    variables,
    signal,
  }: {
    udid: IosSimulatorUuid;
    env: NodeJS.ProcessEnv;
    variables: Record<string, string>;
    signal?: AbortSignal;
  }): Promise<void> {
    // One invocation for all variables: each `simctl spawn` costs a few hundred milliseconds.
    const pairs = Object.entries(variables).flat();
    if (pairs.length === 0) {
      return;
    }
    signal?.throwIfAborted();
    await spawn('xcrun', ['simctl', 'spawn', udid, 'launchctl', 'setenv', ...pairs], {
      env,
      signal,
    });
  }

  export async function collectLogsAsync({
    deviceIdentifier,
    env,
  }: {
    deviceIdentifier: IosSimulatorName | IosSimulatorUuid;
    env: NodeJS.ProcessEnv;
  }): Promise<{ outputPath: string }> {
    const outputDir = await fs.promises.mkdtemp(path.join(os.tmpdir(), 'ios-simulator-logs-'));
    const outputPath = path.join(outputDir, `${deviceIdentifier}.logarchive`);

    await spawn(
      'xcrun',
      ['simctl', 'spawn', deviceIdentifier, 'log', 'collect', '--output', outputPath],
      {
        env,
      }
    );

    return { outputPath };
  }

  export async function deleteAsync({
    deviceIdentifier,
    env,
  }: {
    deviceIdentifier: IosSimulatorName | IosSimulatorUuid;
    env: NodeJS.ProcessEnv;
  }): Promise<void> {
    await spawn('xcrun', ['simctl', 'shutdown', deviceIdentifier], { env });
    await spawn('xcrun', ['simctl', 'delete', deviceIdentifier], { env });
  }

  export async function startScreenRecordingAsync({
    deviceIdentifier,
    env,
  }: {
    deviceIdentifier: IosSimulatorUuid | IosSimulatorName;
    env: NodeJS.ProcessEnv;
  }): Promise<{
    recordingSpawn: SpawnPromise<SpawnResult>;
    outputPath: string;
  }> {
    const outputDir = await fs.promises.mkdtemp(path.join(os.tmpdir(), 'ios-screen-recording-'));
    const outputPath = path.join(outputDir, `${deviceIdentifier}.mov`);
    const recordingSpawn = spawn(
      'xcrun',
      ['simctl', 'io', deviceIdentifier, 'recordVideo', '-f', outputPath],
      {
        env,
      }
    );

    const stdout = recordingSpawn.child.stdout;
    const stderr = recordingSpawn.child.stderr;
    if (!stdout || !stderr) {
      // No stdout/stderr means the process failed to start, so awaiting it will throw an error.
      await recordingSpawn;
      throw new Error('Recording process failed to start.');
    }

    let outputAggregated = '';

    // Listen to both stdout and stderr since "Recording started" might come from either
    stdout.on('data', data => {
      const output = data.toString();
      outputAggregated += output;
    });

    stderr.on('data', data => {
      const output = data.toString();
      outputAggregated += output;
    });

    let isRecordingStarted = false;
    for (let i = 0; i < 20; i++) {
      // Check if recording started message appears in either stdout or stderr
      if (outputAggregated.includes('Recording started')) {
        isRecordingStarted = true;
        break;
      }
      await setTimeout(1000);
    }

    if (!isRecordingStarted) {
      throw new Error('Recording not started in time.');
    }

    return { recordingSpawn, outputPath };
  }

  export async function stopScreenRecordingAsync({
    recordingSpawn,
  }: {
    recordingSpawn: SpawnPromise<SpawnResult>;
  }): Promise<void> {
    recordingSpawn.child.kill(2);
    await recordingSpawn;
  }

  /**
   * Check if any com.apple.datamigrator processes are running.
   * The existence of these processes indicates that simulators are still booting/migrating data.
   * Based on WebKit's approach: https://trac.webkit.org/changeset/231452/webkit
   */
  export async function isDataMigratorProcessRunning({
    env,
    signal,
  }: {
    env: NodeJS.ProcessEnv;
    signal?: AbortSignal;
  }): Promise<boolean> {
    try {
      const result = await spawn('ps', ['-eo', 'pid,comm'], { env, signal });

      return result.stdout.includes('com.apple.datamigrator');
    } catch {
      signal?.throwIfAborted();
      // If ps command fails, assume no data migration processes are running
      return false;
    }
  }
}

function formatRuntimeDisplayName(runtimeIdentifier: string): string {
  const match = /^com\.apple\.CoreSimulator\.SimRuntime\.([^-]+)-(.+)$/.exec(runtimeIdentifier);
  return match ? `${match[1]} ${match[2].replaceAll('-', '.')}` : runtimeIdentifier;
}

async function isLaunchctlServiceLoadedAsync({
  udid,
  env,
  serviceLabel,
  signal,
}: {
  udid: IosSimulatorUuid;
  env: NodeJS.ProcessEnv;
  serviceLabel: string;
  signal?: AbortSignal;
}): Promise<boolean> {
  try {
    await spawn('xcrun', ['simctl', 'spawn', udid, 'launchctl', 'list', serviceLabel], {
      env,
      signal,
    });
    return true;
  } catch (err) {
    if (err instanceof Error && 'status' in err && (err as { status: unknown }).status === 113) {
      return false;
    }
    throw err;
  }
}

/**
 * `simctl io screenshot` refuses to choose between the iPhone Duo's two integrated screens on
 * iOS 27.2, while the simctl in Xcode 15.3 rejects a numeric `--display` ("Device does not have a
 * '1' display port"), so the flag is passed only when there is a choice to make.
 */
function displayFlagForScreenshot(enumerateStdout: string): string[] {
  // `simctl io enumerate` lists each screen as an indented "(n) Name:" header followed by its fields.
  const screens = enumerateStdout.split(/^ {4}\(\d+\) .*:$/m);
  const integratedScreenIds = screens
    .filter(screen => /^\s*Screen Type: Integrated$/m.test(screen))
    .flatMap(screen => screen.match(/^\s*Screen ID: (\d+)$/m)?.[1] ?? []);
  return integratedScreenIds.length > 1 ? [`--display=${integratedScreenIds[0]}`] : [];
}

function parseUdidFromBootstatusStdout(stdout: string): IosSimulatorUuid | null {
  const matches = stdout.match(/^Monitoring boot status for .+ \((.+)\)\.$/m);
  if (!matches) {
    return null;
  }
  return matches[1] as IosSimulatorUuid;
}
