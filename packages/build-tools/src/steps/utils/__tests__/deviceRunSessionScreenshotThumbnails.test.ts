import type { bunyan } from '@expo/logger';
import { BuildRuntimePlatform } from '@expo/steps';
import spawn from '@expo/turtle-spawn';
import { existsSync } from 'node:fs';
import fsPromises, { mkdtemp, readFile, rm, stat, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';

import type { CustomBuildContext } from '../../../customBuildContext';
import { uploadDeviceRunSessionArtifactAsync } from '../deviceRunSessionArtifacts';
import { ensureMacosPreviewEncoderInstalledAsync } from '../deviceRunSessionPreview';
import { createScreenshotMetadataAsync } from '../deviceRunSessionScreenshotMetadata';
import {
  type ScreenshotThumbnails,
  createScreenshotThumbnails,
  uploadDeviceRunSessionScreenshotAsync,
} from '../deviceRunSessionScreenshotThumbnails';

jest.mock('@expo/turtle-spawn');
jest.mock('../deviceRunSessionArtifacts');
jest.mock('../deviceRunSessionPreview');
jest.mock('../deviceRunSessionScreenshotMetadata');

// The tests run on memfs, which supports hard links.
const actualLink = fsPromises.link;
const ctx = {} as CustomBuildContext;
const logger = { info: jest.fn(), warn: jest.fn() } as unknown as bunyan;
const env = { PATH: '/opt/homebrew/bin:/usr/bin' };
const COPY_WARNING =
  'Could not create or upload a small copy of a screenshot. The website shows the full screenshot.';
let directory: string;
let uploaded: { filename: string; content: string }[];
let encodedSources: string[];
let queues: ScreenshotThumbnails[];
let link: jest.SpiedFunction<typeof fsPromises.link>;
let makeTemporaryDirectory: jest.SpiedFunction<typeof fsPromises.mkdtemp>;

function createQueue(
  runtimePlatform = BuildRuntimePlatform.DARWIN,
  signal?: AbortSignal
): ScreenshotThumbnails {
  const queue = createScreenshotThumbnails(ctx, {
    runtimePlatform,
    env,
    logger,
    ...(signal ? { signal } : {}),
  });
  queues.push(queue);
  return queue;
}

async function screenshotOptions(index = 1, width = 1179) {
  const file = path.join(directory, `screenshot-${index}.png`);
  await writeFile(file, `png-content-${index}`);
  return {
    file,
    deviceRunSessionId: 'session-id',
    artifactId: `artifact-${index}`,
    name: `Screenshot ${index}`,
    filename: `screenshot-${index}.png`,
    kind: 'screenshot',
    size: 13,
    createMetadataAsync: async () => ({
      __eas_type: 'screenshot',
      source: 'manual' as const,
      width,
      height: 2556,
    }),
    attempts: 3,
  };
}

function uploadCalls() {
  return jest.mocked(uploadDeviceRunSessionArtifactAsync).mock.calls.map(([, options]) => options);
}

beforeEach(async () => {
  jest.clearAllMocks();
  link = jest.spyOn(fsPromises, 'link');
  makeTemporaryDirectory = jest.spyOn(fsPromises, 'mkdtemp');
  directory = await mkdtemp(path.join(os.tmpdir(), 'screenshot-thumbnails-test-'));
  uploaded = [];
  encodedSources = [];
  queues = [];
  jest.mocked(ensureMacosPreviewEncoderInstalledAsync).mockResolvedValue(undefined);
  jest.mocked(spawn).mockImplementation((async (_command: string, args: string[]) => {
    const input = args.includes('-o') ? args[args.indexOf('-o') - 1] : args[args.indexOf('-i') + 1];
    const output = args.includes('-o') ? args[args.indexOf('-o') + 1] : args.at(-1)!;
    encodedSources.push(input);
    await writeFile(output, `webp-of-${await readFile(input, 'utf8')}`);
    return { stdout: '', stderr: '' };
  }) as unknown as typeof spawn);
  jest
    .mocked(createScreenshotMetadataAsync)
    .mockResolvedValue({ source: 'manual', width: 480, height: 1041 });
  jest
    .mocked(uploadDeviceRunSessionArtifactAsync)
    .mockImplementation(async (_ctx, { filename, openStream }) => {
      const chunks: Buffer[] = [];
      for await (const chunk of openStream()) {
        chunks.push(Buffer.from(chunk));
      }
      uploaded.push({ filename, content: Buffer.concat(chunks).toString() });
    });
});

afterEach(async () => {
  await Promise.all(queues.map(queue => queue.closeAsync(0)));
  link.mockRestore();
  makeTemporaryDirectory.mockRestore();
  await rm(directory, { recursive: true, force: true });
});

it('uploads only the screenshot when no queue is given', async () => {
  await uploadDeviceRunSessionScreenshotAsync(ctx, await screenshotOptions());

  expect(uploadCalls()).toEqual([
    {
      deviceRunSessionId: 'session-id',
      artifactId: 'artifact-1',
      name: 'Screenshot 1',
      filename: 'screenshot-1.png',
      kind: 'screenshot',
      size: 13,
      metadata: { __eas_type: 'screenshot', source: 'manual', width: 1179, height: 2556 },
      attempts: 3,
      idempotencyKey: expect.any(String),
      openStream: expect.any(Function),
    },
  ]);
});

it('makes no copy of a screenshot that is already 480 px wide or less', async () => {
  const thumbnails = createQueue();
  await uploadDeviceRunSessionScreenshotAsync(ctx, {
    ...(await screenshotOptions(1, 480)),
    thumbnails,
  });
  await thumbnails.closeAsync();

  expect(spawn).not.toHaveBeenCalled();
  expect(uploaded).toEqual([{ filename: 'screenshot-1.png', content: 'png-content-1' }]);
});

it('uploads a WebP copy made with cwebp on macOS and links it with a shared key', async () => {
  const thumbnails = createQueue();
  await uploadDeviceRunSessionScreenshotAsync(ctx, { ...(await screenshotOptions()), thumbnails });
  await thumbnails.closeAsync();

  expect(ensureMacosPreviewEncoderInstalledAsync).toHaveBeenCalledWith({
    env,
    logger,
    signal: expect.any(AbortSignal),
  });
  expect(spawn).toHaveBeenCalledWith(
    'cwebp',
    [
      '-quiet',
      '-q',
      '70',
      '-resize',
      '480',
      '0',
      expect.any(String),
      '-o',
      expect.stringMatching(/\.webp$/),
    ],
    expect.objectContaining({
      env,
      stdio: 'pipe',
      timeout: 10_000,
      signal: expect.any(AbortSignal),
    })
  );
  expect(uploaded).toEqual([
    { filename: 'screenshot-1.png', content: 'png-content-1' },
    { filename: 'screenshot-1.thumbnail.webp', content: 'webp-of-png-content-1' },
  ]);
  const [screenshot, thumbnail] = uploadCalls();
  const thumbnailKey = screenshot.metadata?.thumbnailKey;
  expect(thumbnailKey).toEqual(expect.any(String));
  expect(screenshot.metadata).toEqual({
    __eas_type: 'screenshot',
    source: 'manual',
    width: 1179,
    height: 2556,
    thumbnailKey,
  });
  expect(thumbnail).toEqual({
    deviceRunSessionId: 'session-id',
    artifactId: 'artifact-1-thumbnail',
    name: 'Screenshot 1 thumbnail',
    filename: 'screenshot-1.thumbnail.webp',
    kind: 'screenshot-thumbnail',
    size: 'webp-of-png-content-1'.length,
    metadata: {
      __eas_type: 'screenshot-thumbnail',
      source: 'manual',
      width: 480,
      height: 1041,
      thumbnailKey,
    },
    attempts: 1,
    signal: expect.any(AbortSignal),
    openStream: expect.any(Function),
  });
});

it('sends the same metadata and key again when it retries a screenshot', async () => {
  const thumbnails = createQueue();
  const options = await screenshotOptions();
  const createMetadataAsync = jest.fn(options.createMetadataAsync);
  const request = { idempotencyKey: 'idempotency-key' };
  jest
    .mocked(uploadDeviceRunSessionArtifactAsync)
    .mockRejectedValueOnce(new Error('upload failed'));

  await expect(
    uploadDeviceRunSessionScreenshotAsync(ctx, {
      ...options,
      createMetadataAsync,
      request,
      thumbnails,
    })
  ).rejects.toThrow('upload failed');
  await uploadDeviceRunSessionScreenshotAsync(ctx, {
    ...options,
    createMetadataAsync,
    request,
    thumbnails,
  });
  await thumbnails.closeAsync();

  expect(createMetadataAsync).toHaveBeenCalledTimes(1);
  const [failed, retried, thumbnail] = uploadCalls();
  expect(failed.idempotencyKey).toBe('idempotency-key');
  expect(retried.idempotencyKey).toBe('idempotency-key');
  expect(retried.metadata).toEqual(failed.metadata);
  expect(thumbnail.metadata?.thumbnailKey).toBe(failed.metadata?.thumbnailKey);
});

it('encodes the WebP copy with FFmpeg on Linux', async () => {
  const thumbnails = createQueue(BuildRuntimePlatform.LINUX);
  await uploadDeviceRunSessionScreenshotAsync(ctx, { ...(await screenshotOptions()), thumbnails });
  await thumbnails.closeAsync();

  expect(ensureMacosPreviewEncoderInstalledAsync).not.toHaveBeenCalled();
  expect(spawn).toHaveBeenCalledWith(
    'ffmpeg',
    [
      '-nostdin',
      '-y',
      '-i',
      expect.any(String),
      '-vf',
      'scale=480:-1',
      '-frames:v',
      '1',
      '-c:v',
      'libwebp',
      '-quality',
      '70',
      expect.stringMatching(/\.webp$/),
    ],
    expect.objectContaining({ env })
  );
  expect(uploaded.map(({ filename }) => filename)).toEqual([
    'screenshot-1.png',
    'screenshot-1.thumbnail.webp',
  ]);
});

it('gives the WebP copy of a WebP screenshot its own local file', async () => {
  const thumbnails = createQueue(BuildRuntimePlatform.LINUX);
  const options = await screenshotOptions();
  const file = path.join(directory, 'screen.webp');
  await writeFile(file, 'webp-screenshot');
  await uploadDeviceRunSessionScreenshotAsync(ctx, {
    ...options,
    file,
    filename: 'screen.webp',
    thumbnails,
  });
  await thumbnails.closeAsync();

  const [[, args]] = jest.mocked(spawn).mock.calls as unknown as [string, string[]][];
  const input = args[args.indexOf('-i') + 1];
  expect(input).toMatch(/\.webp$/);
  expect(args.at(-1)).toMatch(/\.thumbnail\.webp$/);
  expect(args.at(-1)).not.toBe(input);
  expect(uploaded).toEqual([
    { filename: 'screen.webp', content: 'webp-screenshot' },
    { filename: 'screen.thumbnail.webp', content: 'webp-of-webp-screenshot' },
  ]);
});

it('keeps its own copy of the screenshot, so the caller can remove the file at once', async () => {
  const thumbnails = createQueue();
  const options = await screenshotOptions();
  await uploadDeviceRunSessionScreenshotAsync(ctx, { ...options, thumbnails });
  await rm(options.file);
  await thumbnails.closeAsync();

  expect(uploaded.at(-1)).toEqual({
    filename: 'screenshot-1.thumbnail.webp',
    content: 'webp-of-png-content-1',
  });
  expect(encodedSources).toHaveLength(1);
  expect(encodedSources[0]).not.toBe(options.file);
  expect(existsSync(encodedSources[0])).toBe(false);
});

it('does not delay the next screenshot while a copy stalls', async () => {
  const thumbnails = createQueue();
  let copyUploadStarted!: () => void;
  const copyUploadStartedPromise = new Promise<void>(resolve => {
    copyUploadStarted = resolve;
  });
  jest
    .mocked(uploadDeviceRunSessionArtifactAsync)
    .mockImplementation(async (_ctx, { filename, signal }) => {
      if (!filename.endsWith('.thumbnail.webp')) {
        uploaded.push({ filename, content: '' });
        return;
      }
      copyUploadStarted();
      // The copy upload stalls until the queue is closed.
      await new Promise((_resolve, reject) => {
        signal?.addEventListener('abort', () => reject(signal.reason), { once: true });
      });
    });

  await uploadDeviceRunSessionScreenshotAsync(ctx, {
    ...(await screenshotOptions(1)),
    thumbnails,
  });
  await copyUploadStartedPromise;
  await uploadDeviceRunSessionScreenshotAsync(ctx, {
    ...(await screenshotOptions(2)),
    thumbnails,
  });

  expect(uploaded.map(({ filename }) => filename)).toEqual([
    'screenshot-1.png',
    'screenshot-2.png',
  ]);
  await thumbnails.closeAsync(10);
  expect(logger.info).toHaveBeenCalledWith(
    'Cancelled 2 small screenshot copies at the end of the session. The website shows the full screenshots.'
  );
  expect(logger.warn).not.toHaveBeenCalled();
  expect(encodedSources).toHaveLength(1);
});

it('skips one copy that cannot be encoded and makes the next one', async () => {
  const thumbnails = createQueue();
  const encode = jest.mocked(spawn).getMockImplementation()!;
  jest.mocked(spawn).mockRejectedValueOnce(new Error('cwebp: cannot read input'));
  jest.mocked(spawn).mockImplementation(encode);

  await uploadDeviceRunSessionScreenshotAsync(ctx, { ...(await screenshotOptions(1)), thumbnails });
  await uploadDeviceRunSessionScreenshotAsync(ctx, { ...(await screenshotOptions(2)), thumbnails });
  await thumbnails.closeAsync();

  expect(uploaded.map(({ filename }) => filename)).toEqual([
    'screenshot-1.png',
    'screenshot-2.png',
    'screenshot-2.thumbnail.webp',
  ]);
  expect(logger.warn).toHaveBeenCalledTimes(1);
  expect(logger.warn).toHaveBeenCalledWith(
    expect.objectContaining({ artifactId: 'artifact-1' }),
    COPY_WARNING
  );
});

it('stops making copies with one warning when the encoder command is missing', async () => {
  const thumbnails = createQueue(BuildRuntimePlatform.LINUX);
  jest
    .mocked(spawn)
    .mockRejectedValue(
      Object.assign(new Error('spawn ffmpeg ENOENT'), { code: 'ENOENT', syscall: 'spawn ffmpeg' })
    );

  await uploadDeviceRunSessionScreenshotAsync(ctx, { ...(await screenshotOptions(1)), thumbnails });
  await uploadDeviceRunSessionScreenshotAsync(ctx, { ...(await screenshotOptions(2)), thumbnails });
  await thumbnails.closeAsync();
  await uploadDeviceRunSessionScreenshotAsync(ctx, { ...(await screenshotOptions(3)), thumbnails });

  expect(uploaded.map(({ filename }) => filename)).toEqual([
    'screenshot-1.png',
    'screenshot-2.png',
    'screenshot-3.png',
  ]);
  expect(spawn).toHaveBeenCalledTimes(1);
  expect(logger.warn).toHaveBeenCalledTimes(1);
  expect(logger.warn).toHaveBeenCalledWith(
    expect.objectContaining({ err: expect.any(Error) }),
    'FFmpeg is not available. The website shows full screenshots for this session.'
  );
});

it('installs cwebp once and stops making copies with one warning when it cannot', async () => {
  const thumbnails = createQueue();
  jest
    .mocked(ensureMacosPreviewEncoderInstalledAsync)
    .mockRejectedValue(new Error('brew install webp failed'));

  await uploadDeviceRunSessionScreenshotAsync(ctx, { ...(await screenshotOptions(1)), thumbnails });
  await uploadDeviceRunSessionScreenshotAsync(ctx, { ...(await screenshotOptions(2)), thumbnails });
  await thumbnails.closeAsync();

  expect(ensureMacosPreviewEncoderInstalledAsync).toHaveBeenCalledTimes(1);
  expect(spawn).not.toHaveBeenCalled();
  expect(uploaded.map(({ filename }) => filename)).toEqual([
    'screenshot-1.png',
    'screenshot-2.png',
  ]);
  expect(logger.warn).toHaveBeenCalledTimes(1);
  expect(logger.warn).toHaveBeenCalledWith(
    expect.objectContaining({ err: expect.any(Error) }),
    'Could not install cwebp. The website shows full screenshots for this session.'
  );
});

it('keeps the display rotation in the metadata of the copy', async () => {
  const thumbnails = createQueue();
  await uploadDeviceRunSessionScreenshotAsync(ctx, {
    ...(await screenshotOptions()),
    createMetadataAsync: async () => ({
      source: 'agent-device' as const,
      width: 2556,
      height: 1179,
      displayRotation: 'landscape-left',
    }),
    thumbnails,
  });
  await thumbnails.closeAsync();

  expect(createScreenshotMetadataAsync).toHaveBeenCalledWith(expect.stringMatching(/\.webp$/), {
    source: 'agent-device',
    displayRotation: 'landscape-left',
    logger,
  });
});

it('does not fail the screenshot upload when the copy cannot be uploaded', async () => {
  const thumbnails = createQueue();
  jest
    .mocked(uploadDeviceRunSessionArtifactAsync)
    .mockResolvedValueOnce(undefined)
    .mockRejectedValueOnce(new Error('upload failed'));

  await expect(
    uploadDeviceRunSessionScreenshotAsync(ctx, { ...(await screenshotOptions()), thumbnails })
  ).resolves.toBeUndefined();
  await thumbnails.closeAsync();

  expect(uploadDeviceRunSessionArtifactAsync).toHaveBeenCalledTimes(2);
  expect(logger.warn).toHaveBeenCalledWith(
    expect.objectContaining({ artifactId: 'artifact-1' }),
    COPY_WARNING
  );
});

it('makes no copy when the screenshot upload fails', async () => {
  const thumbnails = createQueue();
  jest.mocked(uploadDeviceRunSessionArtifactAsync).mockRejectedValue(new Error('upload failed'));

  await expect(
    uploadDeviceRunSessionScreenshotAsync(ctx, { ...(await screenshotOptions()), thumbnails })
  ).rejects.toThrow('upload failed');
  await thumbnails.closeAsync();

  expect(uploadDeviceRunSessionArtifactAsync).toHaveBeenCalledTimes(1);
  expect(spawn).not.toHaveBeenCalled();
});

it('makes no copy after the screenshot upload is aborted', async () => {
  const thumbnails = createQueue();
  const controller = new AbortController();
  jest.mocked(uploadDeviceRunSessionArtifactAsync).mockImplementation(async () => {
    controller.abort();
  });

  await uploadDeviceRunSessionScreenshotAsync(ctx, {
    ...(await screenshotOptions()),
    signal: controller.signal,
    thumbnails,
  });
  await thumbnails.closeAsync();

  expect(uploadDeviceRunSessionArtifactAsync).toHaveBeenCalledTimes(1);
  expect(spawn).not.toHaveBeenCalled();
});

/** Makes `link` wait until the returned function is called. */
function stallLinks(): { links: [string, string][]; release: () => void } {
  const links: [string, string][] = [];
  let release!: () => void;
  const released = new Promise<void>(resolve => {
    release = resolve;
  });
  link.mockImplementation(async (existingPath, newPath) => {
    links.push([String(existingPath), String(newPath)]);
    await released;
    await actualLink(existingPath, newPath);
  });
  return { links, release };
}

function queueJob(file: string, index: number) {
  return {
    file,
    thumbnailKey: `key-${index}`,
    artifact: {
      deviceRunSessionId: 'session-id',
      artifactId: `artifact-${index}`,
      name: `Screenshot ${index}`,
      filename: `screenshot-${index}.png`,
      kind: 'screenshot',
      size: 13,
    },
    metadata: { source: 'manual' as const, width: 1179, height: 2556 },
  };
}

it('does not queue a copy for a caller that has already stopped waiting', async () => {
  const thumbnails = createQueue();
  const file = path.join(directory, 'screenshot.png');
  await writeFile(file, 'png');
  const stopped = new AbortController();
  stopped.abort();

  await thumbnails.addAsync({ ...queueJob(file, 1), signal: stopped.signal });
  await thumbnails.closeAsync();

  expect(link).not.toHaveBeenCalled();
  expect(spawn).not.toHaveBeenCalled();
});

it('hard-links the screenshot into the queue instead of copying it', async () => {
  const thumbnails = createQueue();
  const options = await screenshotOptions();
  const { ino } = await stat(options.file);
  const encodedInodes: number[] = [];
  const encode = jest.mocked(spawn).getMockImplementation()!;
  jest.mocked(spawn).mockImplementation((async (command: string, args: string[], opts: never) => {
    encodedInodes.push((await stat(args[args.indexOf('-o') - 1])).ino);
    return await encode(command, args, opts);
  }) as unknown as typeof spawn);

  await uploadDeviceRunSessionScreenshotAsync(ctx, { ...options, thumbnails });
  await thumbnails.closeAsync();

  expect(link).toHaveBeenCalledTimes(1);
  expect(encodedInodes).toEqual([ino]);
});

it('stops waiting for a stalled link when the drain aborts, and the next screenshot uploads', async () => {
  const thumbnails = createQueue();
  const { links, release } = stallLinks();
  const drain = new AbortController();

  const first = uploadDeviceRunSessionScreenshotAsync(ctx, {
    ...(await screenshotOptions(1)),
    thumbnails,
    signal: drain.signal,
  });
  await new Promise(resolve => setImmediate(resolve));
  expect(links).toHaveLength(1);
  drain.abort();
  await first;
  link.mockImplementation(actualLink);
  await uploadDeviceRunSessionScreenshotAsync(ctx, { ...(await screenshotOptions(2)), thumbnails });

  expect(uploaded.map(({ filename }) => filename)).toEqual([
    'screenshot-1.png',
    'screenshot-2.png',
  ]);
  release();
  await thumbnails.closeAsync();
  expect(logger.warn).not.toHaveBeenCalled();
});

it.each([0, 20])(
  'does not wait past its timeout for a stalled link, which cleans up when it finishes (timeout=%i)',
  async timeoutMs => {
    const thumbnails = createQueue();
    const { links, release } = stallLinks();
    const file = path.join(directory, 'screenshot.png');
    await writeFile(file, 'png');

    const adding = thumbnails.addAsync(queueJob(file, 1));
    await new Promise(resolve => setImmediate(resolve));
    await thumbnails.closeAsync(timeoutMs);

    // The link is still in progress, so the queue directory is still there.
    const [[, target]] = links;
    expect(existsSync(path.dirname(target))).toBe(true);
    release();
    await adding;

    expect(existsSync(target)).toBe(false);
    expect(existsSync(path.dirname(target))).toBe(false);
    expect(spawn).not.toHaveBeenCalled();
    expect(logger.warn).not.toHaveBeenCalled();
  }
);

it('counts links in progress against the queue limit when many screenshots arrive at once', async () => {
  const thumbnails = createQueue(BuildRuntimePlatform.LINUX);
  const { links, release } = stallLinks();
  const files = await Promise.all(
    Array.from({ length: 60 }, async (_, index) => {
      const file = path.join(directory, `screenshot-${index}.png`);
      await writeFile(file, `png-${index}`);
      return file;
    })
  );

  const adding = Promise.all(
    files.map((file, index) => thumbnails.addAsync(queueJob(file, index)))
  );
  await new Promise(resolve => setImmediate(resolve));
  expect(links).toHaveLength(50);
  release();
  await adding;
  await thumbnails.closeAsync(0);

  expect(link).toHaveBeenCalledTimes(50);
  expect(logger.warn).toHaveBeenCalledWith(
    'Skipped 10 small screenshot copies because 50 copies were waiting. The website shows the full screenshots.'
  );
});

it('skips copies with one warning when the screenshot cannot be linked into the queue', async () => {
  const thumbnails = createQueue();
  link.mockRejectedValue(Object.assign(new Error('cross-device link'), { code: 'EXDEV' }));

  await uploadDeviceRunSessionScreenshotAsync(ctx, { ...(await screenshotOptions(1)), thumbnails });
  await uploadDeviceRunSessionScreenshotAsync(ctx, { ...(await screenshotOptions(2)), thumbnails });
  await thumbnails.closeAsync();

  expect(uploaded.map(({ filename }) => filename)).toEqual([
    'screenshot-1.png',
    'screenshot-2.png',
  ]);
  expect(spawn).not.toHaveBeenCalled();
  expect(logger.warn).toHaveBeenCalledTimes(1);
  expect(logger.warn).toHaveBeenCalledWith(
    expect.objectContaining({ err: expect.objectContaining({ code: 'EXDEV' }) }),
    'Could not queue a small copy of a screenshot. The website shows the full screenshot.'
  );
});

it('creates the queue directory again after it could not be created', async () => {
  const thumbnails = createQueue();
  makeTemporaryDirectory.mockRejectedValueOnce(new Error('no space left on device'));

  await uploadDeviceRunSessionScreenshotAsync(ctx, { ...(await screenshotOptions(1)), thumbnails });
  await uploadDeviceRunSessionScreenshotAsync(ctx, { ...(await screenshotOptions(2)), thumbnails });
  await thumbnails.closeAsync();

  expect(uploaded.map(({ filename }) => filename)).toEqual([
    'screenshot-1.png',
    'screenshot-2.png',
    'screenshot-2.thumbnail.webp',
  ]);
  expect(logger.warn).toHaveBeenCalledTimes(1);
});

/** Makes every copy upload wait until it is canceled. */
function stallCopyUploads(): Promise<void> {
  return new Promise<void>(resolve => {
    jest
      .mocked(uploadDeviceRunSessionArtifactAsync)
      .mockImplementation(async (_ctx, { filename, signal }) => {
        if (!filename.endsWith('.thumbnail.webp')) {
          uploaded.push({ filename, content: '' });
          return;
        }
        resolve();
        await new Promise((_resolve, reject) => {
          signal?.addEventListener('abort', () => reject(signal.reason), { once: true });
        });
      });
  });
}

it('cancels the copies at once when closed with no wait', async () => {
  const thumbnails = createQueue();
  const copyUploadStarted = stallCopyUploads();
  await uploadDeviceRunSessionScreenshotAsync(ctx, { ...(await screenshotOptions()), thumbnails });
  await copyUploadStarted;

  const startedAt = Date.now();
  await thumbnails.closeAsync(0);

  expect(Date.now() - startedAt).toBeLessThan(1_000);
  expect(logger.info).toHaveBeenCalledWith(
    'Cancelled 1 small screenshot copy at the end of the session. The website shows the full screenshots.'
  );
  expect(logger.warn).not.toHaveBeenCalled();
});

it('ends the wait at shutdown when the job is canceled', async () => {
  const job = new AbortController();
  const thumbnails = createQueue(BuildRuntimePlatform.DARWIN, job.signal);
  const copyUploadStarted = stallCopyUploads();
  await uploadDeviceRunSessionScreenshotAsync(ctx, { ...(await screenshotOptions()), thumbnails });
  await copyUploadStarted;

  const startedAt = Date.now();
  const closing = thumbnails.closeAsync();
  await new Promise(resolve => setTimeout(resolve, 20));
  job.abort();
  await closing;

  // The default wait is 10 s.
  expect(Date.now() - startedAt).toBeLessThan(1_000);
  expect(logger.warn).not.toHaveBeenCalled();
});

it('makes no copies after the job is canceled', async () => {
  const job = new AbortController();
  const thumbnails = createQueue(BuildRuntimePlatform.DARWIN, job.signal);
  job.abort();

  await uploadDeviceRunSessionScreenshotAsync(ctx, { ...(await screenshotOptions()), thumbnails });
  await thumbnails.closeAsync();

  expect(link).not.toHaveBeenCalled();
  expect(spawn).not.toHaveBeenCalled();
});

it('gives each copy 30 s, then skips it and makes the next one', async () => {
  // On Linux, the copy deadline is the only timeout.
  const thumbnails = createQueue(BuildRuntimePlatform.LINUX);
  const deadline = new AbortController();
  const timeout = jest.spyOn(AbortSignal, 'timeout').mockReturnValueOnce(deadline.signal);
  const copyUploadStarted = stallCopyUploads();
  try {
    await uploadDeviceRunSessionScreenshotAsync(ctx, {
      ...(await screenshotOptions(1)),
      thumbnails,
    });
    await copyUploadStarted;
    jest.mocked(uploadDeviceRunSessionArtifactAsync).mockImplementation(async (_ctx, options) => {
      uploaded.push({ filename: options.filename, content: '' });
    });
    await uploadDeviceRunSessionScreenshotAsync(ctx, {
      ...(await screenshotOptions(2)),
      thumbnails,
    });
    deadline.abort(new Error('deadline'));
    await thumbnails.closeAsync();
    expect(timeout).toHaveBeenCalledWith(30_000);
  } finally {
    timeout.mockRestore();
  }

  expect(logger.warn).toHaveBeenCalledWith(
    expect.objectContaining({ artifactId: 'artifact-1' }),
    COPY_WARNING
  );
  expect(uploaded.map(({ filename }) => filename)).toEqual([
    'screenshot-1.png',
    'screenshot-2.png',
    'screenshot-2.thumbnail.webp',
  ]);
});

it('gives the copies no time at close after a producer skipped the wait', async () => {
  const thumbnails = createQueue();
  const copyUploadStarted = stallCopyUploads();
  await uploadDeviceRunSessionScreenshotAsync(ctx, { ...(await screenshotOptions()), thumbnails });
  await copyUploadStarted;

  thumbnails.skipCloseWait();
  // A shared queue stays open until its owner closes it.
  await uploadDeviceRunSessionScreenshotAsync(ctx, {
    ...(await screenshotOptions(2)),
    thumbnails,
  });
  const startedAt = Date.now();
  await thumbnails.closeAsync();

  // The default wait is 10 s.
  expect(Date.now() - startedAt).toBeLessThan(1_000);
  expect(link).toHaveBeenCalledTimes(2);
  expect(logger.info).toHaveBeenCalledWith(
    'Cancelled 2 small screenshot copies at the end of the session. The website shows the full screenshots.'
  );
});

it('stops waiting for a stalled cwebp install and makes no copies, with one warning', async () => {
  const thumbnails = createQueue();
  const setupDeadline = new AbortController();
  const timeout = jest.spyOn(AbortSignal, 'timeout').mockReturnValueOnce(setupDeadline.signal);
  jest.mocked(ensureMacosPreviewEncoderInstalledAsync).mockImplementation(
    ({ signal }) =>
      new Promise((_resolve, reject) => {
        signal?.addEventListener('abort', () => reject(signal.reason), { once: true });
      })
  );
  try {
    await uploadDeviceRunSessionScreenshotAsync(ctx, {
      ...(await screenshotOptions(1)),
      thumbnails,
    });
    await uploadDeviceRunSessionScreenshotAsync(ctx, {
      ...(await screenshotOptions(2)),
      thumbnails,
    });
    expect(timeout).toHaveBeenCalledWith(5 * 60_000);
    setupDeadline.abort(new DOMException('The operation timed out.', 'TimeoutError'));
    await waitForAsync(() => jest.mocked(logger.warn).mock.calls.length > 0);
  } finally {
    timeout.mockRestore();
  }

  // The queued screenshot links are removed before the session ends.
  const targets = link.mock.calls.map(([, target]) => String(target));
  expect(targets).toHaveLength(2);
  await waitForAsync(() => targets.every(target => !existsSync(target)));
  await uploadDeviceRunSessionScreenshotAsync(ctx, { ...(await screenshotOptions(3)), thumbnails });
  await thumbnails.closeAsync();

  expect(ensureMacosPreviewEncoderInstalledAsync).toHaveBeenCalledTimes(1);
  expect(spawn).not.toHaveBeenCalled();
  expect(link).toHaveBeenCalledTimes(2);
  expect(logger.warn).toHaveBeenCalledTimes(1);
  expect(logger.warn).toHaveBeenCalledWith(
    expect.objectContaining({ err: expect.objectContaining({ name: 'TimeoutError' }) }),
    'Could not install cwebp. The website shows full screenshots for this session.'
  );
});

it('logs one warning and still resolves when it cannot remove its files', async () => {
  const thumbnails = createQueue();
  const actualRm = fsPromises.rm;
  const removeFile = jest.spyOn(fsPromises, 'rm').mockImplementation(async (target, options) => {
    if (String(target).startsWith(directory)) {
      await actualRm(target, options);
      return;
    }
    throw Object.assign(new Error('read-only file system'), { code: 'EROFS' });
  });
  try {
    await uploadDeviceRunSessionScreenshotAsync(ctx, {
      ...(await screenshotOptions()),
      thumbnails,
    });
    await expect(thumbnails.closeAsync()).resolves.toBeUndefined();
  } finally {
    removeFile.mockRestore();
  }

  expect(uploaded.map(({ filename }) => filename)).toEqual([
    'screenshot-1.png',
    'screenshot-1.thumbnail.webp',
  ]);
  expect(logger.warn).toHaveBeenCalledTimes(1);
  expect(logger.warn).toHaveBeenCalledWith(
    expect.objectContaining({ err: expect.objectContaining({ code: 'EROFS' }) }),
    'Could not remove a temporary screenshot copy file.'
  );
});

it.each([0, 10])(
  'does not wait for a stalled file removal of the running copy at close (timeout=%i)',
  async timeoutMs => {
    const thumbnails = createQueue(BuildRuntimePlatform.LINUX);
    const actualRm = fsPromises.rm;
    let removalStarted!: () => void;
    const removalStartedPromise = new Promise<void>(resolve => {
      removalStarted = resolve;
    });
    let releaseRemovals!: () => void;
    const removalsReleased = new Promise<void>(resolve => {
      releaseRemovals = resolve;
    });
    const removeFile = jest.spyOn(fsPromises, 'rm').mockImplementation(async (target, options) => {
      // Only the files of the queue stall, not the files of the test.
      if (!String(target).startsWith(directory)) {
        removalStarted();
        await removalsReleased;
      }
      await actualRm(target, options);
    });
    try {
      await uploadDeviceRunSessionScreenshotAsync(ctx, {
        ...(await screenshotOptions()),
        thumbnails,
      });
      await removalStartedPromise;
      const [[, target]] = link.mock.calls;
      const queueDirectory = path.dirname(String(target));

      const startedAt = Date.now();
      const closed = await Promise.race([
        thumbnails.closeAsync(timeoutMs).then(() => true),
        new Promise<boolean>(resolve => setTimeout(() => resolve(false), 1_000)),
      ]);
      expect(closed).toBe(true);
      expect(Date.now() - startedAt).toBeLessThan(500);
      expect(existsSync(queueDirectory)).toBe(true);

      releaseRemovals();
      await waitForAsync(() => !existsSync(queueDirectory));
      expect(existsSync(String(target))).toBe(false);
    } finally {
      releaseRemovals();
      removeFile.mockRestore();
    }

    expect(uploaded.map(({ filename }) => filename)).toEqual([
      'screenshot-1.png',
      'screenshot-1.thumbnail.webp',
    ]);
    expect(logger.warn).not.toHaveBeenCalled();
  }
);

async function waitForAsync(condition: () => boolean): Promise<void> {
  for (let attempt = 0; !condition(); attempt++) {
    if (attempt > 100) {
      throw new Error('The condition was not met.');
    }
    await new Promise(resolve => setTimeout(resolve, 5));
  }
}
