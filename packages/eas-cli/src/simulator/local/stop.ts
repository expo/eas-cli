import * as fs from 'fs-extra';

import Log from '../../log';
import { resetSimulatorEnvAsync } from '../env';
import { isLocalDeviceRunningAsync, shutDownLocalDeviceAsync } from './device';
import { LocalSimulatorSession, getAgentDeviceConfigPath } from './session';

/**
 * Ends a local session: shuts down the device when `simulator:start` booted it, and removes the
 * session from the simulator dotenv file. A device that was already running keeps running. When
 * the device does not shut down, the session is kept so that `simulator:stop` can run again.
 */
export async function stopLocalSimulatorSessionAsync(
  projectDir: string,
  session: LocalSimulatorSession
): Promise<void> {
  if (session.bootedByStart) {
    await shutDownSessionDeviceAsync(session);
  }
  // The dotenv file of a copied project can name another project's config, so the path comes
  // from this project.
  await fs.remove(getAgentDeviceConfigPath(projectDir, session.id));
  await resetSimulatorEnvAsync(projectDir, session.id);
}

async function shutDownSessionDeviceAsync(session: LocalSimulatorSession): Promise<void> {
  const device = { id: session.deviceId, name: session.deviceName };
  if (!(await isLocalDeviceRunningAsync(session.platform, device))) {
    Log.warn(
      `${session.deviceName} (${session.deviceId}) is no longer running, so it was not shut down.`
    );
    return;
  }
  try {
    await shutDownLocalDeviceAsync(session.platform, session.deviceId);
  } catch (err) {
    if (await isLocalDeviceRunningAsync(session.platform, device)) {
      throw new Error(
        `Could not shut down ${session.deviceName} (${session.deviceId}). The session is kept, so you can run eas simulator:stop again. ${err}`
      );
    }
  }
}
