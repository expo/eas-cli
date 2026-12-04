import { SystemError, formatBytes } from '@expo/eas-build-job';
import { type bunyan } from '@expo/logger';
import { createReadStream, createWriteStream } from 'node:fs';
import { rm, stat } from 'node:fs/promises';
import path from 'node:path';
import { pipeline } from 'node:stream/promises';
import { stripVTControlCharacters } from 'node:util';

import { type CustomBuildContext } from '../../customBuildContext';
import { Sentry } from '../../sentry';
import { uploadDeviceRunSessionArtifactAsync } from './deviceRunSessionArtifacts';

export const APPIUM_SERVER_LOG_FILENAME = 'appium-server.log';
// Keep job console output at `error` while recording incoming HTTP requests, driver progress,
// warnings, and errors to the log file at `info` (verified against Appium 3.9.1's logsink).
export const APPIUM_SERVER_LOG_LEVEL = 'error:info';
// Use Appium's NDJSON format (available since Appium 2.10.0, covering all Appium 3.x releases)
// so each log entry stays a single JSON line with escaped newlines, level, and timestamp.
export const APPIUM_SERVER_LOG_FORMAT = 'json';
export const MAX_APPIUM_SERVER_LOG_BYTES = 20 * 1024 * 1024;

const UPLOAD_TIMEOUT_MS = 30_000;
const MAX_RECORD_CHARS = 16 * 1024;
const UNKNOWN_ROUTE = '<unknown route>';

const ALLOWED_LOG_LEVELS = new Set(['info', 'warn', 'error']);
const TIMESTAMP_REGEX = /^(\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}[:.]\d{3})$/;
const COMPONENT_PREFIX_REGEX = /^\[([A-Za-z][A-Za-z0-9 ]{0,40})(?:@(?:[0-9a-fA-F]{4,8}|\?{4}))?\] /;
const LEADING_SIGNATURE_REGEX = /^\[[^\]\r\n]{1,8}\](?=\[)/;
const SAFE_ERROR_CODE_REGEX = /^[A-Z][A-Z0-9_]{1,31}$/;

const HTTP_METHODS = new Map<string, string>(
  (['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'HEAD', 'OPTIONS'] as const).map(m => [m, m])
);
const HTTP_REQUEST_REGEX = /^--> (GET|POST|PUT|PATCH|DELETE|HEAD|OPTIONS) (\S+)(?:\s|$)/;
const HTTP_RESPONSE_REGEX =
  /^<-- (GET|POST|PUT|PATCH|DELETE|HEAD|OPTIONS) (\S+) (\d{3}|-) (\d+(?:\.\d+)?|-) ms - (\d+|-)$/;

// Known W3C WebDriver and Appium 3 route templates. Every parameter position becomes its fixed
// placeholder regardless of shape, and any unrecognized path becomes `<unknown route>`.
const KNOWN_APPIUM_ROUTES: readonly string[] = [
  '/status',
  '/sessions',
  '/appium/sessions',
  '/session',
  '/session/:sessionId',
  ...[
    'timeouts',
    'url',
    'title',
    'window',
    'window/handles',
    'window/rect',
    'frame',
    'frame/parent',
    'element',
    'elements',
    'element/active',
    'element/:elementId',
    'source',
    'execute/sync',
    'execute/async',
    'cookie',
    'cookie/:name',
    'actions',
    'keys',
    'alert/dismiss',
    'alert/accept',
    'alert/text',
    'screenshot',
    'orientation',
    'location',
    'context',
    'contexts',
    'log',
    'se/log',
    'appium/context',
    'appium/contexts',
    'appium/capabilities',
    'appium/settings',
    'appium/events',
    'appium/log_event',
    'appium/start_recording_screen',
    'appium/stop_recording_screen',
  ].map(suffix => `/session/:sessionId/${suffix}`),
  ...[
    'element',
    'elements',
    'selected',
    'displayed',
    'attribute/:name',
    'property/:name',
    'text',
    'name',
    'rect',
    'enabled',
    'click',
    'clear',
    'value',
    'screenshot',
  ].map(suffix => `/session/:sessionId/element/:elementId/${suffix}`),
  ...[
    'activate_app',
    'terminate_app',
    'app_state',
    'install_app',
    'remove_app',
    'app_installed',
    'hide_keyboard',
    'push_file',
    'pull_file',
    'lock',
    'unlock',
    'press_keycode',
    'current_activity',
    'current_package',
  ].map(suffix => `/session/:sessionId/appium/device/${suffix}`),
];

type RouteNode = { literals: Map<string, RouteNode>; param?: RouteNode; template?: string };

const ROUTE_TRIE: RouteNode = (() => {
  const root: RouteNode = { literals: new Map() };
  for (const template of KNOWN_APPIUM_ROUTES) {
    let node = root;
    for (const segment of template.slice(1).split('/')) {
      if (segment.startsWith(':')) {
        node = node.param ??= { literals: new Map() };
      } else {
        let next = node.literals.get(segment);
        if (!next) {
          next = { literals: new Map() };
          node.literals.set(segment, next);
        }
        node = next;
      }
    }
    node.template = template;
  }
  return root;
})();

function matchRouteSegments(node: RouteNode, segments: string[], index: number): string | null {
  if (index === segments.length) {
    return node.template ?? null;
  }
  const segment = segments[index];
  if (segment.length === 0) {
    return null;
  }
  // Prefer literal segment matches over `:param` so e.g. `/element/active` beats `/element/:elementId`.
  const literalChild = node.literals.get(segment);
  const literalMatch = literalChild ? matchRouteSegments(literalChild, segments, index + 1) : null;
  return literalMatch ?? (node.param ? matchRouteSegments(node.param, segments, index + 1) : null);
}

function matchAppiumRouteTemplate(rawUrl: string): string {
  const queryIndex = rawUrl.indexOf('?');
  const hashIndex = rawUrl.indexOf('#');
  let end = rawUrl.length;
  if (queryIndex !== -1 && queryIndex < end) {
    end = queryIndex;
  }
  if (hashIndex !== -1 && hashIndex < end) {
    end = hashIndex;
  }
  let pathname = rawUrl.slice(0, end);
  if (!pathname.startsWith('/') || pathname === '/') {
    return UNKNOWN_ROUTE;
  }
  if (pathname.endsWith('/')) {
    pathname = pathname.slice(0, -1);
  }
  const segments = pathname.slice(1).split('/');
  if (segments.length > 10) {
    return UNKNOWN_ROUTE;
  }
  return matchRouteSegments(ROUTE_TRIE, segments, 0) ?? UNKNOWN_ROUTE;
}

type MilestoneFormatter = string | ((match: RegExpExecArray) => string | null);
type MilestoneRule = readonly [ReadonlySet<string>, RegExp, MilestoneFormatter];

const APPIUM = new Set(['Appium', 'AppiumDriver']);
const DRIVER = new Set([
  'Appium',
  'AppiumDriver',
  'BaseDriver',
  'XCUITest',
  'XCUITestDriver',
  'UiAutomator2',
  'AndroidUiautomator2Driver',
  'AndroidDriver',
]);
const WD_PROXY = new Set([
  'WD Proxy',
  'XCUITest',
  'XCUITestDriver',
  'UiAutomator2',
  'AndroidUiautomator2Driver',
  'AndroidDriver',
]);
const XCUITEST = new Set(['XCUITest', 'XCUITestDriver', 'WebDriverAgent', 'Xcode', 'Simulator']);
const UIA2 = new Set(['UiAutomator2', 'AndroidUiautomator2Driver', 'AndroidDriver']);

function parseNonNegativeInt(raw: string): number | null {
  const value = Number.parseInt(raw, 10);
  return Number.isSafeInteger(value) && value >= 0 ? value : null;
}

function parseStatusCode(raw: string): number | null {
  const value = Number.parseInt(raw, 10);
  return Number.isInteger(value) && value >= 100 && value <= 599 ? value : null;
}

function parseNonNegativeDurationString(raw: string): string | null {
  const value = Number(raw);
  return Number.isFinite(value) && value >= 0 ? String(value) : null;
}

function formatMs(prefix: string): (match: RegExpExecArray) => string | null {
  return match => {
    const ms = parseNonNegativeInt(match[1]);
    return ms === null ? null : `${prefix} (${ms} ms)`;
  };
}

// Reconstructed event rules verified against real info/warn/error statements in appium@3.9.1,
// @appium/base-driver@10.8.3, appium-xcuitest-driver@12.22.8 (with appium-webdriveragent), and
// appium-uiautomator2-driver@8.7.3. Rules emit fixed labels (never copied substrings); only
// Appium-measured integers are parsed (never capability values).
const MILESTONE_RULES: readonly MilestoneRule[] = [
  // appium/build/lib/bootstrap/main-helpers.js:115: "Welcome to Appium v..."
  [APPIUM, /^Welcome to Appium v\d+\.\d+\.\d+/, '[Appium] server starting'],
  // appium/build/lib/bootstrap/main-helpers.js:63: "Appium REST http interface listener started on ${url}"
  [
    APPIUM,
    /^Appium REST http interface listener started on https?:\/\/[^\r\n]+$/,
    '[Appium] server started',
  ],
  // appium/build/lib/extension/index.js:92: "Attempting to load driver ${extName}..."
  [APPIUM, /^Attempting to load driver [A-Za-z0-9_@/-]{1,64}\.\.\.$/, '[Appium] loading driver'],
  // appium/build/lib/extension/driver-config.js:43: "The '${driverName}' driver was installed and matched caps."
  [
    APPIUM,
    /^The '[A-Za-z0-9_@/-]{1,64}' driver was installed and matched caps\.$/,
    '[Appium] driver matched',
  ],
  // appium/build/lib/appium.js:170: "Appium v${ver} creating new ${driver} session"
  [
    APPIUM,
    /^Appium v\d+\.\d+\.\d+[^\r\n]{0,40} creating new [A-Za-z0-9_]{1,64}(?: \(v[^\r\n]{1,40}\))? session$/,
    '[Appium] creating session',
  ],
  // appium/build/lib/appium.js:284: "New ${InnerDriver.name} session created successfully, session ${id} added to master session list"
  [
    APPIUM,
    /^New [A-Za-z0-9_]{1,64} session created successfully, session [^\s\r\n]+ added to master session list$/,
    '[Appium] session created',
  ],
  // appium/build/lib/appium.js:343,410: "Removing session '${id}' from our master session list"
  [
    APPIUM,
    /^Removing session '?[^\s'\r\n]+'? from our master session list$/,
    '[Appium] session deleted',
  ],
  // appium/build/lib/appium.js:326 (warn): "Ending session, cause was '${cause.message}'"
  [APPIUM, /^Ending session, cause was '/, '[Appium] unexpected session shutdown'],
  // appium/build/lib/bootstrap/appium-main-runner.js:89: "Received ${signal} - shutting down"
  [APPIUM, /^Received SIG[A-Z0-9]{1,12} - shutting down$/, '[Appium] shutdown signal received'],
  // @appium/base-driver/build/lib/basedriver/driver.js:302: "Session created with session id: ${id}"
  [DRIVER, /^Session created with session id: [^\s\r\n]+$/, '[BaseDriver] session created'],
  // @appium/base-driver/build/lib/basedriver/driver.js:204 (warn): "Shutting down because we waited ${sec} seconds for a command"
  [
    DRIVER,
    /^Shutting down because we waited \d+(?:\.\d+)? seconds for a command$/,
    '[BaseDriver] idle command timeout',
  ],
  // @appium/base-driver/build/lib/jsonwp-proxy/proxy.js:207,228,229
  [
    WD_PROXY,
    /^Determined the downstream protocol as '(?:W3C|MJSONWP)'$/,
    '[WD Proxy] downstream protocol ready',
  ],
  [
    WD_PROXY,
    /^Got response with status (\d{3})(?::|$)/,
    match => {
      const status = parseStatusCode(match[1]);
      return status === null ? null : `[WD Proxy] response status ${status}`;
    },
  ],
  [WD_PROXY, /^Got response with unknown status(?::|$)/, '[WD Proxy] response status unknown'],
  // appium-xcuitest-driver/build/lib/driver.js:1164 & device/simulator-management.js:181
  [XCUITEST, /^Setting up simulator$/, '[XCUITest] setting up simulator'],
  [
    XCUITEST,
    /^The app has been successfully installed in (\d+)ms$/,
    formatMs('[XCUITest] app installed'),
  ],
  // appium-xcuitest-driver/build/lib/commands/wda/startup.js:45,180,262,265,335
  [
    XCUITEST,
    /^Installing prebuilt WDA at '[^'\r\n]+'\. Bundle identifier: [^\r\n]+\.$/,
    '[WDA] install started',
  ],
  [XCUITEST, /^Retrying WDA startup \(\d+ of \d+\)$/, '[WDA] install retry'],
  [
    XCUITEST,
    /^(?:WebDriverAgent version: '[^'\r\n]+'|WebDriverAgent does not provide any version information\.)/,
    '[WDA] ready',
  ],
  [XCUITEST, /^WDA session startup took (\d+)ms$/, formatMs('[WDA] session created')],
  // appium-webdriveragent/build/lib/wda-strategies.js:161,188: "Launching WebDriverAgent on the device[ without xcodebuild]"
  [
    XCUITEST,
    /^Launching WebDriverAgent on the device(?: without xcodebuild)?$/,
    '[WDA] launch started',
  ],
  // appium-uiautomator2-driver/build/lib/uiautomator2-server/core.js:91,125,134,158,168,171
  [
    UIA2,
    /^Server packages are going to be \(re\)installed$/,
    '[UiAutomator2] installing server packages',
  ],
  [UIA2, /^Starting UIAutomator2 server [^\r\n]+$/, '[UiAutomator2] starting server'],
  [
    UIA2,
    /^Waiting up to \d+ms for UiAutomator2 to be online\.{0,3}$/,
    '[UiAutomator2] waiting for server',
  ],
  [
    UIA2,
    /^The instrumentation process has been unexpectedly terminated\. Retrying UiAutomator2 startup \(#\d+ of \d+\)$/,
    '[UiAutomator2] instrumentation terminated, retrying',
  ],
  [
    UIA2,
    /^The instrumentation process cannot be initialized/,
    '[UiAutomator2] instrumentation startup failed',
  ],
];

type FilteredRecordResult = { keep: true; line: string } | { keep: false; timestamp: string };

function formatHttpEvent(timestamp: string, body: string): string | null {
  const reqMatch = HTTP_REQUEST_REGEX.exec(body);
  if (reqMatch) {
    const method = HTTP_METHODS.get(reqMatch[1]);
    return method
      ? `${timestamp} [HTTP] --> ${method} ${matchAppiumRouteTemplate(reqMatch[2])}`
      : null;
  }
  const resMatch = HTTP_RESPONSE_REGEX.exec(body);
  if (!resMatch) {
    return null;
  }
  const method = HTTP_METHODS.get(resMatch[1]);
  const status = resMatch[3] === '-' ? '-' : parseStatusCode(resMatch[3]);
  const durationMs = resMatch[4] === '-' ? '-' : parseNonNegativeDurationString(resMatch[4]);
  const bytes = resMatch[5] === '-' ? '-' : parseNonNegativeInt(resMatch[5]);
  if (!method || status === null || durationMs === null || bytes === null) {
    return null;
  }
  return `${timestamp} [HTTP] <-- ${method} ${matchAppiumRouteTemplate(resMatch[2])} ${status} ${durationMs} ms - ${bytes}`;
}

function stripSessionSignaturePrefix(message: string, context: unknown): string {
  if (context && typeof context === 'object') {
    const sig = (context as { sessionSignature?: unknown }).sessionSignature;
    if (typeof sig === 'string' && sig.length > 0 && message.startsWith(`[${sig}]`)) {
      return message.slice(sig.length + 2);
    }
  }
  const sigMatch = LEADING_SIGNATURE_REGEX.exec(message);
  return sigMatch ? message.slice(sigMatch[0].length) : message;
}

function filterAppiumLogRecord(rawLine: string): FilteredRecordResult {
  let parsed: unknown;
  try {
    parsed = JSON.parse(rawLine);
  } catch {
    return { keep: false, timestamp: '' };
  }
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    return { keep: false, timestamp: '' };
  }
  const { level, message, timestamp: rawTimestamp, context } = parsed as Record<string, unknown>;
  if (
    typeof rawTimestamp !== 'string' ||
    typeof message !== 'string' ||
    typeof level !== 'string'
  ) {
    return { keep: false, timestamp: '' };
  }
  const tsMatch = TIMESTAMP_REGEX.exec(rawTimestamp);
  if (!tsMatch) {
    return { keep: false, timestamp: '' };
  }
  const timestamp = tsMatch[1];
  if (!ALLOWED_LOG_LEVELS.has(level)) {
    return { keep: false, timestamp };
  }

  const cleanMessage = stripSessionSignaturePrefix(stripVTControlCharacters(message), context);
  const prefixMatch = COMPONENT_PREFIX_REGEX.exec(cleanMessage);
  if (!prefixMatch) {
    return { keep: false, timestamp };
  }
  const componentName = prefixMatch[1];
  const body = cleanMessage.slice(prefixMatch[0].length);

  if (componentName === 'HTTP') {
    const line = formatHttpEvent(timestamp, body);
    return line ? { keep: true, line } : { keep: false, timestamp };
  }

  for (const [components, pattern, formatter] of MILESTONE_RULES) {
    if (!components.has(componentName)) {
      continue;
    }
    const match = pattern.exec(body);
    if (match) {
      const label = typeof formatter === 'string' ? formatter : formatter(match);
      if (label) {
        return { keep: true, line: `${timestamp} ${label}` };
      }
    }
  }
  return { keep: false, timestamp };
}

async function* filterAppiumLogChunks(
  source: AsyncIterable<string | Buffer>
): AsyncGenerator<string> {
  let lineBuffer = '';
  let lineOversized = false;
  let omittedCount = 0;
  let omittedTimestamp = '';

  const appendFragment = (slice: string): void => {
    if (lineOversized) {
      return;
    }
    if (slice.length > MAX_RECORD_CHARS - lineBuffer.length) {
      lineBuffer = '';
      lineOversized = true;
    } else {
      lineBuffer += slice;
    }
  };

  const flushOmitted = (): string | null => {
    if (omittedCount === 0) {
      return null;
    }
    const label = omittedCount === 1 ? '[omitted]' : `[omitted ${omittedCount} records]`;
    const line = omittedTimestamp ? `${omittedTimestamp} ${label}\n` : `${label}\n`;
    omittedCount = 0;
    omittedTimestamp = '';
    return line;
  };

  const handleRecord = (rawLine: string, oversized: boolean): string[] => {
    const line = rawLine.endsWith('\r') ? rawLine.slice(0, -1) : rawLine;
    if (!oversized && line.length === 0) {
      return [];
    }
    const result = oversized
      ? { keep: false as const, timestamp: '' }
      : filterAppiumLogRecord(line);
    if (result.keep) {
      const omitted = flushOmitted();
      return omitted ? [omitted, `${result.line}\n`] : [`${result.line}\n`];
    }
    if (omittedCount === 0) {
      omittedTimestamp = result.timestamp;
    }
    omittedCount += 1;
    return [];
  };

  for await (const chunk of source) {
    const text = typeof chunk === 'string' ? chunk : chunk.toString('utf8');
    let pos = 0;
    while (pos < text.length) {
      const nlIndex = text.indexOf('\n', pos);
      if (nlIndex === -1) {
        appendFragment(text.slice(pos));
        break;
      }
      appendFragment(text.slice(pos, nlIndex));
      for (const out of handleRecord(lineBuffer, lineOversized)) {
        yield out;
      }
      lineBuffer = '';
      lineOversized = false;
      pos = nlIndex + 1;
    }
  }

  if (lineOversized || lineBuffer.length > 0) {
    for (const out of handleRecord(lineBuffer, lineOversized)) {
      yield out;
    }
  }
  const omitted = flushOmitted();
  if (omitted) {
    yield omitted;
  }
}

/**
 * Stream-filter an Appium NDJSON server log file into `outputPath`, emitting only reconstructed
 * known events and collapsing consecutive omitted records into a single placeholder.
 */
export async function filterAppiumServerLogFileAsync(
  inputPath: string,
  outputPath: string,
  { signal }: { signal?: AbortSignal } = {}
): Promise<void> {
  signal?.throwIfAborted();
  await pipeline(
    createReadStream(inputPath, { encoding: 'utf8', highWaterMark: 64 * 1024 }),
    filterAppiumLogChunks,
    createWriteStream(outputPath, { encoding: 'utf8', mode: 0o600 }),
    signal ? { signal } : {}
  );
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

  const deadlineSignal = AbortSignal.timeout(UPLOAD_TIMEOUT_MS);
  const operationSignal = signal ? AbortSignal.any([deadlineSignal, signal]) : deadlineSignal;
  const logDirectory = path.dirname(filePath);
  const filteredFilePath = path.join(logDirectory, `${path.basename(filePath)}.filtered`);
  let failedOperation = 'stat the Appium server log';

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

    failedOperation = 'filter the Appium server log';
    await filterAppiumServerLogFileAsync(filePath, filteredFilePath, { signal: operationSignal });

    failedOperation = 'stat the filtered Appium server log';
    const { size: filteredSizeBytes } = await stat(filteredFilePath);
    if (filteredSizeBytes === 0) {
      return false;
    }

    const offset = Math.max(0, filteredSizeBytes - maxBytes);
    const size = filteredSizeBytes - offset;
    const truncated = offset > 0;
    const truncationNote = truncated ? `; truncated, last ${formatBytes(size)} retained` : '';

    failedOperation = 'upload the Appium server log';
    const readController = new AbortController();
    const uploadSignal = AbortSignal.any([readController.signal, operationSignal]);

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
    const error = sanitizeAppiumLogError(failedOperation, err);
    Sentry.capture('Could not upload the Appium server log', error, { level: 'warning' });
    logger.warn({ err: error }, 'Could not upload the Appium server log.');
    return false;
  } finally {
    await rm(filteredFilePath, { force: true }).catch(() => {});
  }
}

function extractSafeErrorCode(err: unknown): string | undefined {
  if (!err || typeof err !== 'object') {
    return undefined;
  }
  const { code, name, cause } = err as { code?: unknown; name?: unknown; cause?: unknown };
  if (name === 'TimeoutError') {
    return 'ETIMEDOUT';
  }
  if (cause && typeof cause === 'object' && (cause as { name?: unknown }).name === 'TimeoutError') {
    return 'ETIMEDOUT';
  }
  if (typeof code === 'string' && SAFE_ERROR_CODE_REGEX.test(code)) {
    return code;
  }
  if (cause && typeof cause === 'object') {
    const causeCode = (cause as { code?: unknown }).code;
    if (typeof causeCode === 'string' && SAFE_ERROR_CODE_REGEX.test(causeCode)) {
      return causeCode;
    }
  }
  return undefined;
}

export function sanitizeAppiumLogError(operation: string, err: unknown): SystemError {
  const code = extractSafeErrorCode(err);
  const error = new SystemError(
    code ? `Failed to ${operation} (${code}).` : `Failed to ${operation}.`
  );
  if (code) {
    (error as NodeJS.ErrnoException).code = code;
  }
  return error;
}
