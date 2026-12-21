import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { Readable } from 'node:stream';
import { create } from 'tar';

import { SeedArchive, archiveSchema, extractSeedArchiveAsync } from '../cacheSeedArchive';
import { restoreCacheSeedAsync } from '../cacheSeedRestore';
import { turtleFetch } from '../../utils/turtleFetch';

jest.unmock('fs');
jest.unmock('node:fs');
jest.unmock('fs/promises');
jest.unmock('node:fs/promises');
jest.mock('../../utils/turtleFetch');
jest.mock('../../utils/cacheKey', () => ({
  getCcachePath: ({ HOME }: { HOME: string }) => HOME + '/.cache/ccache',
}));

const base = 'https://api.expo.test/v2/';
const wrapper = 'https\\://services.gradle.org/distributions/gradle-9.4.1-bin.zip';
const api = jest.mocked(turtleFetch);
const contents = new Map<string, Buffer>();
const gradleKey = 'a'.repeat(32);
let home: string;

beforeEach(async () => {
  home = await fs.mkdtemp(path.join(await fs.realpath(os.tmpdir()), 'seed-test-'));
  contents.clear();
  api.mockImplementation(async (url, method, opts) => {
    if (method === 'POST') {
      const key = opts.json?.key;
      expect(url).toBe(base + 'public-turtle-caches/download');
      expect(opts.json).toEqual({ key, version: 'c'.repeat(64), keyPrefixes: [] });
      expect(opts.headers).toEqual({ Authorization: 'Bearer job-token' });
      return {
        json: async () => ({ data: { matchedKey: key, downloadUrl: 'https://cdn.test/' + key } }),
      } as Awaited<ReturnType<typeof turtleFetch>>;
    }
    expect(opts.headers).toBeUndefined();
    return {
      body: Readable.from([contents.get(url.slice('https://cdn.test/'.length))]),
    } as unknown as Awaited<ReturnType<typeof turtleFetch>>;
  });
});
afterEach(async () => {
  await fs.rm(home, { recursive: true, force: true });
});

async function pack(
  layer: SeedArchive['layer'],
  entry: string,
  content = 'seed',
  link = false
): Promise<SeedArchive> {
  const cwd = await fs.mkdtemp(path.join(home, 'pack-'));
  const source = path.join(cwd, entry);
  await fs.mkdir(path.dirname(source), { recursive: true });
  if (link) {
    await fs.symlink('/etc/hosts', source);
  } else {
    await fs.writeFile(source, content);
  }
  const file = path.join(cwd, 'layer.tar.gz');
  await create({ cwd, file, gzip: true }, [entry]);
  const data = await fs.readFile(file);
  const sha256 = createHash('sha256').update(data).digest('hex');
  const key = 'candidate/v3/android/test/' + layer + '/' + sha256;
  contents.set(key, data);
  return archiveSchema.parse({
    layer,
    key,
    sha256,
    version: 'c'.repeat(64),
    entries: 1,
    size: data.length,
    codec: 'gzip',
    unpacked: layer === 'deps' || layer === 'transforms' ? content.length : undefined,
  });
}

function plan(): Promise<SeedArchive[]> {
  return Promise.all([
    pack('ccache', 'a/b/keyR'),
    pack('gradle', gradleKey),
    pack('deps', 'modules-2/files-2.1/module/file.jar'),
    pack('transforms', 'transforms/id/output'),
  ]);
}

function restore(archives: SeedArchive[], release = false) {
  return restoreCacheSeedAsync(archives, { HOME: home }, wrapper, release, base, 'job-token');
}

it('restores debug archives with exact versions and scopes cache settings to Gradle', async () => {
  const result = await restore(await plan());
  expect(result?.args).toBe(' --build-cache');
  expect(result?.env.CCACHE_DIR).toBe(home + '/.cache/ccache');
  for (const name of [
    home + '/.cache/ccache/a/b/keyR',
    home + '/.gradle/caches/build-cache-1/' + gradleKey,
    home + '/.gradle/caches/9.4.1/transforms/id/output',
    result?.env.GRADLE_RO_DEP_CACHE + '/modules-2/files-2.1/module/file.jar',
  ]) {
    expect(await fs.readFile(name, 'utf8')).toBe('seed');
  }
  expect(api).toHaveBeenCalledTimes(8);
});

it('configures ThinLTO for release and keeps the base ccache on an overlapping extension', async () => {
  const archives = await plan();
  archives.push(
    await pack('thinlto', 'arm64-v8a/llvmcache-abc'),
    await pack('ccache', 'a/b/keyR', 'extension')
  );
  const result = await restore(archives, true);
  expect(result?.args).toBe(' --build-cache');
  const linker = result!.env.CMAKE_CXX_LINKER_LAUNCHER!;
  const cwd = path.join(home, 'react-native-reanimated/android/.cxx/Release/hash/arm64-v8a');
  await fs.mkdir(cwd, { recursive: true });
  const run = (target: string, dir = cwd): string =>
    execFileSync(linker, ['echo', '-o', target], { cwd: dir, encoding: 'utf8' }).trim();
  expect(run('out/libreanimated.so')).toBe(
    '-o out/libreanimated.so -Wl,--thinlto-cache-dir=' + path.dirname(linker) + '/thinlto/arm64-v8a'
  );
  expect(run('other.so')).toBe('-o other.so');
  expect(run('libreanimated.so', home)).toBe('-o libreanimated.so');
  expect(await fs.readFile(home + '/.cache/ccache/a/b/keyR', 'utf8')).toBe('seed');
  expect(
    await fs.readFile(
      path.dirname(result!.env.GRADLE_RO_DEP_CACHE!) + '/thinlto/arm64-v8a/llvmcache-abc',
      'utf8'
    )
  ).toBe('seed');
});

it('keeps a private cache intact without downloads', async () => {
  await fs.mkdir(home + '/.cache/ccache', { recursive: true });
  await fs.writeFile(home + '/.cache/ccache/private', 'private');
  expect(await restore(await plan())).toBeUndefined();
  expect(api).not.toHaveBeenCalled();
  expect(await fs.readFile(home + '/.cache/ccache/private', 'utf8')).toBe('private');
});

it.each(['hash', 'size', 'count', 'unpacked', 'fallback'])(
  'discards every layer on a %s mismatch',
  async fault => {
    const archives = await plan();
    const first = archives[0];
    if (fault === 'hash') {
      contents.get(first.key)!.fill(0);
    }
    if (fault === 'size') {
      first.size--;
    }
    if (fault === 'count') {
      first.entries++;
    }
    if (fault === 'unpacked') {
      archives[2].unpacked!++;
    }
    if (fault === 'fallback') {
      api.mockResolvedValueOnce({
        json: async () => ({ data: { matchedKey: 'different' } }),
      } as Awaited<ReturnType<typeof turtleFetch>>);
    }
    await expect(restore(archives)).rejects.toThrow();
    expect((await fs.readdir(home)).some(name => name.startsWith('.eas-seed-'))).toBe(false);
    for (const name of [
      '.cache/ccache',
      '.gradle/caches/build-cache-1',
      '.gradle/caches/9.4.1/transforms',
    ]) {
      await expect(fs.stat(path.join(home, name))).rejects.toMatchObject({ code: 'ENOENT' });
    }
  }
);

it.each([
  ['.config', false],
  ['a/b/keyR', true],
] as const)('rejects a disallowed member %s', async (name, link) => {
  const descriptor = await pack('ccache', name, 'seed', link);
  await fs.writeFile(home + '/bad', contents.get(descriptor.key)!);
  await expect(
    extractSeedArchiveAsync(home + '/bad', home + '/stage', descriptor)
  ).rejects.toThrow();
});
