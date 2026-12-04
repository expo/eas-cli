import { SystemError, formatBytes } from '@expo/eas-build-job';
import { type bunyan } from '@expo/logger';
import { once } from 'node:events';
import { createReadStream, createWriteStream } from 'node:fs';
import { rm, stat } from 'node:fs/promises';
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
const MAX_INSPECTED_LINE_CHARS = 16 * 1024;
const MAX_SANITIZE_ERROR_DEPTH = 8;

const ANSI_ESCAPE_REGEX = /\x1b\[[0-9;?]*[A-Za-z]/g;
const TIMESTAMP_PREFIX_REGEX = /^(\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}[:.]\d{3}) /;
const BRACKET_PREFIX_REGEX = /^\[([^\]]{1,80})\](?:\[([^\]]{1,80})\])? /;
const HEX_SESSION_SIGNATURE_REGEX = /^[0-9a-fA-F]{8}$/;
const COMPONENT_NAME_REGEX = /^([A-Za-z][A-Za-z0-9 ]{0,40})(?:@(?:[0-9a-fA-F]{4,8}|\?{4}))?$/;
const UUID_SEGMENT_REGEX =
  /^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$/;

const HTTP_REQUEST_REGEX = /^--> (GET|POST|PUT|PATCH|DELETE|HEAD|OPTIONS) (\S+)(?:\s|$)/;
const HTTP_REQUEST_TRUNCATED_REGEX = /^--> (GET|POST|PUT|PATCH|DELETE|HEAD|OPTIONS) (\S+)\s/;
const HTTP_RESPONSE_REGEX =
  /^<-- (GET|POST|PUT|PATCH|DELETE|HEAD|OPTIONS) (\S+) (\d{3}|-) (\d+(?:\.\d+)?|-) ms - (\d+|-)$/;
const WD_PROXY_STATUS_REGEX = /^Got response with status (\d{3})(?::|$)/;
const WD_PROXY_UNKNOWN_STATUS_REGEX = /^Got response with unknown status(?::|$)/;

const KNOWN_LOG_COMPONENTS = new Set([
  'Appium',
  'AppiumDriver',
  'AppiumServer',
  'HTTP',
  'BaseDriver',
  'WD Proxy',
  'JWProxy',
  'XCUITest',
  'XCUITestDriver',
  'WebDriverAgent',
  'WDA',
  'Xcode',
  'xcodebuild',
  'Simulator',
  'Simctl',
  'iOSSimulator',
  'UiAutomator2',
  'AndroidUiautomator2Driver',
  'AndroidDriver',
  'ADB',
  'Chromedriver',
  'RemoteDebugger',
  'Safari',
  'Syslog',
  'Logcat',
  'Express',
  'Settings',
]);

const APPIUM_LIFECYCLE_COMPONENTS = new Set(['Appium', 'AppiumDriver']);
const XCUITEST_MILESTONE_COMPONENTS = new Set([
  'XCUITest',
  'XCUITestDriver',
  'WebDriverAgent',
  'WDA',
]);
const UIAUTOMATOR2_MILESTONE_COMPONENTS = new Set([
  'UiAutomator2',
  'AndroidUiautomator2Driver',
  'AndroidDriver',
  'ADB',
]);
const SHARED_DRIVER_MILESTONE_COMPONENTS = new Set([
  'Appium',
  'AppiumDriver',
  'BaseDriver',
  'WD Proxy',
  'JWProxy',
  'XCUITest',
  'XCUITestDriver',
  'UiAutomator2',
  'AndroidUiautomator2Driver',
  'AndroidDriver',
]);
const WD_PROXY_COMPONENTS = new Set([
  'WD Proxy',
  'JWProxy',
  'XCUITest',
  'XCUITestDriver',
  'UiAutomator2',
  'AndroidUiautomator2Driver',
  'AndroidDriver',
]);

// Known WebDriver, Appium 3, and WDA/UiAutomator2 route keywords. Any path segment outside this
// set (and not matching a UUID) is replaced with `:param` so tokens or customer identifiers in
// URLs never leak into the uploaded log.
const KNOWN_APPIUM_ROUTE_SEGMENTS = new Set([
  'accept',
  'accountlist',
  'actions',
  'activate',
  'activate_app',
  'activated',
  'active',
  'active_engine',
  'alert',
  'app_installed',
  'app_state',
  'appium',
  'async',
  'attribute',
  'authenticator',
  'available_engines',
  'back',
  'canceldialog',
  'capabilities',
  'cdp',
  'clear',
  'click',
  'clickdialogbutton',
  'close',
  'commands',
  'computedlabel',
  'computedrole',
  'context',
  'contexts',
  'cookie',
  'credential',
  'credentials',
  'css',
  'current_activity',
  'current_package',
  'custom-handlers',
  'deactivate',
  'device',
  'deviceposture',
  'dismiss',
  'displayed',
  'element',
  'elements',
  'enabled',
  'events',
  'execute',
  'extensions',
  'fedcm',
  'forward',
  'frame',
  'fullscreen',
  'generate_test_report',
  'get_clipboard',
  'getdialogtype',
  'gettitle',
  'handles',
  'health',
  'hide_keyboard',
  'hub',
  'ime',
  'install_app',
  'is_keyboard_shown',
  'is_locked',
  'keys',
  'launch',
  'location',
  'lock',
  'log',
  'log_event',
  'long_press_keycode',
  'maximize',
  'minimize',
  'name',
  'network_connection',
  'new',
  'orientation',
  'parent',
  'perform',
  'permissions',
  'press_keycode',
  'pressuresource',
  'print',
  'privacy',
  'property',
  'pull_file',
  'pull_folder',
  'push_file',
  'ready',
  'receive_async_response',
  'rect',
  'refresh',
  'remove_app',
  'reporting',
  'reset',
  'resetcooldown',
  'rotation',
  'screenshot',
  'se',
  'secure-payment-confirmation',
  'selectaccount',
  'selected',
  'sensor',
  'session',
  'sessions',
  'set-mode',
  'set_clipboard',
  'setdelayenabled',
  'settings',
  'shadow',
  'size',
  'source',
  'start_recording_screen',
  'status',
  'stop_recording_screen',
  'storageaccess',
  'strings',
  'sync',
  'system_time',
  'terminate_app',
  'text',
  'timeouts',
  'title',
  'touch',
  'types',
  'unlock',
  'url',
  'uv',
  'value',
  'wd',
  'wda',
  'webauthn',
  'window',
]);

const APPIUM_LIFECYCLE_PATTERNS: readonly RegExp[] = [
  /^Welcome to Appium v\d+\.\d+\.\d+(?:[-+][A-Za-z0-9.-]{1,40})?(?: \(REV [0-9a-fA-F]{4,40}\))?$/,
  /^Appium REST http interface listener started on https?:\/\/(?:127\.0\.0\.1|localhost|0\.0\.0\.0|\[::1?\]):\d{1,5}\/?$/,
  /^Attempting to load (?:driver|plugin) [A-Za-z0-9_@/-]{1,64}\.\.\.$/,
  /^The '[A-Za-z0-9_@/-]{1,64}' driver was installed and matched caps\.$/,
  /^Available (?:drivers|plugins):$/,
  /^  - [A-Za-z0-9_@./-]{1,80}(?: \(automationName '[A-Za-z0-9_.-]{1,40}'\))?(?: \(ACTIVE\))?$/,
  /^No plugins activated\. Use the --use-plugins flag with names of plugins to activate$/,
  /^No plugins have been installed\. Use the "appium plugin" command to install the one\(s\) you want to use\.$/,
  /^Appium v\d+\.\d+\.\d+(?:[-+][A-Za-z0-9.-]{1,40})? creating new [A-Za-z0-9_]{1,64}(?: \(v\d+\.\d+\.\d+(?:[-+][A-Za-z0-9.-]{1,40})?\))? session$/,
  /^Checking BaseDriver versions for Appium and [A-Za-z0-9_]{1,64}$/,
  /^(?:Appium|[A-Za-z0-9_]{1,64})'s BaseDriver version is \d+\.\d+\.\d+(?:[-+][A-Za-z0-9.-]{1,40})?$/,
  /^New [A-Za-z0-9_]{1,64} session created successfully, session [0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12} added to master session list$/,
  /^Removing session '?[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}'? from our master session list$/,
  /^Received SIG[A-Z0-9]{1,12} - shutting down$/,
];

const XCUITEST_MILESTONE_PATTERNS: readonly RegExp[] = [
  /^Launching WebDriverAgent on the device(?: without xcodebuild)?$/,
  /^Waiting (?:up to \d+ms )?for WebDriverAgent to start(?: on device)?$/,
  /^WebDriverAgent successfully started after \d+(?:\.\d+)?m?s$/,
  /^WebDriverAgent (?:is ready|process is already running)$/,
  /^WebDriverAgent exited with (?:code -?\d+|signal SIG[A-Z0-9]{1,12})$/,
  /^Shutting down (?:WebDriverAgent|sub-processes)$/,
  /^Using prebuilt WebDriverAgent$/,
  /^Building WebDriverAgent$/,
  /^Simulator (?:is already booted|booted in \d+(?:\.\d+)?m?s)$/,
  /^Booting simulator$/,
  /^Setting up simulator$/,
  /^Deleting XCUITest session$/,
];

const UIAUTOMATOR2_MILESTONE_PATTERNS: readonly RegExp[] = [
  /^Starting (?:Appium )?(?:UI|Ui)Automator2 server(?: v?\d+\.\d+\.\d+(?:[-+][A-Za-z0-9.-]{1,40})?)?$/,
  /^Waiting (?:up to \d+ms )?for (?:UI|Ui)Automator2 to be online\.{0,3}$/,
  /^The initialization of the instrumentation process took \d+(?:\.\d+)?m?s$/,
  /^(?:UI|Ui)Automator2 server is (?:ready|online)$/,
  /^(?:Deleting|Closing) (?:UI|Ui)Automator2 session$/,
  /^Stopping (?:UI|Ui)Automator2 server$/,
  /^Instrumentation process exited with (?:code -?\d+|signal SIG[A-Z0-9]{1,12})$/,
  /^Forwarding system:\d{1,5} to device:\d{1,5}$/,
  /^Removing forwarded port socket connection: \d{1,5}$/,
];

const SHARED_DRIVER_MILESTONE_PATTERNS: readonly RegExp[] = [
  /^Driver proxy active, passing request on via HTTP proxy$/,
  /^Determined the downstream protocol as '(?:W3C|MJSONWP)'$/,
  /^Session created with session id: [0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$/,
  /^Shutting down because we waited \d+(?:\.\d+)? seconds for a command$/,
];

type ParsedHeader = {
  timestamp: string;
  safePrefix: string;
  componentName: string;
  message: string;
};

type FilteredLineResult =
  | { keep: true; line: string }
  | { keep: false; timestamp: string; safePrefix: string };

function parseAppiumLogHeader(cleanLine: string): ParsedHeader | null {
  const tsMatch = TIMESTAMP_PREFIX_REGEX.exec(cleanLine);
  if (!tsMatch) {
    return null;
  }
  const timestamp = tsMatch[1];
  const afterTs = cleanLine.slice(tsMatch[0].length);
  const bracketMatch = BRACKET_PREFIX_REGEX.exec(afterTs);
  if (!bracketMatch) {
    return { timestamp, safePrefix: '', componentName: '', message: afterTs };
  }
  const firstBracket = bracketMatch[1];
  const secondBracket = bracketMatch[2];
  const message = afterTs.slice(bracketMatch[0].length);

  let rawComponent: string;
  let safeSessionSig = '';
  if (secondBracket !== undefined) {
    if (HEX_SESSION_SIGNATURE_REGEX.test(firstBracket)) {
      safeSessionSig = `[${firstBracket}]`;
    }
    rawComponent = secondBracket;
  } else {
    rawComponent = firstBracket;
  }

  const componentMatch = COMPONENT_NAME_REGEX.exec(rawComponent);
  if (!componentMatch || !KNOWN_LOG_COMPONENTS.has(componentMatch[1])) {
    return { timestamp, safePrefix: '', componentName: '', message };
  }
  return {
    timestamp,
    safePrefix: `${safeSessionSig}[${rawComponent}]`,
    componentName: componentMatch[1],
    message,
  };
}

function sanitizeAppiumRoutePath(rawUrl: string): string {
  const queryIndex = rawUrl.indexOf('?');
  const hashIndex = rawUrl.indexOf('#');
  let end = rawUrl.length;
  if (queryIndex !== -1 && queryIndex < end) {
    end = queryIndex;
  }
  if (hashIndex !== -1 && hashIndex < end) {
    end = hashIndex;
  }
  const pathname = rawUrl.slice(0, end);
  if (!pathname.startsWith('/')) {
    return '/:param';
  }
  if (pathname === '/') {
    return '/';
  }
  const rawSegments = pathname.slice(1).split('/');
  const maxSegments = 16;
  const sanitizedSegments: string[] = [];
  for (let i = 0; i < Math.min(rawSegments.length, maxSegments); i++) {
    const segment = rawSegments[i];
    if (segment === '') {
      continue;
    }
    if (KNOWN_APPIUM_ROUTE_SEGMENTS.has(segment) || UUID_SEGMENT_REGEX.test(segment)) {
      sanitizedSegments.push(segment);
    } else {
      sanitizedSegments.push(':param');
    }
  }
  if (rawSegments.length > maxSegments) {
    sanitizedSegments.push(':param');
  }
  return sanitizedSegments.length > 0 ? `/${sanitizedSegments.join('/')}` : '/';
}

function matchesAny(patterns: readonly RegExp[], message: string): boolean {
  for (const pattern of patterns) {
    if (pattern.test(message)) {
      return true;
    }
  }
  return false;
}

function filterAppiumServerLogLine(rawLine: string, truncatedLine: boolean): FilteredLineResult {
  const cleanLine = rawLine.replace(ANSI_ESCAPE_REGEX, '');
  const header = parseAppiumLogHeader(cleanLine);
  if (!header) {
    return { keep: false, timestamp: '', safePrefix: '' };
  }
  const { timestamp, safePrefix, componentName, message } = header;
  if (!componentName) {
    return { keep: false, timestamp, safePrefix: '' };
  }

  if (componentName === 'HTTP') {
    const reqMatch = truncatedLine
      ? HTTP_REQUEST_TRUNCATED_REGEX.exec(message)
      : HTTP_REQUEST_REGEX.exec(message);
    if (reqMatch) {
      const method = reqMatch[1];
      const sanitizedPath = sanitizeAppiumRoutePath(reqMatch[2]);
      return { keep: true, line: `${timestamp} ${safePrefix} --> ${method} ${sanitizedPath}` };
    }
    if (!truncatedLine) {
      const resMatch = HTTP_RESPONSE_REGEX.exec(message);
      if (resMatch) {
        const method = resMatch[1];
        const sanitizedPath = sanitizeAppiumRoutePath(resMatch[2]);
        const status = resMatch[3];
        const durationMs = resMatch[4];
        const size = resMatch[5];
        return {
          keep: true,
          line: `${timestamp} ${safePrefix} <-- ${method} ${sanitizedPath} ${status} ${durationMs} ms - ${size}`,
        };
      }
    }
    return { keep: false, timestamp, safePrefix };
  }

  if (WD_PROXY_COMPONENTS.has(componentName)) {
    const statusMatch = WD_PROXY_STATUS_REGEX.exec(message);
    if (statusMatch) {
      return {
        keep: true,
        line: `${timestamp} ${safePrefix} Got response with status ${statusMatch[1]}`,
      };
    }
    if (WD_PROXY_UNKNOWN_STATUS_REGEX.test(message)) {
      return {
        keep: true,
        line: `${timestamp} ${safePrefix} Got response with unknown status`,
      };
    }
  }

  if (truncatedLine) {
    return { keep: false, timestamp, safePrefix };
  }

  if (
    (APPIUM_LIFECYCLE_COMPONENTS.has(componentName) &&
      matchesAny(APPIUM_LIFECYCLE_PATTERNS, message)) ||
    (XCUITEST_MILESTONE_COMPONENTS.has(componentName) &&
      matchesAny(XCUITEST_MILESTONE_PATTERNS, message)) ||
    (UIAUTOMATOR2_MILESTONE_COMPONENTS.has(componentName) &&
      matchesAny(UIAUTOMATOR2_MILESTONE_PATTERNS, message)) ||
    (SHARED_DRIVER_MILESTONE_COMPONENTS.has(componentName) &&
      matchesAny(SHARED_DRIVER_MILESTONE_PATTERNS, message))
  ) {
    return { keep: true, line: `${timestamp} ${safePrefix} ${message}` };
  }

  return { keep: false, timestamp, safePrefix };
}

/**
 * Stream-filter an Appium server log file line by line into `outputPath`, keeping only
 * allowlisted lines and collapsing runs of consecutive omitted lines into a single placeholder.
 */
export async function filterAppiumServerLogFileAsync(
  inputPath: string,
  outputPath: string,
  { signal }: { signal?: AbortSignal } = {}
): Promise<void> {
  signal?.throwIfAborted();
  const input = createReadStream(inputPath, { encoding: 'utf8', highWaterMark: 64 * 1024 });
  const output = createWriteStream(outputPath, { encoding: 'utf8', mode: 0o600 });

  let outputError: unknown;
  const onOutputError = (err: unknown): void => {
    outputError ??= err;
    input.destroy(err instanceof Error ? err : new Error(String(err)));
  };
  output.on('error', onOutputError);

  const onAbort = (): void => {
    const reason = signal?.reason;
    const abortError = reason instanceof Error ? reason : new Error('Operation aborted');
    input.destroy(abortError);
    output.destroy(abortError);
  };
  signal?.addEventListener('abort', onAbort, { once: true });

  const writeLineAsync = async (line: string): Promise<void> => {
    signal?.throwIfAborted();
    if (outputError) {
      throw outputError;
    }
    if (!output.write(`${line}\n`)) {
      await once(output, 'drain', signal ? { signal } : undefined);
    }
  };

  let omittedCount = 0;
  let omittedTimestamp = '';
  let omittedPrefix: string | null = null;
  let omittedPrefixesDiffer = false;

  const flushOmittedAsync = async (): Promise<void> => {
    if (omittedCount === 0) {
      return;
    }
    const label = omittedCount === 1 ? '[omitted]' : `[omitted ${omittedCount} lines]`;
    const parts: string[] = [];
    if (omittedTimestamp) {
      parts.push(omittedTimestamp);
    }
    if (omittedPrefix && !omittedPrefixesDiffer) {
      parts.push(omittedPrefix);
    }
    parts.push(label);
    const placeholder = parts.join(' ');
    omittedCount = 0;
    omittedTimestamp = '';
    omittedPrefix = null;
    omittedPrefixesDiffer = false;
    await writeLineAsync(placeholder);
  };

  const processLineAsync = async (rawLine: string, truncatedLine: boolean): Promise<void> => {
    const line = rawLine.endsWith('\r') ? rawLine.slice(0, -1) : rawLine;
    const result = filterAppiumServerLogLine(line, truncatedLine);
    if (result.keep) {
      await flushOmittedAsync();
      await writeLineAsync(result.line);
      return;
    }
    if (omittedCount === 0) {
      omittedTimestamp = result.timestamp;
      omittedPrefix = result.safePrefix || null;
      omittedPrefixesDiffer = false;
    } else if (result.safePrefix) {
      if (omittedPrefix === null) {
        omittedPrefix = result.safePrefix;
      } else if (omittedPrefix !== result.safePrefix) {
        omittedPrefixesDiffer = true;
      }
    }
    omittedCount += 1;
  };

  try {
    let lineBuffer = '';
    let lineTruncated = false;
    let hasCurrentLine = false;

    for await (const chunk of input) {
      signal?.throwIfAborted();
      const text = typeof chunk === 'string' ? chunk : chunk.toString('utf8');
      let pos = 0;
      while (pos < text.length) {
        const nlIndex = text.indexOf('\n', pos);
        if (nlIndex === -1) {
          hasCurrentLine = true;
          if (!lineTruncated) {
            const remaining = MAX_INSPECTED_LINE_CHARS - lineBuffer.length;
            const slice = text.slice(pos);
            if (slice.length > remaining) {
              lineBuffer += slice.slice(0, remaining);
              lineTruncated = true;
            } else {
              lineBuffer += slice;
            }
          }
          break;
        }
        if (!lineTruncated) {
          const remaining = MAX_INSPECTED_LINE_CHARS - lineBuffer.length;
          const slice = text.slice(pos, nlIndex);
          if (slice.length > remaining) {
            lineBuffer += slice.slice(0, remaining);
            lineTruncated = true;
          } else {
            lineBuffer += slice;
          }
        }
        await processLineAsync(lineBuffer, lineTruncated);
        lineBuffer = '';
        lineTruncated = false;
        hasCurrentLine = false;
        pos = nlIndex + 1;
      }
    }

    if (hasCurrentLine) {
      await processLineAsync(lineBuffer, lineTruncated);
    }
    await flushOmittedAsync();

    signal?.throwIfAborted();
    if (outputError) {
      throw outputError;
    }
    await new Promise<void>((resolve, reject) => {
      const cleanup = (): void => {
        output.off('finish', onFinish);
        output.off('error', onErr);
      };
      const onFinish = (): void => {
        cleanup();
        resolve();
      };
      const onErr = (err: unknown): void => {
        cleanup();
        reject(err);
      };
      output.once('finish', onFinish);
      output.once('error', onErr);
      output.end();
    });
  } catch (err) {
    input.destroy();
    output.destroy();
    throw err;
  } finally {
    signal?.removeEventListener('abort', onAbort);
    output.off('error', onOutputError);
  }
}

/**
 * Filter and upload a finalized Appium server log file as a device run session artifact, retaining
 * up to the last `maxBytes` bytes of the filtered output.
 *
 * Throws `SystemError` if `maxBytes` is not a positive safe integer. Other failures (filtering or
 * upload errors) are logged and reported to Sentry without rejecting or failing the session.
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
  if (!Number.isSafeInteger(maxBytes) || maxBytes <= 0) {
    throw new SystemError(
      `Appium server log size limit must be a positive safe integer; received ${maxBytes}.`
    );
  }
  if (signal?.aborted) {
    return false;
  }
  const logDirectory = path.dirname(filePath);
  const filteredFilePath = path.join(logDirectory, `${path.basename(filePath)}.filtered`);
  try {
    let rawSizeBytes: number;
    try {
      ({ size: rawSizeBytes } = await stat(filePath));
    } catch (err) {
      if ((err as NodeJS.ErrnoException)?.code === 'ENOENT') {
        return false;
      }
      throw err;
    }
    if (rawSizeBytes === 0) {
      return false;
    }

    await filterAppiumServerLogFileAsync(filePath, filteredFilePath, { signal });
    const { size: filteredSizeBytes } = await stat(filteredFilePath);
    if (filteredSizeBytes === 0) {
      return false;
    }

    const offset = Math.max(0, filteredSizeBytes - maxBytes);
    const size = filteredSizeBytes - offset;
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
        originalSizeBytes: filteredSizeBytes,
        // Retain the newest bytes of the filtered output so the tail around failure or disconnect
        // is preserved.
        omittedBytes: offset,
        truncated,
      },
      size,
      openStream: () =>
        createReadStream(filteredFilePath, { start: offset, end: filteredSizeBytes - 1 }).on(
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
  } finally {
    await rm(filteredFilePath, { force: true }).catch(() => {});
  }
}

function normalizeRedactionDirectory(logDirectory: string): string {
  if (!logDirectory) {
    return '';
  }
  const normalized = logDirectory.replace(/[\\/]+$/, '');
  return normalized || logDirectory;
}

function redactDirectoryString(text: string, redactedDir: string): string {
  return redactedDir ? text.replaceAll(redactedDir, '<redacted>') : text;
}

function sanitizeUnknownValue(
  value: unknown,
  redactedDir: string,
  depth: number,
  seen: Set<object>
): unknown {
  if (value instanceof Error) {
    return sanitizeErrorInternal(value, redactedDir, depth, seen);
  }
  if (typeof value === 'string') {
    return redactDirectoryString(value, redactedDir);
  }
  if (value === null || typeof value !== 'object') {
    return value;
  }
  return redactDirectoryString(String(value), redactedDir);
}

function sanitizeErrorInternal(
  err: unknown,
  redactedDir: string,
  depth: number,
  seen: Set<object>
): Error {
  if (!(err instanceof Error)) {
    return new SystemError(redactDirectoryString(String(err), redactedDir));
  }

  const sanitizedMessage = redactDirectoryString(err.message, redactedDir);
  const rawCode = (err as NodeJS.ErrnoException).code;
  const sanitizedCode =
    typeof rawCode === 'string' ? redactDirectoryString(rawCode, redactedDir) : undefined;

  if (depth >= MAX_SANITIZE_ERROR_DEPTH || seen.has(err)) {
    const truncatedError = new SystemError(sanitizedMessage);
    if (sanitizedCode !== undefined) {
      (truncatedError as NodeJS.ErrnoException).code = sanitizedCode;
    }
    return truncatedError;
  }

  const nextSeen = new Set(seen);
  nextSeen.add(err);

  const hasLeakedProperty =
    Boolean(redactedDir) &&
    (['path', 'dest'] as const).some(key => {
      const value = (err as unknown as Record<string, unknown>)[key];
      return typeof value === 'string' && value.includes(redactedDir);
    });

  const hasCause = 'cause' in err && err.cause !== undefined;
  let sanitizedCause: unknown;
  let causeChanged = false;
  if (hasCause) {
    sanitizedCause = sanitizeUnknownValue(err.cause, redactedDir, depth + 1, nextSeen);
    causeChanged = sanitizedCause !== err.cause;
  }

  let sanitizedErrors: unknown[] | undefined;
  let errorsChanged = false;
  if (err instanceof AggregateError) {
    sanitizedErrors = err.errors.map(child =>
      sanitizeUnknownValue(child, redactedDir, depth + 1, nextSeen)
    );
    errorsChanged = sanitizedErrors.some((child, index) => child !== err.errors[index]);
  }

  const messageChanged = sanitizedMessage !== err.message;
  const codeChanged = typeof rawCode === 'string' && sanitizedCode !== rawCode;

  if (!messageChanged && !hasLeakedProperty && !causeChanged && !errorsChanged && !codeChanged) {
    return err;
  }

  const sanitized = new SystemError(
    sanitizedMessage,
    hasCause ? { cause: sanitizedCause } : undefined
  );
  if (sanitizedCode !== undefined) {
    (sanitized as NodeJS.ErrnoException).code = sanitizedCode;
  }
  if (sanitizedErrors !== undefined) {
    (sanitized as SystemError & { errors?: unknown[] }).errors = sanitizedErrors;
  }
  return sanitized;
}

export function sanitizeAppiumLogError(err: unknown, logDirectory: string): Error {
  const redactedDir = normalizeRedactionDirectory(logDirectory);
  return sanitizeErrorInternal(err, redactedDir, 0, new Set());
}
