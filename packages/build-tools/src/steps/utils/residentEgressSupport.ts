import type { BuildStepEnv } from '@expo/steps';
import spawn from '@expo/turtle-spawn';
import semver from 'semver';

export function residentEgressVersion(env: BuildStepEnv): string | undefined {
  const version = env.SERVE_SIM_RESIDENT_EGRESS_VERSION;
  if (
    version !== undefined &&
    (semver.valid(version) === null || version.trim() !== version || version.startsWith('v'))
  ) {
    throw new Error('SERVE_SIM_RESIDENT_EGRESS_VERSION must be an exact serve-sim version.');
  }
  return version;
}

/** Check the same pinned CLI that will start the device, before changing any device state. */
export async function assertResidentEgressSupportedAsync({
  command,
  args,
  env,
  signal,
}: {
  command: string;
  args: string[];
  env: BuildStepEnv;
  signal?: AbortSignal;
}): Promise<void> {
  const timeout = AbortSignal.timeout(30_000);
  const probeSignal = signal ? AbortSignal.any([signal, timeout]) : timeout;
  try {
    const { stdout } = await spawn(command, [...args, '--egress-guard-support'], {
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
    throw new Error('Could not verify resident egress support in the configured serve-sim.', {
      cause: error,
    });
  }
  throw new Error('The configured serve-sim does not support resident egress.');
}
