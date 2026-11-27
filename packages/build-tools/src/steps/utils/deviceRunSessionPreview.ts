import { type bunyan } from '@expo/logger';
import { asyncResult } from '@expo/results';
import { BuildRuntimePlatform, type BuildStepEnv } from '@expo/steps';
import spawn, { type SpawnOptions } from '@expo/turtle-spawn';
import { createWriteStream } from 'node:fs';
import { pipeline } from 'node:stream/promises';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';

import { type CustomBuildContext } from '../../customBuildContext';
import { uploadContentWithSignedUrl } from '../../storage/uploadWithSignedUrl';
import { killProcessGroup } from '../../utils/processes';
import {
  type CapturedDisplayRotation,
  type DisplayRotation,
  type ImageSize,
  type ScreenshotMetadata,
  readImageSize,
} from './deviceRunSessionScreenshotMetadata';
import { requireDeviceRunSessionWorkerApi } from './deviceRunSessionWorkerApi';

const PREVIEW_INTERVAL_MS = 60_000;
export const PREVIEW_MAX_DIMENSION = 320;
const PREVIEW_QUALITY = 70;
const MAX_PREVIEW_SIZE_BYTES = 5 * 1024 * 1024;

export type DeviceRunSessionPreviewCapture = { image: Buffer } & CapturedDisplayRotation;

type PreviewMetadata = { size?: ImageSize } & CapturedDisplayRotation;

/** The server keeps its stored metadata when a new upload session sends none. */
function hasPreviewMetadata({ size, displayRotation }: PreviewMetadata): boolean {
  return !!size || !!displayRotation;
}

function isSamePreviewMetadata(a: PreviewMetadata, b: PreviewMetadata | undefined): boolean {
  return (
    a.size?.width === b?.size?.width &&
    a.size?.height === b?.size?.height &&
    a.displayRotation === b?.displayRotation
  );
}

export function startDeviceRunSessionPreview({
  ctx,
  captureAsync,
  logger,
}: {
  ctx: CustomBuildContext;
  deviceRunSessionId: string;
  captureAsync: (signal: AbortSignal) => Promise<DeviceRunSessionPreviewCapture>;
  logger: bunyan;
}): { stopAsync: () => Promise<void> } {
  const controller = new AbortController();
  let timer: NodeJS.Timeout | undefined;
  let uploadSession: { url: string; headers: Record<string, string> } | undefined;
  let storedMetadata: PreviewMetadata | undefined;
  let pending: Promise<void>;

  const uploadAsync = async (): Promise<void> => {
    const deadline = AbortSignal.timeout(60_000);
    const signal = AbortSignal.any([controller.signal, deadline]);
    try {
      const { image, displayRotation } = await captureAsync(signal);
      if (controller.signal.aborted) {
        return;
      }
      if (image.length === 0 || image.length > MAX_PREVIEW_SIZE_BYTES) {
        throw new Error('Session preview is empty or exceeds the 5 MiB upload limit.');
      }
      const metadata: PreviewMetadata = { size: readImageSize(image), displayRotation };
      if (!uploadSession) {
        uploadSession = await createPreviewUploadSessionAsync(ctx, metadata, signal);
        storedMetadata = metadata;
      }
      if (controller.signal.aborted) {
        return;
      }
      await uploadContentWithSignedUrl(
        { signedUrl: uploadSession, content: image },
        { signal, retries: 0, stallTimeoutMs: 30_000 }
      );
      // The upload session stores the metadata, so a new one updates it for this image. A stop
      // does not cancel this, so the last preview keeps metadata that matches it.
      if (!hasPreviewMetadata(metadata) || isSamePreviewMetadata(metadata, storedMetadata)) {
        return;
      }
      storedMetadata = undefined;
      uploadSession = await createPreviewUploadSessionAsync(ctx, metadata, deadline);
      storedMetadata = metadata;
    } catch (err) {
      if (!controller.signal.aborted) {
        logger.warn({ err }, 'Could not refresh the session preview; retrying in 60 seconds.');
      }
    }
  };
  const tick = (): void => {
    pending = uploadAsync().finally(() => {
      if (!controller.signal.aborted) {
        timer = setTimeout(tick, PREVIEW_INTERVAL_MS);
        timer.unref();
      }
    });
  };
  tick();
  return {
    stopAsync: async () => {
      controller.abort();
      clearTimeout(timer);
      await pending;
    },
  };
}

async function createPreviewUploadSessionAsync(
  ctx: CustomBuildContext,
  { size, displayRotation }: PreviewMetadata,
  signal: AbortSignal
): Promise<{ url: string; headers: Record<string, string> }> {
  const metadata: ScreenshotMetadata | undefined = hasPreviewMetadata({ size, displayRotation })
    ? { source: 'preview', ...size, displayRotation }
    : undefined;
  return await requireDeviceRunSessionWorkerApi(ctx).createPreviewUploadSessionAsync(
    { metadata },
    { signal }
  );
}

type MacosEncoderSetup = { promise: Promise<void>; controller: AbortController; waiters: number };
let macosEncoderSetup: MacosEncoderSetup | undefined;

/**
 * Homebrew's FFmpeg is built without libwebp, so macOS encodes previews and screenshot copies with
 * `cwebp` from Homebrew's webp package instead. Throws when it cannot be installed.
 *
 * Callers at the same time share one probe and install, so two `brew install` commands never run
 * together. A canceled caller rejects at once. The install stops only when its last caller is
 * canceled. A new install then starts only after the stopped command exits.
 */
export async function ensureMacosPreviewEncoderInstalledAsync({
  env,
  logger,
  signal,
}: {
  env: BuildStepEnv;
  logger: bunyan;
  signal?: AbortSignal;
}): Promise<void> {
  signal?.throwIfAborted();
  // A stopped install can still hold the Homebrew lock, so wait until it exits before a new one.
  while (macosEncoderSetup?.controller.signal.aborted) {
    await waitUnlessAbortedAsync(
      macosEncoderSetup.promise.catch(() => {}),
      signal
    );
    signal?.throwIfAborted();
  }
  if (!macosEncoderSetup) {
    const controller = new AbortController();
    const created: MacosEncoderSetup = {
      controller,
      waiters: 0,
      promise: installMacosPreviewEncoderAsync({ env, logger, signal: controller.signal }),
    };
    macosEncoderSetup = created;
    // The install stays registered until its command exits, also after it is stopped.
    const clear = (): void => {
      if (macosEncoderSetup === created) {
        macosEncoderSetup = undefined;
      }
    };
    created.promise.then(clear, clear);
  }
  const setup = macosEncoderSetup;
  setup.waiters++;
  let waiting = true;
  const leave = (): void => {
    if (waiting) {
      waiting = false;
      setup.waiters--;
    }
  };
  try {
    await waitUnlessAbortedAsync(setup.promise, signal, () => {
      leave();
      if (setup.waiters === 0) {
        setup.controller.abort(signal?.reason);
      }
    });
  } finally {
    leave();
  }
}

/**
 * Waits for `promise`. When `signal` aborts, it calls `onAbort` and rejects with the abort reason
 * at once, also when the signal aborted before the call.
 */
async function waitUnlessAbortedAsync<T>(
  promise: Promise<T>,
  signal: AbortSignal | undefined,
  onAbort?: () => void
): Promise<T> {
  if (!signal) {
    return await promise;
  }
  let removeAbortListener = (): void => {};
  try {
    return await new Promise<T>((resolve, reject) => {
      const abort = (): void => {
        onAbort?.();
        reject(signal.reason);
      };
      if (signal.aborted) {
        abort();
        return;
      }
      signal.addEventListener('abort', abort, { once: true });
      removeAbortListener = () => signal.removeEventListener('abort', abort);
      promise.then(resolve, reject);
    });
  } finally {
    removeAbortListener();
  }
}

async function installMacosPreviewEncoderAsync({
  env,
  logger,
  signal,
}: {
  env: BuildStepEnv;
  logger: bunyan;
  signal: AbortSignal;
}): Promise<void> {
  const probe = await asyncResult(
    runEncoderCommandAsync('cwebp', ['-version'], { env, stdio: 'pipe' }, signal)
  );
  if (probe.ok) {
    return;
  }
  signal.throwIfAborted();
  logger.info('Installing webp with Homebrew for the session preview and screenshot copies.');
  await runEncoderCommandAsync(
    'brew',
    ['install', 'webp'],
    { env: { ...env, HOMEBREW_NO_AUTO_UPDATE: '1' }, logger },
    signal
  );
}

async function runEncoderCommandAsync(
  command: string,
  args: string[],
  options: SpawnOptions,
  signal?: AbortSignal
): Promise<void> {
  signal?.throwIfAborted();
  const task = spawn(command, args, { ...options, detached: true });
  const abort = (): void => killProcessGroup(task.child, 'SIGKILL');
  signal?.addEventListener('abort', abort, { once: true });
  if (signal?.aborted) {
    abort();
  }
  try {
    await task;
    signal?.throwIfAborted();
  } finally {
    signal?.removeEventListener('abort', abort);
  }
}

export async function captureDeviceRunSessionPreviewAsync({
  runtimePlatform,
  device,
  env,
  signal,
  captureIosScreenshotAsync,
  captureAndroidScreenshotAsync,
  logger,
}: {
  runtimePlatform: BuildRuntimePlatform;
  device: string;
  env: BuildStepEnv;
  signal: AbortSignal;
  captureIosScreenshotAsync?: ScreenshotCapture;
  /**
   * serve-emu's automated capture. Without it, or when it fails, Android uses adb screencap, with
   * no rotation.
   */
  captureAndroidScreenshotAsync?: AndroidScreenshotCapture;
  logger?: bunyan;
}): Promise<DeviceRunSessionPreviewCapture> {
  const directory = await mkdtemp(path.join(os.tmpdir(), 'session-preview-'));
  try {
    const options = { env, signal, timeout: 30_000, stdio: 'pipe' as const };
    const preview = path.join(directory, 'preview.webp');
    let displayRotation: DisplayRotation | undefined;
    if (runtimePlatform === BuildRuntimePlatform.DARWIN) {
      if (!captureIosScreenshotAsync) {
        throw new Error(
          'Cannot capture the iOS session preview: serve-sim screenshot capture is not configured.'
        );
      }
      ({ displayRotation } = await captureIosPreviewAsync({
        captureIosScreenshotAsync,
        directory,
        preview,
        options,
      }));
    } else {
      ({ displayRotation } = await captureAndroidPreviewAsync({
        captureAndroidScreenshotAsync,
        device,
        directory,
        preview,
        options,
        logger,
      }));
    }
    const image = await readFile(preview);
    return { image, displayRotation };
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
}

/** A PNG from the device, with the rotation when the capture source confirmed it. */
export type DeviceScreenshot = { image: Buffer } & CapturedDisplayRotation;

type ScreenshotCapture = (signal: AbortSignal) => Promise<DeviceScreenshot>;
type AndroidScreenshotCapture = (serial: string, signal: AbortSignal) => Promise<DeviceScreenshot>;

type CaptureOptions = {
  env: BuildStepEnv;
  signal: AbortSignal;
  timeout: number;
  stdio: 'pipe';
};

async function captureIosPreviewAsync({
  captureIosScreenshotAsync,
  directory,
  preview,
  options,
}: {
  captureIosScreenshotAsync: ScreenshotCapture;
  directory: string;
  preview: string;
  options: CaptureOptions;
}): Promise<CapturedDisplayRotation> {
  const screenshot = path.join(directory, 'screen.png');
  const resized = path.join(directory, 'resized.png');
  const { image, displayRotation } = await captureIosScreenshotAsync(options.signal);
  options.signal.throwIfAborted();
  await writeFile(screenshot, image);
  await spawn('sips', ['-Z', String(PREVIEW_MAX_DIMENSION), screenshot, '--out', resized], options);
  await spawn('cwebp', ['-quiet', '-q', String(PREVIEW_QUALITY), resized, '-o', preview], options);
  return { displayRotation };
}

async function captureAndroidPreviewAsync({
  captureAndroidScreenshotAsync,
  device,
  directory,
  preview,
  options,
  logger,
}: {
  captureAndroidScreenshotAsync?: AndroidScreenshotCapture;
  device: string;
  directory: string;
  preview: string;
  options: CaptureOptions;
  logger?: bunyan;
}): Promise<CapturedDisplayRotation> {
  let serial = device;
  // expo-device-hub's readiness endpoint currently reports a placeholder instead of a serial.
  if (serial === 'no-device-id') {
    const result = await spawn('adb', ['devices'], options);
    const devices = result.stdout
      .split('\n')
      .map(line => line.trim().split(/\s+/))
      .filter(([, status]) => status === 'device');
    if (devices.length !== 1) {
      throw new Error('Expected exactly one connected Android device for the session preview.');
    }
    serial = devices[0][0];
  }
  const screenshot = path.join(directory, 'screen.png');
  let captured: DeviceScreenshot | undefined;
  if (captureAndroidScreenshotAsync) {
    // serve-emu captures through its streaming app, which can fail to start or stop streaming
    // while adb still works, so a failed capture uses adb for this preview.
    const result = await asyncResult(captureAndroidScreenshotAsync(serial, options.signal));
    options.signal.throwIfAborted();
    if (result.ok) {
      captured = result.value;
    } else {
      logger?.warn(
        { err: result.reason },
        'serve-emu could not capture the session preview; capturing it with adb, without the ' +
          'display rotation.'
      );
    }
  }
  if (captured) {
    await writeFile(screenshot, captured.image);
  } else {
    // adb screencap reports no rotation.
    await captureAdbScreenshotAsync({ serial, screenshot, options });
  }
  const displayRotation = captured?.displayRotation;
  await spawn(
    'ffmpeg',
    [
      '-nostdin',
      '-y',
      '-i',
      screenshot,
      '-vf',
      `scale=${PREVIEW_MAX_DIMENSION}:${PREVIEW_MAX_DIMENSION}:force_original_aspect_ratio=decrease`,
      '-frames:v',
      '1',
      '-c:v',
      'libwebp',
      '-quality',
      String(PREVIEW_QUALITY),
      preview,
    ],
    options
  );
  return { displayRotation };
}

async function captureAdbScreenshotAsync({
  serial,
  screenshot,
  options,
}: {
  serial: string;
  screenshot: string;
  options: CaptureOptions;
}): Promise<void> {
  const capture = spawn('adb', ['-s', serial, 'exec-out', 'screencap', '-p'], options);
  // Preserve binary PNG output instead of spawn-async's UTF-8 stdout conversion.
  await Promise.all([
    capture,
    pipeline(capture.child.stdout!, createWriteStream(screenshot), { signal: options.signal }),
  ]);
}
