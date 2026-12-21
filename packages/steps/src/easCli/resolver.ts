import { EasCliVersions, Env, fetchEasCliVersionsAsync } from '@expo/eas-build-job';
import fs from 'fs/promises';
import path from 'path';
import { z } from 'zod';

import { installEasCliTarballAsync } from './tarball';
import { getErrorMessage } from '../utils/getErrorMessage';
import { spawnAsync } from '../utils/shell/spawn';

const NPM_VIEW_TIMEOUT_MS = 30_000;

const EasCliResolutionZ = z.object({
  binPath: z.string().optional(),
  version: z.string().optional(),
  fallbackReasons: z.array(z.string()),
});
type EasCliResolution = z.infer<typeof EasCliResolutionZ>;

interface EasCliResolverOptions {
  channel: keyof EasCliVersions;
  easCliDir?: string;
  tarballBaseUrl?: string;
  env: Env;
}

export async function resolveEasCliAsync(
  options: EasCliResolverOptions
): Promise<EasCliResolution> {
  const { easCliDir } = options;
  if (!easCliDir) {
    return await resolveWithoutCacheAsync(options);
  }

  const cached = await readResolutionAsync(easCliDir);
  if (cached) {
    return cached;
  }

  const resolution = await resolveWithoutCacheAsync(options);
  return await tryWriteCacheAsync(easCliDir, resolution);
}

export async function readEasCliFallbacksAsync({
  easCliDir,
}: {
  easCliDir: string;
}): Promise<{ version?: string; ranFromTarball: boolean; reasons: string[] } | undefined> {
  const resolution = await readResolutionAsync(easCliDir);
  if (!resolution?.fallbackReasons.length) {
    return undefined;
  }
  return {
    version: resolution.version,
    ranFromTarball: resolution.binPath !== undefined,
    reasons: resolution.fallbackReasons,
  };
}

async function readResolutionAsync(easCliDir: string): Promise<EasCliResolution | undefined> {
  try {
    return EasCliResolutionZ.parse(JSON.parse(await fs.readFile(getCacheFile(easCliDir), 'utf8')));
  } catch {
    return undefined;
  }
}

function getCacheFile(easCliDir: string): string {
  return path.join(easCliDir, 'resolution.json');
}

async function resolveWithoutCacheAsync(options: EasCliResolverOptions): Promise<EasCliResolution> {
  const { version, fallbackReasons } = await resolveVersionAsync(options);
  const { easCliDir, tarballBaseUrl } = options;
  if (!version || !tarballBaseUrl || !easCliDir) {
    return { version, fallbackReasons };
  }

  try {
    const binPath = await installEasCliTarballAsync({
      baseUrl: tarballBaseUrl,
      easCliDir,
      version,
    });
    return { binPath, version, fallbackReasons };
  } catch (error: any) {
    return { version, fallbackReasons: [...fallbackReasons, error.message] };
  }
}

async function resolveVersionAsync(
  options: EasCliResolverOptions
): Promise<{ version?: string; fallbackReasons: string[] }> {
  const fallbackReasons: string[] = [];
  for (const fetchVersionAsync of [fetchChannelVersionAsync, fetchLatestVersionAsync]) {
    try {
      return { version: await fetchVersionAsync(options), fallbackReasons };
    } catch (error: any) {
      fallbackReasons.push(error.message);
    }
  }
  return { fallbackReasons };
}

async function fetchChannelVersionAsync({ channel }: EasCliResolverOptions): Promise<string> {
  try {
    return (await fetchEasCliVersionsAsync())[channel];
  } catch (error) {
    throw new Error(`Failed to fetch cli-versions.json: ${getErrorMessage(error)}`);
  }
}

async function fetchLatestVersionAsync({ env }: EasCliResolverOptions): Promise<string> {
  try {
    const { stdout } = await spawnAsync('npm', ['view', 'eas-cli@latest', 'version', '--json'], {
      env,
      stdio: 'pipe',
      timeout: NPM_VIEW_TIMEOUT_MS,
    });
    return z.string().parse(JSON.parse(stdout));
  } catch (error) {
    throw new Error(`npm view eas-cli@latest failed: ${getErrorMessage(error)}`);
  }
}

async function tryWriteCacheAsync(
  easCliDir: string,
  resolution: EasCliResolution
): Promise<EasCliResolution> {
  const cacheFile = getCacheFile(easCliDir);
  let tmpDir: string | undefined;
  try {
    await fs.mkdir(easCliDir, { recursive: true });
    tmpDir = await fs.mkdtemp(`${cacheFile}.`);
    const tmpCacheFile = path.join(tmpDir, path.basename(cacheFile));
    await fs.writeFile(tmpCacheFile, JSON.stringify(resolution));
    await fs.link(tmpCacheFile, cacheFile);
    return resolution;
  } catch {
    return (await readResolutionAsync(easCliDir)) ?? resolution;
  } finally {
    if (tmpDir) {
      await fs.rm(tmpDir, { recursive: true, force: true });
    }
  }
}
