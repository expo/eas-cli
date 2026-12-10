import type { BuildStepEnv } from '@expo/steps';
import spawn from '@expo/turtle-spawn';

import {
  PackageManager,
  resolveConfiguredPackageManager,
  resolvePackageExec,
} from '../../utils/packageManager';

export async function serveSimSupportsLocalEgressAsync(
  version: string,
  { env, signal }: { env: BuildStepEnv; signal?: AbortSignal }
): Promise<boolean> {
  signal?.throwIfAborted();
  const { command, args } = resolvePackageExec(
    resolveConfiguredPackageManager(env, PackageManager.NPM),
    [`@expo/serve-sim@${version}`, '--egress-guard-support']
  );
  try {
    const { stdout } = await spawn(command, args, { env, signal, stdio: 'pipe', timeout: 30_000 });
    signal?.throwIfAborted();
    return stdout.trim() === 'resident-egress-v1';
  } catch {
    signal?.throwIfAborted();
    return false;
  }
}
