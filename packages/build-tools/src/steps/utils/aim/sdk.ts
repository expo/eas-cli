import downloadFile from '@expo/downloader';
import { type bunyan } from '@expo/logger';
import type { BuildStepEnv } from '@expo/steps';
import spawn from '@expo/turtle-spawn';
import fs from 'fs-extra';
import path from 'node:path';

import { checkFileSizeAsync } from './artifacts';

type ToolArchive = { url: string; bytes: number };
type AndroidSdk = { root: string; installed: boolean };

const PLATFORM_TOOLS: ToolArchive = {
  url: 'https://dl.google.com/android/repository/platform-tools_r37.0.4-darwin.zip',
  bytes: 16_602_139,
};
const COMMAND_LINE_TOOLS: ToolArchive = {
  url: 'https://dl.google.com/android/repository/commandlinetools-mac_arm64-17093898_latest.zip',
  bytes: 148_818_148,
};

/** Pick the SDK directory before launching any long-lived processes that inherit PATH. */
export async function resolveAndroidSdkDarwinAsync(
  work: string,
  env: BuildStepEnv
): Promise<AndroidSdk> {
  const installedSdk = env.ANDROID_HOME ?? env.ANDROID_SDK_ROOT;
  if (
    installedSdk &&
    (await fs.pathExists(path.join(installedSdk, 'platform-tools/adb'))) &&
    (await fs.pathExists(path.join(installedSdk, 'cmdline-tools/latest/bin/avdmanager')))
  ) {
    return { root: installedSdk, installed: true };
  }
  return { root: path.join(work, 'sdk'), installed: false };
}

/** Stock Darwin workers have a JDK and aapt2. Add adb for AIM and avdmanager for Device Hub. */
export async function prepareAndroidToolsDarwin(
  work: string,
  { root: sdk, installed }: AndroidSdk,
  logger: bunyan,
  signal: AbortSignal
): Promise<void> {
  if (installed) {
    return;
  }
  await fs.mkdir(sdk);
  await downloadAndUnpackAsync(PLATFORM_TOOLS, sdk);
  await downloadAndUnpackAsync(COMMAND_LINE_TOOLS, work);

  // The ZIP contains cmdline-tools/ but the SDK expects cmdline-tools/latest/.
  const commandLineTools = path.join(sdk, 'cmdline-tools');
  await fs.mkdir(commandLineTools);
  await fs.rename(path.join(work, 'cmdline-tools'), path.join(commandLineTools, 'latest'));

  async function downloadAndUnpackAsync(
    { url, bytes }: ToolArchive,
    destination: string
  ): Promise<void> {
    const name = path.basename(url);
    const archive = path.join(work, name);
    const started = Date.now();

    signal.throwIfAborted();
    await downloadFile(url, archive, { retry: 1, timeout: 20_000 });
    signal.throwIfAborted();
    await checkFileSizeAsync(archive, bytes);
    logger.info(`Downloaded ${name} (${bytes} bytes) in ${Date.now() - started} ms.`);

    await spawn('/usr/bin/ditto', ['-x', '-k', archive, destination], { signal, timeout: 90_000 });
    await fs.rm(archive);
  }
}
