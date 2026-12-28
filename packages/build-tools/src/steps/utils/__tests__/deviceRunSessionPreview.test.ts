import { type bunyan } from '@expo/logger';
import { BuildRuntimePlatform } from '@expo/steps';
import { SystemError } from '@expo/eas-build-job';
import spawn from '@expo/turtle-spawn';
import { getEventListeners } from 'node:events';
import { readFile, readdir, writeFile } from 'node:fs/promises';
import { Readable } from 'node:stream';
import os from 'node:os';
import fetch from 'node-fetch';

import { type CustomBuildContext } from '../../../customBuildContext';
import * as processes from '../../../utils/processes';
import { turtleFetch } from '../../../utils/turtleFetch';
import {
  type DeviceRunSessionPreviewCapture,
  captureDeviceRunSessionPreviewAsync,
  ensureMacosPreviewEncoderInstalledAsync,
  startDeviceRunSessionPreview,
} from '../deviceRunSessionPreview';
import { DEVICE_RUN_SESSION_TOKEN_HEADER } from '../deviceRunSessionWorkerApi';

jest.mock('node-fetch', () => {
  const actual = jest.requireActual('node-fetch');
  return {
    __esModule: true,
    ...actual,
    default: jest.fn(),
  };
});
jest.mock('@expo/turtle-spawn');
jest.mock('../../../utils/turtleFetch');
const { Response } = jest.requireActual('node-fetch') as typeof import('node-fetch');

const DEVICE_RUN_SESSION_TOKEN = 'device-run-session-token-value';
const PREVIEW_UPLOAD_SESSION_URL =
  'https://api.expo.test/v2/device-run-session-worker/preview-upload-session';
const uploadSession = {
  url: 'https://uploads.expo.test/preview',
  headers: { 'content-type': 'image/webp' },
};

function createCtx(): CustomBuildContext {
  return {
    env: { EAS_DEVICE_RUN_SESSION_TOKEN: DEVICE_RUN_SESSION_TOKEN },
    expoApiV2BaseUrl: 'https://api.expo.test/v2/',
  } as unknown as CustomBuildContext;
}

function webpPreview(width: number, height: number): Buffer {
  const image = Buffer.alloc(30);
  image.write('RIFF', 0, 'latin1');
  image.writeUInt32LE(22, 4);
  image.write('WEBPVP8X', 8, 'latin1');
  image.writeUInt32LE(10, 16);
  image.writeUIntLE(width - 1, 24, 3);
  image.writeUIntLE(height - 1, 27, 3);
  return image;
}

function uploadSessionResponse(): InstanceType<typeof Response> {
  return new Response(JSON.stringify({ data: { uploadSession } }), {
    headers: { 'content-type': 'application/json' },
  });
}

describe(startDeviceRunSessionPreview, () => {
  const image = Buffer.from('webp-image');
  let captureAsync: jest.Mock<Promise<DeviceRunSessionPreviewCapture>, [AbortSignal]>;
  let logger: bunyan;
  let ctx: CustomBuildContext;
  let preview: ReturnType<typeof startDeviceRunSessionPreview> | undefined;

  beforeEach(() => {
    jest.useFakeTimers();
    captureAsync = jest.fn().mockResolvedValue({ image });
    jest
      .mocked(turtleFetch)
      .mockReset()
      .mockImplementation(async () => uploadSessionResponse());
    ctx = createCtx();
    logger = { warn: jest.fn() } as unknown as bunyan;
    jest
      .mocked(fetch)
      .mockReset()
      .mockResolvedValue(new Response('', { status: 200 }));
  });
  afterEach(async () => {
    await preview?.stopAsync();
    preview = undefined;
    jest.useRealTimers();
  });
  const start = () => {
    preview = startDeviceRunSessionPreview({
      ctx,
      deviceRunSessionId: 'session-id',
      captureAsync,
      logger,
    });
    return preview;
  };

  it('uploads immediately and reuses the URL every 60 seconds', async () => {
    start();
    await jest.advanceTimersByTimeAsync(0);
    expect(fetch).toHaveBeenCalledWith(
      'https://uploads.expo.test/preview',
      expect.objectContaining({
        method: 'PUT',
        body: expect.any(Readable),
        headers: { 'content-type': 'image/webp', 'content-length': String(image.length) },
      })
    );
    await jest.advanceTimersByTimeAsync(59_999);
    expect(captureAsync).toHaveBeenCalledTimes(1);
    await jest.advanceTimersByTimeAsync(1);
    expect(captureAsync).toHaveBeenCalledTimes(2);
    expect(turtleFetch).toHaveBeenCalledTimes(1);
    await preview!.stopAsync();
    await jest.advanceTimersByTimeAsync(120_000);
    expect(captureAsync).toHaveBeenCalledTimes(2);
  });

  it('retries capture errors without creating an empty artifact', async () => {
    captureAsync.mockRejectedValueOnce(new Error('device not ready'));
    start();
    await jest.advanceTimersByTimeAsync(0);
    expect(turtleFetch).not.toHaveBeenCalled();
    expect(logger.warn).toHaveBeenCalled();
    await jest.advanceTimersByTimeAsync(60_000);
    expect(fetch).toHaveBeenCalledTimes(1);
  });

  it('retries a failed upload with the same URL', async () => {
    jest.mocked(fetch).mockResolvedValueOnce(new Response('', { status: 403 }));
    start();
    await jest.advanceTimersByTimeAsync(60_000);
    expect(turtleFetch).toHaveBeenCalledTimes(1);
    expect(fetch).toHaveBeenCalledTimes(2);
  });

  it('does not log the signed upload URL when the upload request fails', async () => {
    const { FetchError } = jest.requireActual('node-fetch') as typeof import('node-fetch');
    jest
      .mocked(fetch)
      .mockRejectedValueOnce(
        new FetchError('network timeout at: https://uploads.expo.test/preview', 'request-timeout')
      );
    start();
    await jest.advanceTimersByTimeAsync(0);
    expect(logger.warn).toHaveBeenCalledTimes(1);
    const [fields] = jest.mocked(logger.warn).mock.calls[0] as unknown as [{ err: Error }];
    expect(fields.err.message).toBe('Signed URL upload failed: network error.');
    expect(JSON.stringify(jest.mocked(logger.warn).mock.calls)).not.toContain('uploads.expo.test');
  });

  it('reuses the upload URL for the full session', async () => {
    start();
    await jest.advanceTimersByTimeAsync(119 * 60_000);
    expect(turtleFetch).toHaveBeenCalledTimes(1);
  });

  it('does not overlap captures and aborts pending work when stopped', async () => {
    captureAsync.mockImplementation(
      signal =>
        new Promise((_, reject) => {
          signal.addEventListener('abort', () => reject(new Error('aborted')), { once: true });
        })
    );
    const handle = start();
    await jest.advanceTimersByTimeAsync(60_000);
    expect(captureAsync).toHaveBeenCalledTimes(1);
    await handle.stopAsync();
    expect(captureAsync.mock.calls[0][0].aborted).toBe(true);
    expect(fetch).not.toHaveBeenCalled();
  });

  it('does not upload a capture that finishes after shutdown', async () => {
    let finish!: (capture: DeviceRunSessionPreviewCapture) => void;
    captureAsync.mockImplementation(
      () =>
        new Promise(resolve => {
          finish = resolve;
        })
    );
    const handle = start();
    const stopping = handle.stopAsync();
    finish({ image });
    await stopping;
    expect(turtleFetch).not.toHaveBeenCalled();
  });
});

describe('session preview upload session from the worker API', () => {
  let preview: ReturnType<typeof startDeviceRunSessionPreview> | undefined;
  let logger: bunyan;

  beforeEach(() => {
    jest.useFakeTimers();
    jest
      .mocked(turtleFetch)
      .mockReset()
      .mockImplementation(async () => uploadSessionResponse());
    logger = { warn: jest.fn() } as unknown as bunyan;
    jest
      .mocked(fetch)
      .mockReset()
      .mockResolvedValue(new Response('', { status: 200 }));
  });

  afterEach(async () => {
    await preview?.stopAsync();
    preview = undefined;
    jest.restoreAllMocks();
    jest.useRealTimers();
  });

  const start = (ctx: CustomBuildContext = createCtx()) => {
    preview = startDeviceRunSessionPreview({
      ctx,
      deviceRunSessionId: 'session-id',
      captureAsync: async () => ({ image: Buffer.from('webp-image') }),
      logger,
    });
    return preview;
  };

  it('sends the device run session token when creating the upload session', async () => {
    start();
    await jest.advanceTimersByTimeAsync(0);
    expect(turtleFetch).toHaveBeenCalledWith(
      PREVIEW_UPLOAD_SESSION_URL,
      'POST',
      expect.objectContaining({
        headers: { [DEVICE_RUN_SESSION_TOKEN_HEADER]: DEVICE_RUN_SESSION_TOKEN },
        signal: expect.any(AbortSignal),
      })
    );
    expect(fetch).toHaveBeenCalledTimes(1);
  });

  it('sends no metadata when the preview size cannot be read', async () => {
    start();
    await jest.advanceTimersByTimeAsync(0);
    expect(turtleFetch).toHaveBeenCalledWith(
      PREVIEW_UPLOAD_SESSION_URL,
      'POST',
      expect.not.objectContaining({ json: expect.anything() })
    );
    expect(fetch).toHaveBeenCalledTimes(1);
  });

  it('sends the preview size and refreshes it only when the size changes', async () => {
    const captureAsync = jest
      .fn<Promise<DeviceRunSessionPreviewCapture>, [AbortSignal]>()
      .mockResolvedValueOnce({ image: webpPreview(148, 320) })
      .mockResolvedValueOnce({ image: webpPreview(148, 320) })
      .mockResolvedValue({ image: webpPreview(320, 148) });
    preview = startDeviceRunSessionPreview({
      ctx: createCtx(),
      deviceRunSessionId: 'session-id',
      captureAsync,
      logger,
    });
    await jest.advanceTimersByTimeAsync(120_000);
    expect(captureAsync).toHaveBeenCalledTimes(3);
    expect(fetch).toHaveBeenCalledTimes(3);
    expect(jest.mocked(turtleFetch).mock.calls.map(([, , options]) => options.json)).toEqual([
      { metadata: { source: 'preview', width: 148, height: 320 } },
      { metadata: { source: 'preview', width: 320, height: 148 } },
    ]);
    expect(jest.mocked(turtleFetch).mock.invocationCallOrder[1]).toBeGreaterThan(
      jest.mocked(fetch).mock.invocationCallOrder[2]
    );
  });

  it('sends the display rotation and refreshes it when only the rotation changes', async () => {
    const captureAsync = jest
      .fn<Promise<DeviceRunSessionPreviewCapture>, [AbortSignal]>()
      .mockResolvedValueOnce({ image: webpPreview(148, 320), displayRotation: 'portrait' })
      .mockResolvedValueOnce({ image: webpPreview(148, 320), displayRotation: 'portrait' })
      .mockResolvedValueOnce({
        image: webpPreview(148, 320),
        displayRotation: 'portrait-upside-down',
      })
      .mockResolvedValue({ image: webpPreview(148, 320) });
    preview = startDeviceRunSessionPreview({
      ctx: createCtx(),
      deviceRunSessionId: 'session-id',
      captureAsync,
      logger,
    });
    await jest.advanceTimersByTimeAsync(240_000);
    expect(captureAsync).toHaveBeenCalledTimes(5);
    expect(fetch).toHaveBeenCalledTimes(5);
    // An unconfirmed rotation replaces the stored one, which may no longer match the image.
    expect(jest.mocked(turtleFetch).mock.calls.map(([, , options]) => options.json)).toEqual([
      { metadata: { source: 'preview', width: 148, height: 320, displayRotation: 'portrait' } },
      {
        metadata: {
          source: 'preview',
          width: 148,
          height: 320,
          displayRotation: 'portrait-upside-down',
        },
      },
      { metadata: { source: 'preview', width: 148, height: 320 } },
    ]);
  });

  it('refreshes the display rotation when the preview size cannot be read', async () => {
    const captureAsync = jest
      .fn<Promise<DeviceRunSessionPreviewCapture>, [AbortSignal]>()
      .mockResolvedValueOnce({ image: Buffer.from('webp-image'), displayRotation: 'portrait' })
      .mockResolvedValueOnce({
        image: Buffer.from('webp-image'),
        displayRotation: 'landscape-left',
      })
      .mockResolvedValue({ image: Buffer.from('webp-image') });
    preview = startDeviceRunSessionPreview({
      ctx: createCtx(),
      deviceRunSessionId: 'session-id',
      captureAsync,
      logger,
    });
    await jest.advanceTimersByTimeAsync(120_000);
    expect(captureAsync).toHaveBeenCalledTimes(3);
    expect(fetch).toHaveBeenCalledTimes(3);
    // With nothing known, a new upload session would not change the stored metadata.
    expect(jest.mocked(turtleFetch).mock.calls.map(([, , options]) => options.json)).toEqual([
      { metadata: { source: 'preview', displayRotation: 'portrait' } },
      { metadata: { source: 'preview', displayRotation: 'landscape-left' } },
    ]);
  });

  it('keeps the stored size when the upload of a resized preview fails', async () => {
    const captureAsync = jest
      .fn<Promise<DeviceRunSessionPreviewCapture>, [AbortSignal]>()
      .mockResolvedValueOnce({ image: webpPreview(148, 320) })
      .mockResolvedValue({ image: webpPreview(320, 148) });
    jest
      .mocked(fetch)
      .mockResolvedValueOnce(new Response('', { status: 200 }))
      .mockResolvedValueOnce(new Response('', { status: 503 }));
    preview = startDeviceRunSessionPreview({
      ctx: createCtx(),
      deviceRunSessionId: 'session-id',
      captureAsync,
      logger,
    });
    await jest.advanceTimersByTimeAsync(60_000);
    await preview.stopAsync();
    expect(fetch).toHaveBeenCalledTimes(2);
    expect(jest.mocked(turtleFetch).mock.calls.map(([, , options]) => options.json)).toEqual([
      { metadata: { source: 'preview', width: 148, height: 320 } },
    ]);
  });

  it('sends the size again after a failed size refresh', async () => {
    const captureAsync = jest
      .fn<Promise<DeviceRunSessionPreviewCapture>, [AbortSignal]>()
      .mockResolvedValueOnce({ image: webpPreview(148, 320) })
      .mockResolvedValueOnce({ image: webpPreview(320, 148) })
      .mockResolvedValue({ image: webpPreview(148, 320) });
    jest
      .mocked(turtleFetch)
      .mockImplementationOnce(async () => uploadSessionResponse())
      .mockRejectedValueOnce(new Error('response lost'));
    preview = startDeviceRunSessionPreview({
      ctx: createCtx(),
      deviceRunSessionId: 'session-id',
      captureAsync,
      logger,
    });
    await jest.advanceTimersByTimeAsync(120_000);
    expect(jest.mocked(turtleFetch).mock.calls.map(([, , options]) => options.json)).toEqual([
      { metadata: { source: 'preview', width: 148, height: 320 } },
      { metadata: { source: 'preview', width: 320, height: 148 } },
      { metadata: { source: 'preview', width: 148, height: 320 } },
    ]);
    expect(fetch).toHaveBeenCalledTimes(3);
  });

  it('finishes the metadata refresh for an uploaded preview when the session stops', async () => {
    const captureAsync = jest
      .fn<Promise<DeviceRunSessionPreviewCapture>, [AbortSignal]>()
      .mockResolvedValueOnce({ image: webpPreview(148, 320), displayRotation: 'portrait' })
      .mockResolvedValue({ image: webpPreview(320, 148), displayRotation: 'landscape-left' });
    let refreshSignal: AbortSignal | undefined;
    let stopping: Promise<void> | undefined;
    jest
      .mocked(turtleFetch)
      .mockImplementationOnce(async () => uploadSessionResponse())
      .mockImplementationOnce(async (_url, _method, options) => {
        refreshSignal = options.signal as AbortSignal;
        stopping = preview!.stopAsync();
        return uploadSessionResponse();
      });
    preview = startDeviceRunSessionPreview({
      ctx: createCtx(),
      deviceRunSessionId: 'session-id',
      captureAsync,
      logger,
    });
    await jest.advanceTimersByTimeAsync(60_000);
    await stopping;
    expect(refreshSignal?.aborted).toBe(false);
    expect(fetch).toHaveBeenCalledTimes(2);
    expect(jest.mocked(turtleFetch).mock.calls.map(([, , options]) => options.json)).toEqual([
      { metadata: { source: 'preview', width: 148, height: 320, displayRotation: 'portrait' } },
      {
        metadata: {
          source: 'preview',
          width: 320,
          height: 148,
          displayRotation: 'landscape-left',
        },
      },
    ]);
    expect(logger.warn).not.toHaveBeenCalled();
  });

  it('logs a failure and uploads nothing when the job has no device run session token', async () => {
    start({
      env: {},
      expoApiV2BaseUrl: 'https://api.expo.test/v2/',
    } as unknown as CustomBuildContext);
    await jest.advanceTimersByTimeAsync(0);
    expect(logger.warn).toHaveBeenCalledWith(
      { err: expect.any(SystemError) },
      'Could not refresh the session preview; retrying in 60 seconds.'
    );
    const [{ err }] = jest.mocked(logger.warn).mock.calls[0] as unknown as [{ err: Error }];
    expect(err.message).toMatch(
      /^This device run session job has no EAS_DEVICE_RUN_SESSION_TOKEN secret\./
    );
    expect(turtleFetch).not.toHaveBeenCalled();
    expect(fetch).not.toHaveBeenCalled();
  });

  it.each(['shutdown', 'timeout'])('aborts a stalled worker API request on %s', async reason => {
    const timeout = new AbortController();
    jest.spyOn(AbortSignal, 'timeout').mockReturnValue(timeout.signal);
    let requestSignal: AbortSignal | undefined;
    let rejectRequest!: (error: Error) => void;
    jest.mocked(turtleFetch).mockImplementation(
      (_url, _method, options) =>
        new Promise((_, reject) => {
          rejectRequest = reject;
          requestSignal = options.signal as AbortSignal;
          requestSignal.addEventListener('abort', () => reject(requestSignal!.reason), {
            once: true,
          });
        })
    );
    const handle = start();
    await jest.advanceTimersByTimeAsync(0);
    let stopped = false;
    let stopping: Promise<void> | undefined;
    if (reason === 'shutdown') {
      stopping = handle.stopAsync().then(() => {
        stopped = true;
      });
    } else {
      timeout.abort(new Error('preview attempt timed out'));
    }
    await jest.advanceTimersByTimeAsync(0);
    const aborted = requestSignal!.aborted;
    const stoppedAfterAbort = stopped;
    // Always release the fake transport so a regression cannot hang test cleanup.
    rejectRequest(new Error('test cleanup'));
    await jest.advanceTimersByTimeAsync(0);
    expect(aborted).toBe(true);
    expect(fetch).not.toHaveBeenCalled();
    if (stopping) {
      expect(stoppedAfterAbort).toBe(true);
      await stopping;
    } else {
      expect(logger.warn).toHaveBeenCalled();
      jest.mocked(turtleFetch).mockImplementation(async () => uploadSessionResponse());
      jest.spyOn(AbortSignal, 'timeout').mockReturnValue(new AbortController().signal);
      await jest.advanceTimersByTimeAsync(60_000);
      expect(fetch).toHaveBeenCalledTimes(1);
    }
  });
});

describe(captureDeviceRunSessionPreviewAsync, () => {
  const png = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0xff, 0x00]);
  const webp = Buffer.from('encoded-webp');
  const resized = Buffer.from('resized-png');
  it.each([
    [BuildRuntimePlatform.DARWIN, 'selected-device', {}, 'landscape-right'],
    [
      BuildRuntimePlatform.DARWIN,
      '127.0.0.1:5641',
      { EAS_AIM_SERIAL: '127.0.0.1:5641' },
      undefined,
    ],
    [BuildRuntimePlatform.LINUX, 'selected-device', {}, undefined],
    [BuildRuntimePlatform.LINUX, 'no-device-id', {}, undefined],
  ] as const)(
    'captures device %s/%s and uses the host encoder',
    async (runtimePlatform, device, env, expectedRotation) => {
      const serial = device === 'no-device-id' ? 'selected-device' : device;
      jest.mocked(spawn).mockImplementation((command, args) => {
        if (command === 'adb' && args[0] === 'devices') {
          return Promise.resolve({
            stdout: 'List of devices attached\nselected-device\tdevice\noffline-device\toffline\n',
          }) as ReturnType<typeof spawn>;
        }
        if (command === 'adb') {
          expect(args).toEqual(['-s', serial, 'exec-out', 'screencap', '-p']);
          return Object.assign(Promise.resolve({ stdout: '', stderr: '' }), {
            child: { stdout: Readable.from([png]) },
          }) as ReturnType<typeof spawn>;
        }
        return (async () => {
          expect(command).not.toBe('xcrun');
          if (command === 'sips') {
            expect(args.slice(0, 2)).toEqual(['-Z', '320']);
            expect(await readFile(args[2])).toEqual(png);
            await writeFile(args[args.indexOf('--out') + 1], Uint8Array.from(resized));
          } else if (command === 'cwebp') {
            expect(await readFile(args[args.indexOf('-o') - 1])).toEqual(resized);
            await writeFile(args[args.indexOf('-o') + 1], Uint8Array.from(webp));
          } else {
            // Homebrew's FFmpeg cannot encode WebP, so macOS must not use it.
            expect(runtimePlatform).toBe(BuildRuntimePlatform.LINUX);
            expect(command).toBe('ffmpeg');
            expect(await readFile(args[args.indexOf('-i') + 1])).toEqual(png);
            expect(args).toContain('libwebp');
            await writeFile(args[args.length - 1], Uint8Array.from(webp));
          }
          return { stdout: '', stderr: '' };
        })() as ReturnType<typeof spawn>;
      });
      expect(
        await captureDeviceRunSessionPreviewAsync({
          runtimePlatform,
          device,
          captureIosScreenshotAsync: async signal => {
            signal.throwIfAborted();
            return { image: png, displayRotation: 'landscape-right' };
          },
          env,
          signal: new AbortController().signal,
        })
      ).toEqual({ image: webp, displayRotation: expectedRotation });
      if (expectedRotation === undefined) {
        expect(spawn).toHaveBeenCalledWith(
          'adb',
          ['-s', serial, 'exec-out', 'screencap', '-p'],
          expect.anything()
        );
      }
      expect(
        (await readdir(os.tmpdir())).filter(name => name.startsWith('session-preview-'))
      ).toEqual([]);
    }
  );

  it('captures Android through serve-emu with its rotation instead of adb when available', async () => {
    const captureAndroidScreenshotAsync = jest.fn(async (_serial: string, signal: AbortSignal) => {
      signal.throwIfAborted();
      return { image: png, displayRotation: 'landscape-left' as const };
    });
    const adbPng = Buffer.from('adb-png');
    jest.mocked(spawn).mockImplementation((command, args) => {
      if (command === 'adb') {
        // Answer like adb so a wrong branch fails on the assertions below, not in this mock.
        return Object.assign(Promise.resolve({ stdout: '', stderr: '' }), {
          child: { stdout: Readable.from([adbPng]) },
        }) as ReturnType<typeof spawn>;
      }
      return (async () => {
        expect(await readFile(args[args.indexOf('-i') + 1])).toEqual(png);
        expect(args).toContain('libwebp');
        await writeFile(args[args.length - 1], Uint8Array.from(webp));
        return { stdout: '', stderr: '' };
      })() as ReturnType<typeof spawn>;
    });
    const signal = new AbortController().signal;
    await expect(
      captureDeviceRunSessionPreviewAsync({
        runtimePlatform: BuildRuntimePlatform.LINUX,
        device: 'selected-device',
        captureAndroidScreenshotAsync,
        env: {},
        signal,
      })
    ).resolves.toEqual({ image: webp, displayRotation: 'landscape-left' });
    expect(captureAndroidScreenshotAsync).toHaveBeenCalledWith('selected-device', signal);
    expect(jest.mocked(spawn).mock.calls.map(([command]) => command)).toEqual(['ffmpeg']);
    expect(
      (await readdir(os.tmpdir())).filter(name => name.startsWith('session-preview-'))
    ).toEqual([]);
  });

  it('uses the same resolved Android serial for serve-emu and the adb fallback', async () => {
    const adbPng = Buffer.from('adb-png');
    const failure = new Error(
      'serve-emu screenshot request failed: 503 serve-emu start for emulator-5554 is cooling down after a failure'
    );
    const logger = { warn: jest.fn() } as unknown as bunyan;
    const captureAndroidScreenshotAsync = jest.fn().mockRejectedValue(failure);
    const signal = new AbortController().signal;
    jest.mocked(spawn).mockImplementation((command, args) => {
      if (command === 'adb') {
        if (args[0] === 'devices') {
          return Promise.resolve({ stdout: 'selected-device\tdevice\n', stderr: '' }) as ReturnType<
            typeof spawn
          >;
        }
        expect(args).toEqual(['-s', 'selected-device', 'exec-out', 'screencap', '-p']);
        return Object.assign(Promise.resolve({ stdout: '', stderr: '' }), {
          child: { stdout: Readable.from([adbPng]) },
        }) as ReturnType<typeof spawn>;
      }
      return (async () => {
        expect(await readFile(args[args.indexOf('-i') + 1])).toEqual(adbPng);
        await writeFile(args[args.length - 1], Uint8Array.from(webp));
        return { stdout: '', stderr: '' };
      })() as ReturnType<typeof spawn>;
    });
    await expect(
      captureDeviceRunSessionPreviewAsync({
        runtimePlatform: BuildRuntimePlatform.LINUX,
        device: 'no-device-id',
        captureAndroidScreenshotAsync,
        env: {},
        signal,
        logger,
      })
    ).resolves.toEqual({ image: webp });
    expect(captureAndroidScreenshotAsync).toHaveBeenCalledWith('selected-device', signal);
    expect(jest.mocked(spawn).mock.calls.map(([command]) => command)).toEqual([
      'adb',
      'adb',
      'ffmpeg',
    ]);
    expect(logger.warn).toHaveBeenCalledWith(
      { err: failure },
      expect.stringContaining('capturing it with adb')
    );
    expect(
      (await readdir(os.tmpdir())).filter(name => name.startsWith('session-preview-'))
    ).toEqual([]);
  });

  it('does not fall back to adb when the serve-emu capture fails after the preview stops', async () => {
    const controller = new AbortController();
    jest.mocked(spawn).mockReset();
    await expect(
      captureDeviceRunSessionPreviewAsync({
        runtimePlatform: BuildRuntimePlatform.LINUX,
        device: 'selected-device',
        captureAndroidScreenshotAsync: async () => {
          controller.abort(new Error('session stopped'));
          throw new Error('request aborted');
        },
        env: {},
        signal: controller.signal,
      })
    ).rejects.toThrow('session stopped');
    expect(spawn).not.toHaveBeenCalled();
  });

  it('does not encode a serve-emu capture that finishes after the preview stops', async () => {
    const controller = new AbortController();
    jest.mocked(spawn).mockReset();
    await expect(
      captureDeviceRunSessionPreviewAsync({
        runtimePlatform: BuildRuntimePlatform.LINUX,
        device: 'selected-device',
        captureAndroidScreenshotAsync: async () => {
          controller.abort(new Error('session stopped'));
          return { image: png };
        },
        env: {},
        signal: controller.signal,
      })
    ).rejects.toThrow('session stopped');
    expect(spawn).not.toHaveBeenCalled();
    expect(
      (await readdir(os.tmpdir())).filter(name => name.startsWith('session-preview-'))
    ).toEqual([]);
  });

  it.each(['', 'device-one\tdevice\ndevice-two\tdevice\n'])(
    'skips Android capture when there is no unique device (%j)',
    async stdout => {
      jest.mocked(spawn).mockResolvedValue({ stdout } as Awaited<ReturnType<typeof spawn>>);
      const captureAndroidScreenshotAsync = jest.fn();
      await expect(
        captureDeviceRunSessionPreviewAsync({
          runtimePlatform: BuildRuntimePlatform.LINUX,
          device: 'no-device-id',
          captureAndroidScreenshotAsync,
          env: {},
          signal: new AbortController().signal,
        })
      ).rejects.toThrow('Expected exactly one connected Android device');
      expect(captureAndroidScreenshotAsync).not.toHaveBeenCalled();
      expect(spawn).toHaveBeenCalledTimes(1);
      expect(spawn).toHaveBeenCalledWith('adb', ['devices'], expect.anything());
    }
  );

  it('cleans up temporary files when capture fails', async () => {
    jest.mocked(spawn).mockRejectedValue(new Error('capture failed'));
    await expect(
      captureDeviceRunSessionPreviewAsync({
        runtimePlatform: BuildRuntimePlatform.DARWIN,
        device: 'device',
        captureIosScreenshotAsync: async () => {
          throw new Error('capture failed');
        },
        env: {},
        signal: new AbortController().signal,
      })
    ).rejects.toThrow('capture failed');
    expect(
      (await readdir(os.tmpdir())).filter(name => name.startsWith('session-preview-'))
    ).toEqual([]);
  });
});

describe(ensureMacosPreviewEncoderInstalledAsync, () => {
  const logger = { info: jest.fn() } as unknown as bunyan;

  it.each([true, false])(
    'installs webp only when cwebp is missing (present: %s)',
    async present => {
      jest.mocked(spawn).mockReset();
      jest
        .mocked(spawn)
        .mockImplementation(
          command =>
            (command === 'cwebp' && !present
              ? Promise.reject(new Error('command not found: cwebp'))
              : Promise.resolve({ stdout: '', stderr: '' })) as ReturnType<typeof spawn>
        );
      await ensureMacosPreviewEncoderInstalledAsync({ env: { HOME: '/Users/expo' }, logger });
      const brewCalls = jest.mocked(spawn).mock.calls.filter(([command]) => command === 'brew');
      if (present) {
        expect(brewCalls).toEqual([]);
      } else {
        expect(brewCalls).toEqual([
          [
            'brew',
            ['install', 'webp'],
            {
              env: { HOME: '/Users/expo', HOMEBREW_NO_AUTO_UPDATE: '1' },
              logger,
              detached: true,
            },
          ],
        ]);
      }
    }
  );

  it('does not start a command when setup was already canceled', async () => {
    jest.mocked(spawn).mockReset();
    const controller = new AbortController();
    const reason = new Error('session ended');
    controller.abort(reason);
    await expect(
      ensureMacosPreviewEncoderInstalledAsync({ env: {}, logger, signal: controller.signal })
    ).rejects.toBe(reason);
    expect(spawn).not.toHaveBeenCalled();
    expect(getEventListeners(controller.signal, 'abort')).toEqual([]);
  });

  it.each(['cwebp', 'brew'])(
    'rejects a canceled caller at once, stops %s, and never starts another command',
    async command => {
      jest.mocked(spawn).mockReset();
      const controller = new AbortController();
      const child = { pid: 12345, kill: jest.fn() };
      const killed = jest.spyOn(processes, 'killProcessGroup').mockImplementation(() => {});
      const closeError = new Error(`${command} closed after cancellation`);
      let entered!: () => void;
      const commandEntered = new Promise<void>(resolve => {
        entered = resolve;
      });
      let close!: (error: Error) => void;
      jest.mocked(spawn).mockImplementation(current => {
        if (current !== command) {
          return Promise.reject(new Error('cwebp missing')) as ReturnType<typeof spawn>;
        }
        entered();
        return Object.assign(
          new Promise((_, reject) => {
            close = reject;
          }),
          { child }
        ) as unknown as ReturnType<typeof spawn>;
      });
      const reason = new Error('session ended');
      const result = ensureMacosPreviewEncoderInstalledAsync({
        env: {},
        logger,
        signal: controller.signal,
      });
      try {
        await commandEntered;
        controller.abort(reason);
        // The caller does not wait for the command to close.
        await expect(result).rejects.toBe(reason);
        expect(killed).toHaveBeenCalledWith(child, 'SIGKILL');
        expect(jest.mocked(spawn).mock.calls.at(-1)).toEqual([
          command,
          command === 'cwebp' ? ['-version'] : ['install', 'webp'],
          expect.objectContaining({ detached: true }),
        ]);
        expect(jest.mocked(spawn).mock.calls.every(([, , options]) => !options?.signal)).toBe(true);
      } finally {
        close(closeError);
        await new Promise(resolve => setImmediate(resolve));
        killed.mockRestore();
      }
      expect(spawn).toHaveBeenCalledTimes(command === 'cwebp' ? 1 : 2);
      expect(getEventListeners(controller.signal, 'abort')).toEqual([]);
    }
  );

  it('rejects an installation failure and removes its abort listeners', async () => {
    jest.mocked(spawn).mockReset();
    const controller = new AbortController();
    const failure = new Error('brew failed');
    jest.mocked(spawn).mockRejectedValue(failure);
    await expect(
      ensureMacosPreviewEncoderInstalledAsync({ env: {}, logger, signal: controller.signal })
    ).rejects.toBe(failure);
    expect(getEventListeners(controller.signal, 'abort')).toEqual([]);
  });

  it('shares one install between callers and keeps it when only one caller is canceled', async () => {
    jest.mocked(spawn).mockReset();
    let finishInstall!: () => void;
    jest.mocked(spawn).mockImplementation(
      command =>
        (command === 'cwebp'
          ? Promise.reject(new Error('cwebp missing'))
          : Object.assign(
              new Promise(resolve => {
                finishInstall = () => resolve({ stdout: '', stderr: '' });
              }),
              { child: { pid: 12345 } }
            )) as unknown as ReturnType<typeof spawn>
    );
    const killed = jest.spyOn(processes, 'killProcessGroup').mockImplementation(() => {});
    try {
      const preview = new AbortController();
      const reason = new Error('preview ended');
      const previewSetup = ensureMacosPreviewEncoderInstalledAsync({
        env: {},
        logger,
        signal: preview.signal,
      });
      const copiesSetup = ensureMacosPreviewEncoderInstalledAsync({ env: {}, logger });
      await new Promise(resolve => setImmediate(resolve));
      preview.abort(reason);
      await expect(previewSetup).rejects.toBe(reason);
      expect(killed).not.toHaveBeenCalled();
      finishInstall();
      await expect(copiesSetup).resolves.toBeUndefined();
      expect(jest.mocked(spawn).mock.calls.map(([command]) => command)).toEqual(['cwebp', 'brew']);
      expect(getEventListeners(preview.signal, 'abort')).toEqual([]);
    } finally {
      killed.mockRestore();
    }
  });

  it('rejects the last canceled caller at once, and the next install waits for the stopped brew', async () => {
    jest.mocked(spawn).mockReset();
    let exitBrew!: (error: Error) => void;
    jest.mocked(spawn).mockImplementation(
      command =>
        (command === 'cwebp'
          ? Promise.reject(new Error('cwebp missing'))
          : Object.assign(
              new Promise((_resolve, reject) => {
                exitBrew = reject;
              }),
              { child: { pid: 12345 } }
            )) as unknown as ReturnType<typeof spawn>
    );
    const killed = jest.spyOn(processes, 'killProcessGroup').mockImplementation(() => {});
    try {
      const preview = new AbortController();
      const copies = new AbortController();
      const previewSetup = ensureMacosPreviewEncoderInstalledAsync({
        env: {},
        logger,
        signal: preview.signal,
      });
      const copiesSetup = ensureMacosPreviewEncoderInstalledAsync({
        env: {},
        logger,
        signal: copies.signal,
      });
      await new Promise(resolve => setImmediate(resolve));
      preview.abort(new Error('preview ended'));
      await expect(previewSetup).rejects.toThrow('preview ended');
      expect(killed).not.toHaveBeenCalled();

      // The setup deadline of the last caller fires while brew still runs.
      const deadline = new DOMException('The operation timed out.', 'TimeoutError');
      copies.abort(deadline);
      await expect(copiesSetup).rejects.toBe(deadline);
      expect(killed).toHaveBeenCalledTimes(1);
      expect(killed).toHaveBeenCalledWith({ pid: 12345 }, 'SIGKILL');
      expect(getEventListeners(copies.signal, 'abort')).toEqual([]);

      // The stopped brew has not exited yet, so the next caller waits for it.
      let nextSettled = false;
      const nextSetup = ensureMacosPreviewEncoderInstalledAsync({ env: {}, logger }).finally(() => {
        nextSettled = true;
      });
      await new Promise(resolve => setImmediate(resolve));
      expect(nextSettled).toBe(false);
      expect(jest.mocked(spawn).mock.calls.map(([command]) => command)).toEqual(['cwebp', 'brew']);

      jest.mocked(spawn).mockResolvedValue({ stdout: '', stderr: '' } as never);
      exitBrew(new Error('brew killed'));
      await expect(nextSetup).resolves.toBeUndefined();
      expect(jest.mocked(spawn).mock.calls.map(([command]) => command)).toEqual([
        'cwebp',
        'brew',
        'cwebp',
      ]);
    } finally {
      killed.mockRestore();
    }
  });

  it('starts no install when the caller is canceled as its wait for a stopped install ends', async () => {
    jest.mocked(spawn).mockReset();
    let exitBrew!: (error: Error) => void;
    jest.mocked(spawn).mockImplementation(
      command =>
        (command === 'cwebp'
          ? Promise.reject(new Error('cwebp missing'))
          : Object.assign(
              new Promise((_resolve, reject) => {
                exitBrew = reject;
              }),
              { child: { pid: 12345 } }
            )) as unknown as ReturnType<typeof spawn>
    );
    const killed = jest.spyOn(processes, 'killProcessGroup').mockImplementation(() => {});
    try {
      const first = new AbortController();
      const firstSetup = ensureMacosPreviewEncoderInstalledAsync({
        env: {},
        logger,
        signal: first.signal,
      });
      void firstSetup.catch(() => {});
      await new Promise(resolve => setImmediate(resolve));
      first.abort(new Error('session ended'));

      const next = new AbortController();
      const reason = new Error('next caller canceled');
      // The caller is canceled right after its wait for the stopped install ends.
      const removeEventListener = next.signal.removeEventListener.bind(next.signal);
      jest
        .spyOn(next.signal, 'removeEventListener')
        .mockImplementation((...args: Parameters<AbortSignal['removeEventListener']>) => {
          removeEventListener(...args);
          next.abort(reason);
        });
      let outcome: unknown;
      void ensureMacosPreviewEncoderInstalledAsync({
        env: {},
        logger,
        signal: next.signal,
      }).then(
        () => {
          outcome = 'resolved';
        },
        error => {
          outcome = error;
        }
      );
      await new Promise(resolve => setImmediate(resolve));
      expect(outcome).toBeUndefined();

      exitBrew(new Error('brew killed'));
      await new Promise(resolve => setImmediate(resolve));
      expect(outcome).toBe(reason);
      expect(jest.mocked(spawn).mock.calls.map(([command]) => command)).toEqual(['cwebp', 'brew']);
      expect(getEventListeners(next.signal, 'abort')).toEqual([]);
    } finally {
      killed.mockRestore();
    }
  });

  it('starts a new install only after a stopped install has exited', async () => {
    jest.mocked(spawn).mockReset();
    let exitBrew!: (error: Error) => void;
    jest.mocked(spawn).mockImplementation(
      command =>
        (command === 'cwebp'
          ? Promise.reject(new Error('cwebp missing'))
          : Object.assign(
              new Promise((_resolve, reject) => {
                exitBrew = reject;
              }),
              { child: { pid: 12345 } }
            )) as unknown as ReturnType<typeof spawn>
    );
    const killed = jest.spyOn(processes, 'killProcessGroup').mockImplementation(() => {});
    try {
      const first = new AbortController();
      const firstSetup = ensureMacosPreviewEncoderInstalledAsync({
        env: {},
        logger,
        signal: first.signal,
      });
      void firstSetup.catch(() => {});
      await new Promise(resolve => setImmediate(resolve));
      first.abort(new Error('session ended'));
      await new Promise(resolve => setImmediate(resolve));
      expect(killed).toHaveBeenCalledTimes(1);

      const nextSetup = ensureMacosPreviewEncoderInstalledAsync({ env: {}, logger });
      await new Promise(resolve => setImmediate(resolve));
      // The stopped brew still runs, so the next caller waits for it to exit.
      expect(jest.mocked(spawn).mock.calls.map(([command]) => command)).toEqual(['cwebp', 'brew']);

      jest.mocked(spawn).mockResolvedValue({ stdout: '', stderr: '' } as never);
      exitBrew(new Error('brew killed'));
      await expect(firstSetup).rejects.toThrow();
      await expect(nextSetup).resolves.toBeUndefined();
      expect(jest.mocked(spawn).mock.calls.map(([command]) => command)).toEqual([
        'cwebp',
        'brew',
        'cwebp',
      ]);
    } finally {
      killed.mockRestore();
    }
  });

  it('stops waiting for a stopped install to exit when the next caller is canceled', async () => {
    jest.mocked(spawn).mockReset();
    let exitBrew!: (error: Error) => void;
    jest.mocked(spawn).mockImplementation(
      command =>
        (command === 'cwebp'
          ? Promise.reject(new Error('cwebp missing'))
          : Object.assign(
              new Promise((_resolve, reject) => {
                exitBrew = reject;
              }),
              { child: { pid: 12345 } }
            )) as unknown as ReturnType<typeof spawn>
    );
    const killed = jest.spyOn(processes, 'killProcessGroup').mockImplementation(() => {});
    try {
      const first = new AbortController();
      const firstSetup = ensureMacosPreviewEncoderInstalledAsync({
        env: {},
        logger,
        signal: first.signal,
      });
      void firstSetup.catch(() => {});
      await new Promise(resolve => setImmediate(resolve));
      first.abort(new Error('session ended'));

      const next = new AbortController();
      const reason = new Error('next caller canceled');
      const nextSetup = ensureMacosPreviewEncoderInstalledAsync({
        env: {},
        logger,
        signal: next.signal,
      });
      await new Promise(resolve => setImmediate(resolve));
      next.abort(reason);
      await expect(nextSetup).rejects.toBe(reason);
      expect(jest.mocked(spawn)).toHaveBeenCalledTimes(2);
      exitBrew(new Error('brew killed'));
      await expect(firstSetup).rejects.toThrow();
      expect(getEventListeners(next.signal, 'abort')).toEqual([]);
    } finally {
      killed.mockRestore();
    }
  });

  it('removes its abort listener after a successful probe', async () => {
    jest.mocked(spawn).mockReset();
    jest.mocked(spawn).mockResolvedValue({ stdout: '', stderr: '' } as never);
    const controller = new AbortController();
    await ensureMacosPreviewEncoderInstalledAsync({ env: {}, logger, signal: controller.signal });
    expect(getEventListeners(controller.signal, 'abort')).toEqual([]);
  });
});
