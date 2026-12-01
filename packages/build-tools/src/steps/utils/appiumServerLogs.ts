import { SystemError, formatBytes } from '@expo/eas-build-job';
import { type bunyan } from '@expo/logger';
import { createReadStream } from 'node:fs';
import { stat } from 'node:fs/promises';
import path from 'node:path';

import { type CustomBuildContext } from '../../customBuildContext';
import { Sentry } from '../../sentry';
import { uploadDeviceRunSessionArtifactAsync } from './deviceRunSessionArtifacts';

export const APPIUM_SERVER_LOG_FILENAME = 'appium-server.log';
// Keep job console output at `error` while recording incoming HTTP requests, driver progress,
// warnings, and errors to the log file at `info` (verified against Appium 3's logsink/schema).
export const APPIUM_SERVER_LOG_LEVEL = 'error:info';
export const MAX_APPIUM_SERVER_LOG_BYTES = 20 * 1024 * 1024;

const UPLOAD_TIMEOUT_MS = 30_000;

export const APPIUM_SERVER_LOG_FILTER_RULES = [
  {
    // Appium's express-logging emits `--> METHOD URL <body>` at `info` (with optional ANSI color
    // escapes before Winston strips colors for the file transport). Redact request bodies so typed
    // text (sendKeys/actions), clipboard contents, and capability values stay out of the artifact,
    // while preserving the method, path, response lines (`<--`), and driver progress logs.
    pattern:
      '^((?:\\x1b\\[[0-9;]*m)*-->(?:\\x1b\\[[0-9;]*m)*\\s+(?:\\x1b\\[[0-9;]*m)*[A-Z]+(?:\\x1b\\[[0-9;]*m)*\\s+(?:\\x1b\\[[0-9;]*m)*[^\\s\\x1b]+(?:\\x1b\\[[0-9;]*m)*)\\s+(?:\\x1b\\[[0-9;]*m)*[^\\s\\x1b].*$',
    flags: 's',
    replacer: '$1 [REDACTED]',
  },
] as const;

export const APPIUM_SERVER_LOG_FILTERS = JSON.stringify(APPIUM_SERVER_LOG_FILTER_RULES);

/**
 * Upload a finalized Appium server log file as a device run session artifact, retaining up to the
 * last `maxBytes` bytes. Never rejects: upload failures are logged and reported to Sentry without
 * failing the session.
 */
export async function uploadAppiumServerLogAsync(
  ctx: CustomBuildContext,
  {
    deviceRunSessionId,
    filePath,
    platform,
    logger,
    maxBytes = MAX_APPIUM_SERVER_LOG_BYTES,
    signal,
  }: {
    deviceRunSessionId: string;
    filePath: string;
    platform: 'iOS' | 'Android';
    logger: bunyan;
    maxBytes?: number;
    signal?: AbortSignal;
  }
): Promise<boolean> {
  if (maxBytes <= 0) {
    throw new SystemError(`Appium server log size limit must be positive; received ${maxBytes}.`);
  }
  const logDirectory = path.dirname(filePath);
  try {
    let originalSizeBytes: number;
    try {
      ({ size: originalSizeBytes } = await stat(filePath));
    } catch (err) {
      if ((err as NodeJS.ErrnoException)?.code === 'ENOENT') {
        return false;
      }
      throw err;
    }
    if (originalSizeBytes === 0) {
      return false;
    }

    const offset = Math.max(0, originalSizeBytes - maxBytes);
    const size = originalSizeBytes - offset;
    const truncated = offset > 0;
    const truncationNote = truncated ? `; truncated, last ${formatBytes(size)} retained` : '';

    const readController = new AbortController();
    const uploadSignal = AbortSignal.any([
      readController.signal,
      AbortSignal.timeout(UPLOAD_TIMEOUT_MS),
      ...(signal ? [signal] : []),
    ]);

    await uploadDeviceRunSessionArtifactAsync(ctx, {
      deviceRunSessionId,
      artifactId: APPIUM_SERVER_LOG_FILENAME,
      name: `Appium server log (${APPIUM_SERVER_LOG_FILENAME}${truncationNote})`,
      filename: APPIUM_SERVER_LOG_FILENAME,
      kind: 'simulator-log',
      metadata: {
        __eas_type: 'simulator-log',
        platform: platform.toLowerCase(),
        source: 'appium-server',
        scope: 'appium-process',
        originalSizeBytes,
        // Retain the newest bytes so the tail around failure or disconnect is preserved.
        omittedBytes: offset,
        truncated,
      },
      size,
      openStream: () =>
        createReadStream(filePath, { start: offset, end: originalSizeBytes - 1 }).on(
          'error',
          err => {
            // An HTTP error aborts one request body, not the remaining upload attempts.
            if (err.name !== 'AbortError') {
              readController.abort(err);
            }
          }
        ),
      signal: uploadSignal,
      attempts: 2,
    });

    logger.info(`Uploaded Appium server log (${formatBytes(size)}${truncationNote}).`);
    return true;
  } catch (err) {
    const error = sanitizeLogError(err, logDirectory);
    Sentry.capture('Could not upload the Appium server log', error, { level: 'warning' });
    logger.warn({ err: error }, 'Could not upload the Appium server log.');
    return false;
  }
}

function sanitizeLogError(err: unknown, logDirectory: string): Error {
  const error = err instanceof Error ? err : new SystemError(String(err));
  if (logDirectory && error.message.includes(logDirectory)) {
    return new SystemError(error.message.replaceAll(logDirectory, '<redacted>'));
  }
  return error;
}
