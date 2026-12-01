import * as fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';

import { installAndLaunchLocalAppAsync, resolveLocalAppPathAsync } from '../app';
import { prepareLocalDeviceAsync, shutDownLocalDeviceAsync } from '../device';
import { readLocalSimulatorSessionAsync } from '../session';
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

  it('stops the session: shuts down the booted device and removes the pin', async () => {
    jest
      .mocked(prepareLocalDeviceAsync)
      .mockResolvedValue({ id: 'emulator-5554', name: 'pixel_9', bootedByStart: true });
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
});
