import { SystemError } from '@expo/eas-build-job';
import { type bunyan } from '@expo/logger';
import type { BuildStepEnv, BuildStepGlobalContext } from '@expo/steps';
import spawn from '@expo/turtle-spawn';
import { type ChildProcess, spawn as spawnProcess } from 'node:child_process';
import fs from 'node:fs/promises';
import path from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';

import type { AndroidEmulatorLogCapture } from '../../../utils/androidEmulatorLogCapture';
import {
  AIM_REFRESH_RATE_HZ,
  AIM_SERIAL_ENV,
  AIM_VIDEO_SOCKET_ENV,
} from '../../../utils/deviceSessionPlatform';
import { withDeviceRunSessionTimeoutAsync } from '../deviceRunSessionTimeout';
import { findAvailablePortAsync } from '../remoteDeviceRunSession';
import { type AimArtifacts, downloadAimReleaseAsync } from './artifacts';
import { configureAimEgressAsync, prepareAimEgressGuardAsync } from './localEgress';
import { prepareAndroidToolsDarwin, resolveAndroidSdkDarwinAsync } from './sdk';

// Android SDK pixel_9 display. Android uses density for layout and xdpi/ydpi for physical units.
const PIXEL_9_DISPLAY = {
  width: 1080,
  height: 2424,
  density: 420,
  xdpi: 428,
  ydpi: 424,
} as const;

type BootOptions = {
  artifacts: AimArtifacts;
  env: BuildStepEnv;
  signal: AbortSignal;
  logger: bunyan;
  logCapture: AndroidEmulatorLogCapture;
  localEgress?: boolean;
  reservation?: AimReservation;
};

const DOWNLOAD_PHASE = { name: 'AIM release downloads', timeoutMs: 2 * 60_000 };
const BOOT_PHASE = { name: 'AIM startup', timeoutMs: 3 * 60_000 };
const SERVICE_READY_TIMEOUT_MS = 90_000;

const sessions = new WeakMap<BuildStepGlobalContext, AimSession>();

export async function startAimAsync(
  global: BuildStepGlobalContext,
  options: BootOptions
): Promise<void> {
  options.signal.throwIfAborted();
  if (options.localEgress && !options.artifacts.runtime.sha256) {
    throw new SystemError('AIM local egress requires the guarded runtime archive and its SHA-256.');
  }
  const reservation = options.reservation ?? (await reserveAimAsync(global, options.env));
  const { session, work, port } = reservation;
  const startupSignal = AbortSignal.any([options.signal, session.lifetime.signal]);
  const { runtimeArchive, image } = await runPhaseAsync(
    session,
    startupSignal,
    DOWNLOAD_PHASE,
    () => downloadAimReleaseAsync(work, options.artifacts, options.logger)
  );

  const bootStarted = Date.now();
  const readyDevice = await runPhaseAsync(session, startupSignal, BOOT_PHASE, async signal => {
    const device = await prepareDeviceAsync(reservation, options, signal);
    const { kit, bin, mount, aimctl, data, launchEnv } = device;

    await fs.mkdir(kit);
    await spawn('/usr/bin/tar', ['-xzf', runtimeArchive, '-C', kit], {
      env: launchEnv,
      signal,
      timeout: 60_000,
    });
    await fs.rm(runtimeArchive);
    if (options.localEgress) {
      await prepareAimEgressGuardAsync({ bin, env: launchEnv, signal });
    }

    // Check cancellation between commands. Interrupting attach or start can leave
    // a mounted volume or a background controller behind.
    await fs.mkdir(mount);
    session.mount = { path: mount, env: launchEnv };
    signal.throwIfAborted();
    await spawn(
      '/usr/bin/hdiutil',
      ['attach', '-readonly', '-nobrowse', '-owners', 'off', '-mountpoint', mount, image],
      { env: launchEnv, timeout: 120_000 }
    );

    signal.throwIfAborted();
    captureLogs(session, device, 'emulator-output');
    // Track the controller before starting it. It can survive a failed start command.
    session.controller = device;

    const aimctlArgs = [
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
      '--keep-awake',
      '--refresh-rate',
      AIM_REFRESH_RATE_HZ,
    ];
    // Set the mask only for aimctl and its children so Android services can
    // traverse the directories created by guest-init.
    await spawn('/bin/sh', ['-c', 'umask 022 && exec "$@"', 'aim-launch', aimctl, ...aimctlArgs], {
      env: launchEnv,
      timeout: 90_000,
    });

    await withDeviceRunSessionTimeoutAsync(
      { name: 'AIM readiness', signal, timeoutMs: SERVICE_READY_TIMEOUT_MS },
      async readySignal => {
        while (!(await isAndroidReadyAsync(device, readySignal))) {
          await delay(500, undefined, { signal: readySignal });
        }
      }
    );
    if (options.localEgress) {
      await configureAimEgressAsync({ ...device, signal });
    }
    return device;
  });

  startupSignal.throwIfAborted();
  captureLogs(session, readyDevice, 'device-logcat');
  global.updateEnv({ ...global.env, ...reservation.env });
  options.logger.info(
    `AIM is ready on ${readyDevice.serial} (Pixel 9 display) after ${Date.now() - bootStarted} ms.`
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
  inFlight?: Promise<unknown>;
  readers: ChildProcess[];
  mount?: { path: string; env: NodeJS.ProcessEnv };
  controller?: AimDevice;
  cleanup?: Promise<void>;
};

type AimReservation = Awaited<ReturnType<typeof reserveAimAsync>>;

/**
 * Give the daemon the final SDK paths and target before the downloads and boot.
 * The workflow only receives these variables after startAimAsync verifies the guest.
 */
export async function reserveAimAsync(global: BuildStepGlobalContext, env: BuildStepEnv) {
  if (sessions.has(global)) {
    throw new Error('This job already owns an AIM session.');
  }
  // Register before the first await so an immediate stop can cancel startup.
  const lifetime = new AbortController();
  const session: AimSession = {
    // Darwin UNIX socket paths are limited to 104 bytes, including the controller's suffixes.
    workspace: fs.mkdtemp('/private/tmp/eas-aim-'),
    lifetime,
    readers: [],
  };
  sessions.set(global, session);
  try {
    const work = await session.workspace;
    lifetime.signal.throwIfAborted();
    const [sdk, port] = await Promise.all([
      resolveAndroidSdkDarwinAsync(work, env),
      findAvailablePortAsync(),
    ]);
    lifetime.signal.throwIfAborted();
    const data = path.join(work, 'data');
    const serial = `127.0.0.1:${port}`;
    const sdkEnv = {
      ANDROID_HOME: sdk.root,
      ANDROID_SDK_ROOT: sdk.root,
      PATH: [
        path.join(sdk.root, 'platform-tools'),
        path.join(sdk.root, 'cmdline-tools/latest/bin'),
        env.PATH,
      ]
        .filter(Boolean)
        .join(path.delimiter),
    };
    return {
      session,
      work,
      sdk,
      port,
      data,
      sdkEnv,
      env: {
        ...sdkEnv,
        [AIM_VIDEO_SOCKET_ENV]: `${data}.aimctl/display.h264`,
        ANDROID_SERIAL: serial,
        [AIM_SERIAL_ENV]: serial,
      },
    };
  } catch (error) {
    await stopAimAsync(global);
    throw error;
  }
}

function runPhaseAsync<T>(
  session: AimSession,
  signal: AbortSignal,
  phase: { name: string; timeoutMs: number },
  run: (signal: AbortSignal) => Promise<T>
): Promise<T> {
  // A timeout rejects before a download or native command settles. Keep the underlying
  // promise so cleanup can wait before detaching the image or deleting the directory.
  return withDeviceRunSessionTimeoutAsync({ ...phase, signal }, signal => {
    const operation = run(signal);
    session.inFlight = operation;
    return operation;
  });
}

type AimDevice = Awaited<ReturnType<typeof prepareDeviceAsync>>;

async function prepareDeviceAsync(
  { work, port, sdk, sdkEnv, data, env: deviceEnv }: AimReservation,
  { env, logger, logCapture }: BootOptions,
  signal: AbortSignal
) {
  await prepareAndroidToolsDarwin(work, sdk, logger, signal);
  const profilePath = path.join(work, 'display.properties');
  const properties = Object.entries(PIXEL_9_DISPLAY)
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
    data,
    mount: path.join(work, 'image'),
    adb: path.join(sdk.root, 'platform-tools/adb'),
    port,
    serial: deviceEnv.ANDROID_SERIAL,
    logger,
    logCapture,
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
