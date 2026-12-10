import { type bunyan } from '@expo/logger';
import type { BuildStepEnv } from '@expo/steps';
import spawn from '@expo/turtle-spawn';
import fs from 'node:fs/promises';
import path from 'node:path';

import { AIM_IMAGE_CACHE, AIM_WORKER_CACHE, resolveAimArtifactAsync } from './aimAndroidArtifacts';

// Fixed Google distribution URLs and raw ZIP digests. Both are Darwin archives.
const PLATFORM_TOOLS = {
  file: 'platform-tools_r37.0.4-darwin.zip',
  sha256: 'afc79bd65189cd57bbd55ee86cecbf5ceac7df986eb44c089fe20b2797112045',
  bytes: 16602139,
};
const COMMAND_LINE_TOOLS = {
  file: 'commandlinetools-mac_x86_64-17093898_latest.zip',
  sha256: '68fff08b9029a454da85def3ecba2063853e59ec68895734ab64bee222d83bda',
  bytes: 149016571,
};

/** Stock Darwin workers have a JDK and aapt2. Add just adb, the hardware catalog and avdmanager. */
export async function prepareAimAndroidSdkAsync(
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
    kind: 'platform-tools' | 'command-line tools',
    pin: typeof PLATFORM_TOOLS,
    destination: string
  ): Promise<void> => {
    const archive = await resolveAimArtifactAsync({
      kind,
      pin,
      imageCache: AIM_IMAGE_CACHE,
      workerCache: AIM_WORKER_CACHE,
      logger,
      signal,
      getUrlAsync: async () => `https://dl.google.com/android/repository/${pin.file}`,
    });
    await spawn('/usr/bin/ditto', ['-x', '-k', archive, destination], { signal, timeout: 90_000 });
  };
  // The command-line ZIP contains cmdline-tools/ at its root. Normalize it to the SDK layout
  // expected by avdmanager and the profile reader.
  await unpack('platform-tools', PLATFORM_TOOLS, sdk);
  await unpack('command-line tools', COMMAND_LINE_TOOLS, work);
  await fs.mkdir(commandLineTools);
  await fs.rename(path.join(work, 'cmdline-tools'), path.join(commandLineTools, 'latest'));
  return sdk;
}
