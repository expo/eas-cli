import { commands } from '../utils/processes';
import {
  type LauncherState,
  updateLauncherStateAsync,
  waitForLauncherStateAsync,
} from '../utils/state';

// The controller baked into the warm image reports terminal failure with this error.
const LEGACY_CLEANUP_ERROR =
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

  const terminal = await waitForLauncherStateAsync(
    bootUuid,
    current => current?.status === 'disabled' || isLegacyCleanupFailure(current),
    140_000
  );
  if (terminal?.status === 'disabled') {
    return 0;
  }
  // A reader can see the terminal record before the controller releases its write lock.
  const current = await updateLauncherStateAsync(bootUuid, latest => {
    if (!latest) {
      throw new Error(LEGACY_CLEANUP_ERROR);
    }
    return latest;
  });
  if (current.status === 'disabled') {
    return 0;
  }
  if (
    !isLegacyCleanupFailure(current) ||
    current.controllerPid !== state.controllerPid ||
    current.controllerStartTime !== state.controllerStartTime
  ) {
    throw new Error(LEGACY_CLEANUP_ERROR);
  }
  const results = await Promise.allSettled([
    killRecordedProcessAsync(current.controllerPid, current.controllerStartTime),
    killRecordedProcessAsync(current.server?.pid, current.server?.nativeStartTime),
  ]);
  // Other tools and Simulator ownership cannot be recovered from the recorded PIDs.
  const outcomes = results.map(result => (result.status === 'fulfilled' ? result.value : 'failed'));
  const signalsSent = outcomes.filter(outcome => outcome === 'signaled').length;
  const count = signalsSent ? ` Sent SIGKILL to ${signalsSent} of the recorded processes.` : '';
  const mismatch = outcomes.includes('identity-mismatch')
    ? ' Skipped recorded processes whose identity did not match.'
    : '';
  const error = outcomes.includes('failed')
    ? ' Could not inspect or kill all recorded warm processes.'
    : '';
  throw new Error(`${LEGACY_CLEANUP_ERROR}${count}${mismatch}${error}`);
}

function isLegacyCleanupFailure(state: LauncherState | undefined): boolean {
  return (
    state?.status === 'stopping' &&
    state.engine === undefined &&
    state.launcherVersion === '27.6.0' &&
    state.error === LEGACY_CLEANUP_ERROR
  );
}

async function killRecordedProcessAsync(
  pid?: number,
  startTime?: string
): Promise<'signaled' | 'identity-mismatch' | undefined> {
  const uid = process.getuid?.();
  if (pid === undefined || !startTime || pid === process.pid || uid === undefined) {
    return;
  }
  const identity = await commands
    .runOwnedAsync(
      '/bin/ps',
      ['-p', String(pid), '-o', 'uid=', '-o', 'lstart='],
      AbortSignal.timeout(1_000)
    )
    .catch(error => {
      if (error.code === 1) {
        return ''; // The recorded process has already exited.
      }
      throw error;
    });
  if (!identity) {
    return;
  }
  const match = /^\s*(\d+)\s+(.+?)\s*$/.exec(identity);
  if (match?.[1] !== String(uid) || match[2] !== startTime) {
    return 'identity-mismatch';
  }
  try {
    return process.kill(pid, 'SIGKILL') ? 'signaled' : undefined;
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ESRCH') {
      return;
    }
    throw error;
  }
}
