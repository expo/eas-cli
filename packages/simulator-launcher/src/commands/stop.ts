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
const COLD_START_WAIT_MS = 30_000;

export class WarmSimulatorAlreadyClaimedError extends Error {
  constructor() {
    super('The warm Simulator session has already been claimed.');
  }
}

export async function stopAsync(bootUuid: string): Promise<number> {
  const warning = await stopSessionAsync(bootUuid, false);
  if (warning) {
    throw new Error(warning);
  }
  return 0;
}

/** Request warm cleanup and return a warning if the cold start needs to proceed after force-stop. */
export async function stopForColdStartAsync(bootUuid: string): Promise<string | undefined> {
  return await stopSessionAsync(bootUuid, true);
}

async function stopSessionAsync(
  bootUuid: string,
  forColdStart: boolean
): Promise<string | undefined> {
  const deadline = forColdStart ? Date.now() + COLD_START_WAIT_MS : undefined;
  const state = await updateLauncherStateAsync(bootUuid, current => {
    if (!current || current.status === 'disabled') {
      return { ...current, bootUuid, status: 'disabled' };
    }
    if (forColdStart && isClaimed(current)) {
      throw new WarmSimulatorAlreadyClaimedError();
    }
    return { ...current, status: 'stopping' };
  });
  if (state.status === 'disabled' || (forColdStart && state.forcedStopAttempted)) {
    return;
  }

  const unclaimed = !isClaimed(state);
  const terminal = await waitForLauncherStateAsync(
    bootUuid,
    current =>
      current?.status === 'disabled' ||
      (forColdStart && current?.forcedStopAttempted === true) ||
      (unclaimed && isUnclaimedCleanupFailure(current)),
    deadline === undefined ? 140_000 : Math.max(0, deadline - Date.now())
  ).catch(error => {
    if (forColdStart && error instanceof LauncherStateTimeoutError) {
      return undefined;
    }
    throw error;
  });
  if (terminal?.status === 'disabled' || (forColdStart && terminal?.forcedStopAttempted)) {
    return;
  }

  const timedOut = terminal === undefined;
  let warning = timedOut
    ? 'Graceful warm Simulator cleanup timed out after 30 seconds.'
    : CLEANUP_ERROR;
  let forceAttempted = false;
  await updateLauncherStateAsync(
    bootUuid,
    latest => {
      if (latest?.status === 'disabled') {
        return latest;
      }
      if (forColdStart && latest && isClaimed(latest)) {
        throw new WarmSimulatorAlreadyClaimedError();
      }
      if (forColdStart && latest?.forcedStopAttempted) {
        return latest;
      }
      if (
        latest?.status !== 'stopping' ||
        isClaimed(latest) ||
        (!timedOut && !isUnclaimedCleanupFailure(latest)) ||
        latest.controllerPid !== state.controllerPid ||
        latest.controllerStartTime !== state.controllerStartTime
      ) {
        throw new Error(warning);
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
      if (outcomes.includes('failed')) {
        warning += ' Could not inspect or kill all recorded warm processes.';
      }
      forceAttempted = true;
      // A force-stop attempt is distinct from the controller's confirmation of complete cleanup.
      return forColdStart ? { ...latest, forcedStopAttempted: true, error: warning } : latest;
    },
    forColdStart ? AbortSignal.timeout(3_000) : undefined
  );
  return forceAttempted ? warning : undefined;
}

function isClaimed(state: LauncherState): boolean {
  return state.engine !== undefined || state.status === 'claiming' || state.status === 'claimed';
}

function isUnclaimedCleanupFailure(state: LauncherState | undefined): boolean {
  return (
    state?.status === 'stopping' && state.engine === undefined && state.error === CLEANUP_ERROR
  );
}

function killRecordedProcess(
  pid?: number,
  startTime?: string
): 'signaled' | 'identity-mismatch' | 'failed' | undefined {
  const uid = process.getuid?.();
  if (pid === undefined || !startTime || pid === process.pid || uid === undefined) {
    return;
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
