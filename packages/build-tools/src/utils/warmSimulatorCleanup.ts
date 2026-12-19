import { SystemError } from '@expo/eas-build-job';
import spawn from '@expo/turtle-spawn';
import { existsSync } from 'node:fs';
import fs from 'node:fs/promises';
import { setTimeout as sleepAsync } from 'node:timers/promises';

import { isProcessRunning } from './processes';

const LAUNCHER_STATE_FILE = '/tmp/expo-simulator-startup.json';
const STARTUP_SCRIPT = '/usr/local/share/vm-tools/startup.sh';
const CONTROLLER_IDENTITY_CHECK_INTERVAL_MS = 1_000;

type WarmSimulatorState = {
  status?: unknown;
  error?: unknown;
  bootUuid?: unknown;
  controllerPid?: unknown;
  controllerStartTime?: unknown;
};

async function readBootUuidAsync(deadline: number, signal?: AbortSignal): Promise<string> {
  const bootUuid = (
    await spawn('/usr/sbin/sysctl', ['-n', 'kern.bootsessionuuid'], {
      signal,
      timeout: Math.max(1, deadline - Date.now()),
    })
  ).stdout.trim();
  if (!bootUuid) {
    throw new SystemError('Could not read the current VM boot ID.');
  }
  return bootUuid;
}

function getNormalizedPsEnv(): NodeJS.ProcessEnv {
  const env: NodeJS.ProcessEnv = { ...process.env, LC_ALL: 'C' };
  delete env.TZ;
  delete env.LC_TIME;
  delete env.LANG;
  return env;
}

async function isControllerRunningAsync(
  pid: number,
  expectedStartTime: string | undefined,
  deadline: number,
  signal?: AbortSignal
): Promise<boolean> {
  if (!isProcessRunning(pid)) {
    return false;
  }
  try {
    const { stdout } = await spawn('/bin/ps', ['-p', String(pid), '-o', 'state=,lstart='], {
      env: getNormalizedPsEnv(),
      signal,
      timeout: Math.min(5_000, Math.max(1, deadline - Date.now())),
      killSignal: 'SIGKILL',
    });
    const trimmed = stdout.trim();
    if (!trimmed) {
      return false;
    }
    const match = trimmed.match(/^(\S+)\s+(.+)$/);
    if (!match) {
      return !trimmed.startsWith('Z');
    }
    const [, procState, startTime] = match;
    if (procState.startsWith('Z')) {
      return false;
    }
    if (expectedStartTime !== undefined && startTime.trim() !== expectedStartTime.trim()) {
      return false;
    }
    return true;
  } catch (error) {
    signal?.throwIfAborted();
    if ((error as { status?: unknown })?.status === 1) {
      return false;
    }
    // Unexpected ps errors cannot prove the controller exited; keep polling until the deadline.
    return true;
  }
}

/**
 * The worker stops warmup in the background for a job that does not use the warm Simulator. Wait
 * here, before the job changes a Simulator, until the launcher records that its cleanup finished.
 */
export async function waitForWarmSimulatorCleanupAsync(
  env: NodeJS.ProcessEnv,
  {
    timeoutMs = 150_000,
    pollMs = 250,
    signal,
  }: { timeoutMs?: number; pollMs?: number; signal?: AbortSignal } = {}
): Promise<void> {
  if (process.platform !== 'darwin' || env.EAS_USE_WARM_SIMULATOR === '1') {
    return;
  }
  const deadline = Date.now() + timeoutMs;
  let bootUuid: string | undefined;
  let lastIdentityCheckAt: number | undefined;
  let lastCheckedPid: number | undefined;
  let lastCheckedStartTime: string | undefined;
  for (;;) {
    signal?.throwIfAborted();
    let state: WarmSimulatorState;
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
      bootUuid ??= await readBootUuidAsync(deadline, signal);
      if (state.bootUuid === bootUuid) {
        return;
      }
    }
    if (
      typeof state.status === 'string' &&
      state.status !== 'disabled' &&
      typeof state.bootUuid === 'string' &&
      typeof state.controllerPid === 'number' &&
      Number.isSafeInteger(state.controllerPid) &&
      state.controllerPid > 1
    ) {
      bootUuid ??= await readBootUuidAsync(deadline, signal);
      if (state.bootUuid === bootUuid) {
        const expectedStartTime =
          typeof state.controllerStartTime === 'string' ? state.controllerStartTime : undefined;
        const now = Date.now();
        const shouldVerifyIdentity =
          lastIdentityCheckAt === undefined ||
          state.controllerPid !== lastCheckedPid ||
          expectedStartTime !== lastCheckedStartTime ||
          now - lastIdentityCheckAt >= CONTROLLER_IDENTITY_CHECK_INTERVAL_MS;
        let running: boolean;
        if (shouldVerifyIdentity) {
          lastIdentityCheckAt = now;
          lastCheckedPid = state.controllerPid;
          lastCheckedStartTime = expectedStartTime;
          running = await isControllerRunningAsync(
            state.controllerPid,
            expectedStartTime,
            deadline,
            signal
          );
        } else {
          running = isProcessRunning(state.controllerPid);
        }
        if (!running) {
          // Recheck state after observing controller exit so a final disabled write is not missed.
          let latest: WarmSimulatorState = {};
          try {
            latest = JSON.parse(await fs.readFile(LAUNCHER_STATE_FILE, 'utf8'));
          } catch {}
          if (latest.status === 'disabled' && latest.bootUuid === bootUuid) {
            return;
          }
          const detail =
            typeof latest.error === 'string'
              ? latest.error
              : typeof state.error === 'string'
                ? state.error
                : undefined;
          throw new SystemError(
            `Warm Simulator cleanup did not finish${detail ? ` (${detail})` : ''}; the Simulator cannot be used.`
          );
        }
        if (shouldVerifyIdentity && Date.now() >= deadline) {
          // Re-read if ps consumed the remaining budget so a completed disabled write is not missed.
          let latest: WarmSimulatorState = {};
          try {
            latest = JSON.parse(await fs.readFile(LAUNCHER_STATE_FILE, 'utf8'));
          } catch {}
          if (latest.status === 'disabled' && latest.bootUuid === bootUuid) {
            return;
          }
        }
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
