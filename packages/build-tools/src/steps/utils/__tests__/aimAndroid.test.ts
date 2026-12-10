import { BuildRuntimePlatform } from '@expo/steps';
import spawn from '@expo/turtle-spawn';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';

import { createGlobalContextMock } from '../../../__tests__/utils/context';
import { createMockLogger } from '../../../__tests__/utils/logger';
import { AndroidEmulatorLogRing } from '../../../utils/androidEmulatorLogCapture';
import { getDeviceSessionPlatform } from '../../../utils/deviceSessionPlatform';
import { startAimAndroidAsync, stopAimAndroidAsync } from '../aimAndroid';
import { readAimDisplayProfileAsync } from '../aimAndroidProfile';

jest.mock('@expo/turtle-spawn');
jest.mock('../aimAndroidProfile');
jest.mock('../remoteDeviceRunSession', () => ({ findAvailablePortAsync: async () => 5641 }));

const serial = '127.0.0.1:5641';
const digest = 'a'.repeat(64);
const logger = createMockLogger();
const options = {
  release: { runtimeSha256: digest },
  deviceIdentifier: 'medium_phone',
  display: { width: 720, height: 1600, density: 300 },
  env: { ANDROID_HOME: '/sdk', PATH: '/usr/bin:/bin' },
  signal: new AbortController().signal,
  logger,
  logCapture: new AndroidEmulatorLogRing({ sources: [] }),
};

beforeEach(() => {
  jest.clearAllMocks();
  jest.spyOn(fs, 'access').mockResolvedValue(undefined);
  // Real private directories, including on a Linux test runner. Only the native commands
  // and observation of the Darwin mount are simulated.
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
  jest
    .mocked(readAimDisplayProfileAsync)
    .mockResolvedValue({ width: 720, height: 1600, density: 300, xdpi: 420, ydpi: 420 });
  jest.mocked(spawn).mockImplementation((_command, args) => {
    let stdout = '';
    if (args.includes('start')) {
      stdout = JSON.stringify(
        args.includes('--runtime')
          ? {
              serial,
              boot_completed: true,
              user_state: 'RUNNING_UNLOCKED',
              display: ['Physical size: 720x1600', 'Physical density: 300'],
            }
          : { serial }
      );
    }
    if (args.includes('get-started-user-state')) {
      stdout = 'RUNNING_UNLOCKED\n';
    }
    return Promise.resolve({ stdout }) as ReturnType<typeof spawn>;
  });
});
afterEach(() => jest.restoreAllMocks());

it('boots the pinned guest with its profile and stops only the data and mount it acquired', async () => {
  const global = createGlobalContextMock({ runtimePlatform: BuildRuntimePlatform.DARWIN });
  await startAimAndroidAsync(global, options);
  expect(global.env.ANDROID_SERIAL).toBe(serial);
  expect(getDeviceSessionPlatform(global.runtimePlatform, global.env)).toBe('android');
  expect(jest.mocked(readAimDisplayProfileAsync)).toHaveBeenCalledWith(
    'medium_phone',
    options.env,
    options.display
  );
  const [mount, start, unlock] = jest.mocked(spawn).mock.calls;
  const volume = mount[1][mount[1].indexOf('-mountpoint') + 1];
  const work = path.dirname(volume);
  const ownedArgs = [
    '--data',
    path.join(work, 'data'),
    '--port',
    '5641',
    '--adb',
    '/sdk/platform-tools/adb',
  ];
  try {
    expect(mount[1]).toEqual([
      'attach',
      '-readonly',
      '-nobrowse',
      '-owners',
      'off',
      '-mountpoint',
      volume,
      `/opt/expo/aim/${digest}/google-apis36.dmg`,
    ]);
    expect(start[0]).toBe('/bin/sh');
    expect(start[1]).toEqual([
      '-c',
      'umask 022 && exec "$@"',
      'aim-launch',
      'python3',
      `/opt/expo/aim/${digest}/kit/launch-google.py`,
      'start',
      ...ownedArgs,
      '--image-volume',
      volume,
      '--headless',
      '--refresh-rate',
      '120',
      '--timeout',
      '480',
    ]);
    expect(start[2]?.timeout).toBe(10 * 60_000);
    const profile = start[2]?.env?.AIM_PHONE_DISPLAY_PROFILE;
    expect(await fs.readFile(profile!, 'utf8')).toContain('height=1600\ndensity=300');
    expect(unlock[1]).toEqual(['-s', serial, 'shell', 'am', 'get-started-user-state', '0']);
  } finally {
    await Promise.all([stopAimAndroidAsync(global), stopAimAndroidAsync(global)]);
  }
  expect(
    jest
      .mocked(spawn)
      .mock.calls.slice(3)
      .map(([command, args]) => [command, args])
  ).toEqual([
    ['python3', [`/opt/expo/aim/${digest}/kit/launch-google.py`, 'stop', ...ownedArgs]],
    ['/usr/bin/hdiutil', ['detach', volume]],
  ]);
  await expect(fs.stat(work)).rejects.toMatchObject({ code: 'ENOENT' });
});

it('retains the owned mount for cleanup after a partial boot or a failed stop', async () => {
  const global = createGlobalContextMock();
  const native = jest.mocked(spawn);
  native
    .mockResolvedValueOnce({ stdout: '' } as never)
    .mockRejectedValueOnce(new Error('boot failed'));
  await expect(startAimAndroidAsync(global, options)).rejects.toThrow('boot failed');
  expect(global.env.ANDROID_SERIAL).toBeUndefined();
  native.mockRejectedValueOnce(new Error('still running'));
  await expect(stopAimAndroidAsync(global)).rejects.toThrow('still running');
  expect(native.mock.calls.some(([, args]) => args.includes('detach'))).toBe(false);
  await stopAimAndroidAsync(global);
  expect(native.mock.calls.at(-1)?.[1][0]).toBe('detach');
});

it('boots the sealed AOSP image with its own launcher and stops it before detach', async () => {
  const global = createGlobalContextMock({ runtimePlatform: BuildRuntimePlatform.DARWIN });
  const release = { runtimeArchive: '/cache/host-runtime', image: '/cache/sealed-image' };
  await startAimAndroidAsync(global, { ...options, release });
  const [unpack, attach, start] = jest.mocked(spawn).mock.calls;
  const mount = attach[1][attach[1].indexOf('-mountpoint') + 1];
  const kit = path.join(path.dirname(mount), 'kit');
  const launcher = path.join(mount, 'session/launch-aosp.py');
  expect(unpack.slice(0, 2)).toEqual(['/usr/bin/tar', ['-xzf', release.runtimeArchive, '-C', kit]]);
  expect(attach[1]).toEqual([
    'attach',
    '-readonly',
    '-nobrowse',
    '-owners',
    'off',
    '-mountpoint',
    mount,
    release.image,
  ]);
  expect(start[1]).toEqual([
    '-c',
    'umask 022 && exec "$@"',
    'aim-launch',
    'python3',
    launcher,
    'start',
    '--runtime',
    kit,
    '--data',
    path.join(path.dirname(mount), 'data'),
    '--port',
    '5641',
    '--adb',
    '/sdk/platform-tools/adb',
    '--headless',
    '--refresh-rate',
    '120',
    '--timeout',
    '480',
  ]);
  await stopAimAndroidAsync(global);
  expect(jest.mocked(spawn).mock.calls.at(-2)?.[1]).toEqual([
    launcher,
    'stop',
    '--runtime',
    kit,
    '--data',
    path.join(path.dirname(mount), 'data'),
    '--port',
    '5641',
    '--adb',
    '/sdk/platform-tools/adb',
  ]);
  expect(jest.mocked(spawn).mock.calls.at(-1)?.[1]).toEqual(['detach', mount]);
  expect(jest.mocked(spawn).mock.calls.at(-2)?.[2]?.timeout).toBe(210_000);
  expect(jest.mocked(spawn).mock.calls.at(-1)?.[2]?.timeout).toBe(80_000);
});

it('withholds the serial and cleans up if the AOSP guest reports a bucketed DPI', async () => {
  const global = createGlobalContextMock({ runtimePlatform: BuildRuntimePlatform.DARWIN });
  const release = { runtimeArchive: '/cache/host-runtime', image: '/cache/sealed-image' };
  const native = jest.mocked(spawn);
  native
    .mockResolvedValueOnce({ stdout: '' } as never)
    .mockResolvedValueOnce({ stdout: '' } as never)
    .mockResolvedValueOnce({
      stdout: JSON.stringify({
        serial,
        boot_completed: true,
        user_state: 'RUNNING_UNLOCKED',
        display: ['Physical size: 720x1600', 'Physical density: 320'],
      }),
    } as never);
  try {
    await expect(startAimAndroidAsync(global, { ...options, release })).rejects.toThrow(
      'Physical density: 300'
    );
    expect(global.env.ANDROID_SERIAL).toBeUndefined();
  } finally {
    await stopAimAndroidAsync(global);
  }
  expect(native.mock.calls.at(-1)?.[1][0]).toBe('detach');
});
