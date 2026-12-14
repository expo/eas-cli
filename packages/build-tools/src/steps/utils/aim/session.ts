import { type bunyan } from '@expo/logger';
import type { BuildStepEnv, BuildStepGlobalContext } from '@expo/steps';
import spawn from '@expo/turtle-spawn';
import { type ChildProcess, spawn as spawnProcess } from 'node:child_process';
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

const DOWNLOAD_PHASE = { name: 'AIM release downloads', timeoutMs: 5 * 60_000 };
// Covers preflight, mount (2 min), controller start (90 s) and Android readiness (8 min).
const BOOT_PHASE = { name: 'AIM startup', timeoutMs: 14 * 60_000 };
const SERVICE_READY_TIMEOUT_MS = 8 * 60_000;

const sessions = new WeakMap<BuildStepGlobalContext, AimSession>();

export async function startAimAsync(
  global: BuildStepGlobalContext,
  options: BootOptions
): Promise<void> {
  const { session, work } = await reserveSessionAsync(global, options.signal);
  const { runtimeArchive, image } = await runStartupPhaseAsync(session, DOWNLOAD_PHASE, () =>
    downloadAimReleaseAsync(work, options.logger)
  );

  const port = await findAvailablePortAsync();
  const bootStarted = Date.now();
  const readyDevice = await runStartupPhaseAsync(session, BOOT_PHASE, async signal => {
    const device = await prepareDeviceAsync(work, port, options, signal);
    await unpackRuntimeAsync(device, runtimeArchive, signal);
    await mountImageAsync(session, device, image, signal);
    await startControllerAsync(session, device, signal);
    await waitForAimAsync(device, signal);
    return device;
  });

  session.signal.throwIfAborted();
  captureLogs(session, readyDevice, 'device-logcat');
  const { sdkEnv, data, serial } = readyDevice;
  global.updateEnv({
    ...global.env,
    ...sdkEnv,
    [AIM_VIDEO_SOCKET_ENV]: `${data}.aimctl/display.h264`,
    ANDROID_SERIAL: serial,
    [AIM_SERIAL_ENV]: serial,
  });
  options.logger.info(
    `AIM is ready on ${serial} (${options.deviceIdentifier}) after ${Date.now() - bootStarted} ms.`
  );
}

export async function stopAimAsync(global: BuildStepGlobalContext): Promise<void> {
  const session = sessions.get(global);
  if (!session) {
    return;
  }
  // Concurrent stops share one cleanup. A failed stop or detach can be retried.
  session.cleanup ??= cleanupSessionAsync(session).catch(error => {
    session.cleanup = undefined;
    throw error;
  });
  await session.cleanup;
  sessions.delete(global);
}

type AimSession = {
  workspace: Promise<string>;
  lifetime: AbortController;
  signal: AbortSignal;
  inFlight?: Promise<unknown>;
  readers: ChildProcess[];
  mount?: { path: string; env: NodeJS.ProcessEnv };
  controller?: AimDevice;
  cleanup?: Promise<void>;
};

async function reserveSessionAsync(
  global: BuildStepGlobalContext,
  signal: AbortSignal
): Promise<{ session: AimSession; work: string }> {
  if (sessions.has(global)) {
    throw new Error('This job already owns an AIM session.');
  }
  signal.throwIfAborted();

  // Register before the first await so an immediate stop can cancel startup.
  const lifetime = new AbortController();
  const session: AimSession = {
    // Darwin UNIX socket paths are limited to 104 bytes, including the controller's suffixes.
    workspace: fs.mkdtemp('/private/tmp/eas-aim-'),
    lifetime,
    signal: AbortSignal.any([signal, lifetime.signal]),
    readers: [],
  };
  sessions.set(global, session);
  try {
    const work = await session.workspace;
    session.signal.throwIfAborted();
    return { session, work };
  } catch (error) {
    await stopAimAsync(global);
    throw error;
  }
}

function runStartupPhaseAsync<T>(
  session: AimSession,
  phase: { name: string; timeoutMs: number },
  run: (signal: AbortSignal) => Promise<T>
): Promise<T> {
  // A timeout rejects before a download or native command settles. Keep the underlying
  // promise so cleanup can wait before detaching the image or deleting the directory.
  return withDeviceRunSessionTimeoutAsync({ ...phase, signal: session.signal }, signal => {
    const operation = run(signal);
    session.inFlight = operation;
    return operation;
  });
}

type AimDevice = Awaited<ReturnType<typeof prepareDeviceAsync>>;

async function prepareDeviceAsync(
  work: string,
  port: number,
  { deviceIdentifier, display, env, logger, logCapture }: BootOptions,
  signal: AbortSignal
) {
  const sdk = await prepareAimSdkAsync(work, env, logger, signal);
  const sdkEnv = {
    ANDROID_HOME: sdk,
    ANDROID_SDK_ROOT: sdk,
    PATH: [path.join(sdk, 'platform-tools'), path.join(sdk, 'cmdline-tools/latest/bin'), env.PATH]
      .filter(Boolean)
      .join(path.delimiter),
  };
  const profile = await readAimDisplayProfileAsync(
    deviceIdentifier,
    { ...env, ...sdkEnv },
    display
  );
  const profilePath = path.join(work, 'display.properties');
  const properties = Object.entries(profile)
    .map(([key, value]) => `${key}=${value}\n`)
    .join('');
  await fs.writeFile(profilePath, properties, { mode: 0o600 });

  const kit = path.join(work, 'kit');
  const bin = path.join(kit, 'bin');
  return {
    work,
    kit,
    bin,
    aimctl: path.join(bin, 'aimctl'),
    data: path.join(work, 'data'),
    mount: path.join(work, 'image'),
    adb: path.join(sdk, 'platform-tools/adb'),
    port,
    serial: `127.0.0.1:${port}`,
    profile,
    logger,
    logCapture,
    sdkEnv,
    launchEnv: {
      ...sdkEnv,
      HOME: env.HOME,
      TMPDIR: env.TMPDIR,
      ANDROID_USER_HOME: env.ANDROID_USER_HOME,
      AIM_PHONE_DISPLAY_PROFILE: profilePath,
      AIM_VIDEO_STREAM: '1',
    },
  };
}

async function unpackRuntimeAsync(
  { kit, launchEnv }: AimDevice,
  runtimeArchive: string,
  signal: AbortSignal
): Promise<void> {
  await fs.mkdir(kit);
  await spawn('/usr/bin/tar', ['-xzf', runtimeArchive, '-C', kit], {
    env: launchEnv,
    signal,
    timeout: 60_000,
  });
  await fs.rm(runtimeArchive);
}

async function mountImageAsync(
  session: AimSession,
  { mount, launchEnv }: AimDevice,
  image: string,
  signal: AbortSignal
): Promise<void> {
  await fs.mkdir(mount);
  session.mount = { path: mount, env: launchEnv };
  // Let attach and start settle before cleanup. Killing either command mid-flight
  // can leave a mounted volume or a background controller behind.
  signal.throwIfAborted();
  await spawn(
    '/usr/bin/hdiutil',
    ['attach', '-readonly', '-nobrowse', '-owners', 'off', '-mountpoint', mount, image],
    { env: launchEnv, timeout: 120_000 }
  );
}

async function startControllerAsync(
  session: AimSession,
  device: AimDevice,
  signal: AbortSignal
): Promise<void> {
  signal.throwIfAborted();
  const { aimctl, data, mount, bin, port, launchEnv } = device;
  captureLogs(session, device, 'emulator-output');
  // The resident can outlive a failed start command.
  session.controller = device;
  // Android services need to traverse the directories created by guest-init.
  // Set the mask only for aimctl and its children.
  await spawn(
    '/bin/sh',
    [
      '-c',
      'umask 022 && exec "$@"',
      'aim-launch',
      aimctl,
      '--data',
      data,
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
}

async function waitForAimAsync(device: AimDevice, signal: AbortSignal): Promise<void> {
  await withDeviceRunSessionTimeoutAsync(
    { name: 'AIM readiness', signal, timeoutMs: SERVICE_READY_TIMEOUT_MS },
    async readySignal => {
      while (!(await isAndroidReadyAsync(device, readySignal))) {
        await delay(500, undefined, { signal: readySignal });
      }
      await verifyDisplayAsync(device, readySignal);
    }
  );
}

async function isAndroidReadyAsync(
  { adb, port, serial, launchEnv }: AimDevice,
  signal: AbortSignal
): Promise<boolean> {
  signal.throwIfAborted();
  const options = { env: launchEnv, signal, timeout: 8_000 };
  const query = [
    'getprop ro.hardware',
    'getprop ro.boot.aim.adb.port',
    'getprop sys.boot_completed',
    'am get-started-user-state 0',
  ].join('; ');
  // adbd accepts connections before ActivityManager is available.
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
    return false;
  }

  const [hardware, adbPort, booted, user] = output.trimEnd().split(/\r?\n/);
  if (!hardware || !adbPort) {
    return false;
  }
  if (hardware !== 'aim' || adbPort !== String(port)) {
    throw new Error(`Unexpected Android guest on ${serial}. Check the AIM controller log.`);
  }
  return booted === '1' && user === 'RUNNING_UNLOCKED';
}

async function verifyDisplayAsync(
  { adb, serial, profile, launchEnv }: AimDevice,
  signal: AbortSignal
): Promise<void> {
  const { stdout } = await spawn(adb, ['-s', serial, 'shell', 'wm size; wm density'], {
    env: launchEnv,
    signal,
    timeout: 8_000,
  });
  const size = `Physical size: ${profile.width}x${profile.height}`;
  const density = `Physical density: ${profile.density}`;
  if (stdout.trim().replaceAll('\r', '') !== `${size}\n${density}`) {
    throw new Error(
      `Unexpected AIM display. Expected ${size} and ${density}, received ${stdout.trim()}.`
    );
  }
}

function captureLogs(
  session: AimSession,
  { logCapture, logger, launchEnv, adb, serial, data, work }: AimDevice,
  source: 'device-logcat' | 'emulator-output'
): void {
  if (!logCapture.sources.includes(source)) {
    return;
  }
  const [command, ...args] =
    source === 'device-logcat'
      ? [adb, '-s', serial, 'logcat', '-v', 'threadtime']
      : ['/usr/bin/tail', '-n', '+1', '-F', `${data}.aimctl/log`];
  const reader = spawnProcess(command, args, {
    env: launchEnv,
    stdio: ['ignore', 'pipe', 'ignore'],
  });
  reader.on('error', error => logger.warn({ err: error }, `Could not capture AIM ${source}.`));
  session.readers.push(reader);
  logCapture.attach(reader.stdout, path.join(work, `${source}.log`), source);
}

async function cleanupSessionAsync(session: AimSession): Promise<void> {
  session.lifetime.abort();
  // Startup reports a failed mkdtemp. In that case there are no resources to release.
  const work = await session.workspace.catch(() => undefined);
  if (!work) {
    return;
  }
  await session.inFlight?.catch(() => {});
  for (const reader of session.readers) {
    reader.kill();
  }
  session.readers.length = 0;
  if (session.controller) {
    const { aimctl, data, adb, serial, launchEnv, logger } = session.controller;
    // aimctl verifies the resident's cleanup receipt and userdata detach before returning.
    await spawn(aimctl, ['--data', data, 'stop'], { env: launchEnv, timeout: 210_000 });
    await spawn(adb, ['disconnect', serial], { env: launchEnv, timeout: 8_000 }).catch(() =>
      logger.warn(`Could not disconnect the stopped AIM transport ${serial}.`)
    );
    session.controller = undefined;
  }
  if (session.mount) {
    const { path: mount, env } = session.mount;
    if ((await fs.stat(mount)).dev !== (await fs.stat(work)).dev) {
      await spawn('/usr/bin/hdiutil', ['detach', mount], { env, timeout: 80_000 });
    }
    session.mount = undefined;
  }
  await fs.rm(work, { recursive: true, force: true });
}
