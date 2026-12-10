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
import { requireDeviceRunSessionWorkerApi } from './deviceRunSessionWorkerApi';

const artifact = z.object({
  sha256: z.string().regex(/^[a-f0-9]{64}$/),
  bytes: z.number().int().positive(),
});
export const AimAndroidArtifactsSchema = z.object({ runtime: artifact, image: artifact });
export type AimAndroidArtifacts = z.infer<typeof AimAndroidArtifactsSchema>;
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
      getUrlAsync: () =>
        requireDeviceRunSessionWorkerApi(ctx).getAimArtifactUrlAsync(kind, {
          signal: downloadSignal,
          timeoutMs: 20_000,
          retries: 1,
        }),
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
      // Storage errors may include the signed URL. Resolve a fresh URL once and keep it out of logs.
      signal.throwIfAborted();
      if (attempt === 2) {
        throw new Error(
          `Could not download and verify the pinned AIM ${kind}. Check workflow artifact retention and the pin, or provision the verified bytes on the worker image.`
        );
      }
      logger.warn(`Retrying AIM ${kind} with a fresh workflow artifact URL.`);
    } finally {
      await fs.rm(temp, { force: true });
    }
  }
}
