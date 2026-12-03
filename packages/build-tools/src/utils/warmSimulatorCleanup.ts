import { SystemError } from '@expo/eas-build-job';
import spawn from '@expo/turtle-spawn';
import { once } from 'node:events';
import { existsSync } from 'node:fs';

const LAUNCHER_STATE_FILE = '/tmp/expo-simulator-startup.json';
const STARTUP_SCRIPT = '/usr/local/share/vm-tools/startup.sh';

export const waitForWarmSimulatorCleanupAsync = createWarmSimulatorCleanup();

/** The worker starts cleanup in the background. Every cold start in its job shares the result. */
export function createWarmSimulatorCleanup() {
  let cleanup: Promise<void> | undefined;
  return async (
    env: NodeJS.ProcessEnv,
    { signal }: { signal?: AbortSignal } = {}
  ): Promise<void> => {
    signal?.throwIfAborted();
    if (process.platform !== 'darwin' || env.EAS_USE_WARM_SIMULATOR === '1') {
      return;
    }
    if (!existsSync(STARTUP_SCRIPT) && !existsSync(LAUNCHER_STATE_FILE)) {
      return;
    }
    const stopping = (cleanup ??= stopWarmSimulatorAsync().catch(error => {
      cleanup = undefined;
      throw error;
    }));
    if (!signal) {
      return await stopping;
    }
    const listener = new AbortController();
    try {
      await Promise.race([
        stopping,
        once(signal, 'abort', { signal: listener.signal }).then(() => signal.throwIfAborted()),
      ]);
      signal.throwIfAborted();
    } finally {
      listener.abort();
    }
  };
}

async function stopWarmSimulatorAsync(): Promise<void> {
  const { stopForColdStartAsync, WarmSimulatorAlreadyClaimedError } =
    await import('@expo/simulator-launcher');
  let warning: string | undefined;
  try {
    const bootUuid = (
      await spawn('/usr/sbin/sysctl', ['-n', 'kern.bootsessionuuid'], {
        signal: AbortSignal.timeout(1_000),
      })
    ).stdout.trim();
    if (!bootUuid) {
      throw new Error('Missing VM boot ID');
    }
    warning = await stopForColdStartAsync(bootUuid);
  } catch (error) {
    if (error instanceof WarmSimulatorAlreadyClaimedError) {
      throw new SystemError(error.message);
    }
    warning = 'Could not verify or stop the warm Simulator processes.';
  }
  if (warning) {
    process.stderr.write(
      `[WARM_SIMULATOR_CLEANUP_UNCONFIRMED] ${warning} Attempting cold Simulator startup.\n`
    );
  }
}
