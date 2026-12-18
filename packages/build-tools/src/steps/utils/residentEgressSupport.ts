import type { BuildStepEnv } from '@expo/steps';
import spawn from '@expo/turtle-spawn';

import {
  PackageManager,
  resolveConfiguredPackageManager,
  resolvePackageExec,
} from '../../utils/packageManager';

export async function probeResidentEgressAsync(
  version: string,
  { env, signal }: { env: BuildStepEnv; signal?: AbortSignal }
): Promise<{ supported: true } | { supported: false; reason: string }> {
  signal?.throwIfAborted();
  const { command, args } = resolvePackageExec(
    resolveConfiguredPackageManager(env, PackageManager.NPM),
    [`@expo/serve-sim@${version}`, '--egress-guard-support']
  );
  const timeout = AbortSignal.timeout(30_000);
  try {
    const { stdout } = await spawn(command, args, {
      env,
      stdio: 'pipe',
      signal: signal ? AbortSignal.any([signal, timeout]) : timeout,
    });
    signal?.throwIfAborted();
    return stdout.trim() === 'resident-egress-v1'
      ? { supported: true }
      : { supported: false, reason: 'The package did not report resident guard support.' };
  } catch (error) {
    signal?.throwIfAborted();
    if (timeout.aborted) {
      return { supported: false, reason: 'The support check timed out after 30 seconds.' };
    }
    if (
      error instanceof Error &&
      'stderr' in error &&
      typeof error.stderr === 'string' &&
      /unknown option.*--egress-guard-support/i.test(error.stderr)
    ) {
      return {
        supported: false,
        reason: 'This release does not recognize --egress-guard-support.',
      };
    }
    return { supported: false, reason: 'The serve-sim support check failed.' };
  }
}
