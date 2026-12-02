import spawnAsync from '@expo/spawn-async';
import { spawn } from 'node:child_process';
import { EventEmitter } from 'node:events';
import { PassThrough } from 'node:stream';

import Log from '../../../log';
import { adbAsync, getAdbExecutableAsync } from '../../../run/android/adb';
import { showLocalLogsAsync } from '../logs';
import { LocalSimulatorSession } from '../session';

jest.mock('@expo/spawn-async');
jest.mock('node:child_process');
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

function spawnError(status: number, stderr: string): Error {
  return Object.assign(new Error(stderr || `exited with ${status}`), {
    status,
    stderr,
    stdout: '',
  });
}

/** Makes the mocked spawn print the given stdout, then exit with the code. */
function mockFollowProcess(stdout: string, exitCode: number | null = null): void {
  jest.mocked(spawn).mockImplementation((() => {
    const child = Object.assign(new EventEmitter(), { stdout: new PassThrough() });
    child.stdout.end(stdout);
    child.stdout.on('end', () => setImmediate(() => child.emit('close', exitCode)));
    return child;
  }) as unknown as typeof spawn);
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

  it('strips terminal control characters from the printed lines', async () => {
    jest
      .mocked(spawnAsync)
      .mockResolvedValue(spawnResult('\u001b[2Jcleared\nbell\u0007 rang\nplain\n'));

    await showLocalLogsAsync(iosSession, { follow: false, scope: 'all', limit: 100 });

    expect(jest.mocked(Log.log).mock.calls).toEqual([['cleared'], ['bell rang'], ['plain']]);
  });

  it('streams all iOS logs with --follow and strips control characters', async () => {
    mockFollowProcess('\u001b[31mred\nnext\n');

    await showLocalLogsAsync(iosSession, { follow: true, scope: 'all', limit: 100 });

    expect(spawn).toHaveBeenCalledWith(
      'xcrun',
      ['simctl', 'spawn', iosSession.deviceId, 'log', 'stream', '--style', 'compact'],
      { stdio: ['ignore', 'pipe', 'inherit'] }
    );
    expect(jest.mocked(Log.log).mock.calls).toEqual([['red'], ['next']]);
  });

  it('fails when the followed log command exits with an error', async () => {
    mockFollowProcess('', 1);

    await expect(
      showLocalLogsAsync(iosSession, { follow: true, scope: 'all', limit: 100 })
    ).rejects.toThrow('exited with code 1');
  });

  it('follows Android logs of the session app from the newest line', async () => {
    jest.mocked(adbAsync).mockResolvedValueOnce(spawnResult('4242\n'));
    mockFollowProcess('line\n');

    await showLocalLogsAsync(androidSession, { follow: true, scope: 'user-apps', limit: 50 });

    expect(spawn).toHaveBeenCalledWith(
      'adb',
      ['-s', 'emulator-5554', 'logcat', '-T', '1', '--pid=4242'],
      { stdio: ['ignore', 'pipe', 'inherit'] }
    );
    expect(jest.mocked(Log.log).mock.calls).toEqual([['line']]);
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
    jest.mocked(adbAsync).mockRejectedValue(spawnError(1, ''));

    await expect(
      showLocalLogsAsync(androidSession, { follow: false, scope: 'user-apps', limit: 50 })
    ).rejects.toThrow('com.example.app is not running on pixel_9');
  });

  it('reports an adb failure instead of a stopped app', async () => {
    jest.mocked(adbAsync).mockRejectedValue(spawnError(1, "adb: device 'emulator-5554' not found"));

    await expect(
      showLocalLogsAsync(androidSession, { follow: false, scope: 'user-apps', limit: 50 })
    ).rejects.toThrow(
      "Could not read the process ID of com.example.app on pixel_9: adb: device 'emulator-5554' not found"
    );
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
