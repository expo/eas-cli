import { AndroidEmulator, adbAsync, getRunningEmulatorsAsync } from '../../run/android/adb';
import {
  ensureEmulatorBootedAsync,
  getAvaliableAndroidEmulatorsAsync,
  selectEmulatorAsync,
} from '../../run/android/emulator';
import { assertExecutablesExistAsync } from '../../run/android/systemRequirements';
import { simctlAsync } from '../../run/ios/simctl';
import {
  IosSimulator,
  ensureSimulatorAppOpenedAsync,
  ensureSimulatorBootedAsync,
  getAvaliableIosSimulatorsListAsync,
  getFirstBootedIosSimulatorAsync,
  getIosSimulatorByIdOrNameAsync,
  selectSimulatorAsync,
} from '../../run/ios/simulator';
import Log from '../../log';
import { validateSystemRequirementsAsync } from '../../run/ios/systemRequirements';
import { LocalPlatform } from './session';

export type LocalDevice = {
  /** iOS Simulator UDID or Android emulator serial. */
  id: string;
  name: string;
  bootedByStart: boolean;
};

type PrepareLocalDeviceOptions = {
  /** iOS Simulator name or UDID, or Android AVD name. */
  device?: string;
  nonInteractive: boolean;
};

/**
 * Selects a local iOS Simulator or Android emulator, boots it when it is not running, and waits
 * until it can install apps. Without --device, a running device is reused.
 */
export async function prepareLocalDeviceAsync(
  platform: LocalPlatform,
  options: PrepareLocalDeviceOptions
): Promise<LocalDevice> {
  return platform === 'ios'
    ? await prepareIosSimulatorAsync(options)
    : await prepareAndroidEmulatorAsync(options);
}

/**
 * Returns true when the session device still runs. On Android, an emulator serial names an adb
 * port that another emulator can take, so the emulator must also run the session's AVD.
 */
export async function isLocalDeviceRunningAsync(
  platform: LocalPlatform,
  { id, name }: Pick<LocalDevice, 'id' | 'name'>
): Promise<boolean> {
  if (platform === 'ios') {
    const booted = await getAvaliableIosSimulatorsListAsync('booted');
    return booted.some(simulator => simulator.udid === id);
  }
  const running = await getRunningEmulatorsAsync();
  return running.some(emulator => emulator.pid === id && emulator.name === name);
}

export async function shutDownLocalDeviceAsync(
  platform: LocalPlatform,
  deviceId: string
): Promise<void> {
  if (platform === 'ios') {
    await simctlAsync(['shutdown', deviceId]);
  } else {
    await adbAsync('-s', deviceId, 'emu', 'kill');
  }
}

async function prepareIosSimulatorAsync({
  device,
  nonInteractive,
}: PrepareLocalDeviceOptions): Promise<LocalDevice> {
  await validateSystemRequirementsAsync();
  const simulator = await selectIosSimulatorAsync(device, nonInteractive);
  const bootedByStart = simulator.state !== 'Booted';
  await ensureSimulatorBootedAsync(simulator);
  try {
    // Waits until the Simulator finishes booting, so the app install does not fail.
    await simctlAsync(['bootstatus', simulator.udid, '-b']);
    if (!nonInteractive) {
      await ensureSimulatorAppOpenedAsync(simulator.udid);
    }
  } catch (err) {
    if (bootedByStart) {
      await shutDownLocalDeviceAsync('ios', simulator.udid).catch(shutDownError => {
        Log.warn(`Could not shut down ${simulator.name}: ${shutDownError}`);
      });
    }
    throw err;
  }
  return { id: simulator.udid, name: simulator.name, bootedByStart };
}

async function selectIosSimulatorAsync(
  device: string | undefined,
  nonInteractive: boolean
): Promise<IosSimulator> {
  if (device) {
    return await getIosSimulatorByIdOrNameAsync(device);
  }
  const booted = await getFirstBootedIosSimulatorAsync();
  if (booted) {
    return booted;
  }
  if (nonInteractive) {
    const names = (await getAvaliableIosSimulatorsListAsync()).map(simulator => simulator.name);
    throw new Error(
      `No iOS Simulator is booted. Pass --device with a Simulator name or UDID. Available: ${formatList(names)}.`
    );
  }
  return await selectSimulatorAsync();
}

async function prepareAndroidEmulatorAsync({
  device,
  nonInteractive,
}: PrepareLocalDeviceOptions): Promise<LocalDevice> {
  await assertExecutablesExistAsync();
  const running = await getRunningEmulatorsAsync();
  const selected = device
    ? (running.find(emulator => emulator.name === device) ?? (await findAvdAsync(device)))
    : (running[0] ?? (await selectAndroidAvdAsync(nonInteractive)));
  const bootedByStart = !selected.pid;
  const booted = await ensureEmulatorBootedAsync(selected);
  if (!booted.pid) {
    throw new Error(`The Android emulator ${selected.name} did not report an adb serial.`);
  }
  return { id: booted.pid, name: booted.name || selected.name, bootedByStart };
}

async function findAvdAsync(name: string): Promise<AndroidEmulator> {
  const avds = await getAvaliableAndroidEmulatorsAsync();
  if (!avds.some(avd => avd.name === name)) {
    throw new Error(
      `Could not find an Android emulator named "${name}". Available: ${formatList(avds.map(avd => avd.name))}.`
    );
  }
  return { name };
}

async function selectAndroidAvdAsync(nonInteractive: boolean): Promise<AndroidEmulator> {
  if (!nonInteractive) {
    return await selectEmulatorAsync();
  }
  const avds = await getAvaliableAndroidEmulatorsAsync();
  throw new Error(
    `No Android emulator is running. Pass --device with an emulator (AVD) name. Available: ${formatList(avds.map(avd => avd.name))}.`
  );
}

function formatList(names: string[]): string {
  return names.length > 0 ? names.join(', ') : 'none';
}
