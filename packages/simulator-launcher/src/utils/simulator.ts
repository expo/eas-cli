import { z } from 'zod';
import { setTimeout as sleepAsync } from 'node:timers/promises';

import { commands } from './processes';
import { type SimulatorDevice, SimulatorDeviceSchema } from './state';

const AvailableSimulatorsSchema = z.object({
  devices: z.record(
    z.string(),
    z.array(SimulatorDeviceSchema.extend({ isAvailable: z.boolean().optional() }))
  ),
});
const SimulatorStatesSchema = z.object({
  devices: z.record(z.string(), z.array(z.object({ udid: z.string(), state: z.string() }))),
});

export async function listAvailableSimulatorsAsync(
  signal: AbortSignal
): Promise<SimulatorDevice[]> {
  const { devices } = AvailableSimulatorsSchema.parse(
    JSON.parse(
      await commands.runAsync('xcrun', ['simctl', 'list', 'devices', 'available', '--json'], signal)
    )
  );
  return Object.values(devices)
    .flat()
    .filter(device => device.isAvailable !== false);
}

/** Devices matching an exact name or UDID, or else the available iPhone with the shortest name. */
export function selectSimulators(devices: SimulatorDevice[], selector?: string): SimulatorDevice[] {
  return selector
    ? devices.filter(
        device => device.name === selector || device.udid.toLowerCase() === selector.toLowerCase()
      )
    : devices
        .filter(device => device.name.startsWith('iPhone'))
        .sort((a, b) => a.name.length - b.name.length)
        .slice(0, 1);
}

/** Resolve every configured warm device before native work; the first is the claim default. */
export function selectWarmupSimulators(
  devices: SimulatorDevice[],
  selectors?: string
): SimulatorDevice[] {
  const entries = !selectors?.trim()
    ? [undefined]
    : selectors.split(',').map(value => value.trim());
  const selected = new Set<string>();
  return entries.map(selector => {
    if (selector === '') {
      throw new Error('EXPO_SIMULATOR_DEVICE must contain nonempty device names or UDIDs.');
    }
    const matches = selectSimulators(devices, selector);
    if (matches.length !== 1) {
      throw new Error(
        `Expected one available Simulator for ${selector ?? 'the default iPhone'}, found ${matches.length}. Use an exact device name or UDID.`
      );
    }
    const device = matches[0];
    const udid = device.udid.toLowerCase();
    if (selected.has(udid)) {
      throw new Error(
        `Simulator ${device.name} (${device.udid}) appears more than once in EXPO_SIMULATOR_DEVICE.`
      );
    }
    selected.add(udid);
    return device;
  });
}

/** Observe an orphan-owned warm boot without starting another boot or killing it on claim. */
export async function waitForSimulatorBootAsync(udid: string, signal: AbortSignal): Promise<void> {
  const deadline = Date.now() + 120_000;
  while (Date.now() < deadline) {
    signal.throwIfAborted();
    const { devices } = SimulatorStatesSchema.parse(
      JSON.parse(await commands.runAsync('xcrun', ['simctl', 'list', 'devices', '--json'], signal))
    );
    if (
      Object.values(devices)
        .flat()
        .some(device => device.udid === udid && device.state === 'Booted')
    ) {
      await commands.runAsync('xcrun', ['simctl', 'bootstatus', udid], signal);
      return;
    }
    await sleepAsync(250, undefined, { signal });
  }
  throw new Error(`Timed out waiting for serve-sim to boot Simulator ${udid}.`);
}

/** `simctl shutdown` fails for a device that is already shut down; that device is done. */
export async function shutdownSimulatorAsync(udid: string): Promise<void> {
  const signal = AbortSignal.timeout(120_000);
  // Leave time to drain a stuck client and verify the device within the shutdown budget.
  const attemptSignal = () => AbortSignal.any([signal, AbortSignal.timeout(60_000)]);
  const runShutdownAsync = async (attempt: AbortSignal) =>
    await commands.runOwnedAsync('xcrun', ['simctl', 'shutdown', udid], attempt);
  const firstAttempt = attemptSignal();
  try {
    await runShutdownAsync(firstAttempt);
  } catch (error) {
    commands.throwIfCommandCloseTimedOut();
    let retry = firstAttempt.aborted && error === firstAttempt.reason;
    let failure = error;
    // Client exit alone does not prove CoreSimulator finished. Observe the exact owned device.
    for (;;) {
      signal.throwIfAborted();
      const { devices } = SimulatorStatesSchema.parse(
        JSON.parse(
          await commands.runAsync('xcrun', ['simctl', 'list', 'devices', '--json'], signal)
        )
      );
      const state = Object.values(devices)
        .flat()
        .find(device => device.udid === udid)?.state;
      if (state === 'Shutdown') {
        return;
      }
      if (state === 'Booted' && retry) {
        retry = false;
        await runShutdownAsync(attemptSignal()).catch(error => {
          commands.throwIfCommandCloseTimedOut();
          failure = error;
        });
        continue;
      }
      if (state !== 'Shutting Down') {
        throw failure;
      }
      await sleepAsync(250, undefined, { signal });
    }
  }
}

/** Push notifications are not used in warm sessions, and apsd's work competes with app installs. */
export async function disableApsdAsync(udid: string, signal: AbortSignal): Promise<void> {
  const launchctl = (...args: string[]): Promise<string> =>
    commands.runAsync('xcrun', ['simctl', 'spawn', udid, 'launchctl', ...args], signal);
  let lastError: unknown;
  for (const domain of ['user/foreground', 'system']) {
    const service = `${domain}/com.apple.apsd`;
    try {
      await launchctl('disable', service);
      // bootout fails when apsd is already gone; the list check below decides.
      await launchctl('bootout', service).catch(error => {
        lastError = error;
      });
      // launchctl list exits 113 for a service that is not loaded.
      const loaded = await launchctl('list', 'com.apple.apsd').then(
        () => true,
        error => (error.code === 113 ? false : Promise.reject(error))
      );
      if (!loaded) {
        return;
      }
    } catch (error) {
      signal.throwIfAborted();
      lastError = error;
    }
  }
  throw lastError ?? new Error('apsd is still loaded in the Simulator.');
}
