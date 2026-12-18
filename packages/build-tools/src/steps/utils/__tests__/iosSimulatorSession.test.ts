import { BuildRuntimePlatform } from '@expo/steps';
import spawn from '@expo/turtle-spawn';

import { createMockLogger } from '../../../__tests__/utils/logger';
import { IosSimulatorUtils, type IosSimulatorUuid } from '../../../utils/IosSimulatorUtils';
import {
  parseSessionDeviceIdentifierInput,
  resolveIosSessionStartupAsync,
} from '../iosSimulatorSession';
import { readIosApplicationIdentifierAsync } from '../iosAppArtifact';
import { readLocalEgressHandoffAsync } from '../localEgress';
import {
  resolveLocalEgressServeSimBootEnvironmentAsync,
  startLocalEgressGuardRelayAsync,
} from '../localEgressGuard';

jest.mock('@expo/turtle-spawn', () => ({ __esModule: true, default: jest.fn() }));
jest.mock('../../../utils/IosSimulatorUtils');
jest.mock('../iosAppArtifact', () => ({ readIosApplicationIdentifierAsync: jest.fn() }));
jest.mock('../localEgress', () => ({
  ...jest.requireActual('../localEgress'),
  readLocalEgressHandoffAsync: jest.fn(),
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
  const handoff = { port: 8899, url: 'https://tunnel.example', token: 'test', fingerprint: 'test' };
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
    jest.mocked(readLocalEgressHandoffAsync).mockReset().mockResolvedValue(null);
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

  it('boots with the guard on warm fallback even without boot_simulator or a device input', async () => {
    jest.mocked(readLocalEgressHandoffAsync).mockResolvedValue(handoff);
    mockedUtils.getDeviceAsync.mockResolvedValue({ state: 'Shutdown' } as never);
    mockedSpawn.mockResolvedValueOnce({ stdout: 'resident-egress-v1' } as never);
    const { iosStartup } = await resolveIosSessionStartupAsync({
      ...hostOptions,
      warmStart: 'fallback',
      serveSimPackageVersion: '0.15.2',
    });
    expect(iosStartup).toMatchObject({
      iosSimulatorUdid: 'SELECTED-UDID',
      residentEgressVersion: '0.15.2',
      bootEnv: { SIMCTL_CHILD_HTTP_PROXY: 'http://127.0.0.1:8899' },
    });
  });

  it('skips device setup for an ordinary warm fallback without boot inputs', async () => {
    const { iosStartup } = await resolveIosSessionStartupAsync({
      ...hostOptions,
      warmStart: 'fallback',
    });
    expect(iosStartup).toBeUndefined();
    expect(mockedUtils.getAvailableDevicesAsync).not.toHaveBeenCalled();
  });

  it('skips iOS fallback on an Android session hosted on macOS', async () => {
    const { iosStartup } = await resolveIosSessionStartupAsync({
      ...hostOptions,
      env: { EAS_AIM_SERIAL: 'emulator-5554' },
      warmStart: 'fallback',
    });
    expect(iosStartup).toBeUndefined();
    expect(readLocalEgressHandoffAsync).not.toHaveBeenCalled();
  });

  it('does not run cold preparation for a warm adoption', async () => {
    jest.mocked(readLocalEgressHandoffAsync).mockResolvedValue(handoff);
    const { iosStartup } = await resolveIosSessionStartupAsync({
      ...hostOptions,
      bootSimulator: true,
      warmStart: 'adopt',
    });
    expect(iosStartup?.iosSimulatorUdid).toBe('SELECTED-UDID');
    expect(iosStartup?.bootEnv).toBeUndefined();
    expect(spawn).not.toHaveBeenCalled();
  });

  it.each(['Booted', 'Booting', 'Shutdown'])(
    'uses the exact release selected from latest for cold resident egress on a %s device',
    async state => {
      mockedUtils.getDeviceAsync.mockResolvedValue({ state } as never);
      jest.mocked(readLocalEgressHandoffAsync).mockResolvedValue(handoff);
      mockedSpawn
        .mockResolvedValueOnce({ stdout: '"0.20.0"' } as never)
        .mockResolvedValueOnce({ stdout: 'resident-egress-v1' } as never);
      const { iosStartup } = await resolveIosSessionStartupAsync({
        ...hostOptions,
        bootSimulator: true,
        resolveBootLibrariesAsync: async () => ['/tools/bootstrap.dylib'],
      });
      expect(iosStartup).toMatchObject({
        residentEgressVersion: '0.20.0',
        bootEnv: {
          SIMCTL_CHILD_HTTP_PROXY: 'http://127.0.0.1:8899',
          SERVE_SIM_ADDITIONAL_DYLIBS: '/tools/bootstrap.dylib',
        },
      });
      expect(spawn).toHaveBeenNthCalledWith(
        1,
        'npm',
        expect.arrayContaining(['view', '@expo/serve-sim@latest', 'version']),
        expect.anything()
      );
      expect(spawn).toHaveBeenNthCalledWith(
        2,
        'npx',
        ['--yes', '@expo/serve-sim@0.20.0', '--egress-guard-support'],
        expect.anything()
      );
      expect(hostOptions.logger.info).toHaveBeenCalledWith(
        'Using the resident iOS egress guard from serve-sim@0.20.0.'
      );
      expect(resolveLocalEgressServeSimBootEnvironmentAsync).not.toHaveBeenCalled();
      expect(startLocalEgressGuardRelayAsync).not.toHaveBeenCalled();
      if (state === 'Shutdown') {
        expect(spawn).toHaveBeenCalledTimes(2);
      } else {
        expect(spawn).toHaveBeenNthCalledWith(
          3,
          'xcrun',
          ['simctl', 'shutdown', 'SELECTED-UDID'],
          expect.anything()
        );
      }
    }
  );

  it('keeps legacy injection when the requested release lacks resident support', async () => {
    jest.mocked(readLocalEgressHandoffAsync).mockResolvedValue(handoff);
    mockedSpawn.mockRejectedValueOnce(
      Object.assign(new Error('CLI failed'), {
        stderr: "error: unknown option '--egress-guard-support'",
      })
    );
    jest.mocked(resolveLocalEgressServeSimBootEnvironmentAsync).mockResolvedValue({
      SERVE_SIM_ADDITIONAL_DYLIBS: '/guard.dylib',
    });
    mockedUtils.getDeviceAsync.mockResolvedValue({ state: 'Shutdown' } as never);
    const { iosStartup } = await resolveIosSessionStartupAsync({
      ...hostOptions,
      bootSimulator: true,
      serveSimPackageVersion: '0.14.7',
    });
    expect(spawn).toHaveBeenCalledTimes(1);
    expect(spawn).toHaveBeenCalledWith(
      'npx',
      ['--yes', '@expo/serve-sim@0.14.7', '--egress-guard-support'],
      expect.anything()
    );
    expect(hostOptions.logger.warn).toHaveBeenCalledWith(
      'Using the legacy iOS egress guard for serve-sim@0.14.7. This release does not recognize --egress-guard-support.'
    );
    expect(iosStartup?.residentEgressVersion).toBeUndefined();
    expect(iosStartup?.bootEnv?.SERVE_SIM_ADDITIONAL_DYLIBS).toBe('/guard.dylib');
    expect(startLocalEgressGuardRelayAsync).toHaveBeenCalledTimes(1);
  });

  it.each([
    ['latest', 'npm could not resolve the serve-sim version'],
    ['https://private.invalid/serve-sim.tgz', 'The serve-sim support check failed'],
  ])(
    'explains a failed lookup or probe without logging credentials (%s)',
    async (selector, reason) => {
      jest.mocked(readLocalEgressHandoffAsync).mockResolvedValue(handoff);
      mockedSpawn.mockRejectedValueOnce(new Error('private registry details'));
      jest.mocked(resolveLocalEgressServeSimBootEnvironmentAsync).mockResolvedValue({
        SERVE_SIM_ADDITIONAL_DYLIBS: '/guard.dylib',
      });
      mockedUtils.getDeviceAsync.mockResolvedValue({ state: 'Shutdown' } as never);
      const { iosStartup } = await resolveIosSessionStartupAsync({
        ...hostOptions,
        bootSimulator: true,
        serveSimPackageVersion: selector,
      });
      expect(iosStartup?.residentEgressVersion).toBeUndefined();
      expect(hostOptions.logger.warn).toHaveBeenCalledWith(expect.stringContaining(reason));
      expect(JSON.stringify(jest.mocked(hostOptions.logger.warn).mock.calls)).not.toContain(
        'private'
      );
    }
  );

  it('distinguishes a support timeout from a cancelled job', async () => {
    jest.mocked(readLocalEgressHandoffAsync).mockResolvedValue(handoff);
    jest.mocked(resolveLocalEgressServeSimBootEnvironmentAsync).mockResolvedValue({
      SERVE_SIM_ADDITIONAL_DYLIBS: '/guard.dylib',
    });
    mockedUtils.getDeviceAsync.mockResolvedValue({ state: 'Shutdown' } as never);
    const options = { ...hostOptions, bootSimulator: true, serveSimPackageVersion: '0.15.2' };
    const timeout = jest.spyOn(AbortSignal, 'timeout').mockReturnValueOnce(AbortSignal.abort());
    try {
      mockedSpawn.mockRejectedValueOnce(new Error('aborted'));
      await resolveIosSessionStartupAsync(options);
      expect(hostOptions.logger.warn).toHaveBeenCalledWith(
        expect.stringContaining('timed out after 30 seconds')
      );
    } finally {
      timeout.mockRestore();
    }
    const controller = new AbortController();
    mockedSpawn.mockImplementationOnce(() => {
      controller.abort(new Error('job cancelled'));
      throw new Error('aborted');
    });
    await expect(
      resolveIosSessionStartupAsync({ ...options, signal: controller.signal })
    ).rejects.toThrow('job cancelled');
    expect(resolveLocalEgressServeSimBootEnvironmentAsync).toHaveBeenCalledTimes(1);
  });

  it('inserts the boot libraries after the libraries the boot already inserts', async () => {
    jest
      .mocked(resolveLocalEgressServeSimBootEnvironmentAsync)
      .mockResolvedValue({ SERVE_SIM_ADDITIONAL_DYLIBS: '/guard.dylib', SIMCTL_CHILD_A: '1' });
    mockedUtils.getDeviceAsync.mockResolvedValue({ state: 'Shutdown' } as never);
    const startup = await resolveIosSessionStartupAsync({
      ...hostOptions,
      bootSimulator: true,
      resolveBootLibrariesAsync: async () => ['/argent/bootstrap.dylib'],
    });
    expect(startup.iosStartup?.bootEnv).toEqual({
      SERVE_SIM_ADDITIONAL_DYLIBS: '/guard.dylib:/argent/bootstrap.dylib',
      SIMCTL_CHILD_A: '1',
    });
  });

  it('does not resolve boot libraries when the boot inserts no libraries', async () => {
    const resolveBootLibrariesAsync = jest.fn();
    const startup = await resolveIosSessionStartupAsync({
      ...hostOptions,
      bootSimulator: true,
      resolveBootLibrariesAsync,
    });
    expect(resolveBootLibrariesAsync).not.toHaveBeenCalled();
    expect(startup.iosStartup?.bootEnv).toBeUndefined();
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
