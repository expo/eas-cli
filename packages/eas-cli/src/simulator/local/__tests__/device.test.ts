import { adbAsync, getRunningEmulatorsAsync } from '../../../run/android/adb';
import {
  ensureEmulatorBootedAsync,
  getAvaliableAndroidEmulatorsAsync,
  selectEmulatorAsync,
} from '../../../run/android/emulator';
import { simctlAsync } from '../../../run/ios/simctl';
import {
  IosSimulator,
  ensureSimulatorAppOpenedAsync,
  ensureSimulatorBootedAsync,
  getAvaliableIosSimulatorsListAsync,
  getFirstBootedIosSimulatorAsync,
  getIosSimulatorByIdOrNameAsync,
  selectSimulatorAsync,
} from '../../../run/ios/simulator';
import {
  isLocalDeviceRunningAsync,
  prepareLocalDeviceAsync,
  shutDownLocalDeviceAsync,
} from '../device';

jest.mock('../../../run/android/adb');
jest.mock('../../../run/android/emulator');
jest.mock('../../../run/android/systemRequirements');
jest.mock('../../../run/ios/simctl');
jest.mock('../../../run/ios/simulator');
jest.mock('../../../run/ios/systemRequirements');
jest.mock('../../../log');

function createSimulator(overrides: Partial<IosSimulator> = {}): IosSimulator {
  return {
    runtime: 'com.apple.CoreSimulator.SimRuntime.iOS-26-5',
    osVersion: '26.5',
    windowName: 'iPhone 17 (26.5)',
    osType: 'iOS',
    state: 'Shutdown',
    isAvailable: true,
    name: 'iPhone 17',
    udid: '00000000-0000-0000-0000-000000000001',
    ...overrides,
  };
}

beforeEach(() => {
  jest.resetAllMocks();
});

describe('iOS', () => {
  it('boots the Simulator that --device names and waits for it', async () => {
    const simulator = createSimulator();
    jest.mocked(getIosSimulatorByIdOrNameAsync).mockResolvedValue(simulator);

    const device = await prepareLocalDeviceAsync('ios', {
      device: 'iPhone 17',
      nonInteractive: true,
    });

    expect(getIosSimulatorByIdOrNameAsync).toHaveBeenCalledWith('iPhone 17');
    expect(ensureSimulatorBootedAsync).toHaveBeenCalledWith(simulator);
    expect(simctlAsync).toHaveBeenCalledWith(['bootstatus', simulator.udid, '-b']);
    expect(ensureSimulatorAppOpenedAsync).not.toHaveBeenCalled();
    expect(device).toEqual({ id: simulator.udid, name: 'iPhone 17', bootedByStart: true });
  });

  it('reuses a booted Simulator without --device and does not mark it as booted by start', async () => {
    const simulator = createSimulator({ state: 'Booted' });
    jest.mocked(getFirstBootedIosSimulatorAsync).mockResolvedValue(simulator);

    const device = await prepareLocalDeviceAsync('ios', { nonInteractive: false });

    expect(selectSimulatorAsync).not.toHaveBeenCalled();
    expect(ensureSimulatorAppOpenedAsync).toHaveBeenCalledWith(simulator.udid);
    expect(device.bootedByStart).toBe(false);
  });

  it('prompts for a Simulator when none is booted', async () => {
    jest.mocked(getFirstBootedIosSimulatorAsync).mockResolvedValue(undefined);
    jest.mocked(selectSimulatorAsync).mockResolvedValue(createSimulator({ name: 'iPhone Air' }));

    const device = await prepareLocalDeviceAsync('ios', { nonInteractive: false });

    expect(device).toMatchObject({ name: 'iPhone Air', bootedByStart: true });
  });

  it('lists the available Simulators when none is booted in non-interactive mode', async () => {
    jest.mocked(getFirstBootedIosSimulatorAsync).mockResolvedValue(undefined);
    jest
      .mocked(getAvaliableIosSimulatorsListAsync)
      .mockResolvedValue([createSimulator(), createSimulator({ name: 'iPhone Air' })]);

    await expect(prepareLocalDeviceAsync('ios', { nonInteractive: true })).rejects.toThrow(
      'No iOS Simulator is booted. Pass --device with a Simulator name or UDID. Available: iPhone 17, iPhone Air.'
    );
    expect(selectSimulatorAsync).not.toHaveBeenCalled();
    expect(ensureSimulatorBootedAsync).not.toHaveBeenCalled();
  });

  it('shuts down a Simulator that it booted when the boot does not finish', async () => {
    const simulator = createSimulator();
    jest.mocked(getIosSimulatorByIdOrNameAsync).mockResolvedValue(simulator);
    jest.mocked(simctlAsync).mockImplementation(async args => {
      if (args[0] === 'bootstatus') {
        throw new Error('bootstatus failed');
      }
      return {} as Awaited<ReturnType<typeof simctlAsync>>;
    });

    await expect(
      prepareLocalDeviceAsync('ios', { device: 'iPhone 17', nonInteractive: true })
    ).rejects.toThrow('bootstatus failed');
    expect(simctlAsync).toHaveBeenCalledWith(['shutdown', simulator.udid]);
  });

  it('leaves a Simulator that was already booted when the boot check fails', async () => {
    const simulator = createSimulator({ state: 'Booted' });
    jest.mocked(getIosSimulatorByIdOrNameAsync).mockResolvedValue(simulator);
    jest.mocked(simctlAsync).mockRejectedValue(new Error('bootstatus failed'));

    await expect(
      prepareLocalDeviceAsync('ios', { device: 'iPhone 17', nonInteractive: true })
    ).rejects.toThrow('bootstatus failed');
    expect(simctlAsync).not.toHaveBeenCalledWith(['shutdown', simulator.udid]);
  });
});

describe('Android', () => {
  it('reuses the running emulator that --device names', async () => {
    const running = { name: 'pixel_9', pid: 'emulator-5556' };
    jest
      .mocked(getRunningEmulatorsAsync)
      .mockResolvedValue([{ name: 'phone_api_34', pid: 'emulator-5554' }, running]);
    jest.mocked(ensureEmulatorBootedAsync).mockResolvedValue(running);

    const device = await prepareLocalDeviceAsync('android', {
      device: 'pixel_9',
      nonInteractive: true,
    });

    expect(device).toEqual({ id: 'emulator-5556', name: 'pixel_9', bootedByStart: false });
    expect(getAvaliableAndroidEmulatorsAsync).not.toHaveBeenCalled();
  });

  it('boots the AVD that --device names when it is not running', async () => {
    jest.mocked(getRunningEmulatorsAsync).mockResolvedValue([]);
    jest.mocked(getAvaliableAndroidEmulatorsAsync).mockResolvedValue([{ name: 'pixel_9' }]);
    jest
      .mocked(ensureEmulatorBootedAsync)
      .mockResolvedValue({ name: 'pixel_9', pid: 'emulator-5554' });

    const device = await prepareLocalDeviceAsync('android', {
      device: 'pixel_9',
      nonInteractive: true,
    });

    expect(ensureEmulatorBootedAsync).toHaveBeenCalledWith({ name: 'pixel_9' });
    expect(device).toEqual({ id: 'emulator-5554', name: 'pixel_9', bootedByStart: true });
  });

  it('fails for an unknown AVD and lists the available ones', async () => {
    jest.mocked(getRunningEmulatorsAsync).mockResolvedValue([]);
    jest
      .mocked(getAvaliableAndroidEmulatorsAsync)
      .mockResolvedValue([{ name: 'pixel_9' }, { name: 'tv_api_34' }]);

    await expect(
      prepareLocalDeviceAsync('android', { device: 'pixel_10', nonInteractive: true })
    ).rejects.toThrow(
      'Could not find an Android emulator named "pixel_10". Available: pixel_9, tv_api_34.'
    );
    expect(ensureEmulatorBootedAsync).not.toHaveBeenCalled();
  });

  it('reuses the first running emulator without --device', async () => {
    const running = { name: 'phone_api_34', pid: 'emulator-5554' };
    jest.mocked(getRunningEmulatorsAsync).mockResolvedValue([running]);
    jest.mocked(ensureEmulatorBootedAsync).mockResolvedValue(running);

    const device = await prepareLocalDeviceAsync('android', { nonInteractive: true });

    expect(selectEmulatorAsync).not.toHaveBeenCalled();
    expect(device.bootedByStart).toBe(false);
  });

  it('prompts for an AVD when none is running', async () => {
    jest.mocked(getRunningEmulatorsAsync).mockResolvedValue([]);
    jest.mocked(selectEmulatorAsync).mockResolvedValue({ name: 'pixel_9' });
    jest
      .mocked(ensureEmulatorBootedAsync)
      .mockResolvedValue({ name: 'pixel_9', pid: 'emulator-5554' });

    const device = await prepareLocalDeviceAsync('android', { nonInteractive: false });

    expect(device).toEqual({ id: 'emulator-5554', name: 'pixel_9', bootedByStart: true });
  });

  it('lists the available AVDs when none is running in non-interactive mode', async () => {
    jest.mocked(getRunningEmulatorsAsync).mockResolvedValue([]);
    jest.mocked(getAvaliableAndroidEmulatorsAsync).mockResolvedValue([]);

    await expect(prepareLocalDeviceAsync('android', { nonInteractive: true })).rejects.toThrow(
      'No Android emulator is running. Pass --device with an emulator (AVD) name. Available: none.'
    );
    expect(selectEmulatorAsync).not.toHaveBeenCalled();
  });

  it('fails when the booted emulator has no adb serial', async () => {
    jest.mocked(getRunningEmulatorsAsync).mockResolvedValue([]);
    jest.mocked(getAvaliableAndroidEmulatorsAsync).mockResolvedValue([{ name: 'pixel_9' }]);
    jest.mocked(ensureEmulatorBootedAsync).mockResolvedValue({ name: 'pixel_9' });

    await expect(
      prepareLocalDeviceAsync('android', { device: 'pixel_9', nonInteractive: true })
    ).rejects.toThrow('The Android emulator pixel_9 did not report an adb serial.');
  });
});

describe(shutDownLocalDeviceAsync, () => {
  it('shuts down an iOS Simulator with simctl and an Android emulator with adb', async () => {
    await shutDownLocalDeviceAsync('ios', 'udid-1');
    await shutDownLocalDeviceAsync('android', 'emulator-5554');

    expect(simctlAsync).toHaveBeenCalledWith(['shutdown', 'udid-1']);
    expect(adbAsync).toHaveBeenCalledWith('-s', 'emulator-5554', 'emu', 'kill');
  });
});

describe(isLocalDeviceRunningAsync, () => {
  it('finds a booted iOS Simulator by UDID', async () => {
    jest
      .mocked(getAvaliableIosSimulatorsListAsync)
      .mockResolvedValue([createSimulator({ state: 'Booted' })]);

    await expect(
      isLocalDeviceRunningAsync('ios', { id: '00000000-0000-0000-0000-000000000001', name: 'x' })
    ).resolves.toBe(true);
    await expect(isLocalDeviceRunningAsync('ios', { id: 'other', name: 'x' })).resolves.toBe(false);
    expect(getAvaliableIosSimulatorsListAsync).toHaveBeenCalledWith('booted');
  });

  it('does not take another AVD on the same adb serial for the session emulator', async () => {
    jest
      .mocked(getRunningEmulatorsAsync)
      .mockResolvedValue([{ pid: 'emulator-5554', name: 'pixel_9_replacement' }]);

    await expect(
      isLocalDeviceRunningAsync('android', { id: 'emulator-5554', name: 'pixel_9' })
    ).resolves.toBe(false);
    await expect(
      isLocalDeviceRunningAsync('android', { id: 'emulator-5554', name: 'pixel_9_replacement' })
    ).resolves.toBe(true);
  });
});
