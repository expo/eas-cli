import { type bunyan } from '@expo/logger';
import { asyncResult } from '@expo/results';
import { type BuildRuntimePlatform, type BuildStepEnv } from '@expo/steps';
import spawn, { type SpawnOptions } from '@expo/turtle-spawn';
import { createWriteStream } from 'node:fs';
import { pipeline } from 'node:stream/promises';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';

import { type CustomBuildContext } from '../../customBuildContext';
import { uploadContentWithSignedUrl } from '../../storage/uploadWithSignedUrl';
import { getDeviceSessionPlatform } from '../../utils/deviceSessionPlatform';
import { killProcessGroup } from '../../utils/processes';
import {
  type ImageSize,
  type ScreenshotMetadata,
  readImageSize,
} from './deviceRunSessionScreenshotMetadata';
import { requireDeviceRunSessionWorkerApi } from './deviceRunSessionWorkerApi';

const PREVIEW_INTERVAL_MS = 60_000;
const PREVIEW_MAX_DIMENSION = 320;
const PREVIEW_QUALITY = 70;
const MAX_PREVIEW_SIZE_BYTES = 5 * 1024 * 1024;

export function startDeviceRunSessionPreview({
  ctx,
  captureAsync,
  logger,
}: {
  ctx: CustomBuildContext;
  deviceRunSessionId: string;
  captureAsync: (signal: AbortSignal) => Promise<Buffer>;
  logger: bunyan;
}): { stopAsync: () => Promise<void> } {
  const controller = new AbortController();
  let timer: NodeJS.Timeout | undefined;
  let uploadSession: { url: string; headers: Record<string, string> } | undefined;
  let storedSize: ImageSize | undefined;
  let pending: Promise<void>;

  const uploadAsync = async (): Promise<void> => {
    const signal = AbortSignal.any([controller.signal, AbortSignal.timeout(60_000)]);
    try {
      const image = await captureAsync(signal);
      if (controller.signal.aborted) {
        return;
      }
      if (image.length === 0 || image.length > MAX_PREVIEW_SIZE_BYTES) {
        throw new Error('Session preview is empty or exceeds the 5 MiB upload limit.');
      }
      const size = readImageSize(image);
      if (!uploadSession) {
        uploadSession = await createPreviewUploadSessionAsync(ctx, size, signal);
        storedSize = size;
      }
      if (controller.signal.aborted) {
        return;
      }
      await uploadContentWithSignedUrl(
        { signedUrl: uploadSession, content: image },
        { signal, retries: 0, stallTimeoutMs: 30_000 }
      );
      if (
        controller.signal.aborted ||
        !size ||
        (size.width === storedSize?.width && size.height === storedSize.height)
      ) {
        return;
      }
      storedSize = undefined;
      uploadSession = await createPreviewUploadSessionAsync(ctx, size, signal);
      storedSize = size;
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
  size: ImageSize | undefined,
  signal: AbortSignal
): Promise<{ url: string; headers: Record<string, string> }> {
  const metadata: ScreenshotMetadata | undefined = size
    ? { source: 'preview', ...size }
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
}: {
  runtimePlatform: BuildRuntimePlatform;
  device: string;
  env: BuildStepEnv;
  signal: AbortSignal;
  captureIosScreenshotAsync?: (file: string, signal: AbortSignal) => Promise<void>;
}): Promise<Buffer> {
  const directory = await mkdtemp(path.join(os.tmpdir(), 'session-preview-'));
  try {
    const options = { env, signal, timeout: 30_000, stdio: 'pipe' as const };
    const preview = path.join(directory, 'preview.webp');
    if (getDeviceSessionPlatform(runtimePlatform, env) === 'ios') {
      if (!captureIosScreenshotAsync) {
        throw new Error(
          'Cannot capture the iOS session preview: serve-sim screenshot capture is not configured.'
        );
      }
      await captureIosPreviewAsync({ captureIosScreenshotAsync, directory, preview, options });
    } else {
      await captureAndroidPreviewAsync({ device, directory, preview, options });
    }
    return await readFile(preview);
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
}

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
  captureIosScreenshotAsync: (file: string, signal: AbortSignal) => Promise<void>;
  directory: string;
  preview: string;
  options: CaptureOptions;
}): Promise<void> {
  const screenshot = path.join(directory, 'screen.png');
  const resized = path.join(directory, 'resized.png');
  await captureIosScreenshotAsync(screenshot, options.signal);
  options.signal.throwIfAborted();
  await spawn('sips', ['-Z', String(PREVIEW_MAX_DIMENSION), screenshot, '--out', resized], options);
  await spawn('cwebp', ['-quiet', '-q', String(PREVIEW_QUALITY), resized, '-o', preview], options);
}

async function captureAndroidPreviewAsync({
  device,
  directory,
  preview,
  options,
}: {
  device: string;
  directory: string;
  preview: string;
  options: CaptureOptions;
}): Promise<void> {
  const screenshot = path.join(directory, 'screen.png');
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
  const capture = spawn('adb', ['-s', serial, 'exec-out', 'screencap', '-p'], options);
  // Preserve binary PNG output instead of spawn-async's UTF-8 stdout conversion.
  await Promise.all([
    capture,
    pipeline(capture.child.stdout!, createWriteStream(screenshot), { signal: options.signal }),
  ]);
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
}
