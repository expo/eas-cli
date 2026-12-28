import downloadFile from '@expo/downloader';
import spawn from '@expo/turtle-spawn';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';

import { createMockLogger } from '../../../../__tests__/utils/logger';
import { prepareAndroidToolsDarwin, resolveAndroidSdkDarwinAsync } from '../sdk';

jest.mock('@expo/downloader');
jest.mock('@expo/turtle-spawn');

beforeEach(() => jest.clearAllMocks());

it('uses a prepared SDK, and fills in missing SDK tools on a stock worker', async () => {
  const work = await fs.mkdtemp(path.join(os.tmpdir(), 'aim-sdk-'));
  const configured = path.join(work, 'installed');
  const logger = createMockLogger();
  const signal = new AbortController().signal;
  const files = ['platform-tools/adb', 'cmdline-tools/latest/bin/avdmanager'];
  try {
    for (const file of files) {
      await fs.mkdir(path.dirname(path.join(configured, file)), { recursive: true });
      await fs.writeFile(path.join(configured, file), '');
    }
    const prepare = async () => {
      const sdk = await resolveAndroidSdkDarwinAsync(work, { ANDROID_HOME: configured });
      await prepareAndroidToolsDarwin(work, sdk, logger, signal);
      return sdk.root;
    };
    expect(await prepare()).toBe(configured);
    expect(downloadFile).not.toHaveBeenCalled();
    await fs.unlink(path.join(configured, files[0]));
    jest.mocked(downloadFile).mockImplementation(async (url, destination, options) => {
      expect(url).toMatch(/^https:\/\/dl\.google\.com\/android\/repository\//);
      expect(options).toEqual({ retry: 1, timeout: 20_000 });
      expect(destination).toBe(path.join(work, path.basename(url)));
      await fs.writeFile(destination, '');
      await fs.truncate(destination, url.includes('platform-tools') ? 16_602_139 : 148_818_148);
    });
    await fs.mkdir(path.join(work, 'cmdline-tools'));
    const sdk = await prepare();
    expect(sdk).toBe(path.join(work, 'sdk'));
    expect(jest.mocked(downloadFile).mock.calls.map(([url]) => path.basename(url))).toEqual([
      expect.stringMatching(/^platform-tools_/),
      expect.stringMatching(/^commandlinetools-mac_arm64-/),
    ]);
    expect(
      jest.mocked(spawn).mock.calls.map(([command, args]) => [command, args[0], args.at(-1)])
    ).toEqual([
      ['/usr/bin/ditto', '-x', sdk],
      ['/usr/bin/ditto', '-x', work],
    ]);
    expect((await fs.readdir(work)).filter(file => file.endsWith('.zip'))).toEqual([]);
    expect((await fs.stat(path.join(sdk, 'cmdline-tools/latest'))).isDirectory()).toBe(true);
  } finally {
    await fs.rm(work, { recursive: true, force: true });
  }
});

it('does not unpack a download that finishes after the session is cancelled', async () => {
  const work = await fs.mkdtemp(path.join(os.tmpdir(), 'aim-sdk-'));
  const controller = new AbortController();
  try {
    jest
      .mocked(downloadFile)
      .mockImplementationOnce(async () => controller.abort(new Error('Stopped')));
    const sdk = await resolveAndroidSdkDarwinAsync(work, {});
    await expect(
      prepareAndroidToolsDarwin(work, sdk, createMockLogger(), controller.signal)
    ).rejects.toThrow('Stopped');
    expect(downloadFile).toHaveBeenCalledTimes(1);
    expect(spawn).not.toHaveBeenCalled();
  } finally {
    await fs.rm(work, { recursive: true, force: true });
  }
});
