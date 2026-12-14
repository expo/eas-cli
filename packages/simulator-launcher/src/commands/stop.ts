import { execFileSync } from 'node:child_process';
import {
  type LauncherState,
  LauncherStateTimeoutError,
  updateLauncherStateAsync,
  waitForLauncherStateAsync,
} from '../utils/state';

// The controller writes this error to state when its cleanup fails.
const CLEANUP_ERROR =
  'Warm Simulator cleanup could not be confirmed; services or devices may still be running.';
const GRACEFUL_STOP_WAIT_MS = 30_000;
const CLAIMED_STOP_WAIT_MS = 140_000;

export async function stopAsync(bootUuid: string): Promise<number> {
  const deadline = Date.now() + GRACEFUL_STOP_WAIT_MS;
  const state = await updateLauncherStateAsync(bootUuid, current =>
    !current || current.status === 'disabled'
      ? { ...current, bootUuid, status: 'disabled' }
      : { ...current, status: 'stopping' }
  );
  if (state.status === 'disabled') {
    return 0;
  }
  // Claim records the engine before adoption. Preserve the recording finalization window.
  if (state.engine !== undefined) {
    const claimedTerminal = await waitForLauncherStateAsync(
      bootUuid,
      current => current?.status === 'disabled' || isCleanupFailure(current),
      CLAIMED_STOP_WAIT_MS
    );
    if (isCleanupFailure(claimedTerminal)) {
      throw new Error(CLEANUP_ERROR);
    }
    return 0;
  }

  const terminal = await waitForLauncherStateAsync(
    bootUuid,
    current =>
      current?.status === 'disabled' ||
      current?.forcedStopAttempted === true ||
      isCleanupFailure(current),
    Math.max(0, deadline - Date.now())
  ).catch(error => {
    if (error instanceof LauncherStateTimeoutError) {
      return undefined;
    }
    throw error;
  });
  if (terminal?.status === 'disabled') {
    return 0;
  }
  if (terminal?.forcedStopAttempted) {
    throw cleanupUnconfirmed(terminal.error ?? CLEANUP_ERROR);
  }

  const timedOut = terminal === undefined;
  let warning = timedOut
    ? 'Graceful warm Simulator cleanup timed out after 30 seconds.'
    : CLEANUP_ERROR;
  const lockWait = new AbortController();
  const lockTimer = setTimeout(
    () =>
      lockWait.abort(
        new Error('Timed out waiting for the Simulator state lock before force-stopping.')
      ),
    3_000
  );
  const result = await updateLauncherStateAsync(
    bootUuid,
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
        (!timedOut && !isCleanupFailure(latest)) ||
        latest.controllerPid !== state.controllerPid ||
        latest.controllerStartTime !== state.controllerStartTime
      ) {
        throw new Error('Warm Simulator state changed before force-stop could run.');
      }

      // Keep the controller from taking the state lock while verifying and signaling the PIDs.
      const outcomes = [
        killRecordedProcess(latest.controllerPid, latest.controllerStartTime),
        killRecordedProcess(latest.server?.pid, latest.server?.nativeStartTime),
      ];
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
    },
    lockWait.signal
  ).finally(() => clearTimeout(lockTimer));
  if (result.status !== 'disabled') {
    throw cleanupUnconfirmed(result.error ?? warning);
  }
  return 0;
}

function cleanupUnconfirmed(message: string): Error {
  return new Error(`[WARM_SIMULATOR_CLEANUP_UNCONFIRMED] ${message}`);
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
