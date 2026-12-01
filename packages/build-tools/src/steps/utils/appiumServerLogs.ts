import { SystemError, formatBytes } from '@expo/eas-build-job';
import { type bunyan } from '@expo/logger';
import { createReadStream } from 'node:fs';
import { stat } from 'node:fs/promises';
import path from 'node:path';

import { type CustomBuildContext } from '../../customBuildContext';
import { Sentry } from '../../sentry';
import { uploadDeviceRunSessionArtifactAsync } from './deviceRunSessionArtifacts';

export const APPIUM_SERVER_LOG_FILENAME = 'appium-server.log';
export const APPIUM_SERVER_LOG_FILTERS_FILENAME = 'filters.json';
// Keep job console output at `error` while recording incoming HTTP requests, driver progress,
// warnings, and errors to the log file at `info` (verified against Appium 3's logsink/schema).
export const APPIUM_SERVER_LOG_LEVEL = 'error:info';
export const MAX_APPIUM_SERVER_LOG_BYTES = 20 * 1024 * 1024;

const UPLOAD_TIMEOUT_MS = 30_000;

export type AppiumServerLogFilterRule = {
  readonly pattern: string;
  readonly flags?: string;
  readonly replacer: string;
};

/**
 * Filter rules written to `filters.json` and passed to Appium via `--log-filters <path>`.
 * Appium splits array-valued CLI flags on commas before running its JSON transformer, so these
 * rules must be passed via a JSON file path rather than inline JSON.
 */
export const APPIUM_SERVER_LOG_FILTER_RULES: readonly AppiumServerLogFilterRule[] = [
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
  {
    // Strip query strings from both `-->` request lines and `<--` response lines while preserving
    // HTTP method, path, status, timing, and byte count.
    pattern:
      '^((?:\\x1b\\[[0-9;]*m)*(?:-->|<--)(?:\\x1b\\[[0-9;]*m)*\\s+(?:\\x1b\\[[0-9;]*m)*[A-Z]+(?:\\x1b\\[[0-9;]*m)*\\s+(?:\\x1b\\[[0-9;]*m)*[^\\s\\x1b?]+)\\?[^\\s\\x1b]*',
    replacer: '$1',
  },
  {
    // Strip query strings on relative routes logged by base-driver protocol conversion, route
    // validation, and XCUITest unknown-route WDA proxying.
    pattern:
      "((?:Rewrote the original URL '|to '|unknown route:\\s+[A-Z]+\\s+|from the route:\\s+)/[^\\s'\"?]+)\\?[^\\s'\"]*",
    replacer: '$1',
  },
  {
    // Base-driver logs the full `appium:app` download URL at `info`, which may be a signed URL.
    pattern: "^(Using downloadable app ').*('$)",
    flags: 's',
    replacer: '$1[REDACTED]$2',
  },
  {
    // Base-driver, XCUITest, and `@appium/support` `net.uploadFile` (screen recording upload) can
    // log remote URLs in app cache expiration/reuse and upload lines; redact remote URLs while
    // leaving local file paths visible.
    pattern:
      "((?:The application '|which was cached from '|Uploading '[^']*' of [^']+ size to '))[a-zA-Z][a-zA-Z0-9+.-]*://[^']*(')",
    replacer: '$1[REDACTED]$2',
  },
  {
    // Redact embedded credentials (`scheme://user:pass@host`) in any logged URL (e.g. MJPEG,
    // WebDriverAgent, remote uploads, proxy capabilities).
    pattern: '([a-zA-Z][a-zA-Z0-9+.-]*://)[^\\s\'"<>/\\\\?#\\x1b]+@',
    replacer: '$1[REDACTED]@',
  },
  {
    // Strip query strings and fragments from any logged URL with a scheme (e.g. XCUITest
    // `initialDeeplinkUrl`, Safari initial/current URLs, blacklisted webview URLs, MJPEG/WDA URLs).
    pattern: '([a-zA-Z][a-zA-Z0-9+.-]*://[^\\s\'"<>?#\\x1b]+)[?#][^\\s\'"<>\\x1b]*',
    replacer: '$1',
  },
  {
    // `appium-android-driver` `fastUnlock` logs the ADB lock credential at `info`.
    pattern: "^(Unlocking the device via ADB using \\S+ credential ').*('$)",
    flags: 's',
    replacer: '$1[REDACTED]$2',
  },
  {
    // `appium-android-driver` `pinUnlock`, `pinUnlockWithKeyEvent`, `passwordUnlock`, and
    // `patternUnlock` log the unlock PIN/password/pattern at `info`.
    pattern: '^(Trying to unlock device using (?:pin with keycode|pin|password|pattern)\\s+).*$',
    flags: 's',
    replacer: '$1[REDACTED]',
  },
  {
    // `appium-android-driver` `validateUnlockCapabilities` includes `unlockKey` in validation
    // error messages.
    pattern: "((?:Unlock|unlock) key value ').*?(' (?:must |is \\d+ characters))",
    flags: 's',
    replacer: '$1[REDACTED]$2',
  },
  {
    // Base-driver `JWProxy` logs invalid JSON request body payloads at `warn`.
    pattern: '^(Invalid body payload \\(.*?\\): ).*$',
    flags: 's',
    replacer: '$1[REDACTED]',
  },
];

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
  if (signal?.aborted) {
    return false;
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
    if (signal?.aborted) {
      return false;
    }
    const error = sanitizeAppiumLogError(err, logDirectory);
    Sentry.capture('Could not upload the Appium server log', error, { level: 'warning' });
    logger.warn({ err: error }, 'Could not upload the Appium server log.');
    return false;
  }
}

export function sanitizeAppiumLogError(err: unknown, logDirectory: string): Error {
  const rawMessage = err instanceof Error ? err.message : String(err);
  const sanitizedMessage = logDirectory
    ? rawMessage.replaceAll(logDirectory, '<redacted>')
    : rawMessage;
  const hasLeakedProperty =
    err instanceof Error &&
    Boolean(logDirectory) &&
    (['path', 'dest'] as const).some(key => {
      const value = (err as unknown as Record<string, unknown>)[key];
      return typeof value === 'string' && value.includes(logDirectory);
    });
  if (err instanceof Error && sanitizedMessage === rawMessage && !hasLeakedProperty) {
    return err;
  }
  return new SystemError(sanitizedMessage);
}
