import spawnAsync from '@expo/spawn-async';

import Log from '../../../log';
import { adbAsync, getAdbExecutableAsync } from '../../../run/android/adb';
import { showLocalLogsAsync } from '../logs';
import { LocalSimulatorSession } from '../session';

jest.mock('@expo/spawn-async');
jest.mock('../../../log');
jest.mock('../../../run/android/adb');

const iosSession: LocalSimulatorSession = {
  id: 'local-0000',
  platform: 'ios',
  deviceId: '00000000-0000-0000-0000-000000000001',
  deviceName: 'iPhone 17',
  bootedByStart: false,
  agentDeviceConfigPath: '/tmp/pin.json',
};
const androidSession: LocalSimulatorSession = {
  ...iosSession,
  platform: 'android',
  deviceId: 'emulator-5554',
  deviceName: 'pixel_9',
  appId: 'com.example.app',
};

function spawnResult(stdout: string): any {
  return { stdout, stderr: '', status: 0, signal: null, output: [stdout, ''] };
}

describe(showLocalLogsAsync, () => {
  beforeEach(() => {
    jest.resetAllMocks();
    jest.mocked(getAdbExecutableAsync).mockResolvedValue('adb');
  });

  it('prints the newest iOS lines of user apps', async () => {
    jest.mocked(spawnAsync).mockResolvedValue(spawnResult('one\ntwo\nthree\n'));

    await showLocalLogsAsync(iosSession, { follow: false, scope: 'user-apps', limit: 2 });

    expect(spawnAsync).toHaveBeenCalledWith('xcrun', [
      'simctl',
      'spawn',
      iosSession.deviceId,
      'log',
      'show',
      '--last',
      '10m',
      '--style',
      'compact',
      '--predicate',
      'processImagePath CONTAINS "/Containers/Bundle/Application/"',
    ]);
    expect(jest.mocked(Log.log).mock.calls).toEqual([['two'], ['three']]);
  });

  it('streams all iOS logs with --follow', async () => {
    jest.mocked(spawnAsync).mockResolvedValue(spawnResult(''));

    await showLocalLogsAsync(iosSession, { follow: true, scope: 'all', limit: 100 });

    expect(spawnAsync).toHaveBeenCalledWith(
      'xcrun',
      ['simctl', 'spawn', iosSession.deviceId, 'log', 'stream', '--style', 'compact'],
      { stdio: 'inherit' }
    );
  });

  it('filters Android logs by the PID of the session app', async () => {
    jest
      .mocked(adbAsync)
      .mockResolvedValueOnce(spawnResult('4242\n'))
      .mockResolvedValueOnce(spawnResult('line\n'));

    await showLocalLogsAsync(androidSession, { follow: false, scope: 'user-apps', limit: 50 });

    expect(adbAsync).toHaveBeenNthCalledWith(
      1,
      '-s',
      'emulator-5554',
      'shell',
      'pidof',
      'com.example.app'
    );
    expect(adbAsync).toHaveBeenNthCalledWith(
      2,
      '-s',
      'emulator-5554',
      'logcat',
      '-d',
      '-t',
      '50',
      '--pid=4242'
    );
  });

  it('fails for Android user app logs when the app is not running', async () => {
    jest.mocked(adbAsync).mockRejectedValue(new Error('pidof exited with 1'));

    await expect(
      showLocalLogsAsync(androidSession, { follow: false, scope: 'user-apps', limit: 50 })
    ).rejects.toThrow('com.example.app is not running on pixel_9');
  });

  it('fails for Android user app logs when start installed no app', async () => {
    await expect(
      showLocalLogsAsync(
        { ...androidSession, appId: undefined },
        { follow: false, scope: 'user-apps', limit: 50 }
      )
    ).rejects.toThrow('Pass --scope all');
  });
});
