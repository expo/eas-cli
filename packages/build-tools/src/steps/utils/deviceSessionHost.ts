import { BuildPhaseResult, SystemError, UserError } from '@expo/eas-build-job';
import type { bunyan } from '@expo/logger';
import { asyncResult } from '@expo/results';
import { BuildRuntimePlatform, type BuildStepEnv } from '@expo/steps';
import { randomBytes } from 'node:crypto';
import { setTimeout as delay } from 'node:timers/promises';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { z } from 'zod';

import type { CustomBuildContext } from '../../customBuildContext';
import { Sentry } from '../../sentry';
import {
  AIM_HUB_VERSION,
  AIM_SERIAL_ENV,
  AIM_VIDEO_SOCKET_ENV,
  getDeviceSessionPlatform,
} from '../../utils/deviceSessionPlatform';
import {
  PackageManager,
  resolveConfiguredPackageManager,
  resolvePackageExec,
} from '../../utils/packageManager';
import { sleepAsync } from '../../utils/retry';
import { turtleFetch } from '../../utils/turtleFetch';
import {
  findUnlistedDeviceScreenRecordingsAsync,
  parseDeviceScreenRecordings,
  uploadDeviceRunSessionScreenRecordingsAsync,
} from './deviceRunSessionScreenRecordings';
import {
  PREVIEW_MAX_DIMENSION,
  captureDeviceRunSessionPreviewAsync,
  ensureMacosPreviewEncoderInstalledAsync,
  startDeviceRunSessionPreview,
} from './deviceRunSessionPreview';
import { startDeviceRunSessionScreenshotsAsync } from './deviceRunSessionScreenshots';
import type { ScreenshotThumbnails } from './deviceRunSessionScreenshotThumbnails';
import {
  type DetachedProcessHandle,
  type ServeSimApplicationOptions,
  type ServeSimLaunchOptions,
  ensureFfmpegInstalledOnceAsync,
  fetchWebPreviewTurnArgsAsync,
  findAvailablePortAsync,
  getDeviceRunSessionIdOrThrow,
  isProcessRunning,
  spawnDetached,
  startNgrokTunnelAsync,
} from './remoteDeviceRunSession';
import { LOCAL_EGRESS_PROXY_HOST, readLocalEgressHandoffAsync } from './localEgress';
import {
  DeviceRunSessionTimeoutError,
  withDeviceRunSessionTimeoutAsync,
} from './deviceRunSessionTimeout';
import { EMULATOR_CAPTURE_REQUESTED_ENV } from './emulatorCapture';
import {
  IosSimulatorRecordingUtils,
  SERVE_SIM_STOP_GRACE_PERIOD_MS,
} from './IosSimulatorRecordingUtils';
import { ServeSimCrashesRecorder } from './serveSimCrashesRecorder';
import { SERVE_SIM_STATE_DIR, readServeSimServersAsync } from './serveSimMetricsRecorder';
import { startLogPhase } from '../../utils/logPhase';
import { runServeSimActionAsync, stageServeSimAppAsync } from './serveSimActions';
import {
  type IosAppIdentity,
  isPreinstalledExpoGoAsync,
  readIosApplicationIdentifierAsync,
} from './iosAppArtifact';
import { createServeEmuPreviewCapture } from './serveEmuPreviewCapture';
import { createServeSimPreviewCapture } from './serveSimPreviewCapture';
import { type PreviewActivityPolling, startPreviewActivityPolling } from './previewActivity';
import { verifyLocalEgressGuardAsync } from './localEgressGuard';
import { type IosSimulatorUuid } from '../../utils/IosSimulatorUtils';
import { IOS_SIMULATOR_UDID_PATTERN } from '../../utils/iosSimulatorUdid';
import { createColdIosSessionAsync } from './coldIosSession';
import { createStartupTasks } from './startupTasks';

const WEB_PREVIEW_HOST = '127.0.0.1';
const ANDROID_DEVICE_SERIAL = /^(?!all$|booted$)[A-Za-z0-9][A-Za-z0-9._:-]*$/;
const SERVE_SIM_PACKAGE_NAME = '@expo/serve-sim';
const SERVE_SIM_MAX_DIMENSION = '1600';
const SERVE_SIM_MJPEG_QUALITY = '0.55';
const SERVE_SIM_VIDEO_BITRATE = '10000000';
const SERVE_SIM_VIDEO_FPS = '60';
const EXPO_DEVICE_HUB_PACKAGE_NAME = 'expo-device-hub';
const EXPO_DEVICE_HUB_MAX_DIMENSION = '960';
const EXPO_DEVICE_HUB_VIDEO_BITRATE = '6000000';
const EXPO_DEVICE_HUB_VIDEO_FPS = '60';
// expo-device-hub downloads the scrcpy server on first start. This copy keeps Android sessions
// working when the GitHub release download fails; expo-device-hub falls back to GitHub when the
// copy is missing.
const SCRCPY_SERVER_MIRROR_BASE_URL = 'https://storage.googleapis.com/turtle-v2/scrcpy';
// expo-device-hub's record of each running Hub, like serve-sim's: `server-<port>.json`.
export const EXPO_DEVICE_HUB_STATE_DIR = path.join(os.tmpdir(), 'expo-device-hub');
// On SIGTERM the Hub finalizes the recording itself, with this deadline before it force-exits,
// so a stop request that failed here still gets one more chance to write the MP4.
const EXPO_DEVICE_HUB_SIGTERM_FINALIZE_DEADLINE_MS = 60_000;
const EXPO_DEVICE_HUB_EXIT_LEEWAY_MS = 10_000;
const RECORDING_STOP_GRACE_PERIOD_MS =
  EXPO_DEVICE_HUB_SIGTERM_FINALIZE_DEADLINE_MS + EXPO_DEVICE_HUB_EXIT_LEEWAY_MS;
const HOST_OUTPUT_TAIL_CHARS = 8_000;
const WEB_PREVIEW_READY_POLL_INTERVAL_MS = 250;
const COLD_PORT_COLLISION_MAX_ATTEMPTS = 3;
const EXIT_OUTPUT_DRAIN_TIMEOUT_MS = 1_000;

class PreviewServerPortInUseError extends SystemError {
  retryable = true;

  constructor(
    message: string,
    readonly port: number
  ) {
    super(message);
    this.name = 'PreviewServerPortInUseError';
  }
}

function isPortInUseOutput(output: string, port: number): boolean {
  const portMessagePattern = new RegExp(
    `\\bport\\s+${port}\\s+(?:is\\s+)?(?:already\\s+)?in\\s+use\\b`,
    'i'
  );
  const bindErrorPortPattern = new RegExp(`(?::|\\bport\\s+)${port}\\b`, 'i');
  return output.split(/\r?\n/).some(line => {
    if (portMessagePattern.test(line)) {
      return true;
    }
    return (
      /\b(?:EADDRINUSE|address already in use)\b/i.test(line) && bindErrorPortPattern.test(line)
    );
  });
}

export function websiteOrigin(env: BuildStepEnv): string {
  return env.EXPO_LOCAL
    ? 'https://expo.test'
    : env.EXPO_STAGING
      ? 'https://staging.expo.dev'
      : 'https://expo.dev';
}

export function simulatorPreviewPageUrl(env: BuildStepEnv, subdomainId: string): string {
  return new URL(`/simulator-preview/${subdomainId}`, websiteOrigin(env)).toString();
}

// Local website hosts are shared by local and staging simulator sessions.
const WEBSITE_DEV_ORIGINS = ['https://expo.test', 'https://*.expo.test'];

// serve-sim and expo-device-hub take the same website origin flags and values.
export function websiteOriginArgs(env: BuildStepEnv): string[] {
  const origins = new Set([websiteOrigin(env)]);
  if (!env.EXPO_LOCAL && env.EXPO_STAGING) {
    origins.add('https://*.expo.dev');
  }
  if (env.EXPO_LOCAL || env.EXPO_STAGING) {
    for (const origin of WEBSITE_DEV_ORIGINS) {
      origins.add(origin);
    }
  }
  return [...origins].flatMap(origin => ['--cors-origin', origin, '--frame-ancestor', origin]);
}

// Both hosts take the same flag; it only applies under --require-token, which both run with.
export function frameAncestorArgs(frameAncestors: readonly string[]): string[] {
  return frameAncestors.flatMap(origin => ['--frame-ancestor', origin]);
}

// Both hosts take the same flag and match the same origin shapes.
export function corsOriginArgs(corsOrigins: readonly string[]): string[] {
  return corsOrigins.flatMap(origin => ['--cors-origin', origin]);
}

export function createServeSimPackageSpec(packageVersion: string | undefined): string {
  return `${SERVE_SIM_PACKAGE_NAME}@${packageVersion ?? 'latest'}`;
}

function createExpoDeviceHubPackageSpec(packageVersion: string | undefined): string {
  return `${EXPO_DEVICE_HUB_PACKAGE_NAME}@${packageVersion ?? 'latest'}`;
}

export function createServeSimArgs({
  port,
  turnArgs = [],
  websiteArgs = [],
  frameAncestorArgs: frameArgs = [],
  corsOriginArgs: corsArgs = [],
  shareUrl,
  disableShare = false,
  packageVersion,
  iosSimulatorUdid,
  installAppPath,
  launchAppIdentifier,
  launchArgs = [],
  openUrl,
  networkCapture = false,
  networkCaptureFields = [],
  networkCaptureProxy,
}: {
  port: number;
  turnArgs?: string[];
  websiteArgs?: string[];
  frameAncestorArgs?: string[];
  corsOriginArgs?: string[];
  shareUrl?: string;
  disableShare?: boolean;
  packageVersion?: string;
  iosSimulatorUdid?: string;
  installAppPath?: string;
  networkCapture?: boolean;
  networkCaptureFields?: string[];
  networkCaptureProxy?: string;
} & ServeSimLaunchOptions): string[] {
  return [
    createServeSimPackageSpec(packageVersion),
    ...(iosSimulatorUdid ? [iosSimulatorUdid] : []),
    ...(iosSimulatorUdid && IOS_SIMULATOR_UDID_PATTERN.test(iosSimulatorUdid)
      ? ['--single-device', iosSimulatorUdid]
      : []),
    '--port',
    String(port),
    '--host',
    WEB_PREVIEW_HOST,
    '--require-token',
    '--transport',
    'webrtc',
    '--webrtc-codec',
    'h264',
    '--max-dimension',
    SERVE_SIM_MAX_DIMENSION,
    '--mjpeg-quality',
    SERVE_SIM_MJPEG_QUALITY,
    '--video-bitrate',
    SERVE_SIM_VIDEO_BITRATE,
    '--video-fps',
    SERVE_SIM_VIDEO_FPS,
    ...turnArgs,
    ...websiteArgs,
    ...frameArgs,
    ...corsArgs,
    ...(shareUrl ? ['--share-url', shareUrl] : []),
    ...(disableShare ? ['--disable-share'] : []),
    ...(launchAppIdentifier ? ['--launch-app-identifier', launchAppIdentifier] : []),
    ...(installAppPath ? ['--install-app-path', installAppPath] : []),
    ...launchArgs.flatMap(argument => ['--launch-arg', argument]),
    ...(openUrl ? ['--open-url', openUrl] : []),
    // `--network-capture` also covers an already booted simulator. Fields are repeated, not
    // comma-joined, so serve-sim's error names the bad value.
    ...(networkCapture
      ? [
          '--network-capture',
          ...networkCaptureFields.flatMap(field => ['--network-capture-field', field]),
        ]
      : []),
    ...(networkCaptureProxy !== undefined ? ['--network-capture-proxy', networkCaptureProxy] : []),
  ];
}

export function createExpoDeviceHubArgs({
  port,
  device,
  turnArgs = [],
  websiteArgs = [],
  frameAncestorArgs: frameArgs = [],
  corsOriginArgs: corsArgs = [],
  packageVersion,
  recordingDirectory,
  aim = false,
  aimVideoSocket,
}: {
  port: number;
  device?: string;
  turnArgs?: string[];
  websiteArgs?: string[];
  frameAncestorArgs?: string[];
  corsOriginArgs?: string[];
  packageVersion?: string;
  recordingDirectory?: string;
  aim?: boolean;
  aimVideoSocket?: string;
}): string[] {
  return [
    createExpoDeviceHubPackageSpec(packageVersion),
    ...(device && ANDROID_DEVICE_SERIAL.test(device) ? ['--single-device', device] : []),
    '--port',
    String(port),
    '--host',
    WEB_PREVIEW_HOST,
    '--require-token',
    '--platform',
    'android',
    '--transport',
    'webrtc',
    '--webrtc-codec',
    'h264',
    ...(aimVideoSocket
      ? ['--aim-video-socket', aimVideoSocket]
      : aim
        ? ['--stream-source', 'scrcpy']
        : []),
    '--webrtc-ice-policy',
    'all',
    '--max-dimension',
    EXPO_DEVICE_HUB_MAX_DIMENSION,
    '--video-bitrate',
    EXPO_DEVICE_HUB_VIDEO_BITRATE,
    '--video-fps',
    EXPO_DEVICE_HUB_VIDEO_FPS,
    '--hide-sidebar',
    '--hide-boot-device',
    ...(recordingDirectory ? ['--android-recording-directory', recordingDirectory] : []),
    ...turnArgs,
    ...websiteArgs,
    ...frameArgs,
    ...corsArgs,
  ];
}

const WebPreviewReadyResponseSchema = z.object({
  status: z.literal('ready'),
  device: z.string(),
});

// Startup output includes bearer URLs (or a token field with --quiet).
function redactPreviewTokens(output: string): string {
  return output
    .replace(/([?&#]token=)[^\s&"'<>]+/g, '$1[redacted]')
    .replace(/("token"\s*:\s*")[^"]*/g, '$1[redacted]');
}

export async function waitForWebPreviewReadyAsync({
  previewServer,
  serverName,
  port,
  timeoutMs,
  startupTimeoutMs,
  signal,
}: {
  previewServer: Pick<DetachedProcessHandle, 'pid' | 'getOutput' | 'waitForOutputDrainAsync'>;
  serverName: string;
  port: number;
  timeoutMs: number;
  startupTimeoutMs?: number;
  signal?: AbortSignal;
}): Promise<string> {
  const readyUrl = `http://${WEB_PREVIEW_HOST}:${port}/readyz`;
  let deadline = Date.now() + (startupTimeoutMs ?? timeoutMs);
  // Preserve the boot budget until the host starts answering.
  let waitingForHost = startupTimeoutMs !== undefined;
  let lastError: unknown;
  while (Date.now() < deadline) {
    signal?.throwIfAborted();
    if (previewServer.pid !== undefined && !isProcessRunning(previewServer.pid)) {
      await previewServer.waitForOutputDrainAsync?.({
        timeoutMs: Math.min(EXIT_OUTPUT_DRAIN_TIMEOUT_MS, Math.max(0, deadline - Date.now())),
        signal,
      });
      signal?.throwIfAborted();
      const output = redactPreviewTokens(previewServer.getOutput());
      const message = `${serverName} exited before becoming ready. Last output:\n${
        output || '<empty>'
      }`;
      if (isPortInUseOutput(output, port)) {
        throw new PreviewServerPortInUseError(message, port);
      }
      throw new SystemError(message);
    }
    try {
      const response = await turtleFetch(readyUrl, 'GET', {
        retries: 0,
        timeout: 2_000,
        shouldThrowOnNotOk: false,
        signal,
      });
      if (!response.ok) {
        throw new SystemError(`${serverName} readiness returned HTTP ${response.status}`);
      }
      const ready = WebPreviewReadyResponseSchema.parse(await response.json());
      signal?.throwIfAborted();
      return ready.device;
    } catch (error) {
      const connectionRefused =
        typeof error === 'object' &&
        error !== null &&
        'code' in error &&
        error.code === 'ECONNREFUSED';
      if (waitingForHost && !connectionRefused) {
        waitingForHost = false;
        deadline = Math.min(deadline, Date.now() + timeoutMs);
      }
      lastError = error;
    }
    signal?.throwIfAborted();
    await sleepAsync(WEB_PREVIEW_READY_POLL_INTERVAL_MS);
  }
  signal?.throwIfAborted();
  throw new SystemError(
    `Timed out waiting for ${serverName} readiness at ${readyUrl}${
      lastError instanceof Error ? `: ${lastError.message}` : ''
    }. Last output:\n${redactPreviewTokens(previewServer.getOutput()) || '<empty>'}`
  );
}

const HubAndroidDevicesSchema = z.object({
  emulators: z.array(z.object({ id: z.string(), booted: z.boolean(), platform: z.string() })),
  errors: z.array(z.unknown()),
});

// Hub's /readyz indicates that the HTTP server is listening, even with no attached devices.
export async function waitForAimHubDeviceAsync(
  port: number,
  token: string,
  serial: string,
  parentSignal?: AbortSignal
): Promise<void> {
  await withDeviceRunSessionTimeoutAsync(
    { name: `Expo Device Hub discovery of ${serial}`, timeoutMs: 60_000, signal: parentSignal },
    async signal => {
      for (;;) {
        signal.throwIfAborted();
        const response = await turtleFetch(
          `http://${WEB_PREVIEW_HOST}:${port}/api/devices`,
          'GET',
          {
            headers: { Authorization: `Bearer ${token}` },
            retries: 0,
            timeout: 10_000,
            signal,
            shouldThrowOnNotOk: false,
          }
        ).catch(() => undefined);
        signal.throwIfAborted();
        if (response?.ok) {
          const devices = HubAndroidDevicesSchema.parse(await response.json());
          if (
            !devices.errors.length &&
            devices.emulators.some(
              device => device.platform === 'android' && device.booted && device.id === serial
            )
          ) {
            return;
          }
        } else if (response && response.status < 500) {
          throw new SystemError(`Expo Device Hub discovery returned HTTP ${response.status}.`);
        }
        await delay(500, undefined, { signal });
      }
    }
  );
}

export async function readExpoDeviceHubPreviewTokenAsync(
  port: number,
  stateDir: string = EXPO_DEVICE_HUB_STATE_DIR
): Promise<string | undefined> {
  try {
    const state = JSON.parse(
      await fs.promises.readFile(path.join(stateDir, `server-${port}.json`), 'utf-8')
    ) as { token?: unknown };
    return typeof state.token === 'string' ? state.token : undefined;
  } catch {
    return undefined;
  }
}

export async function readServeSimPreviewTokenAsync(
  udid: string,
  stateDir: string = SERVE_SIM_STATE_DIR
): Promise<string | undefined> {
  const servers = await readServeSimServersAsync(stateDir);
  return servers.find(server => server.udid === udid)?.token;
}

export type DeviceWebPreview = {
  previewPageUrl: string;
  /** Human-facing link, absent when a private job has no authenticated URL. */
  sharePageUrl?: string;
  apiUrl: string;
  previewToken?: string;
  /** Closes this tunnel only. The session host and recording remain running. */
  closeAsync(): Promise<void>;
};

export type DeviceSessionHost = {
  /** The preview tunnel opened during startup, or a new one after closeAsync. */
  openPreviewAsync(): Promise<DeviceWebPreview>;
  /** Last observed preview input from the serve-sim (iOS) or expo-device-hub (Android) input log. */
  getLastPreviewActivityAt(): Date | undefined;
  /**
   * Terminal and idempotent. Finalization, host-stop and upload failures are logged and reported.
   * Warm preview-tunnel cleanup can reject when retirement cannot be confirmed.
   */
  finishAsync(): Promise<void>;
};

type AndroidSessionRecording = {
  deviceRunSessionId: string;
  directory: string;
  controlToken: string;
  env: BuildStepEnv;
};

export type DeviceSessionHostOptions = {
  runtimePlatform: BuildRuntimePlatform;
  env: BuildStepEnv;
  logger: bunyan;
  timeoutMs: number;
  /** The host opens this preview tunnel while the server starts. */
  preview: { baseDomain: string; authtoken: string };
  separateLogPhase?: boolean;
  startupTimeoutMs?: number;
  signal?: AbortSignal;
  packageVersion?: string;
  disableShare?: boolean;
  privatePreviewUrl?: string;
  /** Origins allowed to embed the preview host, in addition to the website origins. */
  frameAncestors?: string[];
  /** Origins whose pages may call the preview host's API, in addition to the website origins. */
  corsOrigins?: string[];
  iosSimulatorUdid?: string;
  /** Selected preview target; does not enable Simulator boot or setup. */
  previewDeviceId?: string;
  installAppPath?: string;
  bootEnv?: Record<string, string>;
  application?: Promise<ServeSimApplicationOptions | void>;
  onStartupError?: (error: unknown) => void;
  networkCapture?: boolean;
  networkCaptureFields?: string[];
  /**
   * This session type runs an expo-device-hub that can use the experimental emulator capture.
   * Only web preview sets it; the host rejects a capture request from any other session type.
   */
  emulatorCapture?: boolean;
  /**
   * The session owner's screenshot copy queue, shared with its other screenshot producers. The
   * owner closes it. Without it, the host makes and closes its own queue.
   */
  thumbnails?: ScreenshotThumbnails;
  /**
   * The job cancellation. It cancels the copies of the host's own queue at once. It is separate
   * from `signal`, which a session can abort at a normal stop.
   */
  jobSignal?: AbortSignal;
} & ServeSimLaunchOptions;

export type DeviceSessionServerLaunch = {
  command: string;
  args: string[];
  env: BuildStepEnv;
  logger: bunyan;
  signal?: AbortSignal;
  /** Redacted from server output. The host adds the preview token after launch. */
  secrets: string[];
  stopGracePeriodMs: number;
};

/**
 * The server process behind a session host. A cold server is launched for this session; a warm
 * server was prepared before the job and is adopted. The host runs the same readiness, app
 * actions and finalization for both.
 */
export type DeviceSessionServer = {
  port: number;
  /** The exact serve-sim version prepared by the warm launcher. */
  serveSimVersion?: string;
  turnArgs: Promise<string[]>;
  /** Cold iOS setup runs after control readiness, alongside app installation and before launch. */
  setupSimulatorAsync?(options: { signal: AbortSignal; logger: bunyan }): Promise<void>;
  /** An app the server's launcher installed and never launched. */
  preinstalledApp?: IosAppIdentity;
  /** Another session can start on this machine, so an unconfirmed tunnel close fails cleanup. */
  requiresPreviewRetirement: boolean;
  startAsync(launch: DeviceSessionServerLaunch): Promise<DetachedProcessHandle>;
  /** Stops the server after startAsync failed. Finalization stops the returned handle. */
  stopAsync(): Promise<void>;
};

/** Fetches TURN before allocating a port so the bind window stays tight. */
async function createAndroidDeviceSessionServerAsync(
  ctx: CustomBuildContext,
  { logger }: { logger: bunyan }
): Promise<DeviceSessionServer> {
  const turnArgs = await fetchWebPreviewTurnArgsAsync(ctx, { logger });
  const port = await findAvailablePortAsync();
  return {
    port,
    turnArgs: Promise.resolve(turnArgs),
    requiresPreviewRetirement: false,
    async startAsync({ command, args, env, logger, secrets, stopGracePeriodMs }) {
      return spawnDetached({ command, args, env, logger, secrets, stopGracePeriodMs });
    },
    // A cold launch either returns its handle or starts no process.
    async stopAsync() {},
  };
}

/** Without a server, the host launches a cold one. */
export async function startDeviceSessionHostAsync(
  ctx: CustomBuildContext,
  options: DeviceSessionHostOptions,
  server?: DeviceSessionServer
): Promise<DeviceSessionHost> {
  const maxAttempts = server ? 1 : COLD_PORT_COLLISION_MAX_ATTEMPTS;
  const serverName =
    getDeviceSessionPlatform(options.runtimePlatform, options.env) === 'android'
      ? 'expo-device-hub'
      : 'serve-sim';

  const startWithRetryAsync = async (
    effectiveOptions: DeviceSessionHostOptions,
    onFinished: (successful: boolean) => void
  ): Promise<DeviceSessionHost> => {
    let crashRecorderPreserved = false;
    let startupErrorNotified = false;
    const notifyStartupError = (error: unknown): void => {
      if (!startupErrorNotified) {
        startupErrorNotified = true;
        effectiveOptions.onStartupError?.(error);
      }
    };
    const attemptOptions: DeviceSessionHostOptions = {
      ...effectiveOptions,
      onStartupError: notifyStartupError,
    };

    for (let attempt = 1; ; attempt++) {
      const canRetryPortCollision = !server && attempt < maxAttempts;
      try {
        const host = await startDeviceSessionHostInternalAsync(
          ctx,
          attemptOptions,
          onFinished,
          options.logger,
          server,
          canRetryPortCollision,
          () => {
            crashRecorderPreserved = false;
          }
        );
        crashRecorderPreserved = false;
        return host;
      } catch (error) {
        if (
          canRetryPortCollision &&
          error instanceof PreviewServerPortInUseError &&
          error.retryable &&
          !options.signal?.aborted
        ) {
          crashRecorderPreserved = true;
          effectiveOptions.logger.warn(
            `Port ${error.port} was already in use when starting ${serverName} (attempt ${attempt} of ${maxAttempts}); retrying on a new port.`
          );
          continue;
        }
        if (crashRecorderPreserved) {
          crashRecorderPreserved = false;
          await ServeSimCrashesRecorder.stopAsync();
          notifyStartupError(error);
        }
        throw error;
      }
    }
  };

  if (!options.separateLogPhase) {
    return await startWithRetryAsync(options, () => {});
  }
  const phase = startLogPhase(options.logger, 'Simulator preview');
  let ready = false;
  try {
    const host = await startWithRetryAsync({ ...options, logger: phase.logger }, successful =>
      phase.end(ready && successful ? BuildPhaseResult.SUCCESS : BuildPhaseResult.FAIL)
    );
    ready = true;
    return host;
  } catch (error) {
    phase.end(BuildPhaseResult.FAIL);
    throw error;
  }
}

async function startDeviceSessionHostInternalAsync(
  ctx: CustomBuildContext,
  {
    runtimePlatform,
    env,
    logger,
    timeoutMs,
    startupTimeoutMs,
    signal,
    packageVersion,
    iosSimulatorUdid,
    previewDeviceId,
    installAppPath,
    application,
    onStartupError,
    disableShare = false,
    privatePreviewUrl,
    frameAncestors = [],
    corsOrigins = [],
    launchAppIdentifier,
    launchArgs,
    openUrl,
    networkCapture = false,
    networkCaptureFields = [],
    bootEnv = {},
    preview,
    emulatorCapture = false,
    thumbnails,
    jobSignal,
  }: DeviceSessionHostOptions,
  onFinished: (successful: boolean) => void,
  artifactLogger: bunyan,
  providedServer?: DeviceSessionServer,
  canRetryPortCollision = false,
  onCrashRecorderStopped?: () => void
): Promise<DeviceSessionHost> {
  signal?.throwIfAborted();
  const isAndroid = getDeviceSessionPlatform(runtimePlatform, env) === 'android';
  const requestedEmulatorCapture = env[EMULATOR_CAPTURE_REQUESTED_ENV];
  if (isAndroid && requestedEmulatorCapture && !emulatorCapture) {
    // Other session types run the latest expo-device-hub, which ignores the capture, so the
    // session would start without the capture that it asked for.
    throw new UserError(
      'EAS_EMULATOR_CAPTURE_UNSUPPORTED_SESSION',
      `The experimental emulator capture (expo-emulator-capture@${requestedEmulatorCapture}) works only in web preview sessions for now. Remove experimental_emulator_capture_version from eas/start_android_emulator, or start a web preview session.`
    );
  }
  if (Object.keys(bootEnv).length > 0 && (isAndroid || !iosSimulatorUdid)) {
    throw new UserError(
      'EAS_IOS_SIMULATOR_BOOT_INVALID_INPUT',
      'Simulator boot options require an explicit iOS Simulator.'
    );
  }
  // Unreachable from the step functions, which reject a non-Darwin launch while parsing.
  // Kept because this function is exported and expo-device-hub cannot launch.
  if (isAndroid && networkCapture) {
    throw new UserError(
      'EAS_NETWORK_CAPTURE_INVALID_INPUT',
      `Cannot record network traffic: capture runs through serve-sim on an iOS simulator, and this session runs expo-device-hub on ${runtimePlatform}.`
    );
  }
  if (isAndroid && launchAppIdentifier) {
    throw new UserError(
      'EAS_LAUNCH_APPLICATION_INVALID_INPUT',
      `Cannot launch ${launchAppIdentifier}: an application launch runs through serve-sim on an iOS simulator, and this session runs expo-device-hub on ${runtimePlatform}.`
    );
  }
  if (application && (isAndroid || !iosSimulatorUdid)) {
    throw new SystemError('Deferred startup requires an explicit iOS Simulator.');
  }
  if (isAndroid) {
    await ensureFfmpegInstalledOnceAsync({ runtimePlatform, env, logger });
  }
  const deviceIdPattern = isAndroid ? ANDROID_DEVICE_SERIAL : IOS_SIMULATOR_UDID_PATTERN;
  const validPreviewDevice =
    previewDeviceId && deviceIdPattern.test(previewDeviceId) ? previewDeviceId : undefined;
  const aimSerial = env[AIM_SERIAL_ENV];
  const previewDevice = isAndroid
    ? (aimSerial ?? validPreviewDevice)
    : (iosSimulatorUdid ?? validPreviewDevice);
  const recording: AndroidSessionRecording | null = isAndroid
    ? {
        deviceRunSessionId: getDeviceRunSessionIdOrThrow(env),
        directory: await fs.promises.mkdtemp(path.join(os.tmpdir(), 'android-session-recordings-')),
        controlToken: randomBytes(32).toString('hex'),
        env,
      }
    : null;
  startupTimeoutMs ??= iosSimulatorUdid ? 30 * 60_000 : undefined;
  const startup = createStartupTasks(logger, signal);
  const serveSimTmpdir = env.TMPDIR ?? os.tmpdir();
  const serveSimStateDir = env.SERVE_SIM_STATE_DIR ?? SERVE_SIM_STATE_DIR;
  const subdomainId = randomBytes(16).toString('hex');
  const previewPageUrl = simulatorPreviewPageUrl(env, subdomainId);
  const sharePageUrl = disableShare ? privatePreviewUrl : previewPageUrl;
  const server =
    providedServer ??
    (isAndroid
      ? await createAndroidDeviceSessionServerAsync(ctx, { logger })
      : await createColdIosSessionAsync(ctx, { env, logger, iosSimulatorUdid }));
  const port = server.port;
  const isAim = Boolean(aimSerial && runtimePlatform === BuildRuntimePlatform.DARWIN);
  packageVersion = isAim
    ? (packageVersion ?? AIM_HUB_VERSION)
    : (server.serveSimVersion ?? packageVersion);
  // Only the pinned Hub is known to accept the native socket. Explicit older versions use scrcpy.
  const aimVideoSocket =
    isAim && packageVersion === AIM_HUB_VERSION ? env[AIM_VIDEO_SOCKET_ENV] : undefined;
  const serverName = isAndroid ? 'expo-device-hub' : 'serve-sim';
  const packageSpec = isAndroid
    ? createExpoDeviceHubPackageSpec(packageVersion)
    : createServeSimPackageSpec(packageVersion);
  const turnArgsResult = asyncResult(server.turnArgs);
  const screenshots = await startDeviceRunSessionScreenshotsAsync(ctx, {
    deviceRunSessionId: getDeviceRunSessionIdOrThrow(env),
    logger: artifactLogger,
    ...(thumbnails
      ? { thumbnails }
      : { thumbnailEncoder: { runtimePlatform, env }, ...(jobSignal ? { jobSignal } : {}) }),
  });
  let stagedAppDirectory: string | undefined;
  let simulatorSetup: ReturnType<typeof asyncResult<void>> | undefined;
  const readinessController = new AbortController();
  const readinessSignal = AbortSignal.any([startup.signal, readinessController.signal]);
  let previewToken: string | undefined;
  let previewTask: Promise<DeviceWebPreview> | null = null;
  const previewRetirementErrors: unknown[] = [];
  // Stops new attempts to open the preview tunnel when the host finishes. An attempt in progress
  // continues, so preview retirement still waits for it and closes its listener.
  const previewRetryController = new AbortController();
  let finishTask: Promise<void> | null = null;
  let hostReady = false;
  let iosPreviewCapture: ReturnType<typeof createServeSimPreviewCapture> | undefined;
  let androidPreviewCapture: ReturnType<typeof createServeEmuPreviewCapture> | undefined;
  let sessionPreview: ReturnType<typeof startDeviceRunSessionPreview> | null = null;
  const previewSetupController = new AbortController();
  let previewSetupTask: Promise<void> | undefined;
  let previewFailed = false;
  let previewRetirementIncomplete = false;
  let previewActivity: PreviewActivityPolling | null = null;

  function openPreviewAsync(): Promise<DeviceWebPreview> {
    if (finishTask) {
      return Promise.reject(
        new SystemError('Cannot open a preview after session host finalization.')
      );
    }
    if (previewTask) {
      return previewTask;
    }
    const opening = (async (): Promise<DeviceWebPreview> => {
      const tunnel = await startNgrokTunnelAsync({
        port,
        subdomainPrefix: 'web-preview',
        subdomainId,
        baseDomain: preview.baseDomain,
        authtoken: preview.authtoken,
        healthCheck: { path: isAndroid ? '/readyz' : '/healthz' },
        logger,
        retrySignal: previewRetryController.signal,
      });
      if (finishTask) {
        await withDeviceRunSessionTimeoutAsync(
          { name: 'Late preview tunnel close', timeoutMs: 5_000 },
          async () => await tunnel.stopAsync()
        ).catch(err => {
          previewRetirementIncomplete = true;
          if (server.requiresPreviewRetirement) {
            previewRetirementErrors.push(err);
          }
          logger.warn({ err }, 'Could not close a late preview tunnel.');
        });
        throw new SystemError('Session host finalized while the preview was opening.');
      }
      let closeTask: Promise<void> | null = null;
      previewFailed = false;
      return {
        previewPageUrl,
        sharePageUrl,
        apiUrl: tunnel.url,
        get previewToken() {
          return previewToken;
        },
        closeAsync() {
          return (closeTask ??= (async () => {
            try {
              await tunnel.stopAsync();
            } catch (error) {
              if (server.requiresPreviewRetirement) {
                previewRetirementErrors.push(error);
              }
              throw error;
            } finally {
              if (previewTask === opening) {
                previewTask = null;
              }
            }
          })());
        },
      };
    })();
    previewTask = opening;
    // A failed tunnel may be retried without restarting capture.
    void opening.catch(err => {
      previewFailed = true;
      if (err instanceof DeviceRunSessionTimeoutError) {
        previewRetirementIncomplete = true;
      }
      if (previewTask === opening) {
        previewTask = null;
      }
    });
    return opening;
  }
  const earlyPreview = asyncResult(
    withDeviceRunSessionTimeoutAsync(
      { name: 'Preview tunnel opening', timeoutMs, signal: startup.signal },
      async () => await openPreviewAsync()
    ).catch(error => {
      if (!finishTask) {
        startup.abort(error);
      }
      throw error;
    })
  );
  function retirePreviewAsync(): Promise<boolean> {
    return withDeviceRunSessionTimeoutAsync(
      { name: 'Preview tunnel retirement', timeoutMs: 5_000 },
      async () => {
        const preview = await previewTask?.catch(err => {
          if (err instanceof DeviceRunSessionTimeoutError) {
            previewRetirementIncomplete = true;
          }
          return null;
        });
        await preview?.closeAsync();
      }
    ).then(
      () => true,
      err => {
        if (server.requiresPreviewRetirement && !previewRetirementErrors.includes(err)) {
          previewRetirementErrors.push(err);
        }
        logger.warn(
          { err },
          `Could not close the ${serverName} preview tunnel within its deadline.`
        );
        return false;
      }
    );
  }
  const secrets: string[] = [];
  let previewServer: DetachedProcessHandle;
  try {
    const turnArgs = (await turnArgsResult).enforceValue();
    const localEgress = !isAndroid ? await readLocalEgressHandoffAsync() : null;
    const previewExec = resolvePackageExec(
      resolveConfiguredPackageManager(env, PackageManager.NPM),
      isAndroid
        ? createExpoDeviceHubArgs({
            port,
            device: previewDevice,
            aim: isAim,
            aimVideoSocket,
            turnArgs,
            packageVersion,
            recordingDirectory: recording?.directory,
            websiteArgs: websiteOriginArgs(env),
            frameAncestorArgs: frameAncestorArgs(frameAncestors),
            corsOriginArgs: corsOriginArgs(corsOrigins),
          })
        : createServeSimArgs({
            port,
            turnArgs,
            packageVersion,
            iosSimulatorUdid: previewDevice,
            websiteArgs: websiteOriginArgs(env),
            frameAncestorArgs: frameAncestorArgs(frameAncestors),
            corsOriginArgs: corsOriginArgs(corsOrigins),
            // serve-sim adds its bearer token to --share-url; private links are for worker logs only.
            shareUrl: disableShare ? undefined : previewPageUrl,
            disableShare,
            installAppPath: iosSimulatorUdid ? undefined : installAppPath,
            launchAppIdentifier: iosSimulatorUdid ? undefined : launchAppIdentifier,
            launchArgs: iosSimulatorUdid ? [] : launchArgs,
            openUrl: iosSimulatorUdid ? undefined : openUrl,
            networkCapture,
            networkCaptureFields,
            networkCaptureProxy: localEgress
              ? `http://${LOCAL_EGRESS_PROXY_HOST}:${localEgress.port}`
              : undefined,
          })
    );
    logger.info(
      `Launching ${packageSpec} on ${WEB_PREVIEW_HOST}:${port} via ${previewExec.command}.`
    );
    // Redact these credentials before forwarding process output to build logs.
    secrets.push(
      ...turnArgs.filter((_, index) => turnArgs[index - 1] === '--turn-credential'),
      ...(recording ? [recording.controlToken] : [])
    );
    startup.signal.throwIfAborted();
    const launchOptions = {
      command: previewExec.command,
      args: previewExec.args,
      env: {
        ...env,
        ...bootEnv,
        // The emulator start turns the experimental emulator capture on in the job env. Otherwise
        // keep it off, so a Hub build with the capture on by default does not try to attach the
        // agent with a debugger.
        ...(isAndroid && env.EXPO_DEVICE_HUB_EXPERIMENTAL_EMULATOR_CAPTURE === undefined
          ? { EXPO_DEVICE_HUB_EXPERIMENTAL_EMULATOR_CAPTURE: '0' }
          : {}),
        ...(isAndroid ? {} : { TMPDIR: serveSimTmpdir, SERVE_SIM_STATE_DIR: serveSimStateDir }),
        EXPO_DEVICE_HUB_SCREENSHOT_DIRECTORY: screenshots.directory,
        ...(recording ? { EXPO_DEVICE_HUB_RECORDING_CONTROL_TOKEN: recording.controlToken } : {}),
        // The Hub must write its token in the directory read by this host.
        ...(isAndroid ? { EXPO_DEVICE_HUB_STATE_DIR } : {}),
        ...(isAndroid
          ? {
              SERVE_EMU_SCRCPY_BASE_URL:
                env.SERVE_EMU_SCRCPY_BASE_URL || SCRCPY_SERVER_MIRROR_BASE_URL,
            }
          : {}),
      },
      logger,
    };
    previewServer = await server.startAsync({
      ...launchOptions,
      signal: startup.signal,
      secrets,
      // Only an Android host records through expo-device-hub; serve-sim records on iOS.
      stopGracePeriodMs: recording
        ? RECORDING_STOP_GRACE_PERIOD_MS
        : SERVE_SIM_STOP_GRACE_PERIOD_MS,
    });
  } catch (error) {
    startup.abort(error);
    // Mark the opening tunnel as retired; its late-open path closes it.
    finishTask = Promise.resolve();
    previewRetryController.abort();
    await Promise.allSettled([simulatorSetup, retirePreviewAsync()]);
    let hostStopped = true;
    try {
      await server.stopAsync();
    } catch (stopError) {
      hostStopped = false;
      logger.warn({ err: stopError }, 'Could not stop the session server after startup failed.');
    }
    // A warm server may already be writing here even if its adoption command failed.
    await screenshots.finishAsync(hostStopped);
    if (previewRetirementErrors.length) {
      throw new AggregateError(
        [error, ...previewRetirementErrors],
        'The warm Simulator preview tunnel could not be closed. Another session cannot start safely.'
      );
    }
    throw error;
  }

  let retryingAttemptCleanup = false;
  let retryCleanupResult = { hostStopped: false, previewRetired: false };
  const stopCrashRecorderAsync = async (): Promise<void> => {
    await ServeSimCrashesRecorder.stopAsync();
    onCrashRecorderStopped?.();
  };
  const host: DeviceSessionHost = {
    openPreviewAsync,
    getLastPreviewActivityAt() {
      return previewActivity?.getLastActivityObservedAt();
    },
    finishAsync() {
      readinessController.abort(new Error('Simulator preview ended.'));
      return (finishTask ??= (async () => {
        previewRetryController.abort();
        const previewRetirement = retirePreviewAsync();
        if (server.requiresPreviewRetirement) {
          // Confirm the tunnel is closed before stop, so the next session cannot reach this one.
          await previewRetirement;
        }
        retryCleanupResult = await finishDeviceSessionHostAsync(ctx, {
          previewRetirement,
          stopSessionPreviewAsync: async () => {
            previewSetupController.abort();
            await previewSetupTask;
            await sessionPreview?.stopAsync();
            await previewActivity?.stopAsync();
          },
          previewServer,
          screenshots,
          serverName,
          port,
          // A host that never answered /readyz has nothing to finalize or upload.
          recording: hostReady ? recording : null,
          // ServeSimCrashesRecorder is session-wide; keep it running across cold port retries.
          stopCrashRecorderAsync: retryingAttemptCleanup ? undefined : stopCrashRecorderAsync,
          logger,
          artifactLogger,
          onStopped: successful => {
            if (!retryingAttemptCleanup) {
              onFinished(successful && !previewFailed);
            }
          },
        });
        if (previewRetirementErrors.length) {
          throw new AggregateError(
            previewRetirementErrors,
            'The warm Simulator preview tunnel could not be closed. Another session cannot start safely.'
          );
        }
      })()
        .finally(async () => {
          await simulatorSetup;
          if (stagedAppDirectory) {
            await fs.promises.rm(stagedAppDirectory, { recursive: true, force: true });
          }
        })
        .catch(err => {
          artifactLogger.warn({ err }, 'Could not finish the simulator preview.');
          if (!retryingAttemptCleanup) {
            onFinished(false);
          }
          if (previewRetirementErrors.length) {
            throw new AggregateError(
              [err, ...previewRetirementErrors],
              'The warm Simulator preview tunnel could not be closed. Another session cannot start safely.'
            );
          }
        }));
    },
  };
  try {
    const readiness = asyncResult(
      waitForWebPreviewReadyAsync({
        previewServer,
        serverName,
        port,
        timeoutMs,
        startupTimeoutMs,
        signal: readinessSignal,
      }).catch(error => {
        startup.abort(error);
        throw error;
      })
    );
    if (iosSimulatorUdid) {
      const token = await waitForServeSimControlAsync({
        device: iosSimulatorUdid,
        port,
        previewServer,
        stateDir: serveSimStateDir,
        timeoutMs: startupTimeoutMs ?? timeoutMs,
        signal: readinessSignal,
      });
      previewToken = token;
      secrets.push(token);
      if (Object.keys(bootEnv).length > 0) {
        await startup.untilAborted(
          verifyLocalEgressGuardAsync({ udid: iosSimulatorUdid as IosSimulatorUuid, env, logger })
        );
      }
      signal?.throwIfAborted();
      // APSD cleanup runs alongside app startup and readiness; teardown joins the task.
      const setupSimulatorAsync = server.setupSimulatorAsync;
      if (setupSimulatorAsync) {
        simulatorSetup = asyncResult(
          startup.untilAborted(
            startup.run('Simulator setup', taskLogger =>
              setupSimulatorAsync({ signal: startup.signal, logger: taskLogger })
            )
          )
        );
      }
      const app = (application ? await startup.untilAborted(application) : undefined) ?? {
        installAppPath,
        launchAppIdentifier,
        launchArgs,
        openUrl,
      };
      signal?.throwIfAborted();
      const action = (name: string, params: Record<string, unknown>) =>
        runServeSimActionAsync({
          port,
          token,
          action: name,
          params,
          timeoutMs: startupTimeoutMs ?? timeoutMs,
          signal: startup.signal,
        });
      // The bundle that has not run yet: just installed, or preinstalled and never launched.
      let notYetLaunched =
        !app.installAppPath && app.launchAppIdentifier === server.preinstalledApp?.bundleIdentifier
          ? server.preinstalledApp?.bundleIdentifier
          : undefined;
      if (
        app.installAppPath &&
        server.preinstalledApp &&
        (await isPreinstalledExpoGoAsync({
          appPath: app.installAppPath,
          preinstalled: server.preinstalledApp,
          env,
        }))
      ) {
        logger.info('This Expo Go version is already installed on the Simulator.');
        notYetLaunched = server.preinstalledApp.bundleIdentifier;
      } else if (app.installAppPath) {
        const staged = await stageServeSimAppAsync(app.installAppPath, serveSimTmpdir);
        stagedAppDirectory = staged.directory;
        signal?.throwIfAborted();
        await action('app.install', { udid: iosSimulatorUdid, path: staged.path });
        notYetLaunched = await readIosApplicationIdentifierAsync({
          artifactPath: app.installAppPath,
          env,
        }).catch(() => undefined);
      }
      startup.signal.throwIfAborted();
      if (app.launchAppIdentifier) {
        signal?.throwIfAborted();
        await action('app.launch', {
          udid: iosSimulatorUdid,
          bundleId: app.launchAppIdentifier,
          launchArgs: app.launchArgs ?? [],
          openUrl: app.openUrl,
          // An app that has not run yet needs no terminate check; any other app keeps it.
          ...(notYetLaunched === app.launchAppIdentifier ? { restart: false } : {}),
        });
      }
    }
    logger.info(`Waiting for ${serverName} to become ready.`);
    const device = (await readiness).enforceValue();
    if (!isAndroid && previewDevice && device.toLowerCase() !== previewDevice.toLowerCase()) {
      throw new SystemError(
        `serve-sim became ready on ${device}, but this session requested ${previewDevice}.`
      );
    }
    hostReady = true;
    // Both servers record their session token in a state file once they are ready.
    if (isAndroid) {
      previewToken = await readExpoDeviceHubPreviewTokenAsync(port, EXPO_DEVICE_HUB_STATE_DIR);
    } else {
      previewToken ??= await readServeSimPreviewTokenAsync(device, serveSimStateDir);
    }
    if (!previewToken) {
      throw new SystemError(
        `${serverName} became ready but wrote no session token for device ${device}. The ` +
          'preview is on a public tunnel and would be reachable without one, so the session ' +
          'cannot continue. This usually means the state file was not written as expected; ' +
          'retry the session, and report it if it repeats.'
      );
    }
    secrets.push(previewToken);
    if (aimSerial) {
      await waitForAimHubDeviceAsync(port, previewToken, aimSerial, startup.signal);
    }
    if (!isAndroid) {
      IosSimulatorRecordingUtils.useServeSimPackage(packageSpec);
    }
    if (!finishTask) {
      previewActivity = startPreviewActivityPolling({
        server: isAndroid ? 'expo-device-hub' : 'serve-sim',
        port,
        token: previewToken,
        logger,
      });
    }
    // Install the macOS encoder off the readiness path for both Android and iOS guests.
    previewSetupTask = (async () => {
      if (isAndroid) {
        const capture = createServeEmuPreviewCapture({
          port,
          token: previewToken!,
        });
        // adb screencap worked before serve-emu's capture, so any probe failure keeps using it.
        const supported = await capture
          .isSupportedAsync(previewSetupController.signal)
          .catch(err => {
            previewSetupController.signal.throwIfAborted();
            logger.warn(
              { err },
              'Could not check expo-device-hub for automated screenshots; capturing session previews with adb.'
            );
            return null;
          });
        if (supported) {
          androidPreviewCapture = capture;
        } else if (supported === false) {
          logger.info(
            'This expo-device-hub version does not support automated screenshots; capturing ' +
              'session previews with adb, without the display rotation.'
          );
        }
      } else {
        iosPreviewCapture = createServeSimPreviewCapture({
          port,
          token: previewToken!,
          device,
          maxWidth: PREVIEW_MAX_DIMENSION,
        });
        if (!(await iosPreviewCapture.isSupportedAsync(previewSetupController.signal))) {
          logger.warn(
            'This serve-sim version does not support automated screenshots; skipping session previews.'
          );
          return;
        }
      }
      if (runtimePlatform === BuildRuntimePlatform.DARWIN) {
        await ensureMacosPreviewEncoderInstalledAsync({
          env,
          logger,
          signal: previewSetupController.signal,
        });
      }
      if (!finishTask) {
        sessionPreview = startDeviceRunSessionPreview({
          ctx,
          deviceRunSessionId: getDeviceRunSessionIdOrThrow(env),
          logger,
          captureAsync: signal =>
            captureDeviceRunSessionPreviewAsync({
              captureIosScreenshotAsync: iosPreviewCapture?.captureAsync,
              captureAndroidScreenshotAsync: androidPreviewCapture?.captureAsync,
              runtimePlatform,
              device: previewDevice ?? device,
              env,
              signal,
              logger,
            }),
        });
      }
    })().catch(err => {
      if (!previewSetupController.signal.aborted) {
        logger.warn({ err }, 'Could not start refreshing the session preview.');
      }
    });
    (await earlyPreview).enforceValue();
    signal?.throwIfAborted();
    return host;
  } catch (error) {
    const retryingPortCollision =
      canRetryPortCollision &&
      !hostReady &&
      error instanceof PreviewServerPortInUseError &&
      !signal?.aborted;
    if (retryingPortCollision) {
      retryingAttemptCleanup = true;
    } else {
      onStartupError?.(error);
    }
    try {
      await host.finishAsync();
    } catch (cleanupError) {
      const aggregateError = new AggregateError(
        [error, cleanupError],
        'Device session startup failed, and cleanup also failed.'
      );
      if (retryingPortCollision) {
        await stopCrashRecorderAsync();
        onFinished(false);
        onStartupError?.(aggregateError);
      }
      throw aggregateError;
    }
    const retryCleanupConfirmed =
      retryCleanupResult.hostStopped &&
      retryCleanupResult.previewRetired &&
      !previewRetirementIncomplete;
    if (retryingPortCollision && retryCleanupConfirmed && recording) {
      await fs.promises.rm(recording.directory, { recursive: true, force: true }).catch(() => {});
    }
    if (retryingPortCollision) {
      if (signal?.aborted) {
        await stopCrashRecorderAsync();
        onFinished(false);
        onStartupError?.(signal.reason);
        signal.throwIfAborted();
      }
      if (!retryCleanupConfirmed) {
        // Require confirmed process shutdown and native ngrok settlement before retrying.
        error.retryable = false;
        await stopCrashRecorderAsync();
        onFinished(false);
        onStartupError?.(error);
      }
    }
    throw error;
  }
}

async function waitForServeSimControlAsync({
  device,
  port,
  stateDir,
  previewServer,
  timeoutMs,
  signal,
}: {
  device: string;
  port: number;
  stateDir: string;
  previewServer: DetachedProcessHandle;
  timeoutMs: number;
  signal?: AbortSignal;
}): Promise<string> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    signal?.throwIfAborted();
    if (
      previewServer.getExitError() !== undefined ||
      (previewServer.pid !== undefined && !isProcessRunning(previewServer.pid))
    ) {
      await previewServer.waitForOutputDrainAsync?.({
        timeoutMs: Math.min(EXIT_OUTPUT_DRAIN_TIMEOUT_MS, Math.max(0, deadline - Date.now())),
        signal,
      });
      signal?.throwIfAborted();
      const output = redactPreviewTokens(previewServer.getOutput());
      const message = `serve-sim exited before its control API became ready. ${output}`;
      if (isPortInUseOutput(output, port)) {
        throw new PreviewServerPortInUseError(message, port);
      }
      throw new SystemError(message);
    }
    const servers = await readServeSimServersAsync(stateDir);
    const server = servers.find(
      server =>
        server.udid.toLowerCase() === device.toLowerCase() &&
        server.url === `http://${WEB_PREVIEW_HOST}:${port}`
    );
    if (server?.token) {
      return server.token;
    }
    await sleepAsync(WEB_PREVIEW_READY_POLL_INTERVAL_MS);
  }
  signal?.throwIfAborted();
  throw new SystemError('Timed out waiting for serve-sim control readiness.');
}

async function finishDeviceSessionHostAsync(
  ctx: CustomBuildContext,
  {
    previewRetirement,
    stopSessionPreviewAsync,
    previewServer,
    screenshots,
    serverName,
    port,
    recording,
    stopCrashRecorderAsync,
    logger,
    artifactLogger,
    onStopped,
  }: {
    previewRetirement: Promise<boolean>;
    stopSessionPreviewAsync: () => Promise<void>;
    previewServer: DetachedProcessHandle;
    screenshots: { finishAsync(hostStopped: boolean): Promise<void> };
    serverName: string;
    port: number;
    recording: AndroidSessionRecording | null;
    stopCrashRecorderAsync?: () => Promise<void>;
    logger: bunyan;
    artifactLogger: bunyan;
    onStopped: (successful: boolean) => void;
  }
): Promise<{ hostStopped: boolean; previewRetired: boolean }> {
  // Stop capturing before the host stops, so the last thumbnail shows the session, not shutdown.
  await stopSessionPreviewAsync();
  const hostExited = previewServer.getExitError() !== undefined;
  let finalization: AndroidRecordingFinalization | null = null;
  if (recording) {
    // stopAsync signals the whole process group, including capture's encoder.
    // Finalize the MP4 first; the token protects this route on the preview server.
    finalization = await finalizeAndroidRecordingAsync({
      port,
      controlToken: recording.controlToken,
      logger,
    });
  }
  if (stopCrashRecorderAsync) {
    // Crash reports are read from serve-sim, so collection finishes before it stops.
    await stopCrashRecorderAsync();
  }
  let hostStopped = false;
  try {
    await previewServer.stopAsync();
    if (previewServer.pid !== undefined && isProcessRunning(previewServer.pid)) {
      throw new Error('Session host is still running after shutdown.');
    }
    hostStopped = true;
  } catch (err) {
    logger.warn({ err }, `Could not stop the ${serverName} session host.`);
  }
  const previewRetired = await previewRetirement;
  onStopped(hostStopped && !hostExited && previewRetired);
  await screenshots.finishAsync(hostStopped);
  // A Hub that never recorded has logged its reason and left nothing to upload.
  const captured = finalization !== 'not-recording';
  let uploaded = false;
  if (recording && captured && hostStopped) {
    uploaded = await uploadFinishedAndroidRecordingAsync(ctx, {
      recording,
      logger: artifactLogger,
    });
  }
  if (recording && captured && (finalization === 'failed' || !uploaded)) {
    // The Hub reports capture failures on stderr; the stop route answers with only a summary.
    artifactLogger.warn(
      {
        hostOutput:
          redactPreviewTokens(previewServer.getOutput()).slice(-HOST_OUTPUT_TAIL_CHARS) ||
          '<empty>',
      },
      'Session host output around the recording failure.'
    );
  }
  return { hostStopped, previewRetired };
}

type AndroidRecordingFinalization = 'finalized' | 'not-recording' | 'failed';

async function finalizeAndroidRecordingAsync({
  port,
  controlToken,
  logger,
}: {
  port: number;
  controlToken: string;
  logger: bunyan;
}): Promise<AndroidRecordingFinalization> {
  try {
    const response = await withDeviceRunSessionTimeoutAsync(
      { name: 'Android recording finalization', timeoutMs: 60_000 },
      async signal =>
        await turtleFetch(
          `http://${WEB_PREVIEW_HOST}:${port}/_eas/android-recording/stop`,
          'POST',
          {
            headers: { Authorization: `Bearer ${controlToken}` },
            retries: 0,
            shouldThrowOnNotOk: false,
            signal,
          }
        )
    );
    if (response.status === 409) {
      // The Hub answers 409 with the reason nothing was recorded, such as the emulator count.
      logger.warn(`Android recording was not captured: ${await response.text()}`);
      return 'not-recording';
    }
    if (!response.ok) {
      throw new SystemError(
        `Android recording finalization returned HTTP ${response.status}: ${await response.text()}`
      );
    }
    return 'finalized';
  } catch (err) {
    const error = err instanceof Error ? err : new Error(String(err));
    Sentry.capture('Could not finalize Android recording before shutdown', error, {
      level: 'warning',
    });
    logger.warn({ err: error }, 'Could not finalize Android recording before shutdown.');
    return 'failed';
  }
}

async function uploadFinishedAndroidRecordingAsync(
  ctx: CustomBuildContext,
  { recording, logger }: { recording: AndroidSessionRecording; logger: bunyan }
): Promise<boolean> {
  try {
    let recordings = parseDeviceScreenRecordings(
      JSON.parse(
        await fs.promises.readFile(path.join(recording.directory, 'recordings.json'), 'utf8')
      )
    );
    if (recordings.length === 0) {
      // recordings.json is written at finish; a killed Hub leaves what it had on disk unlisted.
      recordings = await findUnlistedDeviceScreenRecordingsAsync({
        root: recording.directory,
        env: recording.env,
        logger,
      });
    }
    for (const item of recordings) {
      if (
        path.dirname(path.resolve(item.directory)) !== recording.directory ||
        (await fs.promises.lstat(item.directory)).isSymbolicLink()
      ) {
        throw new Error('Recording directory is not an owned session child.');
      }
    }
    const uploaded = await uploadDeviceRunSessionScreenRecordingsAsync(ctx, {
      logger,
      deviceRunSessionId: recording.deviceRunSessionId,
      recordings,
    });
    if (recordings.length > 0 && uploaded) {
      await fs.promises.rm(recording.directory, { recursive: true });
      return true;
    }
    return false;
  } catch (err) {
    const error = err instanceof Error ? err : new Error(String(err));
    Sentry.capture('Could not upload the Android session recording', error, { level: 'warning' });
    logger.warn(
      { err: error, recordingDirectory: recording.directory },
      'Could not upload the Android session recording.'
    );
    return false;
  }
}
