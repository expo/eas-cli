import {
  createControllerLivenessChecker,
  readLauncherStateAsync,
  updateLauncherStateAsync,
  waitForLauncherStateAsync,
} from '../utils/state';

const DEFAULT_STOP_TIMEOUT_MS = 140_000;
// Adopted sessions allow serve-sim up to 130s to finalize video recordings plus drain and shutdown.
const ADOPTED_STOP_TIMEOUT_MS = 210_000;

export async function stopAsync(bootUuid: string, adopted = false): Promise<number> {
  const state = await updateLauncherStateAsync(bootUuid, current =>
    !current || current.status === 'disabled'
      ? { ...current, bootUuid, status: 'disabled' }
      : {
          ...current,
          ...(adopted && (current.status === 'claimed' || current.status === 'stopping')
            ? { adoptionStarted: true }
            : {}),
          status: 'stopping',
        }
  );
  if (state.status !== 'disabled') {
    const controllerLiveness = createControllerLivenessChecker();
    const timeoutMs =
      state.adoptionStarted || state.prepareToolsRequested || state.toolsReady
        ? ADOPTED_STOP_TIMEOUT_MS
        : DEFAULT_STOP_TIMEOUT_MS;
    await waitForLauncherStateAsync(
      bootUuid,
      async (current, remainingMs) => {
        if (current?.status === 'disabled') {
          return true;
        }
        if (current?.controllerPid !== undefined) {
          const { running, checkedIdentity } = await controllerLiveness.checkAsync(
            current.controllerPid,
            current.controllerStartTime,
            remainingMs
          );
          if (!running) {
            // Recheck state after observing controller exit so a final disabled write is not missed.
            const latest = await readLauncherStateAsync(bootUuid);
            if (latest?.status === 'disabled') {
              return true;
            }
            const detail = latest?.error ?? current.error;
            throw new Error(
              `The Simulator launcher controller (PID ${current.controllerPid}) exited before cleanup could be confirmed.${detail ? ` ${detail}` : ''}`
            );
          }
          if (checkedIdentity) {
            // Re-read after an async probe so a disabled write completed during ps is not missed.
            const latest = await readLauncherStateAsync(bootUuid);
            if (latest?.status === 'disabled') {
              return true;
            }
          }
        }
        return false;
      },
      timeoutMs
    );
  }
  return 0;
}
