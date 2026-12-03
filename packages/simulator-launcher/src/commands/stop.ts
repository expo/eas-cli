import { execFileSync } from 'node:child_process';
import {
  type LauncherState,
  updateLauncherStateAsync,
  waitForLauncherStateAsync,
} from '../utils/state';

// The controller writes this error to state when its cleanup fails.
const CLEANUP_ERROR =
  'Warm Simulator cleanup could not be confirmed; services or devices may still be running.';

export async function stopAsync(bootUuid: string): Promise<number> {
  const state = await updateLauncherStateAsync(bootUuid, current =>
    !current || current.status === 'disabled'
      ? { ...current, bootUuid, status: 'disabled' }
      : { ...current, status: 'stopping' }
  );
  if (state.status === 'disabled') {
    return 0;
  }

  const unclaimed = state.engine === undefined;
  const terminal = await waitForLauncherStateAsync(
    bootUuid,
    current => current?.status === 'disabled' || (unclaimed && isUnclaimedCleanupFailure(current)),
    140_000
  );
  if (terminal?.status === 'disabled') {
    return 0;
  }

  let failure = CLEANUP_ERROR;
  const current = await updateLauncherStateAsync(bootUuid, latest => {
    if (latest?.status === 'disabled') {
      return latest;
    }
    if (
      !latest ||
      !isUnclaimedCleanupFailure(latest) ||
      latest.controllerPid !== state.controllerPid ||
      latest.controllerStartTime !== state.controllerStartTime
    ) {
      throw new Error(failure);
    }

    // Keep the controller from taking the state lock while verifying and signaling the PIDs.
    const outcomes = [
      killRecordedProcess(latest.controllerPid, latest.controllerStartTime),
      killRecordedProcess(latest.server?.pid, latest.server?.nativeStartTime),
    ];
    const signalsSent = outcomes.filter(outcome => outcome === 'signaled').length;
    if (signalsSent) {
      failure += ` Sent SIGKILL to ${signalsSent} of the recorded processes.`;
    }
    if (outcomes.includes('identity-mismatch')) {
      failure += ' Skipped recorded processes whose identity did not match.';
    }
    if (outcomes.includes('failed')) {
      failure += ' Could not inspect or kill all recorded warm processes.';
    }
    // The PIDs cover only part of the warm session, so forced cleanup leaves cold startup blocked.
    return latest;
  });
  if (current.status !== 'disabled') {
    throw new Error(failure);
  }
  return 0;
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
