import type { bunyan } from '@expo/logger';
import { BuildRuntimePlatform, type BuildStepEnv } from '@expo/steps';
import spawn from '@expo/turtle-spawn';
import { randomUUID } from 'node:crypto';
import { createReadStream } from 'node:fs';
import { link, mkdtemp, rm, stat } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';

import type { CustomBuildContext } from '../../customBuildContext';
import {
  type ArtifactMetadata,
  type ArtifactUploadRequest,
  uploadDeviceRunSessionArtifactAsync,
} from './deviceRunSessionArtifacts';
import { ensureMacosPreviewEncoderInstalledAsync } from './deviceRunSessionPreview';
import {
  type ScreenshotMetadata,
  createScreenshotMetadataAsync,
} from './deviceRunSessionScreenshotMetadata';

export const SCREENSHOT_THUMBNAIL_KIND = 'screenshot-thumbnail';
const THUMBNAIL_MAX_WIDTH = 480;
const THUMBNAIL_QUALITY = 70;
const THUMBNAIL_ENCODE_TIMEOUT_MS = 10_000;
// A copy is optional, so it gets one attempt with this deadline for its encode and upload.
const THUMBNAIL_DEADLINE_MS = 30_000;
// At shutdown, the queue gets this long to finish. Then it cancels the copies that remain.
const THUMBNAIL_CLOSE_TIMEOUT_MS = 10_000;
// A first `brew install webp` can take minutes. After this, the session makes no more copies.
const THUMBNAIL_ENCODER_SETUP_TIMEOUT_MS = 5 * 60_000;
// Each queued copy keeps a hard link to its screenshot on disk until it is processed.
const MAX_QUEUED_THUMBNAILS = 50;

/** The runtime that encodes thumbnails: `cwebp` on macOS, FFmpeg with libwebp on Linux. */
export type ScreenshotThumbnailEncoder = {
  runtimePlatform: BuildRuntimePlatform;
  env: BuildStepEnv;
};

type ThumbnailArtifact = Omit<ArtifactMetadata, 'metadata'>;

/** The upload state of one screenshot, kept between its attempts. */
export type ScreenshotUploadRequest = ArtifactUploadRequest & {
  screenshot?: ScreenshotMetadata & Record<string, unknown>;
};

type ThumbnailJob = {
  source: string;
  thumbnailKey: string;
  artifact: ThumbnailArtifact;
  metadata: ScreenshotMetadata;
};

/**
 * A queue that makes the small WebP copies of the screenshots of one session. It runs separately
 * from the screenshot uploads, so a slow copy never delays a screenshot. It makes one copy at a
 * time. A copy that cannot be made is skipped, and the website then shows the full screenshot.
 */
export type ScreenshotThumbnails = {
  /**
   * Hard-links the screenshot file into the queue and returns. The file can be removed after this.
   * When `signal` aborts, it stops waiting for the link and the copy is usually skipped.
   */
  addAsync(job: {
    file: string;
    thumbnailKey: string;
    artifact: ThumbnailArtifact;
    metadata: ScreenshotMetadata;
    signal?: AbortSignal;
  }): Promise<void>;
  /**
   * A producer that shares the queue calls this when its screenshot drain is canceled or times
   * out, instead of closing the queue. The owner's `closeAsync` then gives the copies no time.
   */
  skipCloseWait(): void;
  /**
   * Waits up to `timeoutMs` for the queue, then cancels the copies that remain. Never rejects. It
   * does not wait longer for a copy or link in progress, or for the removal of the files. The last
   * of them to finish removes the files.
   */
  closeAsync(timeoutMs?: number): Promise<void>;
};

/**
 * Creates the copy queue of one session. Create one per session: its producers share it, and its
 * owner closes it after their screenshot uploads finish. When `signal` (the job cancellation)
 * aborts, the queue cancels its copies at once, also during the wait in `closeAsync`.
 */
export function createScreenshotThumbnails(
  ctx: CustomBuildContext,
  {
    runtimePlatform,
    env,
    logger,
    signal: jobSignal,
  }: ScreenshotThumbnailEncoder & { logger: bunyan; signal?: AbortSignal }
): ScreenshotThumbnails {
  const controller = new AbortController();
  const queue: ThumbnailJob[] = [];
  // Adds that are linking their file. They count against MAX_QUEUED_THUMBNAILS.
  const staging = new Set<Promise<void>>();
  let directory: Promise<string> | undefined;
  let encoderReady: Promise<void> | undefined;
  let running: Promise<void> | undefined;
  let accepting = true;
  let disabled = false;
  let stagingWarned = false;
  let cleanupWarned = false;
  let skippedAsFull = 0;
  let skipWait = false;
  let closed = false;
  let closeTask: Promise<void> | undefined;
  let cleanup: Promise<void> | undefined;

  const onJobAbort = (): void => controller.abort();
  jobSignal?.addEventListener('abort', onJobAbort, { once: true });
  if (jobSignal?.aborted) {
    controller.abort();
  }

  // Cleanup is best effort. A file that cannot be removed only logs a warning, once per session.
  const removeAsync = async (target: string, recursive = false): Promise<void> => {
    try {
      await rm(target, { force: true, recursive });
    } catch (err) {
      if (!cleanupWarned) {
        cleanupWarned = true;
        logger.warn({ err, path: target }, 'Could not remove a temporary screenshot copy file.');
      }
    }
  };

  const removeQueuedFilesAsync = async (): Promise<void> => {
    await Promise.all(queue.splice(0).map(job => removeAsync(job.source)));
  };

  const removeDirectoryAsync = async (): Promise<void> => {
    const created = directory && (await directory.catch(() => undefined));
    if (created) {
      await removeAsync(created, true);
    }
  };

  // After close, the last of the running copy and the links in progress removes the directory
  // and the files in it. `closeAsync` does not wait for this, so a stalled removal cannot hold up
  // the end of the session.
  const cleanUpAfterCloseAsync = async (): Promise<void> => {
    if (closed && !running && staging.size === 0) {
      cleanup ??= removeDirectoryAsync();
    }
    await cleanup;
  };

  const disableAsync = async (err: unknown, message: string): Promise<void> => {
    if (!disabled) {
      disabled = true;
      logger.warn({ err }, message);
    }
    await removeQueuedFilesAsync();
  };

  const stageAsync = async (
    { file, thumbnailKey, artifact, metadata }: Omit<ThumbnailJob, 'source'> & { file: string },
    signal: AbortSignal | undefined
  ): Promise<void> => {
    let source: string | undefined;
    try {
      // A failed mkdtemp is not kept, so the next add tries again.
      directory ??= mkdtemp(path.join(os.tmpdir(), 'screenshot-thumbnails-')).catch(err => {
        directory = undefined;
        throw err;
      });
      const target = path.join(await directory, `${thumbnailKey}${path.extname(file)}`);
      // A hard link takes the same short time for any file size, so it does not hold up the next
      // screenshot. The screenshot files and this directory are all under os.tmpdir().
      await link(file, target);
      source = target;
      if (!accepting || disabled || controller.signal.aborted) {
        await removeAsync(source);
        return;
      }
      queue.push({ source, thumbnailKey, artifact, metadata });
      startRunning();
    } catch (err) {
      if (source) {
        await removeAsync(source);
      }
      // A caller that stopped waiting may already have removed its file.
      if (!stagingWarned && !signal?.aborted) {
        stagingWarned = true;
        logger.warn(
          { err, file },
          'Could not queue a small copy of a screenshot. The website shows the full screenshot.'
        );
      }
    }
  };

  const processAsync = async (job: ThumbnailJob): Promise<void> => {
    // A WebP screenshot is staged as `<key>.webp`, so the copy needs another name.
    const thumbnail = path.join(path.dirname(job.source), `${job.thumbnailKey}.thumbnail.webp`);
    try {
      if (runtimePlatform === BuildRuntimePlatform.DARWIN) {
        // Homebrew's FFmpeg has no libwebp, so macOS uses cwebp. The session preview shares this
        // install, but the copies do not depend on the preview. A stalled install stops only this
        // queue's wait. The install keeps running while another caller still waits for it.
        encoderReady ??= ensureMacosPreviewEncoderInstalledAsync({
          env,
          logger,
          signal: AbortSignal.any([
            controller.signal,
            AbortSignal.timeout(THUMBNAIL_ENCODER_SETUP_TIMEOUT_MS),
          ]),
        });
        try {
          await encoderReady;
        } catch (err) {
          if (!controller.signal.aborted) {
            await disableAsync(
              err,
              'Could not install cwebp. The website shows full screenshots for this session.'
            );
          }
          return;
        }
      }
      const signal = AbortSignal.any([
        controller.signal,
        AbortSignal.timeout(THUMBNAIL_DEADLINE_MS),
      ]);
      await encodeThumbnailAsync(job.source, thumbnail, { runtimePlatform, env, signal });
      const metadata = await createScreenshotMetadataAsync(thumbnail, {
        source: job.metadata.source,
        ...(job.metadata.displayRotation ? { displayRotation: job.metadata.displayRotation } : {}),
        logger,
      });
      await uploadDeviceRunSessionArtifactAsync(ctx, {
        ...job.artifact,
        artifactId: `${job.artifact.artifactId}-thumbnail`,
        name: `${job.artifact.name} thumbnail`,
        filename: `${path.parse(job.artifact.filename).name}.thumbnail.webp`,
        kind: SCREENSHOT_THUMBNAIL_KIND,
        metadata: {
          ...metadata,
          __eas_type: SCREENSHOT_THUMBNAIL_KIND,
          thumbnailKey: job.thumbnailKey,
        },
        size: (await stat(thumbnail)).size,
        openStream: () => createReadStream(thumbnail),
        attempts: 1,
        signal,
      });
    } catch (err) {
      if (controller.signal.aborted) {
        return;
      }
      if (isMissingCommandError(err)) {
        await disableAsync(
          err,
          `${encoderName(runtimePlatform)} is not available. The website shows full screenshots for this session.`
        );
        return;
      }
      logger.warn(
        { err, artifactId: job.artifact.artifactId },
        'Could not create or upload a small copy of a screenshot. The website shows the full screenshot.'
      );
    } finally {
      await Promise.all([removeAsync(job.source), removeAsync(thumbnail)]);
    }
  };

  const runAsync = async (): Promise<void> => {
    for (let job = queue.shift(); job; job = queue.shift()) {
      if (disabled || controller.signal.aborted) {
        await removeAsync(job.source);
        continue;
      }
      await processAsync(job);
    }
  };

  const startRunning = (): void => {
    if (running) {
      return;
    }
    running = runAsync()
      .catch(err => {
        logger.warn({ err }, 'The small screenshot copy queue stopped unexpectedly.');
      })
      .finally(() => {
        running = undefined;
        if (queue.length > 0 && !controller.signal.aborted) {
          startRunning();
        }
        void cleanUpAfterCloseAsync();
      });
  };

  return {
    async addAsync({ signal, ...job }) {
      if (!accepting || disabled || controller.signal.aborted || signal?.aborted) {
        return;
      }
      // Reserve the slot before the first await, so adds at the same time cannot pass the limit.
      if (queue.length + staging.size >= MAX_QUEUED_THUMBNAILS) {
        skippedAsFull++;
        return;
      }
      const task: Promise<void> = stageAsync(job, signal).finally(async () => {
        staging.delete(task);
        await cleanUpAfterCloseAsync();
      });
      staging.add(task);
      if (!signal) {
        await task;
        return;
      }
      let onAbort = (): void => {};
      await new Promise<void>(resolve => {
        onAbort = resolve;
        signal.addEventListener('abort', onAbort, { once: true });
        void task.then(resolve);
        if (signal.aborted) {
          resolve();
        }
      });
      signal.removeEventListener('abort', onAbort);
    },
    skipCloseWait() {
      skipWait = true;
    },
    closeAsync(timeoutMs = THUMBNAIL_CLOSE_TIMEOUT_MS) {
      closeTask ??= (async () => {
        accepting = false;
        const waitMs = skipWait ? 0 : timeoutMs;
        if ((running || staging.size > 0) && waitMs > 0 && !controller.signal.aborted) {
          let timer: NodeJS.Timeout | undefined;
          let onAbort = (): void => {};
          let stopped = false;
          // The timeout or a job cancellation ends this wait at once.
          const stop = new Promise<void>(resolve => {
            timer = setTimeout(resolve, waitMs);
            onAbort = resolve;
            controller.signal.addEventListener('abort', onAbort, { once: true });
          }).then(() => {
            stopped = true;
          });
          // A link that finishes starts the queue again, so wait until both are empty.
          while (!stopped && (running || staging.size > 0)) {
            await Promise.race([stop, Promise.all([running, ...staging])]);
          }
          clearTimeout(timer);
          controller.signal.removeEventListener('abort', onAbort);
        }
        const cancelled = queue.length + (running ? 1 : 0);
        controller.abort();
        jobSignal?.removeEventListener('abort', onJobAbort);
        // The directory removal also removes these files.
        queue.splice(0);
        if (cancelled > 0) {
          logger.info(
            `Cancelled ${cancelled} small screenshot ${cancelled === 1 ? 'copy' : 'copies'} at the end of the session. The website shows the full screenshots.`
          );
        }
        if (skippedAsFull > 0) {
          logger.warn(
            `Skipped ${skippedAsFull} small screenshot ${skippedAsFull === 1 ? 'copy' : 'copies'} because ${MAX_QUEUED_THUMBNAILS} copies were waiting. The website shows the full screenshots.`
          );
        }
        closed = true;
        // A copy or link in progress can stall on the file system, so close does not wait for it
        // or for the removal of the files.
        void cleanUpAfterCloseAsync();
      })();
      return closeTask;
    },
  };
}

/**
 * Uploads a screenshot. When it is wider than 480 px and a thumbnail queue is given, the queue
 * then makes and uploads a small WebP copy for the website lists. The copy is a separate
 * `screenshot-thumbnail` artifact. The screenshot and its copy have the same random
 * `metadata.thumbnailKey`, which links them. Only a failed screenshot upload rejects.
 *
 * Give each attempt of one screenshot the same `request`. The first attempt creates the metadata,
 * with the `thumbnailKey`, and keeps it in the request. Each retry then sends the same metadata
 * with the same Idempotency-Key.
 */
export async function uploadDeviceRunSessionScreenshotAsync(
  ctx: CustomBuildContext,
  {
    file,
    createMetadataAsync,
    request = { idempotencyKey: randomUUID() },
    thumbnails,
    attempts,
    signal,
    ...artifact
  }: Omit<ArtifactMetadata, 'metadata'> & {
    file: string;
    createMetadataAsync: () => Promise<ScreenshotMetadata & Record<string, unknown>>;
    request?: ScreenshotUploadRequest;
    thumbnails?: ScreenshotThumbnails;
    attempts?: number;
    signal?: AbortSignal;
  }
): Promise<void> {
  const screenshot = (request.screenshot ??= await createMetadataAsync());
  // A key without a matching copy is safe: the website then shows the full screenshot.
  const metadata = (request.metadata ??=
    thumbnails && screenshot.width && screenshot.width > THUMBNAIL_MAX_WIDTH
      ? { ...screenshot, thumbnailKey: randomUUID() }
      : screenshot);
  await uploadDeviceRunSessionArtifactAsync(ctx, {
    ...artifact,
    ...(attempts ? { attempts } : {}),
    ...(signal ? { signal } : {}),
    metadata,
    idempotencyKey: request.idempotencyKey,
    openStream: () => createReadStream(file),
  });
  const { thumbnailKey } = metadata;
  if (thumbnails && typeof thumbnailKey === 'string' && !signal?.aborted) {
    await thumbnails.addAsync({
      file,
      thumbnailKey,
      artifact,
      metadata: screenshot,
      ...(signal ? { signal } : {}),
    });
  }
}

function encoderName(runtimePlatform: BuildRuntimePlatform): string {
  return runtimePlatform === BuildRuntimePlatform.DARWIN ? 'cwebp' : 'FFmpeg';
}

function isMissingCommandError(err: unknown): boolean {
  const error = err as NodeJS.ErrnoException | undefined;
  return error?.code === 'ENOENT' && (error.syscall?.startsWith('spawn') ?? false);
}

async function encodeThumbnailAsync(
  source: string,
  destination: string,
  {
    runtimePlatform,
    env,
    signal,
  }: ScreenshotThumbnailEncoder & {
    signal: AbortSignal;
  }
): Promise<void> {
  const options = { env, stdio: 'pipe' as const, timeout: THUMBNAIL_ENCODE_TIMEOUT_MS, signal };
  if (runtimePlatform === BuildRuntimePlatform.DARWIN) {
    await spawn(
      'cwebp',
      [
        '-quiet',
        '-q',
        String(THUMBNAIL_QUALITY),
        '-resize',
        String(THUMBNAIL_MAX_WIDTH),
        '0',
        source,
        '-o',
        destination,
      ],
      options
    );
    return;
  }
  await spawn(
    'ffmpeg',
    [
      '-nostdin',
      '-y',
      '-i',
      source,
      '-vf',
      `scale=${THUMBNAIL_MAX_WIDTH}:-1`,
      '-frames:v',
      '1',
      '-c:v',
      'libwebp',
      '-quality',
      String(THUMBNAIL_QUALITY),
      destination,
    ],
    options
  );
}
