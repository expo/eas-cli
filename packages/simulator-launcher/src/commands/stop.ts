import { isProcessRunning, isProcessRunningWithStartTimeAsync } from '../utils/processes';
import {
  readLauncherStateAsync,
  updateLauncherStateAsync,
  waitForLauncherStateAsync,
} from '../utils/state';

const CONTROLLER_IDENTITY_CHECK_INTERVAL_MS = 1_000;

export async function stopAsync(bootUuid: string): Promise<number> {
  const state = await updateLauncherStateAsync(bootUuid, current =>
    !current || current.status === 'disabled'
      ? { ...current, bootUuid, status: 'disabled' }
      : { ...current, status: 'stopping' }
  );
  if (state.status !== 'disabled') {
    let lastIdentityCheckAt: number | undefined;
    let lastCheckedPid: number | undefined;
    let lastCheckedStartTime: string | undefined;
    await waitForLauncherStateAsync(
      bootUuid,
      async current => {
        if (current?.status === 'disabled') {
          return true;
        }
        if (current?.controllerPid !== undefined) {
          const now = Date.now();
          const shouldVerifyIdentity =
            lastIdentityCheckAt === undefined ||
            current.controllerPid !== lastCheckedPid ||
            current.controllerStartTime !== lastCheckedStartTime ||
            now - lastIdentityCheckAt >= CONTROLLER_IDENTITY_CHECK_INTERVAL_MS;
          let controllerRunning: boolean;
          if (shouldVerifyIdentity) {
            lastIdentityCheckAt = now;
            lastCheckedPid = current.controllerPid;
            lastCheckedStartTime = current.controllerStartTime;
            controllerRunning = await isProcessRunningWithStartTimeAsync(
              current.controllerPid,
              current.controllerStartTime
            );
          } else {
            controllerRunning = isProcessRunning(current.controllerPid);
          }
          if (!controllerRunning) {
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
        }
        return false;
      },
      140_000
    );
  }
  return 0;
}
