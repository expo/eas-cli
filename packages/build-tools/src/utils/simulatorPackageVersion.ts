import { type BuildStepEnv } from '@expo/steps';
import spawn from '@expo/turtle-spawn';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import semver from 'semver';
import { z } from 'zod';

const PackageNames = {
  'serve-sim': '@expo/serve-sim',
  'agent-device': 'agent-device',
  argent: '@swmansion/argent',
  appium: 'appium',
};

const KNOWN_NON_REGISTRY_SCHEME =
  /^(?:https?:\/\/|ssh:\/\/|file:|npm:|git(?:\+(?:https?|ssh|file|rsync|ftp))?:|github:|gitlab:|bitbucket:|gist:|sourcehut:)/i;
const LOCAL_PATH_PREFIX = /^(?:\.|\/|~\/|[a-zA-Z]:[/\\])/;
const ANY_SCHEME = /^[a-z][a-z0-9+.-]*:/i;
const ARCHIVE_EXTENSION = /\.(?:tgz|tar\.gz|tar)$/i;

/** Resolve a request once, so comparison and installation use the same version. */
export async function resolveSimulatorPackageVersionAsync(
  engine: keyof typeof PackageNames,
  requested: string,
  { env, signal }: { env: BuildStepEnv; signal?: AbortSignal }
): Promise<string> {
  signal?.throwIfAborted();
  const exact = semver.parse(requested);
  if (exact) {
    return exact.version + (exact.build.length ? `+${exact.build.join('.')}` : '');
  }
  // A tarball URL, file, directory, git, or alias spec has no registry version, and `npm view`
  // rejects it. Pass it through: warm session claiming skips non-semver specs and starts cold,
  // where the installer handles the spec as given.
  if (isNonRegistrySpec(requested)) {
    return requested;
  }
  // With --prefer-online npm can still serve stale metadata on network failure.
  // A stale tag here could downgrade the VM's running agent-device daemon.
  const cache =
    engine === 'agent-device'
      ? await fs.mkdtemp(path.join(os.tmpdir(), 'agent-device-version-'))
      : undefined;
  let stdout: string;
  try {
    signal?.throwIfAborted();
    ({ stdout } = await spawn(
      'npm',
      [
        'view',
        `${PackageNames[engine]}@${requested}`,
        'version',
        '--json',
        '--prefer-online',
        '--prefer-offline=false',
        '--offline=false',
        '--fetch-retries=0',
        ...(cache ? [`--cache=${cache}`] : []),
      ],
      { env, signal, stdio: 'pipe', timeout: 30_000 }
    ));
  } finally {
    if (cache) {
      await fs.rm(cache, { recursive: true, force: true });
    }
  }
  signal?.throwIfAborted();
  const version = z.string().refine(value => semver.valid(value) !== null);
  const versions = z.union([version, z.array(version)]).parse(JSON.parse(stdout));
  const candidates = typeof versions === 'string' ? [versions] : versions;
  const resolved = semver.rsort(candidates)[0];
  if (!resolved) {
    throw new Error(`Could not resolve the requested ${engine} package version.`);
  }
  return resolved;
}

/**
 * True for specs with no registry version (tarball URLs, files, directories, git specs, and `npm:`
 * aliases). False for semver ranges, dist-tags, and unrecognized/malformed specs so `npm view`
 * resolves or reports an error for them.
 */
function isNonRegistrySpec(requested: string): boolean {
  const trimmed = requested.trim();
  if (KNOWN_NON_REGISTRY_SCHEME.test(trimmed) || LOCAL_PATH_PREFIX.test(trimmed)) {
    return true;
  }
  if (ANY_SCHEME.test(trimmed)) {
    return false;
  }
  return ARCHIVE_EXTENSION.test(trimmed) || trimmed.includes('/');
}
