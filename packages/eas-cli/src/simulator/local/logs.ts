import spawnAsync from '@expo/spawn-async';
import { spawn } from 'node:child_process';
import readline from 'node:readline';

import Log from '../../log';
import { adbAsync, getAdbExecutableAsync } from '../../run/android/adb';
import { stripTerminalControlCharacters } from '../utils';
import { LocalSimulatorSession } from './session';

export type LocalLogsOptions = {
  follow: boolean;
  scope: 'user-apps' | 'all';
  limit: number;
};

/** Apps that the user installs on a Simulator run from this folder; system apps do not. */
const IOS_USER_APPS_PREDICATE = 'processImagePath CONTAINS "/Containers/Bundle/Application/"';
/** Without --follow, iOS reads this window of the log store and prints the newest lines. */
const IOS_LOG_SHOW_WINDOW = '10m';

/**
 * Prints the logs of a local session device. With --follow, it streams new lines until the user
 * stops the command.
 */
export async function showLocalLogsAsync(
  session: LocalSimulatorSession,
  options: LocalLogsOptions
): Promise<void> {
  if (session.platform === 'ios') {
    await showIosLogsAsync(session.deviceId, options);
  } else {
    await showAndroidLogsAsync(session, options);
  }
}

async function showIosLogsAsync(
  udid: string,
  { follow, scope, limit }: LocalLogsOptions
): Promise<void> {
  const predicate = scope === 'user-apps' ? ['--predicate', IOS_USER_APPS_PREDICATE] : [];
  const logArgs = follow
    ? ['stream', '--style', 'compact', ...predicate]
    : ['show', '--last', IOS_LOG_SHOW_WINDOW, '--style', 'compact', ...predicate];
  const args = ['simctl', 'spawn', udid, 'log', ...logArgs];
  if (follow) {
    await followLinesAsync('xcrun', args);
    return;
  }
  const { stdout } = await spawnAsync('xcrun', args);
  printNewestLines(stdout, limit);
}

async function showAndroidLogsAsync(
  session: LocalSimulatorSession,
  { follow, scope, limit }: LocalLogsOptions
): Promise<void> {
  const pidArgs = scope === 'user-apps' ? [`--pid=${await getAndroidAppPidAsync(session)}`] : [];
  const serial = ['-s', session.deviceId];
  if (follow) {
    // -T 1 starts at the newest line, so the stream shows new lines only, as on iOS.
    await followLinesAsync(await getAdbExecutableAsync(), [
      ...serial,
      'logcat',
      '-T',
      '1',
      ...pidArgs,
    ]);
    return;
  }
  const { stdout } = await adbAsync(...serial, 'logcat', '-d', '-t', String(limit), ...pidArgs);
  printNewestLines(stdout, limit);
}

async function getAndroidAppPidAsync(session: LocalSimulatorSession): Promise<string> {
  if (!session.appId) {
    throw new Error(
      'This local session has no app from `eas simulator:start`, so --scope user-apps has no app to read. Pass --scope all.'
    );
  }
  let pid = '';
  try {
    pid = (await adbAsync('-s', session.deviceId, 'shell', 'pidof', session.appId)).stdout.trim();
  } catch (error) {
    if (!isPidofNoMatch(error)) {
      throw new Error(
        `Could not read the process ID of ${session.appId} on ${session.deviceName}: ${
          error instanceof Error ? error.message : String(error)
        }`
      );
    }
  }
  if (!pid) {
    throw new Error(
      `${session.appId} is not running on ${session.deviceName}. Launch it, or pass --scope all.`
    );
  }
  return pid.split(/\s+/)[0];
}

/** pidof exits with 1 and prints nothing when no process has the name; adb errors print to stderr. */
function isPidofNoMatch(error: unknown): boolean {
  const { status, stderr } = error as { status?: unknown; stderr?: unknown };
  return status === 1 && (typeof stderr !== 'string' || stderr.trim() === '');
}

/** Streams the stdout of a command line by line until it exits or the user stops it. */
async function followLinesAsync(command: string, args: string[]): Promise<void> {
  const child = spawn(command, args, { stdio: ['ignore', 'pipe', 'inherit'] });
  readline.createInterface({ input: child.stdout }).on('line', printLine);
  const exitCode = await new Promise<number | null>((resolve, reject) => {
    child.on('error', reject);
    child.on('close', resolve);
  });
  // A null exit code means a signal, such as Ctrl+C, stopped the command.
  if (exitCode !== null && exitCode !== 0) {
    throw new Error(`${command} ${args.join(' ')} exited with code ${exitCode}.`);
  }
}

function printNewestLines(output: string, limit: number): void {
  const lines = output.split('\n').filter(line => line.length > 0);
  for (const line of lines.slice(-limit)) {
    printLine(line);
  }
}

/** Device logs are untrusted, so strip terminal escape and control characters before printing. */
function printLine(line: string): void {
  Log.log(stripTerminalControlCharacters(line));
}
