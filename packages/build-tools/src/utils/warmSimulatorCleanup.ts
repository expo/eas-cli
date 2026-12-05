import { SystemError } from '@expo/eas-build-job';
import spawn from '@expo/turtle-spawn';
import { once } from 'node:events';
import { existsSync } from 'node:fs';
import fs from 'node:fs/promises';
import { setTimeout as sleepAsync } from 'node:timers/promises';

const LAUNCHER_STATE_FILE = '/tmp/expo-simulator-startup.json';
const STARTUP_SCRIPT = '/usr/local/share/vm-tools/startup.sh';

type WarmSimulatorCleanupResult = 'unconfirmed' | void;

let workerStop: Promise<WarmSimulatorCleanupResult> | undefined;

/** A worker handles one job and runs the launcher stop command in the background. */
export function setWarmSimulatorStop(stop: Promise<WarmSimulatorCleanupResult> | undefined): void {
  workerStop = stop;
  // The job might never use a Simulator. Observe errors even when nobody joins the stop.
  void stop?.catch(() => {});
}

/**
 * Join the worker's stop before using a cold Simulator. Without a worker, wait for the launcher
 * to record that cleanup finished.
 */
export async function waitForWarmSimulatorCleanupAsync(
  env: NodeJS.ProcessEnv,
  {
    timeoutMs = 150_000,
    pollMs = 250,
    signal,
  }: { timeoutMs?: number; pollMs?: number; signal?: AbortSignal } = {}
): Promise<WarmSimulatorCleanupResult> {
  if (process.platform !== 'darwin' || env.EAS_USE_WARM_SIMULATOR === '1') {
    return;
  }
  if (workerStop) {
    signal?.throwIfAborted();
    if (!signal) {
      return await workerStop;
    }
    const listener = new AbortController();
    try {
      const result = await Promise.race([
        workerStop,
        once(signal, 'abort', { signal: listener.signal }).then(() => signal.throwIfAborted()),
      ]);
      signal.throwIfAborted();
      return result;
    } finally {
      listener.abort();
    }
  }
  const deadline = Date.now() + timeoutMs;
  let bootUuid: string | undefined;
  for (;;) {
    signal?.throwIfAborted();
    let state: { status?: unknown; error?: unknown; bootUuid?: unknown };
    try {
      state = JSON.parse(await fs.readFile(LAUNCHER_STATE_FILE, 'utf8'));
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'ENOENT' && !existsSync(STARTUP_SCRIPT)) {
        return;
      }
      // Warmup may still be loading; only disabled confirms cleanup on an enabled VM.
      state = {};
    }
    if (state.status === 'disabled' && typeof state.bootUuid === 'string') {
      bootUuid ??= (
        await spawn('/usr/sbin/sysctl', ['-n', 'kern.bootsessionuuid'], {
          signal,
          timeout: Math.max(1, deadline - Date.now()),
        })
      ).stdout.trim();
      if (!bootUuid) {
        throw new SystemError('Could not read the current VM boot ID.');
      }
      if (state.bootUuid === bootUuid) {
        return;
      }
    }
    if (Date.now() >= deadline) {
      throw new SystemError(
        `Warm Simulator cleanup did not finish${typeof state.error === 'string' ? ` (${state.error})` : ''}; the Simulator cannot be used.`
      );
    }
    // The signal is checked at each poll, so a cancelled job stops within one interval.
    await sleepAsync(pollMs);
  }
}
