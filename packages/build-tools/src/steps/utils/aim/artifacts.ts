import downloadFile from '@expo/downloader';
import { SystemError } from '@expo/eas-build-job';
import { type bunyan } from '@expo/logger';
import fs from 'node:fs/promises';
import path from 'node:path';
import { z } from 'zod';

import { sha256FileAsync } from '../localEgress';

const AimArtifactSchema = z.object({
  url: z.url({ protocol: /^https$/ }),
  bytes: z.int().positive(),
});

export const AimArtifactsSchema = z.object(
  {
    runtime: AimArtifactSchema.extend({
      sha256: z
        .string()
        .regex(/^[a-f0-9]{64}$/)
        .optional(),
    }),
    image: AimArtifactSchema,
  },
  { error: 'AIM sessions require aim_artifacts with the runtime and image downloads.' }
);
export type AimArtifacts = z.infer<typeof AimArtifactsSchema>;

export async function checkFileSizeAsync(file: string, bytes: number): Promise<void> {
  const { size } = await fs.stat(file);
  if (size !== bytes) {
    throw new SystemError(`Expected ${bytes} bytes for ${path.basename(file)}, received ${size}.`);
  }
}

export async function downloadAimReleaseAsync(
  work: string,
  artifacts: AimArtifacts,
  logger: bunyan
): Promise<{ runtimeArchive: string; image: string }> {
  const downloads = (['runtime', 'image'] as const).map(async kind => {
    const { url, bytes } = artifacts[kind];
    const destination = path.join(work, kind === 'runtime' ? 'runtime.tar.gz' : 'guest.dmg');
    const started = Date.now();
    await downloadFile(url, destination, { retry: 1, timeout: 55_000 });
    await checkFileSizeAsync(destination, bytes);
    if (kind === 'runtime' && artifacts.runtime.sha256) {
      const digest = await sha256FileAsync(destination);
      if (digest !== artifacts.runtime.sha256) {
        throw new SystemError('The AIM runtime archive did not match its SHA-256 checksum.', {
          cause: new Error(`Expected ${artifacts.runtime.sha256}, received ${digest}.`),
        });
      }
    }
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
