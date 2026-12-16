import { execFileSync } from 'node:child_process';

import { isProcessRunning } from '../utils/processes';
import {
  type LauncherState,
  LauncherStateTimeoutError,
  updateLauncherStateAsync,
  waitForLauncherStateAsync,
} from '../utils/state';

// The controller writes this error to state when its cleanup fails.
const CLEANUP_ERROR =
  'Warm Simulator cleanup could not be confirmed; services or devices may still be running.';
const BACKGROUND_STOP_WAIT_MS = 30_000;
const STOP_WAIT_MS = 140_000;

export async function stopAsync(bootUuid: string): Promise<number> {
  const startedAt = Date.now();
  const state = await updateLauncherStateAsync(bootUuid, current =>
    !current || current.status === 'disabled'
      ? { ...current, bootUuid, status: 'disabled' }
      : { ...current, status: 'stopping' }
  );
  if (state.status === 'disabled') {
    return 0;
  }
  // Build-tools also stops unclaimed sessions before falling back to cold startup. That caller
  // needs a successful exit, so only the worker's background stop can opt into recovery.
  const background =
    process.env.EAS_WARM_SIMULATOR_BACKGROUND_STOP === '1' && state.engine === undefined;
  // During startup the controller can own devices before it publishes its start time.
  const { controllerPid, controllerStartTime } = state;
  const canInterrupt =
    background && controllerPid !== undefined && controllerStartTime !== undefined;
  const waitMs = canInterrupt
    ? Math.max(0, startedAt + BACKGROUND_STOP_WAIT_MS - Date.now())
    : STOP_WAIT_MS;
  let result = await waitForLauncherStateAsync(bootUuid, isTerminal, waitMs).catch(async error => {
    if (!canInterrupt || !(error instanceof LauncherStateTimeoutError)) {
      throw error;
    }
    return await interruptControllerAsync(state, controllerPid, startedAt + STOP_WAIT_MS);
  });

  if (background && isCleanupFailure(result) && !result?.forcedStopAttempted) {
    result = await updateStoppingStateAsync(state, latest => {
      if (!isCleanupFailure(latest)) {
        throw new Error('Warm Simulator cleanup failure changed before force-stop could run.');
      }
      return finishForceStop(
        latest,
        killRecordedProcess(latest.controllerPid, latest.controllerStartTime)
      );
    });
  }
  if (result?.status === 'disabled') {
    return 0;
  }
  if (result?.forcedStopAttempted) {
    throw new Error(`[WARM_SIMULATOR_CLEANUP_UNCONFIRMED] ${result.error ?? CLEANUP_ERROR}`);
  }
  throw new Error(CLEANUP_ERROR);
}

function isTerminal(state: LauncherState | undefined): boolean {
  return (
    state?.status === 'disabled' || state?.forcedStopAttempted === true || isCleanupFailure(state)
  );
}

// The controller reports CLEANUP_ERROR after all shutdown attempts settle. On timeout it can
// still issue shutdown, so wait for it to exit before touching the server or releasing the job.
async function interruptControllerAsync(
  state: LauncherState,
  pid: number,
  deadline: number
): Promise<LauncherState | undefined> {
  let signaled = false;
  const result = await updateStoppingStateAsync(state, latest => {
    if (isCleanupFailure(latest)) {
      return latest;
    }
    const controller = killRecordedProcess(pid, latest.controllerStartTime);
    if (!isProcessRunning(pid)) {
      return finishForceStop(latest, controller);
    }
    signaled = controller === 'signaled';
    return latest;
  });
  if (isTerminal(result)) {
    return result;
  }

  // Poll outside the lock so a controller we couldn't stop can still publish its own result.
  const settled = await waitForLauncherStateAsync(
    state.bootUuid,
    current => isTerminal(current) || (signaled && !isProcessRunning(pid)),
    Math.max(0, deadline - Date.now())
  );
  if (isTerminal(settled)) {
    return settled;
  }
  return await updateStoppingStateAsync(state, latest => finishForceStop(latest, 'signaled'));
}

async function updateStoppingStateAsync(
  state: LauncherState,
  update: (latest: LauncherState) => LauncherState
): Promise<LauncherState> {
  const lockWait = new AbortController();
  const lockTimer = setTimeout(
    () =>
      lockWait.abort(
        new Error('Timed out waiting for the Simulator state lock before force-stopping.')
      ),
    3_000
  );
  return await updateLauncherStateAsync(
    state.bootUuid,
    latest => {
      lockWait.signal.throwIfAborted();
      // Once signaling starts, publish the result even if the lock-wait deadline passes.
      clearTimeout(lockTimer);
      if (latest?.status === 'disabled' || latest?.forcedStopAttempted) {
        return latest;
      }
      if (
        latest?.status !== 'stopping' ||
        latest.engine !== undefined ||
        latest.controllerPid !== state.controllerPid ||
        latest.controllerStartTime !== state.controllerStartTime
      ) {
        throw new Error('Warm Simulator state changed before force-stop could run.');
      }

      return update(latest);
    },
    lockWait.signal
  ).finally(() => clearTimeout(lockTimer));
}

function finishForceStop(
  latest: LauncherState,
  controller: ReturnType<typeof killRecordedProcess>
): LauncherState {
  const outcomes = [
    controller,
    killRecordedProcess(latest.server?.pid, latest.server?.nativeStartTime),
  ];
  let warning = isCleanupFailure(latest)
    ? CLEANUP_ERROR
    : 'Graceful warm Simulator cleanup timed out after 30 seconds.';
  const signalsSent = outcomes.filter(outcome => outcome === 'signaled').length;
  if (signalsSent) {
    warning += ` Sent SIGKILL to ${signalsSent} of the recorded processes.`;
  }
  if (outcomes.includes('identity-mismatch')) {
    warning += ' Skipped recorded processes whose identity did not match.';
  }
  if (outcomes.includes('missing-start-time')) {
    warning += ' Skipped recorded processes without a start time.';
  }
  if (outcomes.includes('failed')) {
    warning += ' Could not inspect or kill all recorded warm processes.';
  }
  // A force-stop attempt is distinct from the controller's confirmation of complete cleanup.
  return { ...latest, forcedStopAttempted: true, error: warning };
}

function isCleanupFailure(state: LauncherState | undefined): boolean {
  return state?.status === 'stopping' && state.error === CLEANUP_ERROR;
}

function killRecordedProcess(
  pid?: number,
  startTime?: string
): 'signaled' | 'identity-mismatch' | 'missing-start-time' | 'failed' | undefined {
  const uid = process.getuid?.();
  if (pid === undefined || pid === process.pid || uid === undefined) {
    return;
  }
  if (startTime === undefined) {
    return 'missing-start-time';
  }
  try {
    const identity = execFileSync('/bin/ps', ['-p', String(pid), '-o', 'uid=', '-o', 'lstart='], {
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'ignore'],
      timeout: 1_000,
      killSignal: 'SIGKILL',
    });
    const match = /^\s*(\d+)\s+(.+?)\s*$/.exec(identity);
    if (match?.[1] !== String(uid) || match[2] !== startTime) {
      return 'identity-mismatch';
    }
    return process.kill(pid, 'SIGKILL') ? 'signaled' : undefined;
  } catch (error) {
    const { code, status } = error as NodeJS.ErrnoException & { status?: number };
    return code === 'ESRCH' || status === 1 ? undefined : 'failed';
  }
}
