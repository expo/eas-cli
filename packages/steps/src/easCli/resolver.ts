import { EasCliNpmTags, EasCliVersions, Env, fetchEasCliVersionsAsync } from '@expo/eas-build-job';
import fs from 'fs/promises';
import { z } from 'zod';

import { EAS_CLI_BUNDLE_DIR_ENV, EAS_CLI_CACHE_FILE_ENV } from './envVars';

type BundledVersions = Record<keyof EasCliVersions, { binPath: string; version: string }>;

const EasCliResolutionZ = z.object({
  easCli: z.object({ binPath: z.string().optional(), version: z.string() }),
});
export type EasCliResolution = z.infer<typeof EasCliResolutionZ>;

export async function resolveEasCliAsync({ env }: { env: Env }): Promise<EasCliResolution> {
  const cacheFile = env[EAS_CLI_CACHE_FILE_ENV];
  if (!cacheFile) {
    return await fetchEasCliVersionForEnvAsync(env);
  }

  const cached = await readCacheAsync(cacheFile);
  if (cached) {
    return cached;
  }

  const resolution = await fetchEasCliVersionForEnvAsync(env);
  return await tryWriteCacheAsync(cacheFile, resolution);
}

async function fetchEasCliVersionForEnvAsync(env: Env): Promise<EasCliResolution> {
  const channel = env.EXPO_STAGING || env.EXPO_LOCAL ? 'STAGING' : 'PRODUCTION';
  const bundleDir = env[EAS_CLI_BUNDLE_DIR_ENV];
  const bundledVersions = bundleDir ? await readBundledVersionsAsync(bundleDir) : undefined;

  try {
    const version = (await fetchEasCliVersionsAsync())[channel];
    const bundled = Object.values(bundledVersions ?? {}).find(entry => entry.version === version);
    return { easCli: bundled ?? { version } };
  } catch {
    return { easCli: bundledVersions?.[channel] ?? { version: EasCliNpmTags[channel] } };
  }
}

async function readBundledVersionsAsync(bundleDir: string): Promise<BundledVersions | undefined> {
  try {
    return {
      STAGING: await readBundledAliasAsync(bundleDir, 'eas-cli-staging'),
      PRODUCTION: await readBundledAliasAsync(bundleDir, 'eas-cli-production'),
    };
  } catch (error: any) {
    if (error.code !== 'MODULE_NOT_FOUND') {
      throw error;
    }
    return undefined;
  }
}

async function readCacheAsync(cacheFile: string): Promise<EasCliResolution | undefined> {
  try {
    return EasCliResolutionZ.parse(JSON.parse(await fs.readFile(cacheFile, 'utf8')));
  } catch {
    return undefined;
  }
}

async function tryWriteCacheAsync(
  cacheFile: string,
  resolution: EasCliResolution
): Promise<EasCliResolution> {
  try {
    await fs.writeFile(cacheFile, JSON.stringify(resolution), { flag: 'wx' });
    return resolution;
  } catch (error: any) {
    if (error.code === 'EEXIST') {
      const cachedResolution = await readCacheAsync(cacheFile);
      if (cachedResolution) {
        return cachedResolution;
      }
    }
  }
  return resolution;
}

async function readBundledAliasAsync(
  bundleDir: string,
  alias: string
): Promise<{ binPath: string; version: string }> {
  const packageJsonPath = require.resolve(`${alias}/package.json`, { paths: [bundleDir] });
  const { version } = JSON.parse(await fs.readFile(packageJsonPath, 'utf8'));
  return { binPath: require.resolve(`${alias}/bin/run`, { paths: [bundleDir] }), version };
}
