import { BuildRuntimePlatform } from '@expo/steps';
import spawn from '@expo/turtle-spawn';

import { createMockLogger } from '../../../__tests__/utils/logger';
import { IosSimulatorUtils, type IosSimulatorUuid } from '../../../utils/IosSimulatorUtils';
import {
  parseSessionDeviceIdentifierInput,
  resolveIosSessionStartupAsync,
} from '../iosSimulatorSession';
import { readIosApplicationIdentifierAsync } from '../iosAppArtifact';
import {
  resolveLocalEgressServeSimBootEnvironmentAsync,
  startLocalEgressGuardRelayAsync,
} from '../localEgressGuard';
import { waitForWarmSimulatorCleanupAsync } from '../../../utils/warmSimulatorCleanup';

jest.mock('@expo/turtle-spawn', () => ({ __esModule: true, default: jest.fn() }));
jest.mock('../../../utils/IosSimulatorUtils');
jest.mock('../iosAppArtifact', () => ({ readIosApplicationIdentifierAsync: jest.fn() }));
jest.mock('../../../utils/warmSimulatorCleanup', () => ({
  waitForWarmSimulatorCleanupAsync: jest.fn(),
}));
jest.mock('../localEgressGuard', () => ({
  resolveLocalEgressServeSimBootEnvironmentAsync: jest.fn(),
  startLocalEgressGuardRelayAsync: jest.fn(),
}));

const mockedSpawn = jest.mocked(spawn);
const mockedUtils = jest.mocked(IosSimulatorUtils);

describe('serve-sim Simulator preparation', () => {
  const hostOptions = {
    runtimePlatform: BuildRuntimePlatform.DARWIN,
    env: {},
    logger: createMockLogger(),
  };
  beforeEach(() => {
    jest.clearAllMocks();
    mockedUtils.getAvailableDevicesAsync.mockResolvedValue([
      {
        udid: 'selected-udid',
        name: 'iPhone 17',
        isAvailable: true,
        deviceTypeIdentifier: 'com.apple.CoreSimulator.SimDeviceType.iPhone-17',
      },
    ] as never);
    mockedUtils.resolveUdidAsync.mockResolvedValue('selected-udid' as IosSimulatorUuid);
    jest.mocked(resolveLocalEgressServeSimBootEnvironmentAsync).mockResolvedValue(null);
    mockedSpawn.mockResolvedValue({ stdout: '', stderr: '' } as never);
    jest.mocked(readIosApplicationIdentifierAsync).mockResolvedValue('dev.example.app');
  });
  it.each([
    ['argument count', Array(257).fill('a')],
    ['argument length', ['a'.repeat(9000)]],
    ['NUL argument', ['a\u0000b']],
    ['total UTF-8 bytes', Array(8).fill('😃'.repeat(4096))],
  ])('rejects invalid launch %s before Simulator preparation', async (_, launchArgs) => {
    await expect(
      resolveIosSessionStartupAsync({
        ...hostOptions,
        bootSimulator: true,
        launchAppIdentifier: 'dev.example.app',
        launchArgs,
      })
    ).rejects.toThrow('iOS launch_args');
    expect(mockedUtils.getAvailableDevicesAsync).not.toHaveBeenCalled();
    expect(mockedUtils.resolveUdidAsync).not.toHaveBeenCalled();
    expect(resolveLocalEgressServeSimBootEnvironmentAsync).not.toHaveBeenCalled();
  });

  it.each([
    ['an oversized URL', `https://example.test/${'a'.repeat(8192)}`],
    ['NUL in a URL', 'exp://example.test/a\0b'],
  ])('rejects %s before Simulator preparation', async (_, openUrl) => {
    await expect(
      resolveIosSessionStartupAsync({
        ...hostOptions,
        bootSimulator: true,
        launchAppIdentifier: 'dev.example.app',
        openUrl,
      })
    ).rejects.toThrow('iOS open_url');
    expect(mockedUtils.getAvailableDevicesAsync).not.toHaveBeenCalled();
    expect(mockedUtils.resolveUdidAsync).not.toHaveBeenCalled();
    expect(resolveLocalEgressServeSimBootEnvironmentAsync).not.toHaveBeenCalled();
  });

  it('keeps an explicit launch identifier independent of the installed app', async () => {
    const startup = await resolveIosSessionStartupAsync({
      ...hostOptions,
      installAppPath: '/tmp/App.app',
      launchAppIdentifier: 'another.installed.app',
    });
    expect(startup.launch.launchAppIdentifier).toBe('another.installed.app');
    expect(readIosApplicationIdentifierAsync).not.toHaveBeenCalled();
  });

  it('infers the launch identifier from the downloaded app', async () => {
    const startup = await resolveIosSessionStartupAsync({
      ...hostOptions,
      installAppPath: '/tmp/App.app',
    });
    expect(startup.launch.launchAppIdentifier).toBe('dev.example.app');
    expect(readIosApplicationIdentifierAsync).toHaveBeenCalledWith({
      artifactPath: '/tmp/App.app',
      env: {},
    });
  });

  it('does no Simulator work on Android and rejects iOS installation inputs', async () => {
    const options = { ...hostOptions, runtimePlatform: BuildRuntimePlatform.LINUX };
    await expect(resolveIosSessionStartupAsync(options)).resolves.toEqual({
      launch: { launchArgs: [], launchAppIdentifier: undefined, openUrl: undefined },
    });
    await expect(
      resolveIosSessionStartupAsync({ ...options, installAppPath: '/tmp/App.app' })
    ).rejects.toThrow('only supported for iOS');
    expect(mockedUtils.resolveUdidAsync).not.toHaveBeenCalled();
  });

  it('preserves older workflows that already prepared the Simulator and app', async () => {
    const startup = await resolveIosSessionStartupAsync({
      ...hostOptions,
      launchAppIdentifier: 'previously.installed.app',
    });
    expect(startup.iosStartup).toBeUndefined();
    expect(startup.launch.launchAppIdentifier).toBe('previously.installed.app');
    expect(mockedUtils.resolveUdidAsync).not.toHaveBeenCalled();
    expect(resolveLocalEgressServeSimBootEnvironmentAsync).not.toHaveBeenCalled();
    expect(spawn).not.toHaveBeenCalled();
  });

  it('prepares a session without an app when the workflow requests owned startup', async () => {
    const startup = await resolveIosSessionStartupAsync({ ...hostOptions, bootSimulator: true });
    expect(startup.iosStartup?.iosSimulatorUdid).toBe('SELECTED-UDID');
    expect(startup.launch.launchAppIdentifier).toBeUndefined();
  });

  it.each(['Booted', 'Booting', 'Shutdown'])(
    'prepares guarded startup on a %s device',
    async state => {
      const bootEnv = { SERVE_SIM_ADDITIONAL_DYLIBS: '/guard.dylib' };
      jest.mocked(resolveLocalEgressServeSimBootEnvironmentAsync).mockResolvedValue(bootEnv);
      mockedUtils.getDeviceAsync.mockResolvedValue({ state } as never);
      const startup = await resolveIosSessionStartupAsync({ ...hostOptions, bootSimulator: true });
      expect(startup.iosStartup).toEqual({
        iosSimulatorUdid: 'SELECTED-UDID',
        bootEnv,
        installAppPath: undefined,
      });
      if (state === 'Shutdown') {
        expect(spawn).not.toHaveBeenCalled();
      } else {
        expect(spawn).toHaveBeenCalledWith(
          'xcrun',
          ['simctl', 'shutdown', 'SELECTED-UDID'],
          expect.anything()
        );
      }
      expect(startLocalEgressGuardRelayAsync).toHaveBeenCalled();
      expect(mockedUtils.bootAsync).not.toHaveBeenCalled();
    }
  );

  it.each(['Booted', 'Shutdown'])(
    'sets the locale of a %s device before serve-sim boots it',
    async state => {
      mockedUtils.getDeviceAsync.mockResolvedValue({ state } as never);
      const startup = await resolveIosSessionStartupAsync({
        ...hostOptions,
        bootSimulator: true,
        locale: 'de-DE',
      });
      expect(startup.iosStartup?.iosSimulatorUdid).toBe('SELECTED-UDID');
      if (state === 'Shutdown') {
        expect(spawn).not.toHaveBeenCalled();
      } else {
        expect(spawn).toHaveBeenCalledWith(
          'xcrun',
          ['simctl', 'shutdown', 'SELECTED-UDID'],
          expect.anything()
        );
        expect(mockedSpawn.mock.invocationCallOrder[0]).toBeLessThan(
          mockedUtils.setLocaleAsync.mock.invocationCallOrder[0]
        );
      }
      expect(mockedUtils.setLocaleAsync).toHaveBeenCalledWith({
        deviceIdentifier: 'SELECTED-UDID',
        locale: 'de-DE',
        env: {},
        signal: undefined,
      });
      expect(startLocalEgressGuardRelayAsync).not.toHaveBeenCalled();
    }
  );

  it('waits for warm Simulator cleanup before it inspects or changes the device', async () => {
    const signal = new AbortController().signal;
    mockedUtils.getDeviceAsync.mockResolvedValue({ state: 'Booted' } as never);
    await resolveIosSessionStartupAsync({
      ...hostOptions,
      bootSimulator: true,
      locale: 'de-DE',
      signal,
    });
    expect(waitForWarmSimulatorCleanupAsync).toHaveBeenCalledWith({}, { signal });
    const cleanupOrder = jest.mocked(waitForWarmSimulatorCleanupAsync).mock.invocationCallOrder[0];
    expect(cleanupOrder).toBeLessThan(mockedUtils.getDeviceAsync.mock.invocationCallOrder[0]);
    expect(cleanupOrder).toBeLessThan(mockedSpawn.mock.invocationCallOrder[0]);
    expect(mockedUtils.setLocaleAsync).toHaveBeenCalledWith(expect.objectContaining({ signal }));
  });

  it('rejects a locale when the step attaches to a Simulator that an earlier step booted', async () => {
    await expect(
      resolveIosSessionStartupAsync({ ...hostOptions, locale: 'ja-JP' })
    ).rejects.toThrow('Input "locale" needs a Simulator that this step boots.');
    expect(mockedUtils.getAvailableDevicesAsync).not.toHaveBeenCalled();
    expect(mockedUtils.setLocaleAsync).not.toHaveBeenCalled();
  });

  it('rejects a locale on Android, where the emulator step sets it', async () => {
    await expect(
      resolveIosSessionStartupAsync({
        ...hostOptions,
        runtimePlatform: BuildRuntimePlatform.LINUX,
        locale: 'ja-JP',
      })
    ).rejects.toThrow('set "locale" on the eas/start_android_emulator step');
    expect(mockedUtils.setLocaleAsync).not.toHaveBeenCalled();
  });

  it('sets the locale before it starts the local egress guard relay', async () => {
    jest
      .mocked(resolveLocalEgressServeSimBootEnvironmentAsync)
      .mockResolvedValue({ SERVE_SIM_ADDITIONAL_DYLIBS: '/guard.dylib' });
    mockedUtils.getDeviceAsync.mockResolvedValue({ state: 'Booted' } as never);
    await resolveIosSessionStartupAsync({ ...hostOptions, bootSimulator: true, locale: 'de-DE' });
    expect(spawn).toHaveBeenCalledTimes(1);
    expect(mockedUtils.setLocaleAsync.mock.invocationCallOrder[0]).toBeLessThan(
      jest.mocked(startLocalEgressGuardRelayAsync).mock.invocationCallOrder[0]
    );
  });

  it('preserves the Stop reason when Simulator shutdown rejects after cancellation', async () => {
    const controller = new AbortController();
    const stopped = new Error('Session stopped');
    const wrapped = new Error('Shutdown process aborted', { cause: stopped });
    let shutdownEntered!: () => void;
    const entered = new Promise<void>(resolve => {
      shutdownEntered = resolve;
    });
    jest
      .mocked(resolveLocalEgressServeSimBootEnvironmentAsync)
      .mockResolvedValue({ SERVE_SIM_ADDITIONAL_DYLIBS: '/guard.dylib' });
    mockedUtils.getDeviceAsync.mockResolvedValue({ state: 'Booted' } as never);
    mockedSpawn.mockImplementationOnce((_command, _args, options) => {
      shutdownEntered();
      return new Promise((_resolve, reject) =>
        options!.signal!.addEventListener('abort', () => reject(wrapped), { once: true })
      ) as ReturnType<typeof spawn>;
    });
    const running = resolveIosSessionStartupAsync({
      ...hostOptions,
      bootSimulator: true,
      signal: controller.signal,
    });
    running.catch(() => {});
    await entered;
    controller.abort(stopped);
    await expect(running).rejects.toBe(stopped);
    expect(startLocalEgressGuardRelayAsync).not.toHaveBeenCalled();
  });

  it('preserves a genuine Simulator shutdown failure', async () => {
    const failure = new Error('Could not shut down Simulator');
    jest
      .mocked(resolveLocalEgressServeSimBootEnvironmentAsync)
      .mockResolvedValue({ SERVE_SIM_ADDITIONAL_DYLIBS: '/guard.dylib' });
    mockedUtils.getDeviceAsync.mockResolvedValue({ state: 'Booted' } as never);
    mockedSpawn.mockRejectedValueOnce(failure);
    await expect(
      resolveIosSessionStartupAsync({
        ...hostOptions,
        bootSimulator: true,
        signal: new AbortController().signal,
      })
    ).rejects.toBe(failure);
    expect(startLocalEgressGuardRelayAsync).not.toHaveBeenCalled();
  });

  it('resolves an explicit Simulator without booting or configuring it', async () => {
    const startup = await resolveIosSessionStartupAsync({
      ...hostOptions,
      deviceIdentifier: 'iPhone 17',
    });
    expect(startup.iosStartup?.iosSimulatorUdid).toBe('SELECTED-UDID');
    expect(mockedUtils.resolveUdidAsync).toHaveBeenCalledWith({
      deviceIdentifier: 'iPhone 17',
      env: {},
    });
    expect(mockedUtils.getAvailableDevicesAsync).not.toHaveBeenCalled();
    expect(mockedUtils.bootAsync).not.toHaveBeenCalled();
    expect(mockedUtils.startAsync).not.toHaveBeenCalled();
    expect(mockedUtils.enableAccessibilitySettingsAsync).not.toHaveBeenCalled();
  });

  it('selects the default iPhone without booting', async () => {
    mockedUtils.getAvailableDevicesAsync.mockResolvedValue([
      { name: 'iPad', udid: 'ipad' },
      { name: 'iPhone 17 Pro', udid: 'pro' },
      { name: 'iPhone 17', udid: 'base' },
    ] as never);
    await resolveIosSessionStartupAsync({ ...hostOptions, bootSimulator: true });
    expect(mockedUtils.resolveUdidAsync).toHaveBeenCalledWith({
      deviceIdentifier: 'base',
      env: {},
    });
    expect(mockedUtils.bootAsync).not.toHaveBeenCalled();
    mockedUtils.getAvailableDevicesAsync.mockResolvedValue([]);
    await expect(
      resolveIosSessionStartupAsync({ ...hostOptions, bootSimulator: true })
    ).rejects.toThrow('Could not find an iPhone');
  });
});

describe(parseSessionDeviceIdentifierInput, () => {
  it.each([
    '8272DEB1-42B5-4F78-AB2D-0BC5F320B822',
    '8272deb1-42b5-4f78-ab2d-0bc5f320b822',
    ' 8272DEB1-42B5-4F78-AB2D-0BC5F320B822 ',
  ])('rejects the iOS Simulator UDID %j', udid => {
    expect(() =>
      parseSessionDeviceIdentifierInput(udid, { runtimePlatform: BuildRuntimePlatform.DARWIN })
    ).toThrow('iOS Simulator UDIDs are not supported');
  });

  it.each(['iPhone 17 Pro', 'iPad Pro 13-inch (M5)', undefined])(
    'passes the iOS Simulator name %j through',
    name => {
      expect(
        parseSessionDeviceIdentifierInput(name, { runtimePlatform: BuildRuntimePlatform.DARWIN })
      ).toBe(name);
    }
  );

  it('leaves Android device identifiers alone', () => {
    expect(
      parseSessionDeviceIdentifierInput('8272DEB1-42B5-4F78-AB2D-0BC5F320B822', {
        runtimePlatform: BuildRuntimePlatform.LINUX,
      })
    ).toBe('8272DEB1-42B5-4F78-AB2D-0BC5F320B822');
  });
});
