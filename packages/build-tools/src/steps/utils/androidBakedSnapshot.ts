import { SystemError } from '@expo/eas-build-job';
import { type bunyan } from '@expo/logger';
import { asyncResult } from '@expo/results';
import spawn, { type SpawnPromise, type SpawnResult } from '@expo/turtle-spawn';
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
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
/** How long a failed attempt has to stop its emulator before the session fails instead. */
const STOP_TIMEOUT_MS = 30_000;
const EMULATOR_VERSION_TIMEOUT_MS = 30_000;

/**
 * The emulator and adb run with the job env. Variables with these prefixes can move the AVD (the
 * emulator looks in $HOME/.android/avd only when ANDROID_AVD_HOME and the like are not set), change
 * config.ini or the emulator arguments, select another adb server, replace the guest network check,
 * or load other libraries. A session with any of them cold boots, except for the allowed ones.
 */
const LAUNCH_ENV_VAR_PATTERN = /^(ANDROID_|ADB_|QEMU_|LD_)/;
/**
 * Proxy variables. The emulator routes the guest network through `http_proxy` (like
 * `-http-proxy`), and programs that it starts can read the others. A restore needs the values of
 * the bake, which records the env of its restore in `launch.restoreEnv`.
 */
const NETWORK_ENV_VAR_PATTERN = /^(http|https|ftp|all|no)_proxy$/i;
const ALLOWED_LAUNCH_ENV_VARS = new Set([
  // Compared with the manifest.
  'ANDROID_HOME',
  'ANDROID_SDK_ROOT',
  // The image's NDK. The emulator start does not use it.
  'ANDROID_NDK_HOME',
  // Read only by the animation setup after the boot.
  'ANDROID_EMULATOR_ADJUST_ANIMATION_SCALE',
  // startAsync sets its own value.
  'ANDROID_EMULATOR_WAIT_TIME_BEFORE_KILL',
]);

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
    /** The hardware-qemu.ini values of the bake's emulator. A restore must get the same values. */
    effectiveHardware: z.record(z.string(), z.string()),
  }),
  snapshot: z.object({ name: z.literal(SNAPSHOT_NAME) }),
  launch: z.object({
    restoreArgs: z.array(z.string()),
    restoreEnv: z.record(z.string(), z.string()),
  }),
  emulator: z.object({ version: z.string(), buildId: z.string() }),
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
  /** The AVD directory that the emulator opens for $HOME/.android/avd/<name>.ini, canonical. */
  selectedAvdDirectory: string | null;
  /** The adb that the job's PATH selects, canonical. The worker runs it for the whole session. */
  adb: string | null;
  /** $ANDROID_HOME and $ANDROID_SDK_ROOT of the job and $ANDROID_HOME of the worker, without repeats. */
  androidSdkRoots: string[];
  /** The job env variables that match LAUNCH_ENV_VAR_PATTERN and are not allowed. */
  unsupportedEnvVars: string[];
  emulatorArgs: string[];
  /** The proxy variables of the job and the env values that startAsync sets for the emulator. */
  emulatorEnv: Record<string, string>;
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
  /** The request asked for the emulator capture, also when its install failed. */
  emulatorCaptureRequested: boolean;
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
    [`AVD directory that ${avd.name}.ini selects`, worker.selectedAvdDirectory, avd.dir],
    ['Android SDK', worker.androidSdkRoots, [manifest.androidHome]],
    ['adb on the PATH', worker.adb, `${manifest.androidHome}/platform-tools/adb`],
    ['environment variables of the launch', worker.unsupportedEnvVars, []],
    ['config.ini keys that the worker would change', worker.configIniChanges, []],
    ['config.ini sha256', worker.configIniSha256, avd.configIniSha256],
    ['baked snapshot files', worker.hasSnapshotFiles, true],
    ['emulator arguments', worker.emulatorArgs, manifest.launch.restoreArgs],
    ['emulator environment', worker.emulatorEnv, manifest.launch.restoreEnv],
    ['system image revision', worker.systemImageRevision, manifest.systemImage.revision],
    ['host CPU', worker.cpu, `${manifest.host.cpuVendor} ${manifest.host.cpuModel}`],
  ];
  for (const [what, workerValue, bakedValue] of comparisons) {
    const reason = findMismatch(what, workerValue, bakedValue);
    if (reason) {
      return reason;
    }
  }
  return undefined;
}

function findMismatch(what: string, workerValue: unknown, bakedValue: unknown): string | undefined {
  return isDeepStrictEqual(workerValue, bakedValue)
    ? undefined
    : `mismatch in ${what} (the session needs ${JSON.stringify(workerValue)}, the snapshot has ${JSON.stringify(bakedValue)})`;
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
  if (request.emulatorCaptureRequested) {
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
  const reason =
    matchBakedSnapshot(manifest, await getBakedSnapshotWorkerStateAsync(request)) ??
    // It runs the emulator binary, so only after the env and the files match.
    findMismatch(
      'emulator build',
      await readEmulatorBuildAsync(env),
      `${manifest.emulator.version} (build_id ${manifest.emulator.buildId})`
    );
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
    selectedAvdDirectory: await readSelectedAvdDirectoryAsync(`${env.HOME}/.android`, deviceName),
    adb: await findCommandAsync('adb', env.PATH),
    androidSdkRoots: [
      ...new Set([
        env.ANDROID_HOME ?? '(ANDROID_HOME not set)',
        ...(env.ANDROID_SDK_ROOT ? [env.ANDROID_SDK_ROOT] : []),
        // startAsync starts the emulator binary of the worker's own SDK.
        process.env.ANDROID_HOME ?? '(worker ANDROID_HOME not set)',
      ]),
    ],
    unsupportedEnvVars: Object.keys(env)
      .filter(
        name =>
          env[name] !== undefined &&
          LAUNCH_ENV_VAR_PATTERN.test(name) &&
          !ALLOWED_LAUNCH_ENV_VARS.has(name)
      )
      .sort(),
    // device-logcat and the emulator capture already ruled out -logcat and -port.
    emulatorArgs: AndroidEmulatorUtils.getEmulatorArgs({ deviceName, env }),
    emulatorEnv: {
      ...Object.fromEntries(
        Object.entries(env).filter(
          (entry): entry is [string, string] =>
            entry[1] !== undefined && NETWORK_ENV_VAR_PATTERN.test(entry[0])
        )
      ),
      ...AndroidEmulatorUtils.EMULATOR_ENV_OVERRIDES,
    },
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
    hasSnapshotFiles: await fileExistsAsync(
      `${avdDirectory}/snapshots/${SNAPSHOT_NAME}/snapshot.pb`
    ),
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
 * AVD, and returns, so the caller runs the normal install, create and retry path. It throws when it
 * cannot do that cleanup, because a cold boot next to the old emulator or AVD is not safe.
 */
export async function bootFromBakedSnapshotAsync({
  deviceName,
  env,
  effectiveHardware,
  logcatDirectory,
  logCapture,
  logger,
  onUnexpectedExit,
  prepareAsync,
  timeoutMs = BAKED_SNAPSHOT_TIMEOUT_MS,
}: {
  deviceName: AndroidVirtualDeviceName;
  env: NodeJS.ProcessEnv;
  /** The manifest's `avd.effectiveHardware`. */
  effectiveHardware: Record<string, string>;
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
  // The process from its spawn, and its serial when startAsync returns.
  let emulatorProcess: SpawnPromise<SpawnResult> | undefined;
  let serialId: AndroidDeviceSerialId | undefined;
  let succeeded = false;

  const bootAsync = async (): Promise<void> => {
    const emulator = await AndroidEmulatorUtils.startAsync({
      deviceName,
      env,
      logcatDirectory,
      logCapture,
      logger,
      // Any exit before the handoff fails the attempt. Later exits go to the caller.
      onUnexpectedExit: exit => {
        if (succeeded) {
          onUnexpectedExit?.(exit);
        } else {
          abort(
            `the emulator exited (exit code: ${exit.code ?? 'none'}, signal: ${exit.signal ?? 'none'})`
          );
        }
      },
      onOutput: load.push,
      onSpawn: child => {
        emulatorProcess = child;
      },
      signal: attempt.signal,
    });
    // The same process that onSpawn gave.
    emulatorProcess = emulator.emulatorPromise;
    serialId = emulator.serialId;
    attempt.signal.throwIfAborted();
    await AndroidEmulatorUtils.waitForReadyAsync({
      env,
      serialId: emulator.serialId,
      timeoutMs: Math.max(1_000, timeoutMs - (Date.now() - startedAt)),
      logger,
      emulatorPromise: emulator.emulatorPromise,
      signal: attempt.signal,
    });
    await load.waitForLoadAsync(LOAD_LINE_GRACE_MS, attempt.signal);
    await checkEffectiveHardwareAsync({
      avdDirectory: AndroidEmulatorUtils.getAvdDirectory({ env, deviceName }),
      expected: effectiveHardware,
      launchedAt: startedAt,
    });
    await waitForGuestClockAsync({ serialId: emulator.serialId, env, signal: attempt.signal });
    await prepareAsync?.(emulator.serialId);
  };

  /** Kills the emulator of the attempt, if it has one yet, as an expected exit. */
  const killEmulator = (): void => {
    if (!emulatorProcess) {
      return;
    }
    // Before startAsync returns, its abort listener marks the exit as expected.
    if (serialId) {
      AndroidEmulatorUtils.expectExit({ serialId });
    }
    try {
      emulatorProcess.child.kill('SIGKILL');
    } catch {
      // Ignore errors when killing an already-terminated process.
    }
  };
  /**
   * Waits until the aborted attempt is over and its process is gone, so the cold path does not
   * share the AVD name or the console ports with it. startAsync does not spawn after the abort.
   */
  const stopAsync = async (): Promise<void> => {
    killEmulator();
    const stopWait = new AbortController();
    const stopped = await Promise.race([
      (async () => {
        await asyncResult(boot);
        // startAsync can return its emulator after the abort.
        killEmulator();
        if (emulatorProcess) {
          await asyncResult(emulatorProcess);
        }
        return true;
      })(),
      sleepAsync(STOP_TIMEOUT_MS, stopWait.signal).then(() => false),
    ]);
    stopWait.abort();
    if (!stopped) {
      throw new Error(`its emulator did not stop in ${formatSeconds(STOP_TIMEOUT_MS)}`);
    }
  };

  const boot = bootAsync();
  // When the deadline wins, the boot settles later; its error is already handled here.
  boot.catch(() => {});
  const aborted = new Promise<never>((_, reject) => {
    attempt.signal.addEventListener('abort', () => reject(attempt.signal.reason), { once: true });
  });
  try {
    await Promise.race([boot, aborted]);
    // Hand off only a running emulator: an exit until here fails the attempt, a later one goes
    // to the caller.
    attempt.signal.throwIfAborted();
    const { child } = emulatorProcess!;
    if (child.exitCode !== null || child.signalCode !== null) {
      throw new Error('the emulator exited after the last check');
    }
    succeeded = true;
    load.stop();
    return {
      started: true,
      serialId: serialId!,
      emulatorPromise: emulatorProcess!,
      outcome: {
        attempted: true,
        loaded: true,
        fellBack: false,
        loadMs: load.loadMs(),
        readyMs: Date.now() - startedAt,
      },
    };
  } catch (err) {
    // The first reason wins: the deadline, a failed load, an exit, or this error.
    abort(err instanceof Error ? err.message : String(err));
    // The log line ends the reason with its own period.
    const reason = (attempt.signal.reason as Error).message.split('\n')[0].replace(/\.+$/, '');
    load.stop();
    try {
      await stopAsync();
      await fs.promises.rm(AndroidEmulatorUtils.getAvdDirectory({ env, deviceName }), {
        recursive: true,
        force: true,
      });
      await fs.promises.rm(`${env.HOME}/.android/avd/${deviceName}.ini`, { force: true });
    } catch (cleanupErr) {
      throw new SystemError(
        `The baked Quick Boot snapshot of ${deviceName} failed (${reason}), and the worker cannot cold boot ${deviceName} next to it: ${(cleanupErr as Error).message}`,
        { cause: cleanupErr }
      );
    }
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
      const { stdout } = await AndroidEmulatorUtils.adbAsync(
        ['-s', serialId, 'shell', 'date', '+%s'],
        {
          env,
          signal,
        }
      );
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
  waitForLoadAsync: (graceMs: number, signal: AbortSignal) => Promise<void>;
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
    waitForLoadAsync: async (graceMs, signal) => {
      if (!loadLine && !signal.aborted) {
        await new Promise<void>(resolve => {
          const done = (): void => {
            clearTimeout(timer);
            signal.removeEventListener('abort', done);
            resolve();
          };
          const timer = setTimeout(done, graceMs);
          onLoaded = done;
          signal.addEventListener('abort', done, { once: true });
        });
      }
      signal.throwIfAborted();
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

/**
 * Compares the hardware that this launch of the emulator computed, in hardware-qemu.ini, with the
 * bake's values. The emulator binary and the host set some of them (such as the CPU cores).
 */
async function checkEffectiveHardwareAsync({
  avdDirectory,
  expected,
  launchedAt,
}: {
  avdDirectory: string;
  expected: Record<string, string>;
  launchedAt: number;
}): Promise<void> {
  const file = `${avdDirectory}/hardware-qemu.ini`;
  const [stat, text] = await Promise.all([
    fs.promises.stat(file),
    fs.promises.readFile(file, 'utf8'),
  ]);
  // The emulator writes the file at each start; an older file is the bake's. The 2 s cover a
  // coarse file system clock.
  if (stat.mtimeMs < launchedAt - 2_000) {
    throw new Error(`the emulator did not write ${file}`);
  }
  for (const [key, bakedValue] of Object.entries(expected)) {
    const value = readProperty(text, key);
    if (value !== bakedValue) {
      throw new Error(
        `mismatch in ${key} of hardware-qemu.ini (the emulator has ${JSON.stringify(value)}, the snapshot has ${JSON.stringify(bakedValue)})`
      );
    }
  }
}

/**
 * "<version> (build_id <id>)" from the banner of `emulator -version`, the binary that startAsync
 * runs, or null. The match rejects loader variables before, and this run drops them too.
 */
async function readEmulatorBuildAsync(env: NodeJS.ProcessEnv): Promise<string | null> {
  try {
    const { stdout, stderr } = await spawn(
      `${process.env.ANDROID_HOME}/emulator/emulator`,
      ['-version'],
      {
        env: Object.fromEntries(Object.entries(env).filter(([name]) => !name.startsWith('LD_'))),
        signal: AbortSignal.timeout(EMULATOR_VERSION_TIMEOUT_MS),
      }
    );
    // "Android emulator version 37.2.13.0 (build_id 16740729) (CL:N/A)"
    const match = `${stdout}\n${stderr}`.match(
      /^Android emulator version ([0-9][0-9.]*)[^(]*\(build_id ([0-9]+)\)/m
    );
    return match ? `${match[1]} (build_id ${match[2]})` : null;
  } catch {
    return null;
  }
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

/**
 * The AVD directory that the emulator opens, canonical, or null. Like its
 * `_avdInfo_getContentPath`: `<avd home>/../<path.rel>` when that is a directory, else `path`. The
 * avd home is $HOME/.android/avd, because the match rejects the variables that move it.
 */
async function readSelectedAvdDirectoryAsync(
  androidDirectory: string,
  deviceName: string
): Promise<string | null> {
  const ini = await readTextFileAsync(`${androidDirectory}/avd/${deviceName}.ini`);
  const relativePath = readProperty(ini, 'path.rel');
  const candidates = [
    // Not path.join: the kernel resolves "avd/.." like the emulator does, also through a link.
    relativePath === null ? null : `${androidDirectory}/avd/../${relativePath}`,
    readProperty(ini, 'path'),
  ];
  for (const candidate of candidates) {
    if (candidate !== null && (await isDirectoryAsync(candidate))) {
      return await fs.promises.realpath(candidate);
    }
  }
  return null;
}

/**
 * The file that a spawn of `command` runs with this PATH, canonical, or null. Walks the entries in
 * order, like the exec lookup. An entry before the first hit that is empty, relative or not
 * normal ("." or ".." parts) gives null: a spawn resolves such an entry on the filesystem (it skips
 * "missing/.."), where `path` functions only edit the text.
 */
async function findCommandAsync(
  command: string,
  pathEnv: string | undefined
): Promise<string | null> {
  for (const directory of (pathEnv ?? '').split(path.delimiter)) {
    if (!path.isAbsolute(directory) || path.normalize(directory) !== directory) {
      return null;
    }
    try {
      const file = await fs.promises.realpath(`${directory}/${command}`);
      await fs.promises.access(file, fs.constants.X_OK);
      if ((await fs.promises.stat(file)).isFile()) {
        return file;
      }
    } catch {
      // Not in this directory.
    }
  }
  return null;
}

async function isDirectoryAsync(file: string): Promise<boolean> {
  try {
    return (await fs.promises.stat(file)).isDirectory();
  } catch {
    return false;
  }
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
