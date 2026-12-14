import { formatBytes } from '@expo/eas-build-job';
import { type bunyan } from '@expo/logger';
import { asyncResult } from '@expo/results';
import { type Dirent } from 'node:fs';
import { readdir, stat } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';

import { type CustomBuildContext } from '../../customBuildContext';
import { uploadDeviceRunSessionFileAsync } from './uploadDeviceRunSessionFile';

const MAX_CRASH_DUMPS = 3;
const MAX_CRASH_DUMP_BYTES = 64 * 1024 * 1024;
const UPLOAD_TIMEOUT_MS = 60_000;
const CRASH_DATABASE_PATTERN = /^emu-crash-.+\.db$/;

type AndroidEmulatorCrashDump = {
  filePath: string;
  size: number;
  modifiedAtMs: number;
  /** The Crashpad database directory, such as `emu-crash-37.2.13.db`. */
  database: string;
  /** The Crashpad report state directory, such as `new`, `pending` or `completed`. */
  state: string;
};

/**
 * The directory of the emulator's Crashpad databases: `$ANDROID_TMP` when the emulator's
 * environment sets it, otherwise `/tmp/android-<user>`. The emulator ignores `TMPDIR`, so this is
 * not `os.tmpdir()`.
 */
export function getAndroidEmulatorCrashDatabaseRoot(androidTmp: string | undefined): string {
  return androidTmp || path.join('/tmp', `android-${os.userInfo().username}`);
}

/**
 * Uploads the minidumps that the Android Emulator wrote after `since`. The emulator stores them in
 * its Crashpad database, `<root>/emu-crash-<version>.db/<state>/<uuid>.dmp`, which is lost when
 * the worker VM stops. A dump has the native stack of a crash, which the emulator output does not
 * show.
 */
export async function uploadAndroidEmulatorCrashDumpsAsync(
  ctx: CustomBuildContext,
  {
    deviceRunSessionId,
    androidTmp,
    since,
    logger,
  }: {
    deviceRunSessionId: string;
    /** `ANDROID_TMP` from the environment the emulator was launched with. */
    androidTmp: string | undefined;
    since: Date;
    logger: bunyan;
  }
): Promise<void> {
  const root = getAndroidEmulatorCrashDatabaseRoot(androidTmp);
  const dumps = (await findCrashDumpsAsync(root, since))
    .sort((a, b) => b.modifiedAtMs - a.modifiedAtMs)
    .filter(dump => {
      if (dump.size <= MAX_CRASH_DUMP_BYTES) {
        return true;
      }
      logger.warn(
        `Skipping Android Emulator crash dump ${path.basename(dump.filePath)} (${formatBytes(dump.size)}); it is larger than ${formatBytes(MAX_CRASH_DUMP_BYTES)}.`
      );
      return false;
    })
    .slice(0, MAX_CRASH_DUMPS);
  for (const dump of dumps) {
    const filename = path.basename(dump.filePath);
    try {
      const uploaded = await uploadDeviceRunSessionFileAsync(ctx, {
        filePath: dump.filePath,
        describe: () => ({
          deviceRunSessionId,
          artifactId: `android-emulator-crash-${filename}`,
          name: `Android Emulator crash dump (${filename})`,
          filename,
          kind: 'simulator-crash',
          metadata: {
            __eas_type: 'simulator-crash',
            platform: 'android',
            source: 'emulator-crashpad',
            format: 'minidump',
            database: dump.database,
            state: dump.state,
          },
        }),
        signal: AbortSignal.timeout(UPLOAD_TIMEOUT_MS),
        attempts: 2,
      });
      if (uploaded) {
        logger.info(
          `Uploaded Android Emulator crash dump ${filename} (${formatBytes(dump.size)}).`
        );
      }
    } catch (err) {
      logger.warn(
        { err },
        `Could not upload Android Emulator crash dump ${filename}; other files will continue.`
      );
    }
  }
}

async function findCrashDumpsAsync(root: string, since: Date): Promise<AndroidEmulatorCrashDump[]> {
  const dumps: AndroidEmulatorCrashDump[] = [];
  for (const database of await readDirectoriesAsync(root)) {
    if (!CRASH_DATABASE_PATTERN.test(database)) {
      continue;
    }
    for (const state of await readDirectoriesAsync(path.join(root, database))) {
      const stateDirectory = path.join(root, database, state);
      const entries: Dirent[] =
        (await asyncResult(readdir(stateDirectory, { withFileTypes: true }))).value ?? [];
      for (const entry of entries) {
        if (!entry.isFile() || !entry.name.endsWith('.dmp')) {
          continue;
        }
        const filePath = path.join(stateDirectory, entry.name);
        const stats = (await asyncResult(stat(filePath))).value;
        if (stats && stats.mtimeMs >= since.getTime()) {
          dumps.push({ filePath, size: stats.size, modifiedAtMs: stats.mtimeMs, database, state });
        }
      }
    }
  }
  return dumps;
}

async function readDirectoriesAsync(directory: string): Promise<string[]> {
  const entries: Dirent[] =
    (await asyncResult(readdir(directory, { withFileTypes: true }))).value ?? [];
  return entries.filter(entry => entry.isDirectory()).map(entry => entry.name);
}
