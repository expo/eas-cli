import { type bunyan } from '@expo/logger';
import type { BuildStepEnv, BuildStepGlobalContext } from '@expo/steps';
import spawn from '@expo/turtle-spawn';
import { spawn as spawnProcess } from 'node:child_process';
import fs from 'node:fs/promises';
import path from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';

import type { AndroidEmulatorLogCapture } from '../../../utils/androidEmulatorLogCapture';
import { AIM_SERIAL_ENV, AIM_VIDEO_SOCKET_ENV } from '../../../utils/deviceSessionPlatform';
import { withDeviceRunSessionTimeoutAsync } from '../deviceRunSessionTimeout';
import { findAvailablePortAsync } from '../remoteDeviceRunSession';
import { downloadAimReleaseAsync } from './artifacts';
import { type AimDisplayOverride, readAimDisplayProfileAsync } from './profile';
import { prepareAimSdkAsync } from './sdk';

type BootOptions = {
  deviceIdentifier: string;
  display?: AimDisplayOverride;
  env: BuildStepEnv;
  signal: AbortSignal;
  logger: bunyan;
  logCapture: AndroidEmulatorLogCapture;
};

const AIM_ARTIFACT_TIMEOUT_MS = 5 * 60_000;
// Covers preflight, mount (2 min), controller start (90 s) and Android readiness (8 min).
const AIM_BOOT_STEP_TIMEOUT_MS = 14 * 60_000;
const SERVICE_READY_TIMEOUT_MS = 8 * 60_000;

const sessions = new WeakMap<BuildStepGlobalContext, () => Promise<void>>();

export async function stopAimAsync(global: BuildStepGlobalContext): Promise<void> {
  const stop = sessions.get(global);
  if (stop) {
    await stop();
    sessions.delete(global);
  }
}

export async function startAimAsync(
  global: BuildStepGlobalContext,
  { deviceIdentifier, display, env, signal, logger, logCapture }: BootOptions
): Promise<void> {
  if (sessions.has(global)) {
    throw new Error('This job already owns an AIM session.');
  }
  signal.throwIfAborted();

  // Darwin UNIX socket paths are limited to 104 bytes. The controller keeps DATA and
  // its sibling state under this job-owned directory, independent of the worker TMPDIR.
  const work = await fs.mkdtemp('/private/tmp/eas-aim-');
  if (signal.aborted || sessions.has(global)) {
    await fs.rm(work, { recursive: true, force: true });
    signal.throwIfAborted();
    throw new Error('This job already owns an AIM session.');
  }
  const data = path.join(work, 'data');
  const mount = path.join(work, 'image');
  const kit = path.join(work, 'kit');
  const bin = path.join(kit, 'bin');
  const aimctl = path.join(bin, 'aimctl');
  const profilePath = path.join(work, 'display.properties');
  const launchEnv: NodeJS.ProcessEnv = {
    PATH: env.PATH,
    HOME: env.HOME,
    TMPDIR: env.TMPDIR,
    ANDROID_USER_HOME: env.ANDROID_USER_HOME,
    AIM_PHONE_DISPLAY_PROFILE: profilePath,
    AIM_VIDEO_STREAM: '1',
  };
  const args = ['--data', data];
  let adb: string;
  let sdkEnv: BuildStepEnv = {};
  const readers: { kill(): boolean }[] = [];
  let mountCreated = false;
  let startAttempted = false;
  let stopped: Promise<void> | undefined;
  const lifetime = new AbortController();
  const startupSignal = AbortSignal.any([signal, lifetime.signal]);
  let inFlight: Promise<unknown> | undefined;

  function track<T>(operation: Promise<T>): Promise<T> {
    inFlight = operation;
    return operation;
  }

  function capture(
    command: string,
    commandArgs: string[],
    source: 'device-logcat' | 'emulator-output'
  ): void {
    if (!logCapture.sources.includes(source)) {
      return;
    }
    const reader = spawnProcess(command, commandArgs, {
      env: launchEnv,
      stdio: ['ignore', 'pipe', 'ignore'],
    });
    reader.on('error', error => logger.warn({ err: error }, `Could not capture AIM ${source}.`));
    readers.push(reader);
    logCapture.attach(reader.stdout, path.join(work, `${source}.log`), source);
  }

  async function bootAsync(bootSignal: AbortSignal): Promise<void> {
    const bootStarted = Date.now();
    const sdk = await prepareAimSdkAsync(work, env, logger, bootSignal);
    sdkEnv = {
      ANDROID_HOME: sdk,
      ANDROID_SDK_ROOT: sdk,
      PATH: [path.join(sdk, 'platform-tools'), path.join(sdk, 'cmdline-tools/latest/bin'), env.PATH]
        .filter(Boolean)
        .join(path.delimiter),
    };
    Object.assign(launchEnv, sdkEnv);
    adb = path.join(sdk, 'platform-tools/adb');
    const profile = await readAimDisplayProfileAsync(
      deviceIdentifier,
      { ...env, ...sdkEnv },
      display
    );
    await fs.mkdir(kit);
    await spawn('/usr/bin/tar', ['-xzf', runtimeArchive, '-C', kit], {
      env: launchEnv,
      signal: bootSignal,
      timeout: 60_000,
    });
    await fs.rm(runtimeArchive);
    const properties = Object.entries(profile)
      .map(([key, value]) => `${key}=${value}\n`)
      .join('');
    await fs.writeFile(profilePath, properties, { mode: 0o600 });
    await fs.mkdir(mount);
    mountCreated = true;
    bootSignal.throwIfAborted();
    // Allow attach and controller startup to settle before stop/detach. Killing the parent
    // mid-command can leave an hdiutil mount or a newly daemonized controller behind.
    await spawn(
      '/usr/bin/hdiutil',
      ['attach', '-readonly', '-nobrowse', '-owners', 'off', '-mountpoint', mount, image],
      { env: launchEnv, timeout: 120_000 }
    );
    bootSignal.throwIfAborted();
    capture('/usr/bin/tail', ['-n', '+1', '-F', `${data}.aimctl/log`], 'emulator-output');
    startAttempted = true;
    // Keep guest files accessible to Android services even when the worker process has a
    // restrictive umask. The shell changes only this child's mask and preserves the worker UID.
    await spawn(
      '/bin/sh',
      [
        '-c',
        'umask 022 && exec "$@"',
        'aim-launch',
        aimctl,
        ...args,
        'start',
        '--image',
        path.join(mount, 'derived'),
        '--host-runtime',
        bin,
        '--userdata',
        mount,
        '--adb-port',
        String(port),
        '--headless',
        '--refresh-rate',
        '120',
      ],
      { env: launchEnv, timeout: 90_000 }
    );
    await withDeviceRunSessionTimeoutAsync(
      { name: 'AIM readiness', signal: bootSignal, timeoutMs: SERVICE_READY_TIMEOUT_MS },
      signal => waitForAimAsync(adb, port, profile, launchEnv, signal)
    );
    capture(adb, ['-s', serial, 'logcat', '-v', 'threadtime'], 'device-logcat');
    logger.info(
      `AIM is ready on ${serial} (${deviceIdentifier}) after ${Date.now() - bootStarted} ms.`
    );
  }

  async function cleanupAsync(): Promise<void> {
    lifetime.abort();
    // Timeouts reject before the underlying transfer or native command has settled.
    await inFlight?.catch(() => {});
    for (const reader of readers) {
      reader.kill();
    }
    if (startAttempted) {
      // aimctl verifies the resident's cleanup receipt and userdata detach before returning.
      await spawn(aimctl, [...args, 'stop'], { env: launchEnv, timeout: 210_000 });
      await spawn(adb, ['disconnect', serial], { env: launchEnv, timeout: 8_000 }).catch(() =>
        logger.warn(`Could not disconnect the stopped AIM transport ${serial}.`)
      );
      startAttempted = false;
    }
    if (mountCreated && (await fs.stat(mount)).dev !== (await fs.stat(work)).dev) {
      await spawn('/usr/bin/hdiutil', ['detach', mount], {
        env: launchEnv,
        timeout: 80_000,
      });
    }
    await fs.rm(work, { recursive: true, force: true });
  }

  sessions.set(
    global,
    () =>
      (stopped ??= cleanupAsync().catch(error => {
        stopped = undefined; // Keep ownership if a stop/detach needs retrying.
        throw error;
      }))
  );
  const { runtimeArchive, image } = await withDeviceRunSessionTimeoutAsync(
    { name: 'AIM release downloads', timeoutMs: AIM_ARTIFACT_TIMEOUT_MS, signal: startupSignal },
    downloadSignal => track(downloadAimReleaseAsync(work, logger, downloadSignal))
  );
  const port = await findAvailablePortAsync();
  const serial = `127.0.0.1:${port}`;
  await withDeviceRunSessionTimeoutAsync(
    { name: 'AIM startup', timeoutMs: AIM_BOOT_STEP_TIMEOUT_MS, signal: startupSignal },
    bootSignal => track(bootAsync(bootSignal))
  );
  startupSignal.throwIfAborted();
  global.updateEnv({
    ...global.env,
    ...sdkEnv,
    [AIM_VIDEO_SOCKET_ENV]: `${data}.aimctl/display.h264`,
    ANDROID_SERIAL: serial,
    [AIM_SERIAL_ENV]: serial,
  });
}

async function waitForAimAsync(
  adb: string,
  port: number,
  profile: AimDisplayOverride,
  env: NodeJS.ProcessEnv,
  signal: AbortSignal
): Promise<void> {
  const serial = `127.0.0.1:${port}`;
  const options = { env, signal, timeout: 8_000 };
  const query = [
    'getprop ro.hardware',
    'getprop ro.boot.aim.adb.port',
    'getprop sys.boot_completed',
    'am get-started-user-state 0',
  ].join('; ');
  for (;;) {
    signal.throwIfAborted();
    // adbd accepts connections before ActivityManager is available. The port
    // property identifies the guest started by this controller.
    let output: string;
    try {
      await spawn(adb, ['connect', serial], options);
      const probe = await spawn(adb, ['-s', serial, 'shell', query], options);
      output = probe.stdout;
    } catch (error) {
      signal.throwIfAborted();
      if (
        error instanceof Error &&
        'code' in error &&
        (error.code === 'ENOENT' || error.code === 'EACCES')
      ) {
        throw error;
      }
      await delay(500, undefined, { signal });
      continue;
    }
    const [hardware, adbPort, booted, user] = output.trimEnd().split(/\r?\n/);
    if (hardware && adbPort) {
      if (hardware !== 'aim' || adbPort !== String(port)) {
        throw new Error(`Unexpected Android guest on ${serial}. Check the AIM controller log.`);
      }
      if (booted === '1' && user === 'RUNNING_UNLOCKED') {
        break;
      }
    }
    await delay(500, undefined, { signal });
  }
  const { stdout } = await spawn(adb, ['-s', serial, 'shell', 'wm size; wm density'], options);
  const size = `Physical size: ${profile.width}x${profile.height}`;
  const density = `Physical density: ${profile.density}`;
  if (stdout.trim().replaceAll('\r', '') !== `${size}\n${density}`) {
    throw new Error(
      `Unexpected AIM display. Expected ${size} and ${density}, received ${stdout.trim()}.`
    );
  }
}
