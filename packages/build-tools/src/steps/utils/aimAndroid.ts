import { type bunyan } from '@expo/logger';
import type { BuildStepEnv, BuildStepGlobalContext } from '@expo/steps';
import spawn from '@expo/turtle-spawn';
import { spawn as spawnProcess } from 'node:child_process';
import fs from 'node:fs/promises';
import path from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { z } from 'zod';

import type { AndroidEmulatorLogCapture } from '../../utils/androidEmulatorLogCapture';
import { AIM_ANDROID_SERIAL_ENV } from '../../utils/deviceSessionPlatform';
import { type AimDisplayOverride, readAimDisplayProfileAsync } from './aimAndroidProfile';
import { findAvailablePortAsync } from './remoteDeviceRunSession';

type BootOptions = {
  runtimeSha256: string;
  deviceIdentifier: string;
  display?: AimDisplayOverride;
  env: BuildStepEnv;
  signal: AbortSignal;
  logger: bunyan;
  logCapture: AndroidEmulatorLogCapture;
};

// The launcher starts its readiness clock after preflight and may stop the guest on timeout.
const SERVICE_READY_TIMEOUT_SECONDS = 8 * 60;
const LAUNCHER_TIMEOUT_MS = (SERVICE_READY_TIMEOUT_SECONDS + 2 * 60) * 1_000;

const sessions = new WeakMap<BuildStepGlobalContext, () => Promise<void>>();

export async function stopAimAndroidAsync(global: BuildStepGlobalContext): Promise<void> {
  const stop = sessions.get(global);
  if (stop) {
    await stop();
    sessions.delete(global);
  }
}

export async function startAimAndroidAsync(
  global: BuildStepGlobalContext,
  { runtimeSha256, deviceIdentifier, display, env, signal, logger, logCapture }: BootOptions
): Promise<void> {
  if (sessions.has(global)) {
    throw new Error('This job already owns an AIM Android session.');
  }
  const root = path.join(
    '/opt/expo/aim',
    z
      .string()
      .regex(/^[a-f0-9]{64}$/)
      .parse(runtimeSha256)
  );
  const launcher = path.join(root, 'kit/launch-google.py');
  const dmg = path.join(root, 'google-apis36.dmg');
  await Promise.all([fs.access(launcher), fs.access(dmg)]).catch(error => {
    throw new Error(`The worker image is missing the provisioned AIM release at ${root}.`, {
      cause: error,
    });
  });
  const profile = await readAimDisplayProfileAsync(deviceIdentifier, env, display);
  const sdk = env.ANDROID_HOME ?? env.ANDROID_SDK_ROOT;
  if (!sdk) {
    throw new Error('The AIM worker image is missing ANDROID_HOME.');
  }
  const adb = path.join(sdk, 'platform-tools/adb');
  const port = await findAvailablePortAsync();
  const serial = `127.0.0.1:${port}`;
  signal.throwIfAborted();

  // Darwin UNIX socket paths are limited to 104 bytes. The controller keeps DATA and
  // its sibling state under this job-owned directory, independent of the worker TMPDIR.
  const work = await fs.mkdtemp('/private/tmp/eas-aim-');
  if (signal.aborted || sessions.has(global)) {
    await fs.rm(work, { recursive: true, force: true });
    signal.throwIfAborted();
    throw new Error('This job already owns an AIM Android session.');
  }
  const data = path.join(work, 'data');
  const mount = path.join(work, 'image');
  const profilePath = path.join(work, 'display.properties');
  const launchEnv = {
    PATH: env.PATH,
    HOME: env.HOME,
    TMPDIR: env.TMPDIR,
    ANDROID_USER_HOME: env.ANDROID_USER_HOME,
    ANDROID_HOME: sdk,
    ANDROID_SDK_ROOT: sdk,
    AIM_PHONE_DISPLAY_PROFILE: profilePath,
    AIM_VIDEO_STREAM: '1',
  };
  const args = ['--data', data, '--port', String(port), '--adb', adb];
  const readers: { kill(): boolean }[] = [];
  let mountCreated = false;
  let startAttempted = false;
  let stopped: Promise<void> | undefined;
  const lifetime = new AbortController();
  const bootSignal = AbortSignal.any([signal, lifetime.signal]);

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

  async function bootAsync(): Promise<void> {
    await fs.writeFile(profilePath, profile, { mode: 0o600 });
    await fs.mkdir(mount);
    mountCreated = true;
    bootSignal.throwIfAborted();
    // Allow attach and launcher acquisition to settle before stop/detach. Killing the parent
    // mid-command can leave an hdiutil mount or a newly daemonized controller behind.
    await spawn(
      '/usr/bin/hdiutil',
      ['attach', '-readonly', '-nobrowse', '-owners', 'off', '-mountpoint', mount, dmg],
      { env: launchEnv, timeout: 120_000 }
    );
    bootSignal.throwIfAborted();
    capture('/usr/bin/tail', ['-n', '+1', '-F', `${data}.aimctl/log`], 'emulator-output');
    startAttempted = true;
    // Keep guest files accessible to Android services even when the worker process has a
    // restrictive umask. The shell changes only this child's mask and preserves the worker UID.
    const started = await spawn(
      '/bin/sh',
      [
        '-c',
        'umask 022 && exec "$@"',
        'aim-launch',
        'python3',
        launcher,
        'start',
        ...args,
        '--image-volume',
        mount,
        '--headless',
        '--refresh-rate',
        '120',
        '--timeout',
        String(SERVICE_READY_TIMEOUT_SECONDS),
      ],
      { env: launchEnv, timeout: LAUNCHER_TIMEOUT_MS }
    );
    z.object({ serial: z.literal(serial) }).parse(JSON.parse(started.stdout));
    // The pinned launcher authenticates ADB and checks boot_completed, the AIM hardware
    // and port properties, and Android package/activity services. Wait for APK installs too.
    const ready = AbortSignal.any([bootSignal, AbortSignal.timeout(60_000)]);
    for (;;) {
      ready.throwIfAborted();
      const state = await spawn(adb, ['-s', serial, 'shell', 'am', 'get-started-user-state', '0'], {
        env: launchEnv,
        signal: ready,
        timeout: 8_000,
      });
      if (state.stdout.trim() === 'RUNNING_UNLOCKED') {
        break;
      }
      await delay(500, undefined, { signal: ready });
    }
    capture(adb, ['-s', serial, 'logcat', '-v', 'threadtime'], 'device-logcat');
    logger.info(`AIM Android is ready on ${serial} (${deviceIdentifier}).`);
  }

  async function cleanupAsync(): Promise<void> {
    lifetime.abort();
    await boot.catch(() => {});
    for (const reader of readers) {
      reader.kill();
    }
    if (startAttempted) {
      // The launcher verifies stopped status and disconnects only this serial.
      await spawn('python3', [launcher, 'stop', ...args], { env: launchEnv, timeout: 120_000 });
      startAttempted = false;
    }
    if (mountCreated && (await fs.stat(mount)).dev !== (await fs.stat(work)).dev) {
      await spawn('/usr/bin/hdiutil', ['detach', mount], { env: launchEnv, timeout: 120_000 });
    }
    await fs.rm(work, { recursive: true, force: true });
  }

  const boot = bootAsync();
  sessions.set(
    global,
    () =>
      (stopped ??= cleanupAsync().catch(error => {
        stopped = undefined; // Keep ownership if a stop/detach needs retrying.
        throw error;
      }))
  );
  await boot;
  bootSignal.throwIfAborted();
  global.updateEnv({ ...global.env, ANDROID_SERIAL: serial, [AIM_ANDROID_SERIAL_ENV]: serial });
}
