import { type bunyan } from '@expo/logger';
import { asyncResult } from '@expo/results';
import spawn, { type SpawnPromise, type SpawnResult } from '@expo/turtle-spawn';
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import { isDeepStrictEqual } from 'node:util';
import { z } from 'zod';

import {
  type AndroidDeviceName,
  type AndroidDeviceSerialId,
  type AndroidEmulatorUnexpectedExit,
  AndroidEmulatorUtils,
  type AndroidVirtualDeviceName,
} from '../../utils/AndroidEmulatorUtils';
import { type AndroidEmulatorLogCapture } from '../../utils/androidEmulatorLogCapture';
import { type AndroidEmulatorLogSource } from '../../utils/androidEmulatorLogSources';
import { retryAsync, sleepAsync } from '../../utils/retry';

/**
 * A device-session image can ship one AVD with a Quick Boot snapshot, made by the
 * `android-device-snapshot` role in expo/turtle-v2. This manifest describes it.
 */
export const BAKED_SNAPSHOT_MANIFEST_PATH =
  '/usr/local/share/eas-build/android-device-snapshot.json';
/** Set to `1` or `true` to skip the baked snapshot. The session then cold boots, as before. */
export const FORCE_COLD_BOOT_ENV = 'EAS_ANDROID_EMULATOR_FORCE_COLD_BOOT';
/** One deadline for the snapshot attempt: spawn, serial, load, boot, guest network and clock. */
export const BAKED_SNAPSHOT_TIMEOUT_MS = 90_000;
const SNAPSHOT_NAME = 'default_boot';
const MAX_GUEST_CLOCK_SKEW_SECONDS = 30;
/** How long the load line of the emulator output can come after the guest is ready. */
const LOAD_LINE_GRACE_MS = 3_000;
const STOP_TIMEOUT_MS = 10_000;

/**
 * Variables that move the AVD (the emulator looks for it in $HOME/.android/avd only when they are
 * not set), change config.ini, or add emulator arguments. A session with one of them cold boots.
 */
const ENV_VARS_THAT_CHANGE_THE_AVD = [
  'ANDROID_AVD_HOME',
  'ANDROID_EMULATOR_HOME',
  'ANDROID_USER_HOME',
  'ANDROID_SDK_HOME',
  'ANDROID_PREFS_ROOT',
  'ANDROID_EMULATOR_ADJUST_SCREEN',
  'ANDROID_EMULATOR_ADJUST_HEAP_SIZE',
  'ANDROID_EMULATOR_EXTRA_CONFIG',
  'ANDROID_EMULATOR_EXTRA_ARGS',
];

/** The fields of the manifest (schema version 1) that the match reads. Other fields are ignored. */
const BakedSnapshotManifestSchema = z.object({
  schemaVersion: z.literal(1),
  home: z.string(),
  androidHome: z.string(),
  avd: z.object({
    name: z.string(),
    dir: z.string(),
    deviceIdentifier: z.string(),
    systemImagePackage: z.string(),
    lcd: z.object({ width: z.string(), height: z.string(), density: z.string() }),
    ramSize: z.string(),
    configIniSha256: z.string(),
  }),
  snapshot: z.object({ name: z.literal(SNAPSHOT_NAME) }),
  launch: z.object({
    restoreArgs: z.array(z.string()),
    restoreEnv: z.record(z.string(), z.string()),
  }),
  emulator: z.object({ revision: z.string() }),
  systemImage: z.object({ package: z.string(), revision: z.string() }),
  host: z.object({ cpuVendor: z.string(), cpuModel: z.string() }),
});
export type BakedSnapshotManifest = z.infer<typeof BakedSnapshotManifestSchema>;

/** What the worker would use to start this emulator today, and what this VM has. */
export type BakedSnapshotWorkerState = {
  avdName: string;
  deviceIdentifier: string | null;
  systemImagePackage: string;
  lcd: string;
  ramSize: string;
  home: string | null;
  avdDirectory: string;
  /** $ANDROID_HOME and $ANDROID_SDK_ROOT of the job and $ANDROID_HOME of the worker, without repeats. */
  androidSdkRoots: string[];
  /** The names of the set variables of ENV_VARS_THAT_CHANGE_THE_AVD. */
  envVarsThatChangeTheAvd: string[];
  emulatorArgs: string[];
  emulatorEnv: Record<string, string>;
  emulatorRevision: string | null;
  systemImageRevision: string | null;
  cpu: string | null;
  configIniSha256: string | null;
  /** The config.ini keys whose value the worker's edits would change in the baked config.ini. */
  configIniChanges: string[];
  hasSnapshotFiles: boolean;
};

export type BakedSnapshotRequest = {
  deviceName: AndroidVirtualDeviceName;
  deviceIdentifier: AndroidDeviceName | undefined;
  systemImagePackage: string;
  lcdWidth: number | undefined;
  lcdHeight: number | undefined;
  lcdDensity: number | undefined;
  logSources: readonly AndroidEmulatorLogSource[];
  emulatorCaptureLibrary: string | undefined;
  hasLocalEgress: boolean;
  env: NodeJS.ProcessEnv;
};

/** What a session records about the baked snapshot. `fellBack` means it cold boots. */
export type BakedSnapshotOutcome = {
  attempted: boolean;
  loaded: boolean;
  fellBack: boolean;
  reason?: string;
  loadMs?: number;
  readyMs?: number;
};

/**
 * Returns the reason why the worker must not use the baked snapshot, or undefined when the worker
 * would start exactly the AVD of the snapshot, with the same arguments, on the same builds.
 */
export function matchBakedSnapshot(
  manifest: BakedSnapshotManifest,
  worker: BakedSnapshotWorkerState
): string | undefined {
  const { avd } = manifest;
  // [what, the worker's value, the baked value]
  const comparisons: [string, unknown, unknown][] = [
    ['AVD name', worker.avdName, avd.name],
    ['device profile', worker.deviceIdentifier, avd.deviceIdentifier],
    ['system image package', worker.systemImagePackage, avd.systemImagePackage],
    ['system image package', worker.systemImagePackage, manifest.systemImage.package],
    ['screen', worker.lcd, formatLcd(avd.lcd)],
    ['hw.ramSize', worker.ramSize, avd.ramSize],
    ['HOME', worker.home, manifest.home],
    ['AVD directory', worker.avdDirectory, avd.dir],
    ['Android SDK', worker.androidSdkRoots, [manifest.androidHome]],
    ['environment variables that change the AVD', worker.envVarsThatChangeTheAvd, []],
    ['config.ini keys that the worker would change', worker.configIniChanges, []],
    ['config.ini sha256', worker.configIniSha256, avd.configIniSha256],
    ['baked snapshot files', worker.hasSnapshotFiles, true],
    ['emulator arguments', worker.emulatorArgs, manifest.launch.restoreArgs],
    ['emulator environment', worker.emulatorEnv, manifest.launch.restoreEnv],
    ['emulator package revision', worker.emulatorRevision, manifest.emulator.revision],
    ['system image revision', worker.systemImageRevision, manifest.systemImage.revision],
    ['host CPU', worker.cpu, `${manifest.host.cpuVendor} ${manifest.host.cpuModel}`],
  ];
  for (const [what, workerValue, bakedValue] of comparisons) {
    if (!isDeepStrictEqual(workerValue, bakedValue)) {
      return `mismatch in ${what} (the session needs ${JSON.stringify(workerValue)}, the snapshot has ${JSON.stringify(bakedValue)})`;
    }
  }
  return undefined;
}

/**
 * Finds a baked snapshot that this request can use. Returns its manifest, or the reason for a cold
 * boot. The checks that need no file come first.
 */
export async function findBakedSnapshotAsync(
  request: BakedSnapshotRequest,
  { manifestPath = BAKED_SNAPSHOT_MANIFEST_PATH }: { manifestPath?: string } = {}
): Promise<{ manifest: BakedSnapshotManifest } | { reason: string }> {
  const { env } = request;
  const forceColdBoot = env[FORCE_COLD_BOOT_ENV] ?? process.env[FORCE_COLD_BOOT_ENV];
  if (forceColdBoot === '1' || forceColdBoot === 'true') {
    return { reason: `$${FORCE_COLD_BOOT_ENV} is set` };
  }
  if (request.logSources.includes('device-logcat')) {
    return { reason: 'the device-logcat log source changes the emulator boot properties' };
  }
  if (request.emulatorCaptureLibrary) {
    return { reason: 'the experimental emulator capture is not qualified with the snapshot' };
  }
  if (request.hasLocalEgress) {
    return { reason: 'local egress is not qualified with the snapshot' };
  }

  let manifestJson: unknown;
  try {
    manifestJson = JSON.parse(await fs.promises.readFile(manifestPath, 'utf8'));
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code === 'ENOENT') {
      return { reason: `this image has no baked snapshot (no ${manifestPath})` };
    }
    return { reason: `${manifestPath} cannot be read: ${(err as Error).message}` };
  }
  const parsed = BakedSnapshotManifestSchema.safeParse(manifestJson);
  if (!parsed.success) {
    const issue = parsed.error.issues[0];
    return {
      reason: `${manifestPath} is not a schema version 1 manifest (${issue.path.join('.') || 'root'}: ${issue.message})`,
    };
  }
  const manifest = parsed.data;
  const reason = matchBakedSnapshot(manifest, await getBakedSnapshotWorkerStateAsync(request));
  return reason ? { reason } : { manifest };
}

/** Reads the worker's side of the match. Values that cannot be read are null. */
export async function getBakedSnapshotWorkerStateAsync({
  deviceName,
  deviceIdentifier,
  systemImagePackage,
  lcdWidth,
  lcdHeight,
  lcdDensity,
  env,
}: BakedSnapshotRequest): Promise<BakedSnapshotWorkerState> {
  const avdDirectory = AndroidEmulatorUtils.getAvdDirectory({ env, deviceName });
  const lcd = {
    lcdWidth: lcdWidth ?? null,
    lcdHeight: lcdHeight ?? null,
    lcdDensity: lcdDensity ?? null,
  };
  const configIni = await readTextFileAsync(`${avdDirectory}/config.ini`);
  const sdkRoot = env.ANDROID_HOME ?? env.ANDROID_SDK_ROOT;
  const snapshotFiles = await Promise.all(
    [
      `${avdDirectory}/snapshots/${SNAPSHOT_NAME}/snapshot.pb`,
      `${env.HOME}/.android/avd/${deviceName}.ini`,
    ].map(file => fileExistsAsync(file))
  );
  return {
    avdName: deviceName,
    deviceIdentifier: deviceIdentifier ?? null,
    systemImagePackage,
    lcd:
      lcd.lcdWidth !== null && lcd.lcdHeight !== null && lcd.lcdDensity !== null
        ? formatLcd({ width: lcd.lcdWidth, height: lcd.lcdHeight, density: lcd.lcdDensity })
        : 'not set',
    ramSize: String(AndroidEmulatorUtils.getAvdRamSize({ systemImagePackage, env })),
    home: env.HOME ?? null,
    avdDirectory,
    androidSdkRoots: [
      ...new Set([
        env.ANDROID_HOME ?? '(ANDROID_HOME not set)',
        ...(env.ANDROID_SDK_ROOT ? [env.ANDROID_SDK_ROOT] : []),
        // startAsync starts the emulator binary of the worker's own SDK.
        process.env.ANDROID_HOME ?? '(worker ANDROID_HOME not set)',
      ]),
    ],
    envVarsThatChangeTheAvd: ENV_VARS_THAT_CHANGE_THE_AVD.filter(name => env[name] !== undefined),
    // device-logcat and the emulator capture already ruled out -logcat and -port.
    emulatorArgs: AndroidEmulatorUtils.getEmulatorArgs({ deviceName, env }),
    emulatorEnv: { ...AndroidEmulatorUtils.EMULATOR_ENV_OVERRIDES },
    emulatorRevision: readProperty(
      await readTextFileAsync(`${process.env.ANDROID_HOME}/emulator/source.properties`),
      'Pkg.Revision'
    ),
    systemImageRevision: readProperty(
      await readTextFileAsync(
        `${sdkRoot}/${systemImagePackage.split(';').join('/')}/source.properties`
      ),
      'Pkg.Revision'
    ),
    cpu: readCpu(await readTextFileAsync('/proc/cpuinfo')),
    configIniSha256:
      configIni === null ? null : createHash('sha256').update(configIni).digest('hex'),
    configIniChanges:
      configIni === null
        ? []
        : getChangedIniKeys(
            configIni,
            AndroidEmulatorUtils.applyAvdConfigEdits(configIni, { systemImagePackage, ...lcd, env })
          ),
    hasSnapshotFiles: snapshotFiles.every(Boolean),
  };
}

export type BakedSnapshotBootResult =
  | {
      started: true;
      serialId: AndroidDeviceSerialId;
      emulatorPromise: SpawnPromise<SpawnResult>;
      outcome: BakedSnapshotOutcome;
    }
  | { started: false; outcome: BakedSnapshotOutcome };

/**
 * Starts the baked AVD once, under one deadline. The emulator loads the snapshot by itself, with the
 * same arguments as a cold boot. On any failure it stops that emulator process, deletes the baked
 * AVD, and returns, so the caller runs the normal install, create and retry path.
 */
export async function bootFromBakedSnapshotAsync({
  deviceName,
  env,
  logcatDirectory,
  logCapture,
  logger,
  onUnexpectedExit,
  prepareAsync,
  timeoutMs = BAKED_SNAPSHOT_TIMEOUT_MS,
}: {
  deviceName: AndroidVirtualDeviceName;
  env: NodeJS.ProcessEnv;
  logcatDirectory: string;
  logCapture: AndroidEmulatorLogCapture;
  logger: bunyan;
  onUnexpectedExit?: (exit: AndroidEmulatorUnexpectedExit) => void;
  /** The caller's setup of the ready emulator. It is part of the attempt, as on the cold path. */
  prepareAsync?: (serialId: AndroidDeviceSerialId) => Promise<void>;
  timeoutMs?: number;
}): Promise<BakedSnapshotBootResult> {
  const startedAt = Date.now();
  const attempt = new AbortController();
  const abort = (reason: string): void => {
    if (!attempt.signal.aborted) {
      attempt.abort(new Error(reason));
    }
  };
  const timer = setTimeout(
    () => abort(`it did not finish in ${formatSeconds(timeoutMs)}`),
    timeoutMs
  );
  const load = watchSnapshotLoad(line => abort(`the emulator did not load it: ${line}`));
  // Set when startAsync returns. Before that, the abort makes startAsync kill its process.
  const started: {
    emulator?: { serialId: AndroidDeviceSerialId; emulatorPromise: SpawnPromise<SpawnResult> };
  } = {};
  let succeeded = false;

  const bootAsync = async (): Promise<void> => {
    const emulator = await AndroidEmulatorUtils.startAsync({
      deviceName,
      env,
      logcatDirectory,
      logCapture,
      logger,
      onUnexpectedExit: exit => {
        if (succeeded) {
          onUnexpectedExit?.(exit);
        }
      },
      onOutput: load.push,
      signal: attempt.signal,
    });
    started.emulator = emulator;
    attempt.signal.throwIfAborted();
    await AndroidEmulatorUtils.waitForReadyAsync({
      env,
      serialId: emulator.serialId,
      timeoutMs: Math.max(1_000, timeoutMs - (Date.now() - startedAt)),
      logger,
      emulatorPromise: emulator.emulatorPromise,
    });
    await load.waitForLoadAsync(LOAD_LINE_GRACE_MS);
    await waitForGuestClockAsync({ serialId: emulator.serialId, env, signal: attempt.signal });
    await prepareAsync?.(emulator.serialId);
  };

  const boot = bootAsync();
  // When the deadline wins, the boot settles later; its error is already handled here.
  boot.catch(() => {});
  const aborted = new Promise<never>((_, reject) => {
    attempt.signal.addEventListener('abort', () => reject(attempt.signal.reason), { once: true });
  });
  try {
    await Promise.race([boot, aborted]);
    const emulator = started.emulator!;
    succeeded = true;
    load.stop();
    return {
      started: true,
      serialId: emulator.serialId,
      emulatorPromise: emulator.emulatorPromise,
      outcome: {
        attempted: true,
        loaded: true,
        fellBack: false,
        loadMs: load.loadMs(),
        readyMs: Date.now() - startedAt,
      },
    };
  } catch (err) {
    // The first reason wins: the deadline, a failed load, or this error.
    abort(err instanceof Error ? err.message : String(err));
    // The log line ends the reason with its own period.
    const reason = (attempt.signal.reason as Error).message.split('\n')[0].replace(/\.+$/, '');
    load.stop();
    let killed: typeof started.emulator;
    const killStartedEmulator = (): void => {
      const { emulator } = started;
      if (!emulator || emulator === killed) {
        return;
      }
      killed = emulator;
      AndroidEmulatorUtils.expectExit({ serialId: emulator.serialId });
      try {
        emulator.emulatorPromise.child.kill('SIGKILL');
      } catch {
        // Ignore errors when killing an already-terminated process.
      }
    };
    killStartedEmulator();
    // Wait until the process has exited, so the cold path never sees it.
    const stopWait = new AbortController();
    await Promise.race([
      (async () => {
        await asyncResult(boot);
        // startAsync can return after the abort and before the kill above.
        killStartedEmulator();
        if (started.emulator) {
          await asyncResult(started.emulator.emulatorPromise);
        }
      })(),
      sleepAsync(STOP_TIMEOUT_MS, stopWait.signal),
    ]);
    stopWait.abort();
    await discardBakedAvdAsync({ deviceName, env, logger });
    return {
      started: false,
      outcome: {
        attempted: true,
        loaded: load.loaded(),
        fellBack: true,
        reason,
        readyMs: Date.now() - startedAt,
      },
    };
  } finally {
    clearTimeout(timer);
  }
}

/** One log line, with the outcome as fields, so sessions can be compared by their start path. */
export function logBakedSnapshotOutcome(
  logger: bunyan,
  deviceName: AndroidVirtualDeviceName,
  outcome: BakedSnapshotOutcome
): void {
  const fields = { androidEmulatorBakedSnapshot: outcome };
  if (!outcome.attempted) {
    logger.info(fields, `Cold booting ${deviceName}: ${outcome.reason}.`);
  } else if (outcome.fellBack) {
    logger.warn(
      fields,
      `The baked Quick Boot snapshot of ${deviceName} failed after ${formatSeconds(outcome.readyMs)}: ${outcome.reason}. Deleted the baked AVD. Cold booting ${deviceName}.`
    );
  } else {
    logger.info(
      fields,
      `Started ${deviceName} from the baked Quick Boot snapshot in ${formatSeconds(outcome.readyMs)} (snapshot load ${outcome.loadMs ?? 'unknown'} ms).`
    );
  }
}

async function discardBakedAvdAsync({
  deviceName,
  env,
  logger,
}: {
  deviceName: AndroidVirtualDeviceName;
  env: NodeJS.ProcessEnv;
  logger: bunyan;
}): Promise<void> {
  try {
    await fs.promises.rm(AndroidEmulatorUtils.getAvdDirectory({ env, deviceName }), {
      recursive: true,
      force: true,
    });
    await fs.promises.rm(`${env.HOME}/.android/avd/${deviceName}.ini`, { force: true });
  } catch (err) {
    // The cold path's `avdmanager create avd --force` replaces the AVD anyway.
    logger.warn({ err }, `Failed to delete the baked AVD ${deviceName}.`);
  }
}

/** Waits until the guest clock is near the host clock, because the snapshot saved an old time. */
async function waitForGuestClockAsync({
  serialId,
  env,
  signal,
}: {
  serialId: AndroidDeviceSerialId;
  env: NodeJS.ProcessEnv;
  signal: AbortSignal;
}): Promise<void> {
  await retryAsync(
    async () => {
      const { stdout } = await spawn('adb', ['-s', serialId, 'shell', 'date', '+%s'], {
        env,
        signal,
      });
      const skewSeconds = Number(stdout.trim()) - Date.now() / 1000;
      if (!Number.isFinite(skewSeconds) || Math.abs(skewSeconds) > MAX_GUEST_CLOCK_SKEW_SECONDS) {
        throw new Error(`the guest clock is off by ${stdout.trim() || 'an unknown time'}`);
      }
    },
    {
      // The deadline ends the wait.
      retryOptions: { retries: 1_000, retryIntervalMs: 1_000 },
      signal,
    }
  );
}

/** Reads the emulator output for the result of the snapshot load. */
function watchSnapshotLoad(onFailed: (line: string) => void): {
  push: (chunk: string) => void;
  waitForLoadAsync: (graceMs: number) => Promise<void>;
  loaded: () => boolean;
  loadMs: () => number | undefined;
  stop: () => void;
} {
  let buffer = '';
  let loadLine: string | undefined;
  let stopped = false;
  let onLoaded: (() => void) | undefined;
  const loadedPattern = new RegExp(`Successfully loaded snapshot '${SNAPSHOT_NAME}'`);
  const failedPattern = /Failed to load snapshot|cannot load snapshot|starting from scratch/i;
  return {
    push: chunk => {
      if (stopped || loadLine) {
        return;
      }
      const lines = `${buffer}${chunk}`.split(/\r?\n/);
      buffer = (lines.pop() ?? '').slice(-4_096);
      for (const rawLine of lines) {
        // "INFO         | Successfully loaded snapshot 'default_boot' using 1697 ms"
        const line = rawLine.replace(/^[A-Z_]+\s*\|\s*/, '').trim();
        if (loadedPattern.test(line)) {
          loadLine = line;
          onLoaded?.();
          return;
        }
        if (failedPattern.test(line)) {
          stopped = true;
          onFailed(line);
          return;
        }
      }
    },
    waitForLoadAsync: async graceMs => {
      if (!loadLine) {
        await new Promise<void>(resolve => {
          const timer = setTimeout(resolve, graceMs);
          onLoaded = () => {
            clearTimeout(timer);
            resolve();
          };
        });
      }
      if (!loadLine) {
        throw new Error(`the emulator output has no "Successfully loaded snapshot" line`);
      }
    },
    loaded: () => loadLine !== undefined,
    loadMs: () => {
      const ms = loadLine?.match(/using (\d+) ms/)?.[1];
      return ms ? Number(ms) : undefined;
    },
    stop: () => {
      stopped = true;
    },
  };
}

function formatLcd(lcd: {
  width: string | number;
  height: string | number;
  density: string | number;
}): string {
  return `${lcd.width}x${lcd.height} at ${lcd.density} dpi`;
}

function formatSeconds(ms: number | undefined): string {
  return ms === undefined ? 'an unknown time' : `${(ms / 1000).toFixed(1)} s`;
}

/** The keys whose last value (the one the emulator uses) differs between two config.ini texts. */
function getChangedIniKeys(before: string, after: string): string[] {
  const beforeValues = parseIniValues(before);
  const afterValues = parseIniValues(after);
  return [...new Set([...beforeValues.keys(), ...afterValues.keys()])]
    .filter(key => beforeValues.get(key) !== afterValues.get(key))
    .sort();
}

function parseIniValues(ini: string): Map<string, string> {
  const values = new Map<string, string>();
  for (const line of ini.split(/\r?\n/)) {
    const separator = line.indexOf('=');
    if (separator > 0) {
      values.set(line.slice(0, separator).trim(), line.slice(separator + 1).trim());
    }
  }
  return values;
}

/** The first `key=value` line, like the bake reads `source.properties`. */
function readProperty(text: string | null, key: string): string | null {
  for (const line of text?.split(/\r?\n/) ?? []) {
    const separator = line.indexOf('=');
    if (separator > 0 && line.slice(0, separator).trim() === key) {
      return line.slice(separator + 1).trim();
    }
  }
  return null;
}

/** "<vendor_id> <model name>" of the first CPU, with whitespace collapsed like the bake. */
function readCpu(cpuinfo: string | null): string | null {
  const field = (name: string): string | undefined =>
    cpuinfo
      ?.split('\n')
      .find(line => line.startsWith(name))
      ?.split(':')
      .slice(1)
      .join(':')
      .trim()
      .split(/\s+/)
      .join(' ');
  const vendor = field('vendor_id');
  const model = field('model name');
  return vendor && model ? `${vendor} ${model}` : null;
}

async function readTextFileAsync(file: string): Promise<string | null> {
  try {
    return await fs.promises.readFile(file, 'utf8');
  } catch {
    return null;
  }
}

async function fileExistsAsync(file: string): Promise<boolean> {
  try {
    await fs.promises.access(file);
    return true;
  } catch {
    return false;
  }
}
