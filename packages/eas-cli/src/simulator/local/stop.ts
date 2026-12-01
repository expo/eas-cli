import * as fs from 'fs-extra';

import Log from '../../log';
import { resetSimulatorEnvAsync } from '../env';
import { shutDownLocalDeviceAsync } from './device';
import { LocalSimulatorSession } from './session';

/**
 * Ends a local session: shuts down the device when `simulator:start` booted it, and removes the
 * session from the simulator dotenv file. A device that was already running keeps running.
 */
export async function stopLocalSimulatorSessionAsync(
  projectDir: string,
  session: LocalSimulatorSession
): Promise<void> {
  if (session.bootedByStart) {
    try {
      await shutDownLocalDeviceAsync(session.platform, session.deviceId);
    } catch (err) {
      Log.warn(
        `Could not shut down ${session.deviceName} (${session.deviceId}). It may be already shut down. ${err}`
      );
    }
  }
  await fs.remove(session.agentDeviceConfigPath);
  await resetSimulatorEnvAsync(projectDir, session.id);
}
