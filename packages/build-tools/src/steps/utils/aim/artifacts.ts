import { type bunyan } from '@expo/logger';
import fetch from 'node-fetch';
import { createHash } from 'node:crypto';
import { createWriteStream } from 'node:fs';
import fs from 'node:fs/promises';
import path from 'node:path';
import { Readable, Transform } from 'node:stream';
import { pipeline } from 'node:stream/promises';

type ArtifactPin = { url: string; sha256: string; bytes: number };
export const AIM_ARTIFACTS = {
  runtime: {
    url: 'https://github.com/krystofwoldrich/aim/releases/download/aim-macos-arm64-5b6fdfe2/runtime.tar.gz',
    bytes: 30_945_479,
    sha256: 'bcd13ba438b056c42bddf296661df6150dea528bbfe6715dc6f85737b6873136',
  },
  image: {
    url: 'https://github.com/krystofwoldrich/aim/releases/download/aosp-36-13818094/aosp-36-13818094.dmg',
    bytes: 1_093_293_479,
    sha256: '61f4cfcf5c84e8d67c3a8f84dea0a10b01ceb0407033b7d3de8b483654235b3f',
  },
} satisfies Record<string, ArtifactPin>;
type ArtifactKind = keyof typeof AIM_ARTIFACTS | 'platform-tools' | 'command-line tools';

export async function downloadAimReleaseAsync(
  work: string,
  logger: bunyan,
  signal: AbortSignal
): Promise<{ runtimeArchive: string; image: string }> {
  const controller = new AbortController();
  const downloadSignal = AbortSignal.any([signal, controller.signal]);
  const downloads = (['runtime', 'image'] as const).map(kind =>
    downloadAimArtifactAsync({
      kind,
      pin: AIM_ARTIFACTS[kind],
      destination: path.join(work, kind === 'runtime' ? 'runtime.tar.gz' : 'guest.dmg'),
      signal: downloadSignal,
      logger,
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

export async function downloadAimArtifactAsync({
  kind,
  pin,
  destination,
  logger,
  signal,
}: {
  kind: ArtifactKind;
  pin: ArtifactPin;
  destination: string;
  logger: bunyan;
  signal: AbortSignal;
}): Promise<string> {
  const started = Date.now();
  for (let attempt = 1; ; attempt++) {
    signal.throwIfAborted();
    try {
      const response = await fetch(pin.url, { signal });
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
      await pipeline(
        response.body,
        verify,
        createWriteStream(destination, { flags: 'wx', mode: 0o400 }),
        {
          signal,
        }
      );
      if (bytes !== pin.bytes || hash.digest('hex') !== pin.sha256) {
        throw new Error('Artifact did not match its pinned size and digest.');
      }
      signal.throwIfAborted();
      logger.info(
        `Downloaded and verified AIM ${kind} (${bytes} bytes) in ${Date.now() - started} ms.`
      );
      return destination;
    } catch {
      await fs.rm(destination, { force: true });
      signal.throwIfAborted();
      if (attempt === 2) {
        throw new Error(
          `Could not download and verify the pinned AIM ${kind}. Check the release URL and SHA-256 digest.`
        );
      }
      logger.warn(`Retrying AIM ${kind} download.`);
    }
  }
}
