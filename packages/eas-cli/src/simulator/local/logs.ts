import spawnAsync from '@expo/spawn-async';

import Log from '../../log';
import { adbAsync, getAdbExecutableAsync } from '../../run/android/adb';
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
    await spawnAsync('xcrun', args, { stdio: 'inherit' });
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
    await spawnAsync(await getAdbExecutableAsync(), [...serial, 'logcat', '-T', '1', ...pidArgs], {
      stdio: 'inherit',
    });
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
  } catch {
    // pidof exits with 1 when no process has that name.
  }
  if (!pid) {
    throw new Error(
      `${session.appId} is not running on ${session.deviceName}. Launch it, or pass --scope all.`
    );
  }
  return pid.split(/\s+/)[0];
}

function printNewestLines(output: string, limit: number): void {
  const lines = output.split('\n').filter(line => line.length > 0);
  for (const line of lines.slice(-limit)) {
    Log.log(line);
  }
}
