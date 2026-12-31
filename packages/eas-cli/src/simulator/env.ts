import { loadEnvFiles, loadProjectEnv } from '@expo/env';
import { parse as parseDotenv } from 'dotenv';
import * as fs from 'fs-extra';
import path from 'path';

import Log from '../log';

export const SIMULATOR_DOTENV_FILE_NAME = '.env.eas-simulator';
export const EAS_SIMULATOR_SESSION_ID = 'EAS_SIMULATOR_SESSION_ID';
// "starting" until the session is ready. `eas simulator:exec` refuses to run while it is set,
// because the file does not hold the session's connection variables yet. Write it before
// EAS_SIMULATOR_SESSION_ID so that a reader which sees the session ID also sees the status.
export const EAS_SIMULATOR_SESSION_STATUS = 'EAS_SIMULATOR_SESSION_STATUS';
export const EAS_SIMULATOR_SESSION_STATUS_STARTING = 'starting';
// Written for sessions started with `--egress local`; read by `eas simulator:egress`.
export const EAS_SIMULATOR_EGRESS_URL = 'EAS_SIMULATOR_EGRESS_URL';
export const EAS_SIMULATOR_EGRESS_TOKEN = 'EAS_SIMULATOR_EGRESS_TOKEN';
export const EAS_SIMULATOR_EGRESS_FINGERPRINT = 'EAS_SIMULATOR_EGRESS_FINGERPRINT';
export const EAS_SIMULATOR_EGRESS_PORT = 'EAS_SIMULATOR_EGRESS_PORT';
// Comma-separated host:port destinations from `--egress-allow`.
export const EAS_SIMULATOR_EGRESS_ALLOW = 'EAS_SIMULATOR_EGRESS_ALLOW';
// "android" or "ios"; older sessions without it are iOS.
export const EAS_SIMULATOR_EGRESS_PLATFORM = 'EAS_SIMULATOR_EGRESS_PLATFORM';
export const SIMULATOR_DOTENV_FILE_HEADER =
  '# Do not commit this file.\n# Do not modify these values manually. They are managed by eas-cli.\n# It holds configuration only for the current simulator session.\n\n';

export function getSimulatorEnvFilePath(projectDir: string): string {
  return path.join(projectDir, SIMULATOR_DOTENV_FILE_NAME);
}

/**
 * @returns the variables in the simulator dotenv file, or null when the file does not exist.
 */
async function readSimulatorEnvAsync(projectDir: string): Promise<Record<string, string> | null> {
  try {
    return parseDotenv(await fs.readFile(getSimulatorEnvFilePath(projectDir), 'utf8'));
  } catch (err) {
    if (typeof err === 'object' && err !== null && 'code' in err && err.code === 'ENOENT') {
      return null;
    }
    throw err;
  }
}

export async function loadSimulatorEnvAsync(projectDir: string): Promise<void> {
  loadProjectEnv(projectDir, { silent: true });
  applySimulatorEnv(await readSimulatorEnvAsync(projectDir));
  loadEnvFiles([getSimulatorEnvFilePath(projectDir)], { force: true });
}

/**
 * Loads the environment for `eas simulator:exec`: the project env files, then the session from
 * the simulator dotenv file. Throws when the file has no ready session. Without the session's
 * connection variables, tools such as agent-device fall back to devices on this machine, so the
 * command must not run.
 */
export async function loadSimulatorExecEnvAsync(projectDir: string): Promise<void> {
  // Read the file once and use this snapshot for both the checks and the environment, so that a
  // concurrent `eas simulator:stop` or `eas simulator:start` cannot change it between the two.
  const simulatorEnv = await readSimulatorEnvAsync(projectDir);
  const sessionId = simulatorEnv?.[EAS_SIMULATOR_SESSION_ID];
  if (!simulatorEnv || !sessionId) {
    throw new Error(await getNoSessionErrorMessageAsync(projectDir));
  }
  if (simulatorEnv[EAS_SIMULATOR_SESSION_STATUS] === EAS_SIMULATOR_SESSION_STATUS_STARTING) {
    throw new Error(
      `Simulator session ${sessionId} in ${getSimulatorEnvFilePath(projectDir)} is still starting. ` +
        'Wait until `eas simulator:start` reports that the session is ready, then run this command again. ' +
        'If `eas simulator:start` is no longer running, run `eas simulator:stop` to stop this session, then start a new session with `eas simulator:start`.'
    );
  }

  loadProjectEnv(projectDir, { silent: true });
  applySimulatorEnv(simulatorEnv);
  for (const [key, value] of Object.entries(simulatorEnv)) {
    // Like loadEnvFiles: keep values that are already set, without reading the file again.
    process.env[key] ??= value;
  }
}

async function getNoSessionErrorMessageAsync(projectDir: string): Promise<string> {
  const lines = [
    `No simulator session found in ${getSimulatorEnvFilePath(projectDir)}. ` +
      `eas simulator:exec reads ${SIMULATOR_DOTENV_FILE_NAME} from the project directory, which is the nearest directory with a package.json.`,
  ];
  const parentSessionDir = await findParentDirWithSessionAsync(projectDir);
  const workspaceSessionDirs = await findWorkspaceDirsWithSessionAsync(projectDir);
  // A set, because the parent directory can also be in the workspace.
  const sessionDirs = new Set([
    ...(parentSessionDir ? [parentSessionDir] : []),
    ...workspaceSessionDirs,
  ]);
  for (const sessionDir of sessionDirs) {
    lines.push(
      `${getSimulatorEnvFilePath(sessionDir)} has a simulator session. To use it, run \`cd ${quotePathForShell(sessionDir)}\`, then run this command again.`
    );
  }
  lines.push(
    'To start a session for this project, run `eas simulator:start` from this directory.',
    `A session started with \`--out-config-type env\` does not write ${SIMULATOR_DOTENV_FILE_NAME}. For that session, export the variables that \`eas simulator:start\` printed, then run the command without eas simulator:exec.`
  );
  return lines.join('\n');
}

function quotePathForShell(filePath: string): string {
  return process.platform === 'win32' ? `"${filePath}"` : `'${filePath.replaceAll("'", `'\\''`)}'`;
}

async function findParentDirWithSessionAsync(projectDir: string): Promise<string | null> {
  let dir = projectDir;
  while (dir !== path.dirname(dir)) {
    dir = path.dirname(dir);
    if (await hasSessionAsync(dir)) {
      return dir;
    }
  }
  return null;
}

/**
 * Finds sessions below the workspace root, or below the project when it is not in a workspace.
 * `eas simulator:start` writes the file in the app directory, so a command that runs from the
 * root or from another package does not find it in a parent directory.
 */
async function findWorkspaceDirsWithSessionAsync(projectDir: string): Promise<string[]> {
  try {
    // Imported here because `eas simulator:exec` starts faster without them.
    const [{ resolveWorkspaceRoot }, { default: glob }] = await Promise.all([
      import('@expo/package-manager'),
      import('fast-glob'),
    ]);
    const files = await glob(`**/${SIMULATOR_DOTENV_FILE_NAME}`, {
      cwd: resolveWorkspaceRoot(projectDir) ?? projectDir,
      absolute: true,
      deep: 5,
      followSymbolicLinks: false,
      ignore: ['**/node_modules/**'],
      suppressErrors: true,
    });
    const dirs = files.map(file => path.dirname(path.normalize(file))).sort();
    const hasSession = await Promise.all(dirs.map(hasSessionAsync));
    return dirs.filter((_dir, index) => hasSession[index]);
  } catch {
    // The hint is optional, so a failed search must not hide the error.
    return [];
  }
}

async function hasSessionAsync(dir: string): Promise<boolean> {
  try {
    return Boolean((await readSimulatorEnvAsync(dir))?.[EAS_SIMULATOR_SESSION_ID]);
  } catch {
    // The hint is optional. An unreadable file in another directory must not hide the error.
    return false;
  }
}

/**
 * Sets the session variables from the simulator dotenv file in process.env, and removes the
 * session variables that the file does not have.
 */
function applySimulatorEnv(simulatorEnv: Record<string, string> | null): void {
  if (!simulatorEnv?.[EAS_SIMULATOR_SESSION_ID] && !simulatorEnv?.[EAS_SIMULATOR_EGRESS_URL]) {
    return;
  }
  // loadEnvFiles never replaces existing variables, even with force: true.
  // Keep this session's credentials and destination policy together rather
  // than combining them with values exported for an older session.
  for (const key of [
    EAS_SIMULATOR_SESSION_ID,
    EAS_SIMULATOR_SESSION_STATUS,
    'AGENT_DEVICE_DAEMON_BASE_URL',
    'AGENT_DEVICE_DAEMON_AUTH_TOKEN',
    'ARGENT_TOOLS_URL',
    'ARGENT_AUTH_TOKEN',
    'APPIUM_URL',
    'APPIUM_CAPS',
    EAS_SIMULATOR_EGRESS_URL,
    EAS_SIMULATOR_EGRESS_TOKEN,
    EAS_SIMULATOR_EGRESS_FINGERPRINT,
    EAS_SIMULATOR_EGRESS_PORT,
    EAS_SIMULATOR_EGRESS_PLATFORM,
  ]) {
    if (simulatorEnv[key] === undefined) {
      delete process.env[key];
    } else {
      process.env[key] = simulatorEnv[key];
    }
  }
  process.env[EAS_SIMULATOR_EGRESS_ALLOW] = simulatorEnv[EAS_SIMULATOR_EGRESS_ALLOW] ?? '';
}

export async function writeSimulatorEnvAsync(
  projectDir: string,
  environmentVariables: Record<string, string>
): Promise<void> {
  const simulatorDotenvFilePath = getSimulatorEnvFilePath(projectDir);
  const simulatorDotenvContent =
    SIMULATOR_DOTENV_FILE_HEADER +
    Object.entries(environmentVariables)
      .map(([key, value]) => `${key}='${value}'`)
      .join('\n') +
    '\n';

  await fs.writeFile(simulatorDotenvFilePath, simulatorDotenvContent);
}

export async function resetSimulatorEnvAsync(
  projectDir: string,
  expectedDeviceRunSessionId: string
): Promise<void> {
  const simulatorDotenvFilePath = getSimulatorEnvFilePath(projectDir);

  try {
    const currentEnv = parseDotenv(await fs.readFile(simulatorDotenvFilePath, 'utf8'));
    if (currentEnv[EAS_SIMULATOR_SESSION_ID] !== expectedDeviceRunSessionId) {
      // The file was overwritten by a newer simulator session, so it is no longer
      // ours to reset. This is expected when sessions overlap; log at debug level
      // for troubleshooting without surfacing noise during normal use.
      Log.debug(
        `Skipping ${SIMULATOR_DOTENV_FILE_NAME} reset: it belongs to simulator session ${
          currentEnv[EAS_SIMULATOR_SESSION_ID] ?? '(unknown)'
        }, not ${expectedDeviceRunSessionId}.`
      );
      return;
    }
    await fs.writeFile(simulatorDotenvFilePath, SIMULATOR_DOTENV_FILE_HEADER, { flag: 'r+' });
    await fs.truncate(simulatorDotenvFilePath, Buffer.byteLength(SIMULATOR_DOTENV_FILE_HEADER));
  } catch (err) {
    if (typeof err === 'object' && err !== null && 'code' in err && err.code === 'ENOENT') {
      return;
    }

    throw err;
  }
}
