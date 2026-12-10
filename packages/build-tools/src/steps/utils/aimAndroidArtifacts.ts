import { type bunyan } from '@expo/logger';
import fetch from 'node-fetch';
import { createHash, randomUUID } from 'node:crypto';
import { createReadStream, createWriteStream } from 'node:fs';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { Readable, Transform } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { z } from 'zod';

import type { CustomBuildContext } from '../../customBuildContext';

const artifact = z.object({
  sha256: z.string().regex(/^[a-f0-9]{64}$/),
  bytes: z.number().int().positive(),
});
export const AimAndroidArtifactsSchema = z.object({ runtime: artifact, image: artifact });
export type AimAndroidArtifacts = z.infer<typeof AimAndroidArtifactsSchema>;
// The release is selected by the worker. Only public integrity metadata belongs in this package.
export const AIM_ANDROID_ARTIFACTS: AimAndroidArtifacts = {
  runtime: {
    bytes: 30_945_496,
    sha256: 'cf9b1bc4da2549ca57a8834c33dfbb02b775a4be27f302861553af2d05b32a09',
  },
  image: {
    bytes: 1_033_588_143,
    sha256: 'befc9f489a5b77608bba0772aa5bcf63f9c2777635b89485ab91fd165783f772',
  },
};
export const AIM_ANDROID_SYSTEM_IMAGE = 'system-images;android-35;default;arm64-v8a';
type ArtifactPin = z.infer<typeof artifact>;
type ArtifactKind = keyof AimAndroidArtifacts | 'platform-tools' | 'command-line tools';
export const AIM_IMAGE_CACHE = '/opt/expo/aim/artifacts';
export const AIM_WORKER_CACHE = path.join(os.homedir(), 'Library/Caches/expo/aim/artifacts');

export async function prepareAimAndroidReleaseAsync(
  ctx: CustomBuildContext,
  artifacts: AimAndroidArtifacts,
  logger: bunyan,
  signal: AbortSignal
): Promise<{ runtimeArchive: string; image: string }> {
  const controller = new AbortController();
  const downloadSignal = AbortSignal.any([signal, controller.signal]);
  const downloads = (['runtime', 'image'] as const).map(kind =>
    resolveAimArtifactAsync({
      kind,
      pin: artifacts[kind],
      imageCache: AIM_IMAGE_CACHE,
      workerCache: AIM_WORKER_CACHE,
      signal: downloadSignal,
      logger,
      getUrlAsync: async () => {
        const url = ctx.aimAndroidArtifactUrls?.[artifacts[kind].sha256];
        if (!url || !z.url({ protocol: /^https$/ }).safeParse(url).success) {
          throw new Error(
            `The runner needs a fresh HTTPS workflow artifact URL for the pinned AIM ${kind}. Supply it in this session's aimAndroidArtifactUrls runtime configuration.`
          );
        }
        return url;
      },
    })
  );
  try {
    const [runtimeArchive, image] = await Promise.all(downloads);
    return { runtimeArchive, image };
  } finally {
    controller.abort();
    await Promise.allSettled(downloads);
  }
}

async function matchesPinAsync(
  file: string,
  pin: ArtifactPin,
  signal: AbortSignal
): Promise<boolean> {
  const stat = await fs.lstat(file).catch((err: NodeJS.ErrnoException) => {
    if (err.code !== 'ENOENT') {
      throw err;
    }
    return undefined;
  });
  if (!stat?.isFile() || stat.size !== pin.bytes) {
    return false;
  }
  const hash = createHash('sha256');
  for await (const chunk of createReadStream(file, { signal })) {
    hash.update(chunk);
  }
  return hash.digest('hex') === pin.sha256;
}

/** Revalidates bytes even after an image restore. A failed transfer never becomes a cache hit. */
export async function resolveAimArtifactAsync({
  kind,
  pin,
  imageCache,
  workerCache,
  getUrlAsync,
  logger,
  signal,
}: {
  kind: ArtifactKind;
  pin: ArtifactPin;
  imageCache: string;
  workerCache: string;
  getUrlAsync: () => Promise<string>;
  logger: bunyan;
  signal: AbortSignal;
}): Promise<string> {
  artifact.parse(pin);
  const started = Date.now();
  for (const dir of [imageCache, workerCache]) {
    signal.throwIfAborted();
    const file = path.join(dir, pin.sha256);
    if (await matchesPinAsync(file, pin, signal)) {
      logger.info(`Verified cached AIM ${kind} in ${Date.now() - started} ms.`);
      return file;
    }
  }
  await fs.mkdir(workerCache, { recursive: true, mode: 0o700 });
  const target = path.join(workerCache, pin.sha256);
  for (let attempt = 1; ; attempt++) {
    signal.throwIfAborted();
    const url = await getUrlAsync();
    const temp = path.join(workerCache, `.${randomUUID()}.partial`);
    try {
      const response = await fetch(url, { signal, redirect: 'error' });
      if (!response.ok) {
        if (response.body instanceof Readable) {
          response.body.destroy();
        }
        throw new Error(`HTTP ${response.status}`);
      }
      let bytes = 0;
      const hash = createHash('sha256');
      const verify = new Transform({
        transform(chunk: Buffer, _encoding, callback) {
          bytes += chunk.length;
          if (bytes > pin.bytes) {
            callback(new Error('Artifact exceeds its pinned size.'));
            return;
          }
          hash.update(chunk);
          callback(null, chunk);
        },
      });
      await pipeline(response.body, verify, createWriteStream(temp, { flags: 'wx', mode: 0o400 }), {
        signal,
      });
      if (bytes !== pin.bytes || hash.digest('hex') !== pin.sha256) {
        throw new Error('Artifact did not match its pinned size and digest.');
      }
      signal.throwIfAborted();
      // Concurrent downloads publish only complete files with the same digest.
      await fs.rename(temp, target);
      logger.info(
        `Downloaded and verified AIM ${kind} (${bytes} bytes) in ${Date.now() - started} ms.`
      );
      return target;
    } catch {
      // Storage errors can contain the signed URL. Report the failed artifact without the URL.
      signal.throwIfAborted();
      if (attempt === 2) {
        throw new Error(
          `Could not download and verify the pinned AIM ${kind}. Check workflow artifact retention and the pin. Retry the job with fresh artifact URLs.`
        );
      }
      logger.warn(`Retrying AIM ${kind} download.`);
    } finally {
      await fs.rm(temp, { force: true });
    }
  }
}
