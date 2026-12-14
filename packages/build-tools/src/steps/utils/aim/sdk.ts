import downloadFile from '@expo/downloader';
import { type bunyan } from '@expo/logger';
import type { BuildStepEnv } from '@expo/steps';
import spawn from '@expo/turtle-spawn';
import fs from 'node:fs/promises';
import path from 'node:path';

import { checkFileSizeAsync } from './artifacts';

// Both archives are for Darwin.
const PLATFORM_TOOLS = {
  url: 'https://dl.google.com/android/repository/platform-tools_r37.0.4-darwin.zip',
  bytes: 16602139,
};
const COMMAND_LINE_TOOLS = {
  url: 'https://dl.google.com/android/repository/commandlinetools-mac_x86_64-17093898_latest.zip',
  bytes: 149016571,
};

/** Stock Darwin workers have a JDK and aapt2. Add just adb, the hardware catalog and avdmanager. */
export async function prepareAimSdkAsync(
  work: string,
  env: BuildStepEnv,
  logger: bunyan,
  signal: AbortSignal
): Promise<string> {
  const installed = env.ANDROID_HOME ?? env.ANDROID_SDK_ROOT;
  if (
    installed &&
    (await Promise.all(
      [
        'platform-tools/adb',
        'cmdline-tools/latest/bin/avdmanager',
        'cmdline-tools/latest/lib/sdklib/tools.sdklib.jar',
      ].map(file => fs.access(path.join(installed, file)))
    ).then(
      () => true,
      () => false
    ))
  ) {
    return installed;
  }
  const sdk = path.join(work, 'sdk');
  await fs.mkdir(sdk);
  const commandLineTools = path.join(sdk, 'cmdline-tools');
  const unpack = async (
    { url, bytes }: typeof PLATFORM_TOOLS,
    destination: string
  ): Promise<void> => {
    const name = path.basename(url);
    const archive = path.join(work, name);
    const started = Date.now();
    signal.throwIfAborted();
    await downloadFile(url, archive, { retry: 1, timeout: 60_000 });
    signal.throwIfAborted();
    await checkFileSizeAsync(archive, bytes);
    logger.info(`Downloaded ${name} (${bytes} bytes) in ${Date.now() - started} ms.`);
    await spawn('/usr/bin/ditto', ['-x', '-k', archive, destination], { signal, timeout: 90_000 });
    await fs.rm(archive);
  };
  // The command-line ZIP contains cmdline-tools/ at its root. Normalize it to the SDK layout
  // expected by avdmanager and the profile reader.
  await unpack(PLATFORM_TOOLS, sdk);
  await unpack(COMMAND_LINE_TOOLS, work);
  await fs.mkdir(commandLineTools);
  await fs.rename(path.join(work, 'cmdline-tools'), path.join(commandLineTools, 'latest'));
  return sdk;
}
