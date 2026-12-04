import { SystemError, formatBytes } from '@expo/eas-build-job';
import { type bunyan } from '@expo/logger';
import { randomUUID } from 'node:crypto';
import { createReadStream, createWriteStream } from 'node:fs';
import { mkdtemp, rm, stat } from 'node:fs/promises';
import fetch from 'node-fetch';
import os from 'node:os';
import path from 'node:path';
import { pipeline } from 'node:stream/promises';
import { setTimeout as sleepAsync } from 'node:timers/promises';
import { z } from 'zod';

import { CustomBuildContext } from '../../customBuildContext';
import { Sentry } from '../../sentry';
import {
  type ArtifactUploadRequest,
  DeviceRunSessionArtifactRejectedError,
  uploadDeviceRunSessionArtifactAsync,
} from './deviceRunSessionArtifacts';
import { createScreenshotMetadataAsync } from './deviceRunSessionScreenshotMetadata';
import {
  type ScreenshotThumbnailEncoder,
  type ScreenshotThumbnails,
  createScreenshotThumbnails,
  uploadDeviceRunSessionScreenshotAsync,
} from './deviceRunSessionScreenshotThumbnails';

const AGENT_DEVICE_ARTIFACT_UPLOAD_POLL_INTERVAL_MS = 5_000;
const AGENT_DEVICE_ARTIFACT_CLEANUP_TIMEOUT_MS = 30_000;

const AgentDeviceArtifactSchema = z.object({
  id: z.string(),
  artifactType: z.string().nullish(),
  filename: z.string(),
  // Display rotation of a screenshot. An unknown value is dropped so it cannot block the upload.
  displayRotation: z
    .enum(['portrait', 'portrait-upside-down', 'landscape-left', 'landscape-right'])
    .nullish()
    .catch(undefined),
});
const AgentDeviceArtifactsListResponseSchema = z.object({
  artifacts: z.array(AgentDeviceArtifactSchema),
});

export type AgentDeviceArtifact = z.infer<typeof AgentDeviceArtifactSchema>;

class AgentDeviceArtifactsUnsupportedError extends SystemError {
  constructor() {
    super('agent-device daemon does not expose artifact inventory.');
  }
}

export async function pollAgentDeviceArtifactsForUploadAsync(
  ctx: CustomBuildContext,
  {
    deviceRunSessionId,
    daemonUrl,
    daemonToken,
    logger,
    signal,
    stopPollingSignal,
    thumbnailEncoder,
  }: {
    deviceRunSessionId: string;
    daemonUrl: string;
    daemonToken: string;
    logger: bunyan;
    signal?: AbortSignal;
    stopPollingSignal?: AbortSignal;
    thumbnailEncoder?: ScreenshotThumbnailEncoder;
  }
): Promise<void> {
  logger.info('Started polling agent-device daemon for artifacts.');
  const finishedArtifactIds = new Set<string>();
  const uploadRequests = new Map<string, ArtifactUploadRequest>();
  const thumbnails = thumbnailEncoder
    ? createScreenshotThumbnails(ctx, { ...thumbnailEncoder, logger })
    : undefined;
  let listArtifactsErrorCount = 0;

  // Ending normal polling must not cancel a transfer that the session already produced.
  const cleanup = new AbortController();
  const transferSignal = stopPollingSignal
    ? AbortSignal.any([cleanup.signal, ...(signal ? [signal] : [])])
    : signal;
  const pollingSignal = stopPollingSignal
    ? AbortSignal.any([stopPollingSignal, ...(signal ? [signal] : [])])
    : signal;
  let cleanupTimer: NodeJS.Timeout | undefined;
  const startCleanupDeadline = (): void => {
    cleanupTimer ??= setTimeout(() => cleanup.abort(), AGENT_DEVICE_ARTIFACT_CLEANUP_TIMEOUT_MS);
  };
  stopPollingSignal?.addEventListener('abort', startCleanupDeadline, { once: true });
  if (stopPollingSignal?.aborted) {
    startCleanupDeadline();
  }

  try {
    for (;;) {
      const finalInventory = stopPollingSignal?.aborted;
      if (transferSignal?.aborted) {
        return;
      }
      try {
        const artifacts = await listAgentDeviceArtifactsAsync({
          daemonUrl,
          daemonToken,
          signal: transferSignal,
        });
        listArtifactsErrorCount = 0;
        for (const artifact of artifacts) {
          if (finishedArtifactIds.has(artifact.id)) {
            continue;
          }
          const request = uploadRequests.get(artifact.id) ?? { idempotencyKey: randomUUID() };
          uploadRequests.set(artifact.id, request);
          try {
            await uploadAgentDeviceArtifactAsync(ctx, {
              deviceRunSessionId,
              daemonUrl,
              daemonToken,
              artifact,
              request,
              logger,
              signal: transferSignal,
              ...(thumbnails ? { thumbnails } : {}),
            });
            finishedArtifactIds.add(artifact.id);
            uploadRequests.delete(artifact.id);
          } catch (err) {
            if (transferSignal?.aborted) {
              return;
            }
            if (err instanceof DeviceRunSessionArtifactRejectedError) {
              finishedArtifactIds.add(artifact.id);
              uploadRequests.delete(artifact.id);
            }
            const error = err instanceof Error ? err : new Error(String(err));
            Sentry.capture('Could not upload agent-device remote session artifact', error);
            logger.warn({ err: error }, 'Could not upload agent-device remote session artifact.');
          }
        }
      } catch (err) {
        if (transferSignal?.aborted) {
          return;
        }
        if (err instanceof AgentDeviceArtifactsUnsupportedError) {
          logger.warn(
            'agent-device daemon does not expose artifact inventory; remote session artifact uploads are disabled.'
          );
          return;
        }
        const error = err instanceof Error ? err : new Error(String(err));
        listArtifactsErrorCount += 1;
        // The final inventory has no later retry, so always report its failure.
        if (finalInventory || listArtifactsErrorCount % 5 === 0) {
          Sentry.capture('Could not list agent-device remote session artifacts', error);
          logger.warn(
            { err: error, failedArtifactListCount: listArtifactsErrorCount },
            'Could not list agent-device remote session artifacts.'
          );
        }
      }
      if (finalInventory) {
        return;
      }
      await sleepAsync(AGENT_DEVICE_ARTIFACT_UPLOAD_POLL_INTERVAL_MS, undefined, {
        signal: pollingSignal,
      }).catch(error => {
        if (!pollingSignal?.aborted) {
          throw error;
        }
      });
    }
  } finally {
    clearTimeout(cleanupTimer);
    stopPollingSignal?.removeEventListener('abort', startCleanupDeadline);
    if (cleanup.signal.aborted) {
      logger.warn(
        'Timed out draining agent-device artifacts; some session artifacts may not have been uploaded.'
      );
    }
    // The copies are optional, so they get no time after a canceled or timed-out drain.
    await thumbnails?.closeAsync(transferSignal?.aborted ? 0 : undefined);
  }
}

export async function listAgentDeviceArtifactsAsync({
  daemonUrl,
  daemonToken,
  signal,
}: {
  daemonUrl: string;
  daemonToken: string;
  signal?: AbortSignal;
}): Promise<AgentDeviceArtifact[]> {
  const response = await fetch(new URL('/artifacts', daemonUrl).toString(), {
    ...(signal ? { signal } : {}),
    headers: { Authorization: `Bearer ${daemonToken}` },
  });
  if (response.status === 404) {
    throw new AgentDeviceArtifactsUnsupportedError();
  }
  if (!response.ok) {
    throw new SystemError(
      `Failed to list agent-device artifacts: ${response.status} ${response.statusText}`
    );
  }
  const result = AgentDeviceArtifactsListResponseSchema.safeParse(await response.json());
  if (!result.success) {
    throw new SystemError(`Invalid agent-device artifacts response: ${result.error.message}`);
  }
  return result.data.artifacts;
}

export async function uploadAgentDeviceArtifactAsync(
  ctx: CustomBuildContext,
  {
    deviceRunSessionId,
    daemonUrl,
    daemonToken,
    artifact,
    request,
    logger,
    signal,
    thumbnails,
  }: {
    deviceRunSessionId: string;
    daemonUrl: string;
    daemonToken: string;
    artifact: AgentDeviceArtifact;
    request: ArtifactUploadRequest;
    logger: bunyan;
    signal?: AbortSignal;
    thumbnails?: ScreenshotThumbnails;
  }
): Promise<void> {
  signal?.throwIfAborted();
  logger.info(`Downloading artifact ${artifact.filename}.`);
  const temporaryDirectory = await mkdtemp(path.join(os.tmpdir(), 'agent-device-artifact-'));
  try {
    const temporaryArtifactPath = path.join(temporaryDirectory, path.basename(artifact.filename));
    await downloadAgentDeviceArtifactToFileAsync({
      artifact,
      daemonUrl,
      daemonToken,
      destinationPath: temporaryArtifactPath,
      signal,
    });
    const { size } = await stat(temporaryArtifactPath);
    const display = artifact.displayRotation
      ? { displayRotation: artifact.displayRotation }
      : undefined;
    const upload = {
      deviceRunSessionId,
      artifactId: artifact.id,
      name: `${artifact.filename} (${artifact.id})`,
      filename: artifact.filename,
      kind: artifact.artifactType ?? undefined,
      size,
      ...(signal ? { signal } : {}),
    };
    if (artifact.artifactType === 'screenshot') {
      logger.info(`Uploading artifact ${artifact.filename} (${formatBytes(size)}).`);
      await uploadDeviceRunSessionScreenshotAsync(ctx, {
        ...upload,
        file: temporaryArtifactPath,
        createMetadataAsync: () =>
          createScreenshotMetadataAsync(temporaryArtifactPath, {
            source: 'agent-device',
            ...display,
            logger,
          }),
        request,
        ...(thumbnails ? { thumbnails } : {}),
      });
      return;
    }
    request.metadata ??= display;
    logger.info(`Uploading artifact ${artifact.filename} (${formatBytes(size)}).`);
    await uploadDeviceRunSessionArtifactAsync(ctx, {
      ...upload,
      ...(request.metadata ? { metadata: request.metadata } : {}),
      openStream: () => createReadStream(temporaryArtifactPath),
      idempotencyKey: request.idempotencyKey,
    });
  } finally {
    await rm(temporaryDirectory, { recursive: true, force: true });
  }
}

async function downloadAgentDeviceArtifactToFileAsync({
  artifact,
  daemonUrl,
  daemonToken,
  destinationPath,
  signal,
}: {
  artifact: AgentDeviceArtifact;
  daemonUrl: string;
  daemonToken: string;
  destinationPath: string;
  signal?: AbortSignal;
}): Promise<void> {
  const response = await fetch(
    new URL(`/artifacts/${encodeURIComponent(artifact.id)}`, daemonUrl).toString(),
    {
      headers: { Authorization: `Bearer ${daemonToken}` },
      ...(signal ? { signal } : {}),
    }
  );
  if (!response.ok) {
    throw new SystemError(
      `Failed to download agent-device artifact ${artifact.id}: ${response.status} ${response.statusText}`
    );
  }
  if (!response.body) {
    throw new SystemError(
      `Agent-device artifact ${artifact.id} response did not include a readable body.`
    );
  }
  if (signal) {
    await pipeline(response.body, createWriteStream(destinationPath), { signal });
  } else {
    await pipeline(response.body, createWriteStream(destinationPath));
  }
}
