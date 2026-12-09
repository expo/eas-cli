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
  runtimeSha256: digest,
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
    .mockResolvedValue('width=720\nheight=1600\ndensity=300\nxdpi=420\nydpi=420\n');
  jest.mocked(spawn).mockImplementation(
    (command, args) =>
      Promise.resolve({
        stdout: args.includes('start')
          ? JSON.stringify({ serial })
          : command === '/sdk/platform-tools/adb'
            ? 'RUNNING_UNLOCKED\n'
            : '',
      }) as ReturnType<typeof spawn>
  );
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
