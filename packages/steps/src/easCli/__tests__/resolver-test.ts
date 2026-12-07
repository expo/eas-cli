import { EasCliNpmTags, EasCliVersions, fetchEasCliVersionsAsync } from '@expo/eas-build-job';
import fs from 'fs/promises';
import os from 'os';
import path from 'path';

import { EAS_CLI_BUNDLE_DIR_ENV, EAS_CLI_CACHE_FILE_ENV } from '../envVars';
import { resolveEasCliAsync } from '../resolver';

jest.mock('@expo/eas-build-job', () => ({
  ...jest.requireActual('@expo/eas-build-job'),
  fetchEasCliVersionsAsync: jest.fn(),
}));

describe(resolveEasCliAsync, () => {
  let tempDir: string;
  let bundleDir: string;
  let cacheFile: string;

  beforeEach(async () => {
    jest.mocked(fetchEasCliVersionsAsync).mockReset();
    tempDir = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), 'eas-cli-resolver-')));
    bundleDir = path.join(tempDir, 'eas-cli-bundle');
    cacheFile = path.join(tempDir, 'eas-cli-resolution.json');
  });

  afterEach(async () => {
    await fs.rm(tempDir, { recursive: true, force: true });
  });

  function mockFetchedVersions(versions: EasCliVersions): void {
    jest.mocked(fetchEasCliVersionsAsync).mockResolvedValue(versions);
  }

  function mockFailingFetch(): void {
    jest.mocked(fetchEasCliVersionsAsync).mockRejectedValue(new Error('fetch failed'));
  }

  async function installBundleAsync(
    versions: EasCliVersions
  ): Promise<Record<keyof EasCliVersions, string>> {
    return {
      STAGING: await installAliasAsync('eas-cli-staging', versions.STAGING),
      PRODUCTION: await installAliasAsync('eas-cli-production', versions.PRODUCTION),
    };
  }

  async function installAliasAsync(alias: string, version: string): Promise<string> {
    const packageDir = path.join(bundleDir, 'node_modules', alias);
    await fs.mkdir(path.join(packageDir, 'bin'), { recursive: true });
    await fs.writeFile(path.join(packageDir, 'package.json'), JSON.stringify({ version }));
    await fs.writeFile(path.join(packageDir, 'bin', 'run'), '');
    return path.join(packageDir, 'bin', 'run');
  }

  it('uses the cached result without fetching', async () => {
    await fs.writeFile(cacheFile, JSON.stringify({ easCli: { version: '28.1.0' } }));
    mockFetchedVersions({ STAGING: '28.2.0', PRODUCTION: '28.2.0' });

    const resolution = await resolveEasCliAsync({ env: { [EAS_CLI_CACHE_FILE_ENV]: cacheFile } });

    expect(resolution).toEqual({ easCli: { version: '28.1.0' } });
    expect(fetchEasCliVersionsAsync).not.toHaveBeenCalled();
  });

  it('runs the bundled eas-cli with the fetched version, whichever alias bundles it', async () => {
    const binPaths = await installBundleAsync({ STAGING: '28.3.0', PRODUCTION: '28.2.0' });
    mockFetchedVersions({ STAGING: '28.3.0', PRODUCTION: '28.3.0' });

    const resolution = await resolveEasCliAsync({
      env: { [EAS_CLI_CACHE_FILE_ENV]: cacheFile, [EAS_CLI_BUNDLE_DIR_ENV]: bundleDir },
    });

    expect(resolution).toEqual({ easCli: { binPath: binPaths.STAGING, version: '28.3.0' } });
  });

  it('resolves the fetched version without a bin path when the bundle does not have it', async () => {
    await installBundleAsync({ STAGING: '28.2.0', PRODUCTION: '28.2.0' });
    mockFetchedVersions({ STAGING: '28.4.0', PRODUCTION: '28.4.0' });

    const resolution = await resolveEasCliAsync({
      env: { [EAS_CLI_CACHE_FILE_ENV]: cacheFile, [EAS_CLI_BUNDLE_DIR_ENV]: bundleDir },
    });

    expect(resolution).toEqual({ easCli: { version: '28.4.0' } });
  });

  it('runs the bundled alias of the channel when the fetch fails', async () => {
    const binPaths = await installBundleAsync({ STAGING: '28.3.0', PRODUCTION: '28.2.0' });
    mockFailingFetch();

    const resolution = await resolveEasCliAsync({
      env: {
        [EAS_CLI_CACHE_FILE_ENV]: cacheFile,
        [EAS_CLI_BUNDLE_DIR_ENV]: bundleDir,
        EXPO_STAGING: '1',
      },
    });

    expect(resolution).toEqual({ easCli: { binPath: binPaths.STAGING, version: '28.3.0' } });
  });

  it('resolves the npm dist-tag of the channel when the fetch fails and there is no bundle', async () => {
    mockFailingFetch();

    const resolution = await resolveEasCliAsync({ env: { [EAS_CLI_CACHE_FILE_ENV]: cacheFile } });

    expect(resolution).toEqual({ easCli: { version: EasCliNpmTags.PRODUCTION } });
  });

  it('ignores a bundle directory without eas-cli', async () => {
    await fs.mkdir(bundleDir);
    mockFetchedVersions({ STAGING: '28.2.0', PRODUCTION: '28.2.0' });

    const resolution = await resolveEasCliAsync({
      env: { [EAS_CLI_CACHE_FILE_ENV]: cacheFile, [EAS_CLI_BUNDLE_DIR_ENV]: bundleDir },
    });

    expect(resolution).toEqual({ easCli: { version: '28.2.0' } });
  });

  it.each([
    ['EXPO_STAGING', { EXPO_STAGING: '1' }, '28.3.0'],
    ['EXPO_LOCAL', { EXPO_LOCAL: '1' }, '28.3.0'],
    ['neither', {}, '28.2.0'],
  ])('selects the channel when %s is set', async (_name, channelEnv, expectedVersion) => {
    mockFetchedVersions({ STAGING: '28.3.0', PRODUCTION: '28.2.0' });

    const resolution = await resolveEasCliAsync({
      env: { [EAS_CLI_CACHE_FILE_ENV]: cacheFile, ...channelEnv },
    });

    expect(resolution).toEqual({ easCli: { version: expectedVersion } });
  });

  it('caches the fallback so that later calls in the job use it too', async () => {
    const env = { [EAS_CLI_CACHE_FILE_ENV]: cacheFile };
    mockFailingFetch();
    await resolveEasCliAsync({ env });
    mockFetchedVersions({ STAGING: '28.2.0', PRODUCTION: '28.2.0' });

    const resolution = await resolveEasCliAsync({ env });

    expect(resolution).toEqual({ easCli: { version: EasCliNpmTags.PRODUCTION } });
    expect(fetchEasCliVersionsAsync).toHaveBeenCalledTimes(1);
  });

  it('resolves without the cache when the cache file cannot be written', async () => {
    mockFetchedVersions({ STAGING: '28.2.0', PRODUCTION: '28.2.0' });

    const resolution = await resolveEasCliAsync({
      env: { [EAS_CLI_CACHE_FILE_ENV]: path.join(tempDir, 'missing-dir', 'cache.json') },
    });

    expect(resolution).toEqual({ easCli: { version: '28.2.0' } });
  });

  it('resolves again when the cache file holds an invalid result', async () => {
    await fs.writeFile(cacheFile, JSON.stringify({ npxVersion: '28.1.0' }));
    mockFetchedVersions({ STAGING: '28.2.0', PRODUCTION: '28.2.0' });

    const resolution = await resolveEasCliAsync({ env: { [EAS_CLI_CACHE_FILE_ENV]: cacheFile } });

    expect(resolution).toEqual({ easCli: { version: '28.2.0' } });
  });
});
