import { commands } from '../utils/processes';
import { updateLauncherStateAsync, waitForLauncherStateAsync } from '../utils/state';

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

  const current = await waitForLauncherStateAsync(
    bootUuid,
    current =>
      current?.status === 'disabled' ||
      (current?.status === 'stopping' &&
        current.engine === undefined &&
        current.launcherVersion === '27.6.0' &&
        current.error === LEGACY_CLEANUP_ERROR),
    140_000
  );
  if (current?.status === 'disabled') {
    return 0;
  }
  if (
    current?.status !== 'stopping' ||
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
  const signalsSent = results.filter(
    result => result.status === 'fulfilled' && result.value
  ).length;
  const forceKillFailed = results.some(result => result.status === 'rejected');
  const count = signalsSent ? ` Sent SIGKILL to ${signalsSent} of the recorded processes.` : '';
  const error = forceKillFailed ? ' Could not inspect or kill all recorded warm processes.' : '';
  throw new Error(`${LEGACY_CLEANUP_ERROR}${count}${error}`);
}

async function killRecordedProcessAsync(pid?: number, startTime?: string): Promise<boolean> {
  const uid = process.getuid?.();
  if (pid === undefined || !startTime || pid === process.pid || uid === undefined) {
    return false;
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
  const match = /^\s*(\d+)\s+(.+?)\s*$/.exec(identity);
  if (match?.[1] !== String(uid) || match[2] !== startTime) {
    return false;
  }
  try {
    return process.kill(pid, 'SIGKILL');
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ESRCH') {
      return false;
    }
    throw error;
  }
}
