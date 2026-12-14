import downloadFile from '@expo/downloader';
import { type bunyan } from '@expo/logger';
import fs from 'node:fs/promises';
import path from 'node:path';

export const AIM_ARTIFACTS = {
  runtime: {
    url: 'https://github.com/krystofwoldrich/aim/releases/download/aim-macos-arm64-5b6fdfe2/runtime.tar.gz',
    bytes: 30_945_479,
  },
  image: {
    url: 'https://github.com/krystofwoldrich/aim/releases/download/aosp-36-13818094/aosp-36-13818094.dmg',
    bytes: 1_093_293_479,
  },
};

export async function checkFileSizeAsync(file: string, bytes: number): Promise<void> {
  const { size } = await fs.stat(file);
  if (size !== bytes) {
    throw new Error(`Expected ${bytes} bytes for ${path.basename(file)}, received ${size}.`);
  }
}

export async function downloadAimReleaseAsync(
  work: string,
  logger: bunyan
): Promise<{ runtimeArchive: string; image: string }> {
  const downloads = (['runtime', 'image'] as const).map(async kind => {
    const { url, bytes } = AIM_ARTIFACTS[kind];
    const destination = path.join(work, kind === 'runtime' ? 'runtime.tar.gz' : 'guest.dmg');
    const started = Date.now();
    await downloadFile(url, destination, { retry: 1, timeout: 150_000 });
    await checkFileSizeAsync(destination, bytes);
    logger.info(`Downloaded AIM ${kind} (${bytes} bytes) in ${Date.now() - started} ms.`);
    return destination;
  });
  try {
    const [runtimeArchive, image] = await Promise.all(downloads);
    return { runtimeArchive, image };
  } finally {
    // Both writers must finish before session cleanup removes their directory.
    await Promise.allSettled(downloads);
  }
}
