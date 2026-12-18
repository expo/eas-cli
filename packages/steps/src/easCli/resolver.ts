import { EasCliVersions, Env, fetchEasCliVersionsAsync } from '@expo/eas-build-job';
import fs from 'fs/promises';
import path from 'path';
import { z } from 'zod';

import { EAS_CLI_DIR_ENV, EAS_CLI_TARBALL_BASE_URL_ENV } from './envVars';
import { installEasCliTarballAsync } from './tarball';
import { spawnAsync } from '../utils/shell/spawn';

const NPM_VIEW_TIMEOUT_MS = 30_000;

const EasCliResolutionZ = z.object({ binPath: z.string().optional(), version: z.string() });
type EasCliResolution = z.infer<typeof EasCliResolutionZ>;

export async function resolveEasCliAsync({ env }: { env: Env }): Promise<EasCliResolution> {
  const easCliDir = env[EAS_CLI_DIR_ENV];
  if (!easCliDir) {
    return await resolveWithoutCacheAsync(env);
  }

  const cacheFile = path.join(easCliDir, 'resolution.json');
  const cached = await readCacheAsync(cacheFile);
  if (cached) {
    return cached;
  }

  const resolution = await resolveWithoutCacheAsync(env);
  return await tryWriteCacheAsync(cacheFile, resolution);
}

async function resolveWithoutCacheAsync(env: Env): Promise<EasCliResolution> {
  const version =
    (await tryFetchChannelVersionAsync(env)) ?? (await tryFetchLatestVersionAsync(env));
  if (!version) {
    return { version: 'latest' };
  }

  const baseUrl = env[EAS_CLI_TARBALL_BASE_URL_ENV];
  const easCliDir = env[EAS_CLI_DIR_ENV];
  if (!baseUrl || !easCliDir) {
    return { version };
  }

  try {
    const binPath = await installEasCliTarballAsync({ baseUrl, easCliDir, version });
    return { binPath, version };
  } catch {
    return { version };
  }
}

async function tryFetchChannelVersionAsync(env: Env): Promise<string | undefined> {
  const channel: keyof EasCliVersions =
    env.EXPO_STAGING || env.EXPO_LOCAL ? 'STAGING' : 'PRODUCTION';
  try {
    return (await fetchEasCliVersionsAsync())[channel];
  } catch {
    return undefined;
  }
}

async function tryFetchLatestVersionAsync(env: Env): Promise<string | undefined> {
  try {
    const { stdout } = await spawnAsync('npm', ['view', 'eas-cli@latest', 'version', '--json'], {
      env,
      stdio: 'pipe',
      timeout: NPM_VIEW_TIMEOUT_MS,
    });
    return z.string().parse(JSON.parse(stdout));
  } catch {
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
  let tmpDir: string | undefined;
  try {
    await fs.mkdir(path.dirname(cacheFile), { recursive: true });
    tmpDir = await fs.mkdtemp(`${cacheFile}.`);
    const tmpCacheFile = path.join(tmpDir, path.basename(cacheFile));
    await fs.writeFile(tmpCacheFile, JSON.stringify(resolution));
    await fs.link(tmpCacheFile, cacheFile);
    return resolution;
  } catch {
    return (await readCacheAsync(cacheFile)) ?? resolution;
  } finally {
    if (tmpDir) {
      await fs.rm(tmpDir, { recursive: true, force: true });
    }
  }
}
