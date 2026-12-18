import * as fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';

import { installAndLaunchLocalAppAsync, resolveLocalAppPathAsync } from '../app';
import {
  isLocalDeviceRunningAsync,
  prepareLocalDeviceAsync,
  shutDownLocalDeviceAsync,
} from '../device';
import { getAgentDeviceConfigPath, readLocalSimulatorSessionAsync } from '../session';
import {
  assertLocalStartFlags,
  getLocalAppSource,
  startLocalSimulatorSessionAsync,
} from '../start';
import { stopLocalSimulatorSessionAsync } from '../stop';

jest.mock('../app');
jest.mock('../device');
jest.mock('../../../log');

describe(assertLocalStartFlags, () => {
  it('accepts the defaults of the start command', () => {
    expect(() => {
      assertLocalStartFlags({ type: 'agent-device', 'out-config-type': 'dotenv' }, false);
    }).not.toThrow();
  });

  it('names every flag that applies only to remote sessions', () => {
    expect(() => {
      assertLocalStartFlags({ egress: 'local', 'public-link': true }, true);
    }).toThrow('--import, --egress, --public-link apply only to remote sessions');
  });

  it('refuses another session type and shell exports', () => {
    expect(() => {
      assertLocalStartFlags({ type: 'appium' }, false);
    }).toThrow('supports only --type agent-device');
    expect(() => {
      assertLocalStartFlags({ 'out-config-type': 'env' }, false);
    }).toThrow('Remove --out-config-type env');
  });
});

describe(getLocalAppSource, () => {
  it('maps each app source flag', () => {
    expect(getLocalAppSource({ buildId: 'build-1' })).toEqual({
      kind: 'build-id',
      buildId: 'build-1',
    });
    expect(getLocalAppSource({ buildFingerprint: 'abc' })).toEqual({
      kind: 'build-fingerprint',
      fingerprint: 'abc',
    });
    expect(getLocalAppSource({ applicationArchiveUrl: 'https://example.com/app.apk' })).toEqual({
      kind: 'archive-url',
      url: 'https://example.com/app.apk',
    });
    expect(getLocalAppSource({ expoGoSdkVersion: '54.0.0' })).toEqual({
      kind: 'expo-go',
      sdkVersion: '54.0.0',
    });
    expect(getLocalAppSource({})).toBeUndefined();
  });
});

describe('local session lifecycle', () => {
  let projectDir: string;
  const getEasBuildContextAsync = jest.fn();

  beforeEach(async () => {
    jest.resetAllMocks();
    projectDir = await fs.mkdtemp(path.join(os.tmpdir(), 'eas-simulator-local-'));
  });

  afterEach(async () => {
    await fs.rm(projectDir, { recursive: true, force: true });
  });

  function start(
    appSource?: Parameters<typeof getLocalAppSource>[0]
  ): ReturnType<typeof startLocalSimulatorSessionAsync> {
    return startLocalSimulatorSessionAsync({
      projectDir,
      platform: 'android',
      appSource: appSource ? getLocalAppSource(appSource) : undefined,
      launchArgs: ['--ez', 'flag', 'true'],
      nonInteractive: true,
      getEasBuildContextAsync,
    });
  }

  it('installs the app and writes the session', async () => {
    jest
      .mocked(prepareLocalDeviceAsync)
      .mockResolvedValue({ id: 'emulator-5554', name: 'pixel_9', bootedByStart: true });
    jest.mocked(resolveLocalAppPathAsync).mockResolvedValue('/tmp/app.apk');
    jest.mocked(installAndLaunchLocalAppAsync).mockResolvedValue('com.example.app');

    const session = await start({ applicationArchiveUrl: 'https://example.com/app.apk' });

    expect(installAndLaunchLocalAppAsync).toHaveBeenCalledWith(
      'android',
      'emulator-5554',
      '/tmp/app.apk',
      { launchArgs: ['--ez', 'flag', 'true'], openUrl: undefined }
    );
    expect(session).toMatchObject({ appId: 'com.example.app', bootedByStart: true });
    await expect(readLocalSimulatorSessionAsync(projectDir)).resolves.toEqual(session);
  });

  it('shuts down a device that it booted when the install fails', async () => {
    jest
      .mocked(prepareLocalDeviceAsync)
      .mockResolvedValue({ id: 'emulator-5554', name: 'pixel_9', bootedByStart: true });
    jest.mocked(resolveLocalAppPathAsync).mockRejectedValue(new Error('download failed'));
    jest.mocked(shutDownLocalDeviceAsync).mockResolvedValue();

    await expect(start({ applicationArchiveUrl: 'https://example.com/app.apk' })).rejects.toThrow(
      'download failed'
    );
    expect(shutDownLocalDeviceAsync).toHaveBeenCalledWith('android', 'emulator-5554');
    await expect(readLocalSimulatorSessionAsync(projectDir)).resolves.toBeNull();
  });

  it('leaves a device that was already running when the install fails', async () => {
    jest
      .mocked(prepareLocalDeviceAsync)
      .mockResolvedValue({ id: 'emulator-5554', name: 'pixel_9', bootedByStart: false });
    jest.mocked(resolveLocalAppPathAsync).mockRejectedValue(new Error('download failed'));

    await expect(start({ applicationArchiveUrl: 'https://example.com/app.apk' })).rejects.toThrow(
      'download failed'
    );
    expect(shutDownLocalDeviceAsync).not.toHaveBeenCalled();
  });

  it('shuts down a device that it booted when the user interrupts the install', async () => {
    jest
      .mocked(prepareLocalDeviceAsync)
      .mockResolvedValue({ id: 'emulator-5554', name: 'pixel_9', bootedByStart: true });
    let failDownload: (err: Error) => void = () => {};
    jest.mocked(resolveLocalAppPathAsync).mockReturnValue(
      new Promise((_resolve, reject) => {
        failDownload = reject;
      })
    );
    jest.mocked(shutDownLocalDeviceAsync).mockResolvedValue();
    const exit = jest.spyOn(process, 'exit').mockImplementation((() => {}) as never);
    const listeners = process.listenerCount('SIGINT');

    try {
      const started = start({ applicationArchiveUrl: 'https://example.com/app.apk' });
      await new Promise(resolve => setImmediate(resolve));
      expect(process.listenerCount('SIGINT')).toBe(listeners + 1);
      process.emit('SIGINT');
      failDownload(new Error('download interrupted'));

      await expect(started).rejects.toThrow('download interrupted');
      await new Promise(resolve => setImmediate(resolve));
      expect(shutDownLocalDeviceAsync).toHaveBeenCalledTimes(1);
      expect(shutDownLocalDeviceAsync).toHaveBeenCalledWith('android', 'emulator-5554');
      expect(exit).toHaveBeenCalledWith(130);
      expect(process.listenerCount('SIGINT')).toBe(listeners);
    } finally {
      exit.mockRestore();
    }
  });

  it('stops the session: shuts down the booted device and removes the pin', async () => {
    jest
      .mocked(prepareLocalDeviceAsync)
      .mockResolvedValue({ id: 'emulator-5554', name: 'pixel_9', bootedByStart: true });
    jest.mocked(isLocalDeviceRunningAsync).mockResolvedValue(true);
    jest.mocked(shutDownLocalDeviceAsync).mockResolvedValue();
    const session = await start();

    await stopLocalSimulatorSessionAsync(projectDir, session);

    expect(shutDownLocalDeviceAsync).toHaveBeenCalledWith('android', 'emulator-5554');
    await expect(fs.access(session.agentDeviceConfigPath)).rejects.toThrow();
    await expect(readLocalSimulatorSessionAsync(projectDir)).resolves.toBeNull();
  });

  it('stops the session without shutting down a device that was already running', async () => {
    jest
      .mocked(prepareLocalDeviceAsync)
      .mockResolvedValue({ id: 'emulator-5554', name: 'pixel_9', bootedByStart: false });
    const session = await start();

    await stopLocalSimulatorSessionAsync(projectDir, session);

    expect(shutDownLocalDeviceAsync).not.toHaveBeenCalled();
    await expect(readLocalSimulatorSessionAsync(projectDir)).resolves.toBeNull();
  });

  it('does not shut down another emulator that took the session serial', async () => {
    jest
      .mocked(prepareLocalDeviceAsync)
      .mockResolvedValue({ id: 'emulator-5554', name: 'pixel_9', bootedByStart: true });
    jest.mocked(isLocalDeviceRunningAsync).mockResolvedValue(false);
    const session = await start();

    await stopLocalSimulatorSessionAsync(projectDir, session);

    expect(isLocalDeviceRunningAsync).toHaveBeenCalledWith('android', {
      id: 'emulator-5554',
      name: 'pixel_9',
    });
    expect(shutDownLocalDeviceAsync).not.toHaveBeenCalled();
    await expect(readLocalSimulatorSessionAsync(projectDir)).resolves.toBeNull();
  });

  it('keeps the session when the device does not shut down', async () => {
    jest
      .mocked(prepareLocalDeviceAsync)
      .mockResolvedValue({ id: 'emulator-5554', name: 'pixel_9', bootedByStart: true });
    jest.mocked(isLocalDeviceRunningAsync).mockResolvedValue(true);
    jest.mocked(shutDownLocalDeviceAsync).mockRejectedValue(new Error('adb failed'));
    const session = await start();

    await expect(stopLocalSimulatorSessionAsync(projectDir, session)).rejects.toThrow(
      'Could not shut down pixel_9 (emulator-5554). The session is kept'
    );
    await expect(readLocalSimulatorSessionAsync(projectDir)).resolves.toEqual(session);
    await expect(fs.access(session.agentDeviceConfigPath)).resolves.toBeUndefined();
  });

  it('ends the session when the shutdown fails but the device is down', async () => {
    jest
      .mocked(prepareLocalDeviceAsync)
      .mockResolvedValue({ id: 'emulator-5554', name: 'pixel_9', bootedByStart: true });
    jest.mocked(isLocalDeviceRunningAsync).mockResolvedValueOnce(true).mockResolvedValueOnce(false);
    jest.mocked(shutDownLocalDeviceAsync).mockRejectedValue(new Error('adb failed'));
    const session = await start();

    await stopLocalSimulatorSessionAsync(projectDir, session);

    await expect(readLocalSimulatorSessionAsync(projectDir)).resolves.toBeNull();
  });

  it('removes only the pin of this project when its session file came from another', async () => {
    jest
      .mocked(prepareLocalDeviceAsync)
      .mockResolvedValue({ id: 'emulator-5554', name: 'pixel_9', bootedByStart: false });
    const session = await start();
    const copyDir = await fs.mkdtemp(path.join(os.tmpdir(), 'eas-simulator-local-copy-'));
    try {
      await fs.copyFile(
        path.join(projectDir, '.env.eas-simulator'),
        path.join(copyDir, '.env.eas-simulator')
      );
      const copied = await readLocalSimulatorSessionAsync(copyDir);
      expect(copied?.agentDeviceConfigPath).toBe(session.agentDeviceConfigPath);

      await stopLocalSimulatorSessionAsync(copyDir, copied!);

      await expect(fs.access(session.agentDeviceConfigPath)).resolves.toBeUndefined();
      expect(getAgentDeviceConfigPath(copyDir, session.id)).not.toBe(session.agentDeviceConfigPath);
    } finally {
      await fs.rm(copyDir, { recursive: true, force: true });
    }
  });
});
