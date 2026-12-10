import type { BuildStepEnv } from '@expo/steps';
import spawn from '@expo/turtle-spawn';

import {
  PackageManager,
  resolveConfiguredPackageManager,
  resolvePackageExec,
} from '../../utils/packageManager';
import { resolveSimulatorPackageVersionAsync } from '../../utils/simulatorPackageVersion';

/** Run the versioned serve-sim CLI in capability-query mode. The query exits before startup. */
export async function assertServeSimSupportsLocalEgressAsync(
  version: string,
  { env, signal }: { env: BuildStepEnv; signal?: AbortSignal }
): Promise<void> {
  signal?.throwIfAborted();
  const { command, args } = resolvePackageExec(
    resolveConfiguredPackageManager(env, PackageManager.NPM),
    [`@expo/serve-sim@${version}`, '--egress-guard-support']
  );
  const timeout = AbortSignal.timeout(30_000);
  const probeSignal = signal ? AbortSignal.any([signal, timeout]) : timeout;
  try {
    const { stdout } = await spawn(command, args, {
      env,
      stdio: 'pipe',
      signal: probeSignal,
    });
    probeSignal.throwIfAborted();
    if (stdout.trim() === 'resident-egress-v1') {
      return;
    }
  } catch (error) {
    signal?.throwIfAborted();
    throw new Error(
      timeout.aborted
        ? `Checking iOS local egress support in serve-sim ${version} timed out. Retry the job.`
        : `Could not run the iOS local egress check in serve-sim ${version}. Check that the worker can install and run this version, then retry.`,
      { cause: error }
    );
  }
  throw new Error(
    `serve-sim ${version} does not support iOS local egress. Choose a compatible serve-sim release and retry the job.`
  );
}

export async function resolveServeSimVersionForLocalEgressAsync(
  selector: string,
  { env, signal }: { env: BuildStepEnv; signal?: AbortSignal }
): Promise<string> {
  let version: string;
  try {
    version = await resolveSimulatorPackageVersionAsync('serve-sim', selector, { env, signal });
  } catch (error) {
    signal?.throwIfAborted();
    throw new Error(
      'Could not look up the serve-sim version for iOS local egress. Check the requested version and the worker’s npm registry settings, then retry.',
      { cause: error }
    );
  }
  await assertServeSimSupportsLocalEgressAsync(version, { env, signal });
  return version;
}
