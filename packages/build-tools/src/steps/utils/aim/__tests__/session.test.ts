import { BuildRuntimePlatform } from '@expo/steps';
import spawn from '@expo/turtle-spawn';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';

import {
  testAimArtifacts,
  testGuardedAimArtifacts,
} from '../../../../__tests__/utils/aimArtifacts';
import { createGlobalContextMock } from '../../../../__tests__/utils/context';
import { createMockLogger } from '../../../../__tests__/utils/logger';
import { AndroidEmulatorLogRing } from '../../../../utils/androidEmulatorLogCapture';
import { getDeviceSessionPlatform } from '../../../../utils/deviceSessionPlatform';
import { downloadAimReleaseAsync } from '../artifacts';
import { configureAimEgressAsync, prepareAimEgressGuardAsync } from '../localEgress';
import { prepareAndroidToolsDarwin, resolveAndroidSdkDarwinAsync } from '../sdk';
import { reserveAimAsync, startAimAsync, stopAimAsync } from '../session';

jest.mock('@expo/turtle-spawn');
jest.mock('../artifacts');
jest.mock('../localEgress');
jest.mock('../sdk');
jest.mock('../../remoteDeviceRunSession', () => ({ findAvailablePortAsync: async () => 5641 }));

const serial = '127.0.0.1:5641';
const logger = createMockLogger();
const options = {
  artifacts: testAimArtifacts,
  env: { ANDROID_HOME: '/sdk', PATH: '/usr/bin:/bin' },
  signal: new AbortController().signal,
  logger,
  logCapture: new AndroidEmulatorLogRing({ sources: [] }),
};

beforeEach(() => {
  jest.clearAllMocks();
  // Use real private directories on both macOS and Linux.
  jest.mocked(resolveAndroidSdkDarwinAsync).mockResolvedValue({ root: '/sdk', installed: true });
  jest.mocked(downloadAimReleaseAsync).mockImplementation(async work => {
    const runtimeArchive = path.join(work, 'runtime.tar.gz');
    const image = path.join(work, 'guest.dmg');
    await fs.writeFile(runtimeArchive, 'runtime');
    await fs.writeFile(image, 'image');
    return { runtimeArchive, image };
  });
  const mkdtemp = fs.mkdtemp;
  jest.spyOn(fs, 'mkdtemp').mockImplementation(() => mkdtemp(path.join(os.tmpdir(), 'aim-test-')));
  const stat = fs.stat;
  jest.spyOn(fs, 'stat').mockImplementation(async file => {
    const value = await stat(file);
    if (path.basename(String(file)) === 'image') {
      value.dev += 1;
    }
    return value;
  });
  jest.mocked(spawn).mockImplementation((_command, args) => {
    let stdout = '';
    if (args.at(-1)?.includes('get-started-user-state')) {
      stdout = 'aim\n5641\n1\nRUNNING_UNLOCKED\n';
    }
    return Promise.resolve({ stdout }) as ReturnType<typeof spawn>;
  });
});
afterEach(() => jest.restoreAllMocks());

it('verifies the guarded runtime before boot and the proxy before publishing the AIM target', async () => {
  const global = createGlobalContextMock({ runtimePlatform: BuildRuntimePlatform.DARWIN });
  jest.mocked(configureAimEgressAsync).mockImplementationOnce(async () => {
    expect(global.env.EAS_AIM_SERIAL).toBeUndefined();
  });
  try {
    await startAimAsync(global, {
      ...options,
      localEgress: true,
      artifacts: testGuardedAimArtifacts,
    });
    const calls = jest.mocked(spawn);
    const boot = calls.mock.calls.findIndex(([command]) => command === '/bin/sh');
    expect(boot).toBeGreaterThan(-1);
    expect(jest.mocked(prepareAimEgressGuardAsync).mock.invocationCallOrder[0]).toBeLessThan(
      calls.mock.invocationCallOrder[boot]
    );
    expect(configureAimEgressAsync).toHaveBeenCalledTimes(1);
    expect(global.env.EAS_AIM_SERIAL).toBe(serial);
  } finally {
    await stopAimAsync(global);
  }
});

it('rejects a local egress runtime with no checksum before downloading or booting', async () => {
  const global = createGlobalContextMock({ runtimePlatform: BuildRuntimePlatform.DARWIN });
  await expect(startAimAsync(global, { ...options, localEgress: true })).rejects.toMatchObject({
    errorCode: 'SERVER_ERROR',
    message: expect.stringContaining('SHA-256'),
  });
  expect(downloadAimReleaseAsync).not.toHaveBeenCalled();
  expect(spawn).not.toHaveBeenCalled();
});

it('reserves the daemon environment before downloads and publishes only the verified target', async () => {
  const global = createGlobalContextMock({ runtimePlatform: BuildRuntimePlatform.DARWIN });
  const reservation = await reserveAimAsync(global, { ...options.env, PRIVATE_VALUE: 'secret' });
  try {
    expect(reservation.env).toEqual({
      ANDROID_HOME: '/sdk',
      ANDROID_SDK_ROOT: '/sdk',
      PATH: '/sdk/platform-tools:/sdk/cmdline-tools/latest/bin:/usr/bin:/bin',
      ANDROID_SERIAL: serial,
      EAS_AIM_SERIAL: serial,
      EAS_AIM_VIDEO_SOCKET: path.join(reservation.work, 'data.aimctl/display.h264'),
    });
    expect(global.env.EAS_AIM_SERIAL).toBeUndefined();
    expect(downloadAimReleaseAsync).not.toHaveBeenCalled();
    expect(prepareAndroidToolsDarwin).not.toHaveBeenCalled();
    await startAimAsync(global, { ...options, reservation });
    expect(spawn).toHaveBeenCalledWith(
      '/bin/sh',
      expect.arrayContaining([
        path.join(reservation.work, 'kit/bin/aimctl'),
        'start',
        '--keep-awake',
      ]),
      expect.anything()
    );
    expect(global.env).toMatchObject(reservation.env);
    expect(global.env.PRIVATE_VALUE).toBeUndefined();
  } finally {
    await stopAimAsync(global);
  }
});

it('boots the pinned guest with the Pixel 9 display and stops only the data and mount it acquired', async () => {
  const global = createGlobalContextMock({ runtimePlatform: BuildRuntimePlatform.DARWIN });
  await startAimAsync(global, options);
  expect(global.env.ANDROID_SERIAL).toBe(serial);
  expect(getDeviceSessionPlatform(global.runtimePlatform, global.env)).toBe('android');
  const [unpack, mount, start, connect] = jest.mocked(spawn).mock.calls;
  const volume = mount[1][mount[1].indexOf('-mountpoint') + 1];
  const work = path.dirname(volume);
  const kit = path.join(work, 'kit');
  const bin = path.join(kit, 'bin');
  const controller = path.join(bin, 'aimctl');
  const ownedArgs = ['--data', path.join(work, 'data')];
  const adb = '/sdk/platform-tools/adb';
  try {
    expect(global.env.EAS_AIM_VIDEO_SOCKET).toBe(path.join(work, 'data.aimctl/display.h264'));
    expect(global.env.ANDROID_HOME).toBe('/sdk');
    expect(unpack.slice(0, 2)).toEqual([
      '/usr/bin/tar',
      ['-xzf', path.join(work, 'runtime.tar.gz'), '-C', kit],
    ]);
    const image = path.join(work, 'guest.dmg');
    expect(downloadAimReleaseAsync).toHaveBeenCalledWith(work, testAimArtifacts, logger);
    await expect(fs.stat(path.join(work, 'runtime.tar.gz'))).rejects.toMatchObject({
      code: 'ENOENT',
    });
    expect(await fs.readFile(image, 'utf8')).toBe('image');
    expect(mount[1]).toEqual([
      'attach',
      '-readonly',
      '-nobrowse',
      '-owners',
      'off',
      '-mountpoint',
      volume,
      image,
    ]);
    expect(start[0]).toBe('/bin/sh');
    expect(start[1]).toEqual([
      '-c',
      'umask 022 && exec "$@"',
      'aim-launch',
      controller,
      ...ownedArgs,
      'start',
      '--image',
      path.join(volume, 'derived'),
      '--host-runtime',
      bin,
      '--userdata',
      volume,
      '--adb-port',
      '5641',
      '--headless',
      '--keep-awake',
      '--refresh-rate',
      '120',
    ]);
    expect(start[2]?.timeout).toBe(90_000);
    expect(start[2]?.env?.AIM_VIDEO_STREAM).toBe('1');
    const profile = start[2]?.env?.AIM_PHONE_DISPLAY_PROFILE;
    expect(await fs.readFile(profile!, 'utf8')).toBe(
      'width=1080\nheight=2424\ndensity=420\nxdpi=428\nydpi=424\n'
    );
    expect(connect.slice(0, 2)).toEqual([adb, ['connect', serial]]);
    expect(spawn).toHaveBeenLastCalledWith(
      adb,
      ['-s', serial, 'shell', expect.stringContaining('am get-started-user-state 0')],
      expect.anything()
    );
  } finally {
    jest.mocked(spawn).mockClear();
    await Promise.all([stopAimAsync(global), stopAimAsync(global)]);
  }
  expect(jest.mocked(spawn).mock.calls.map(([command, args]) => [command, args])).toEqual([
    [controller, [...ownedArgs, 'stop']],
    [adb, ['disconnect', serial]],
    ['/usr/bin/hdiutil', ['detach', volume]],
  ]);
  expect(jest.mocked(spawn).mock.calls.at(-3)?.[2]?.timeout).toBe(210_000);
  expect(jest.mocked(spawn).mock.calls.at(-1)?.[2]?.timeout).toBe(80_000);
  await expect(fs.stat(work)).rejects.toMatchObject({ code: 'ENOENT' });
});

it('honors a stop while the workspace is being created and releases the job for reuse', async () => {
  const global = createGlobalContextMock();
  const startup = startAimAsync(global, options);
  const stopped = stopAimAsync(global);
  await expect(startup).rejects.toMatchObject({ name: 'AbortError' });
  await stopped;
  expect(downloadAimReleaseAsync).not.toHaveBeenCalled();

  await startAimAsync(global, options);
  await stopAimAsync(global);
  expect(downloadAimReleaseAsync).toHaveBeenCalledTimes(1);
});

it('cleans up the completed file when the other download fails', async () => {
  const global = createGlobalContextMock();
  const download = jest.mocked(downloadAimReleaseAsync).mockImplementationOnce(async work => {
    await fs.writeFile(path.join(work, 'runtime.tar.gz'), 'runtime');
    throw new Error('missing image');
  });
  await expect(startAimAsync(global, options)).rejects.toThrow('missing image');
  expect(spawn).not.toHaveBeenCalled();
  await stopAimAsync(global);
  await expect(fs.stat(download.mock.calls[0][0])).rejects.toMatchObject({ code: 'ENOENT' });
});

it('stops startup on timeout and waits for outstanding writes before cleanup', async () => {
  jest.useFakeTimers({ doNotFake: ['nextTick', 'setImmediate'] });
  const global = createGlobalContextMock();
  try {
    const downloading = new Promise<string>(started => {
      jest.mocked(downloadAimReleaseAsync).mockImplementationOnce(async work => {
        started(work);
        await new Promise<void>(resolve => setTimeout(resolve, 121_000));
        const image = path.join(work, 'guest.dmg');
        await fs.writeFile(image, 'image');
        return { image, runtimeArchive: path.join(work, 'runtime.tar.gz') };
      });
    });
    const result = expect(startAimAsync(global, options)).rejects.toThrow(
      'AIM release downloads timed out after 120000ms'
    );
    const work = await downloading;
    await jest.advanceTimersByTimeAsync(2 * 60_000);
    await result;
    expect(spawn).not.toHaveBeenCalled();
    const cleanup = stopAimAsync(global);
    await jest.advanceTimersByTimeAsync(500);
    expect((await fs.stat(work)).isDirectory()).toBe(true);
    await jest.advanceTimersByTimeAsync(500);
    await cleanup;
    expect(prepareAndroidToolsDarwin).not.toHaveBeenCalled();
    await expect(fs.stat(work)).rejects.toMatchObject({ code: 'ENOENT' });
  } finally {
    jest.useRealTimers();
  }
});

it('starts the Android readiness timer only after setup and controller launch', async () => {
  jest.useFakeTimers({ doNotFake: ['nextTick', 'setImmediate'] });
  const global = createGlobalContextMock();
  try {
    const booting = new Promise<void>(started => {
      jest.mocked(prepareAndroidToolsDarwin).mockImplementationOnce(async () => {
        started();
        await new Promise<void>(resolve => setTimeout(resolve, 120_000));
      });
    });
    const result = startAimAsync(global, options);
    await booting;
    await jest.advanceTimersByTimeAsync(120_000);
    await result;
    expect(global.env.ANDROID_SERIAL).toBe(serial);
  } finally {
    await stopAimAsync(global);
    jest.useRealTimers();
  }
});

it('cancels boot after the mount, controller and unlock budget expires', async () => {
  jest.useFakeTimers({ doNotFake: ['nextTick', 'setImmediate'] });
  const global = createGlobalContextMock();
  try {
    const booting = new Promise<AbortSignal>(started => {
      jest
        .mocked(prepareAndroidToolsDarwin)
        .mockImplementationOnce(async (_work, _env, _logger, signal) => {
          started(signal);
          await new Promise<void>(resolve => signal.addEventListener('abort', () => resolve()));
          signal.throwIfAborted();
        });
    });
    const result = expect(startAimAsync(global, options)).rejects.toThrow(
      'AIM startup timed out after 180000ms'
    );
    const signal = await booting;
    await jest.advanceTimersByTimeAsync(3 * 60_000 - 1);
    expect(signal.aborted).toBe(false);
    await jest.advanceTimersByTimeAsync(1);
    await result;
    expect(signal.aborted).toBe(true);
  } finally {
    await stopAimAsync(global);
    jest.useRealTimers();
  }
});

it('times out a locked guest after 90 seconds without publishing the serial', async () => {
  jest.useFakeTimers({ doNotFake: ['nextTick', 'setImmediate'] });
  const global = createGlobalContextMock();
  const native = jest.mocked(spawn);
  const original = native.getMockImplementation()!;
  try {
    const probing = new Promise<AbortSignal>(started => {
      native.mockImplementation((command, args, opts) => {
        if (args.at(-1)?.includes('get-started-user-state')) {
          started(opts!.signal!);
          return Promise.resolve({ stdout: 'aim\n5641\n1\nRUNNING_LOCKED\n' }) as ReturnType<
            typeof spawn
          >;
        }
        return original(command, args, opts);
      });
    });
    const result = expect(startAimAsync(global, options)).rejects.toThrow(
      'AIM readiness timed out after 90000ms'
    );
    const signal = await probing;
    await jest.advanceTimersByTimeAsync(89_999);
    expect(signal.aborted).toBe(false);
    await jest.advanceTimersByTimeAsync(1);
    expect(signal.aborted).toBe(true);
    await result;
    expect(global.env.EAS_AIM_SERIAL).toBeUndefined();
  } finally {
    await stopAimAsync(global);
    jest.useRealTimers();
  }
  expect(native.mock.calls.at(-1)?.[1][0]).toBe('detach');
});

it('retains the owned mount for cleanup after a partial boot or a failed stop', async () => {
  const global = createGlobalContextMock();
  const native = jest.mocked(spawn);
  native
    .mockResolvedValueOnce({ stdout: '' } as never)
    .mockResolvedValueOnce({ stdout: '' } as never)
    .mockRejectedValueOnce(new Error('boot failed'));
  await expect(startAimAsync(global, options)).rejects.toThrow('boot failed');
  expect(global.env.ANDROID_SERIAL).toBeUndefined();
  native.mockRejectedValueOnce(new Error('still running'));
  await expect(stopAimAsync(global)).rejects.toThrow('still running');
  expect(native.mock.calls.some(([, args]) => args.includes('detach'))).toBe(false);
  await stopAimAsync(global);
  expect(native.mock.calls.at(-1)?.[1][0]).toBe('detach');
});

it.each([
  ['another controller', 'aim\n5642\n1\nRUNNING_UNLOCKED'],
  ['a different device', 'ranchu\n5641\n1\nRUNNING_UNLOCKED'],
])('withholds the serial and cleans up for %s', async (_label, status) => {
  const global = createGlobalContextMock({ runtimePlatform: BuildRuntimePlatform.DARWIN });
  const native = jest.mocked(spawn);
  native.mockResolvedValue({ stdout: status } as never);
  try {
    await expect(startAimAsync(global, options)).rejects.toThrow('Unexpected Android guest');
    expect(global.env.ANDROID_SERIAL).toBeUndefined();
  } finally {
    await stopAimAsync(global);
  }
  expect(native.mock.calls.at(-1)?.[1][0]).toBe('detach');
});

it('waits for the transport, completed boot and unlocked user before publishing the serial', async () => {
  const global = createGlobalContextMock({ runtimePlatform: BuildRuntimePlatform.DARWIN });
  const probe = jest
    .fn()
    .mockRejectedValueOnce(new Error('device offline'))
    .mockResolvedValueOnce({ stdout: 'aim\n5641\n0\nRUNNING_UNLOCKED' })
    .mockResolvedValueOnce({ stdout: 'aim\n5641\n1\nRUNNING_LOCKED' })
    .mockResolvedValueOnce({ stdout: 'aim\n5641\n1\nRUNNING_UNLOCKED' });
  const native = jest.mocked(spawn);
  const original = native.getMockImplementation()!;
  native.mockImplementation((command, args, opts) => {
    if (args.at(-1)?.includes('get-started-user-state')) {
      expect(global.env.ANDROID_SERIAL).toBeUndefined();
      return probe();
    }
    return original(command, args, opts);
  });
  try {
    await startAimAsync(global, options);
    expect(probe).toHaveBeenCalledTimes(4);
    expect(global.env.ANDROID_SERIAL).toBe(serial);
  } finally {
    await stopAimAsync(global);
  }
});

it('fails promptly when adb cannot run and cleans up the controller', async () => {
  const global = createGlobalContextMock();
  const native = jest.mocked(spawn);
  const original = native.getMockImplementation()!;
  native.mockImplementation((command, args, opts) => {
    if (args[0] === 'connect') {
      throw Object.assign(new Error('adb is missing'), { code: 'ENOENT' });
    }
    return original(command, args, opts);
  });
  try {
    await expect(startAimAsync(global, options)).rejects.toThrow('adb is missing');
    expect(global.env.ANDROID_SERIAL).toBeUndefined();
  } finally {
    await stopAimAsync(global);
  }
  expect(native.mock.calls.at(-1)?.[1][0]).toBe('detach');
});
