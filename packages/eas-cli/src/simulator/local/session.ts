import { parse as parseDotenv } from 'dotenv';
import * as fs from 'fs-extra';
import path from 'path';
import { v4 as uuidv4 } from 'uuid';

import {
  AGENT_DEVICE_CONFIG,
  AGENT_DEVICE_SESSION,
  EAS_SIMULATOR_LOCAL_APP_ID,
  EAS_SIMULATOR_LOCAL_BOOTED_BY_START,
  EAS_SIMULATOR_LOCAL_DEVICE_ID,
  EAS_SIMULATOR_LOCAL_DEVICE_NAME,
  EAS_SIMULATOR_LOCAL_PLATFORM,
  EAS_SIMULATOR_SESSION_ID,
  getSimulatorEnvFilePath,
  writeSimulatorEnvAsync,
} from '../env';

export const LOCAL_SESSION_ID_PREFIX = 'local-';

export type LocalPlatform = 'ios' | 'android';

export type LocalSimulatorSession = {
  id: string;
  platform: LocalPlatform;
  /** iOS Simulator UDID or Android emulator serial. */
  deviceId: string;
  deviceName: string;
  /** True when `simulator:start` booted the device, so `simulator:stop` shuts it down. */
  bootedByStart: boolean;
  /** Bundle identifier or package name of the app that `simulator:start` installed. */
  appId?: string;
  agentDeviceConfigPath: string;
};

export function isLocalSimulatorSessionId(sessionId: string | undefined): boolean {
  return !!sessionId?.startsWith(LOCAL_SESSION_ID_PREFIX);
}

export function createLocalSimulatorSessionId(): string {
  return `${LOCAL_SESSION_ID_PREFIX}${uuidv4()}`;
}

/**
 * agent-device holds a device for one named session until that session closes. One name for each
 * device lets a new local session reuse the device after an earlier session that `simulator:stop`
 * ended without closing its agent-device session.
 */
export function getAgentDeviceSessionName(deviceId: string): string {
  return `eas-simulator-${deviceId}`;
}

/** The agent-device config lives in `.expo`, which Expo projects ignore in git. */
export function getAgentDeviceConfigPath(projectDir: string, sessionId: string): string {
  return path.join(projectDir, '.expo', 'eas-simulator', `${sessionId}.agent-device.json`);
}

/**
 * Writes an agent-device config that pins the session device, so agent-device commands run
 * through `simulator:exec` target it even when more than one device is booted.
 */
export async function writeAgentDeviceConfigAsync(
  session: Pick<LocalSimulatorSession, 'platform' | 'deviceId' | 'agentDeviceConfigPath'>
): Promise<void> {
  const devicePin =
    session.platform === 'ios'
      ? { platform: 'ios', udid: session.deviceId }
      : { platform: 'android', serial: session.deviceId };
  await fs.mkdirp(path.dirname(session.agentDeviceConfigPath));
  await fs.writeFile(session.agentDeviceConfigPath, `${JSON.stringify({ devicePin }, null, 2)}\n`);
}

export async function writeLocalSimulatorSessionEnvAsync(
  projectDir: string,
  session: LocalSimulatorSession
): Promise<void> {
  await writeSimulatorEnvAsync(projectDir, {
    [EAS_SIMULATOR_SESSION_ID]: session.id,
    [EAS_SIMULATOR_LOCAL_PLATFORM]: session.platform,
    [EAS_SIMULATOR_LOCAL_DEVICE_ID]: session.deviceId,
    [EAS_SIMULATOR_LOCAL_DEVICE_NAME]: session.deviceName,
    [EAS_SIMULATOR_LOCAL_BOOTED_BY_START]: String(session.bootedByStart),
    ...(session.appId ? { [EAS_SIMULATOR_LOCAL_APP_ID]: session.appId } : {}),
    [AGENT_DEVICE_CONFIG]: session.agentDeviceConfigPath,
    [AGENT_DEVICE_SESSION]: getAgentDeviceSessionName(session.deviceId),
  });
}

/** Returns the local session in the simulator dotenv file, or null when it holds none. */
export async function readLocalSimulatorSessionAsync(
  projectDir: string
): Promise<LocalSimulatorSession | null> {
  let content: string;
  try {
    content = await fs.readFile(getSimulatorEnvFilePath(projectDir), 'utf8');
  } catch (err) {
    if (typeof err === 'object' && err !== null && 'code' in err && err.code === 'ENOENT') {
      return null;
    }
    throw err;
  }
  const env = parseDotenv(content);
  const id = env[EAS_SIMULATOR_SESSION_ID];
  if (!isLocalSimulatorSessionId(id)) {
    return null;
  }
  const platform = env[EAS_SIMULATOR_LOCAL_PLATFORM];
  const deviceId = env[EAS_SIMULATOR_LOCAL_DEVICE_ID];
  if ((platform !== 'ios' && platform !== 'android') || !deviceId) {
    throw new Error(
      `The local simulator session in ${getSimulatorEnvFilePath(projectDir)} is incomplete. Start a new one with \`eas simulator:start --local\`.`
    );
  }
  return {
    id,
    platform,
    deviceId,
    deviceName: env[EAS_SIMULATOR_LOCAL_DEVICE_NAME] ?? deviceId,
    bootedByStart: env[EAS_SIMULATOR_LOCAL_BOOTED_BY_START] === 'true',
    appId: env[EAS_SIMULATOR_LOCAL_APP_ID] || undefined,
    agentDeviceConfigPath: env[AGENT_DEVICE_CONFIG] ?? getAgentDeviceConfigPath(projectDir, id),
  };
}

/**
 * Returns the local session that a command targets: the one in the simulator dotenv file, when
 * no --id is given or the --id names it. Returns null for a remote session.
 */
export async function findLocalSimulatorSessionAsync(
  projectDir: string,
  flagId: string | undefined
): Promise<LocalSimulatorSession | null> {
  if (flagId && !isLocalSimulatorSessionId(flagId)) {
    return null;
  }
  const session = await readLocalSimulatorSessionAsync(projectDir);
  if (flagId && session?.id !== flagId) {
    throw new Error(
      `Local simulator session ${flagId} is not the session in ${getSimulatorEnvFilePath(projectDir)}. Only the current local session can be used.`
    );
  }
  return session;
}

/** Fails for a local session ID, which a command that needs an EAS session cannot use. */
export function assertRemoteSimulatorSessionId(sessionId: string, commandName: string): void {
  if (isLocalSimulatorSessionId(sessionId)) {
    throw new Error(
      `eas ${commandName} needs a remote session on EAS, and ${sessionId} is a local session. Use agent-device through \`eas simulator:exec\` to control the local device.`
    );
  }
}
