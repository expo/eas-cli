import { createHash } from 'node:crypto';
import { createWriteStream } from 'node:fs';
import fs from 'node:fs/promises';
import path from 'node:path';
import { pipeline } from 'node:stream/promises';
import { extract } from 'tar';
import { z } from 'zod';

import { turtleFetch } from '../utils/turtleFetch';

const sha256 = z.string().regex(/^[0-9a-f]{64}$/);
export const archiveSchema = z
  .object({
    layer: z.enum(['ccache', 'gradle', 'deps', 'transforms', 'thinlto']),
    key: z.string().max(512).startsWith('candidate/v3/android/'),
    version: sha256,
    sha256,
    codec: z.literal('gzip'),
    size: z
      .int()
      .positive()
      .max(2 * 1024 ** 3),
    entries: z.int().positive().max(500000),
    unpacked: z
      .int()
      .positive()
      .max(16 * 1024 ** 3)
      .optional(),
  })
  .refine(
    a =>
      a.key.endsWith('/' + a.layer + '/' + a.sha256) &&
      (a.unpacked !== undefined) === (a.layer === 'deps' || a.layer === 'transforms')
  );

export type SeedArchive = z.infer<typeof archiveSchema>;

function allowed(layer: SeedArchive['layer'], name: string, directory: boolean): boolean {
  const parts = name.split('/');
  if (parts.some(part => !part || part === '..' || part === '.') || name.includes('\\')) {
    return false;
  }
  if (layer === 'deps' || layer === 'transforms') {
    if (name.endsWith('.lock') || name.endsWith('/gc.properties')) {
      return false;
    }
    return layer === 'deps'
      ? /^modules-2\/(files-2\.1|metadata-2\.\d+)(\/|$)/.test(name)
      : name.startsWith('transforms/');
  }
  if (directory) {
    return false;
  }
  switch (layer) {
    case 'ccache':
      return /^(?:[0-9a-f]\/)+[A-Za-z0-9_-]+[MR]$/.test(name);
    case 'gradle':
      return /^[a-f0-9]{32,64}$/.test(name);
    case 'thinlto':
      return /^(arm64-v8a|armeabi-v7a|x86|x86_64)\/llvmcache-[A-Za-z0-9]+$/.test(name);
  }
}

// Extract into a private staging directory only after verifying the compressed bytes.
// A package extension may share ccache entries with the base. Keep the first copy.
export async function extractSeedArchiveAsync(
  file: string,
  cwd: string,
  archive: SeedArchive
): Promise<void> {
  const seen = new Set<string>();
  let entries = 0;
  let size = 0;
  let invalid = false;
  await fs.mkdir(cwd, { recursive: true });
  await extract({
    file,
    cwd,
    strict: true,
    keep: true,
    preserveOwner: false,
    filter: (entryPath, entry) => {
      if (!('type' in entry)) {
        invalid = true;
        return false;
      }
      const directory = entry.type === 'Directory';
      const name = directory ? entryPath.replace(/\/$/, '') : entryPath;
      if (!directory) {
        entries++;
        size += entry.size;
      }
      if (
        (!directory && entry.type !== 'File') ||
        !allowed(archive.layer, name, directory) ||
        seen.has(name) ||
        entries > archive.entries ||
        size > (archive.unpacked ?? 8 * 1024 ** 3)
      ) {
        invalid = true;
        return false;
      }
      seen.add(name);
      return !invalid;
    },
  });
  if (
    invalid ||
    entries !== archive.entries ||
    (archive.unpacked !== undefined && size !== archive.unpacked)
  ) {
    throw new Error('Invalid cache seed contents');
  }
}

export async function downloadSeedArchiveAsync(
  archive: SeedArchive,
  staging: string,
  apiBase: string,
  token: string,
  signal: AbortSignal
): Promise<void> {
  // The version hashes the publisher's original paths, not the worker's destinations.
  const lookup = await turtleFetch(
    new URL('public-turtle-caches/download', apiBase).toString(),
    'POST',
    {
      headers: { Authorization: 'Bearer ' + token },
      json: { key: archive.key, version: archive.version, keyPrefixes: [] },
      signal,
      redirect: 'error',
    }
  );
  const { matchedKey, downloadUrl } = (await lookup.json()).data;
  if (matchedKey !== archive.key || new URL(downloadUrl).protocol !== 'https:') {
    throw new Error('Unexpected cache lookup');
  }
  const response = await turtleFetch(downloadUrl, 'GET', {
    signal,
    redirect: 'error',
    compress: false,
    retries: 0,
  });
  const file = path.join(staging, archive.sha256 + '.tar.gz');
  const hash = createHash('sha256');
  let received = 0;
  await pipeline(
    response.body,
    async function* (chunks) {
      for await (const chunk of chunks) {
        received += chunk.length;
        if (received > archive.size) {
          throw new Error('Oversized archive');
        }
        hash.update(chunk);
        yield chunk;
      }
    },
    createWriteStream(file, { flags: 'wx' }),
    { signal }
  );
  if (received !== archive.size || hash.digest('hex') !== archive.sha256) {
    throw new Error('Invalid cache seed digest');
  }
  await extractSeedArchiveAsync(file, path.join(staging, archive.layer), archive);
  await fs.unlink(file);
}
