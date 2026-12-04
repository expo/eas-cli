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
import { type ProcessOutputOptions } from './processOutput';

export const APPIUM_SERVER_LOG_FILENAME = 'appium-server.log';
// Keep job console output at `error` while recording incoming HTTP requests, driver progress,
// warnings, and errors to the log file at `info` (verified against Appium 3.9.1's logsink).
export const APPIUM_SERVER_LOG_LEVEL = 'error:info';
// Use Appium's NDJSON format (available since Appium 2.10.0, covering all Appium 3.x releases)
// so each log entry stays a single JSON line with escaped newlines, level, and timestamp.
export const APPIUM_SERVER_LOG_FORMAT = 'json';
export const MAX_APPIUM_SERVER_LOG_BYTES = 20 * 1024 * 1024;
export const APPIUM_CONSOLE_RECORD_OMITTED = '[Appium console record omitted]';
// Maximum raw console line length in characters (UTF-16 code units) before omission.
export const MAX_APPIUM_CONSOLE_RECORD_CHARS = 262_144;

const UPLOAD_TIMEOUT_MS = 30_000;
const MAX_RECORD_CHARS = 16 * 1024;
const UNKNOWN_ROUTE = '<unknown route>';

type AllowedLogLevel = 'info' | 'warn' | 'error';

const LEVEL_INFO: ReadonlySet<AllowedLogLevel> = new Set(['info']);
const LEVEL_WARN: ReadonlySet<AllowedLogLevel> = new Set(['warn']);
const LEVEL_ERROR: ReadonlySet<AllowedLogLevel> = new Set(['error']);
const ALLOWED_LOG_LEVELS: ReadonlySet<string> = new Set<AllowedLogLevel>(['info', 'warn', 'error']);
const TIMESTAMP_REGEX = /^(\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}[:.]\d{3})$/;
const COMPONENT_PREFIX_REGEX = /^\[([A-Za-z][A-Za-z0-9 ]{0,40})(?:@(?:[0-9a-fA-F]{4,8}|\?{4}))?\] /;
const LEADING_SIGNATURE_REGEX = /^\[[^\]\r\n]{1,8}\](?=\[)/;
const ALLOWED_ERROR_CODES = new Set([
  'ENOENT',
  'EACCES',
  'EPERM',
  'ENOSPC',
  'EROFS',
  'EIO',
  'EMFILE',
  'ENFILE',
  'EEXIST',
  'ENOTDIR',
  'EISDIR',
  'ETIMEDOUT',
  'ECONNRESET',
  'ECONNREFUSED',
  'EPIPE',
  'ABORT_ERR',
  'ERR_STREAM_PREMATURE_CLOSE',
]);

const WDA_STARTUP_STRATEGIES = new Map<string, string>([
  ['existing-url', '[WDA] startup strategy: existing-url'],
  ['simulator', '[WDA] startup strategy: simulator'],
  ['real-device-preinstalled', '[WDA] startup strategy: real-device-preinstalled'],
  ['real-device-xcodebuild', '[WDA] startup strategy: real-device-xcodebuild'],
]);
const HTTP_REQUEST_REGEX = /^--> (GET|POST|PUT|PATCH|DELETE|HEAD|OPTIONS) (\S+)(?:\s[\s\S]*)?$/;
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

type EventFormatter = string | ((match: RegExpExecArray) => string | null);
type EventRule = readonly [
  emitters: ReadonlySet<string>,
  levels: ReadonlySet<AllowedLogLevel>,
  pattern: RegExp,
  label: EventFormatter,
];

// Exact logger prefixes verified in appium@3.9.1, @appium/base-driver@10.8.3,
// appium-xcuitest-driver@12.22.8, appium-webdriveragent@16.17.7, and
// appium-uiautomator2-driver@8.7.3. Subprocess loggers such as `Xcode` are never trusted.
const HTTP = new Set(['HTTP']);
const APPIUM = new Set(['Appium']);
const APPIUM_DRIVER = new Set(['AppiumDriver']);
const BASE_DRIVER = new Set(['BaseDriver', 'XCUITestDriver', 'AndroidUiautomator2Driver']);
const WD_PROXY = new Set([
  'WD Proxy',
  'XCUITestDriver',
  'WebDriverAgent',
  'AndroidUiautomator2Driver',
]);
const XCUITEST_DRIVER = new Set(['XCUITestDriver']);
const WDA = new Set(['XCUITestDriver', 'WebDriverAgent']);
const UIA2_DRIVER = new Set(['AndroidUiautomator2Driver']);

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

function formatHttpResponse(match: RegExpExecArray): string | null {
  const route = matchAppiumRouteTemplate(match[2]);
  if (match[3] === '-') {
    return `[HTTP] <-- ${match[1]} ${route} response status unavailable`;
  }
  const status = parseStatusCode(match[3]);
  const durationMs = match[4] === '-' ? '-' : parseNonNegativeDurationString(match[4]);
  const bytes = match[5] === '-' ? '-' : parseNonNegativeInt(match[5]);
  return status === null || durationMs === null || bytes === null
    ? null
    : `[HTTP] <-- ${match[1]} ${route} ${status} ${durationMs} ms - ${bytes}`;
}

// Single emitter- and level-scoped rule table verified against appium@3.9.1,
// @appium/base-driver@10.8.3, appium-xcuitest-driver@12.22.8, appium-webdriveragent@16.17.7, and
// appium-uiautomator2-driver@8.7.3. Every rule emits a fixed label (never copied substrings); only
// Appium-measured integers/durations/status codes are parsed (never capability values or URLs).
const EVENT_RULES: readonly EventRule[] = [
  // @appium/base-driver@10.8.3 build/lib/express/express-logging.js:39 (HTTP, info)
  [
    HTTP,
    LEVEL_INFO,
    HTTP_REQUEST_REGEX,
    match => `[HTTP] --> ${match[1]} ${matchAppiumRouteTemplate(match[2])}`,
  ],
  // @appium/base-driver@10.8.3 build/lib/express/express-logging.js:24 (HTTP, info)
  [HTTP, LEVEL_INFO, HTTP_RESPONSE_REGEX, formatHttpResponse],
  // @appium/base-driver@10.8.3 build/lib/express/idempotency.js:65 (HTTP, info)
  [
    HTTP,
    LEVEL_INFO,
    /^Waiting for the response to be rerouted to the current request$/,
    '[HTTP] duplicate request waiting for original',
  ],
  // @appium/base-driver@10.8.3 build/lib/express/idempotency.js:56 (HTTP, info)
  [
    HTTP,
    LEVEL_INFO,
    /^Rerouting its response to the current request$/,
    '[HTTP] duplicate request replaying cached response',
  ],
  // appium@3.9.1 build/lib/bootstrap/main-helpers.js:115 (Appium, info)
  [
    APPIUM,
    LEVEL_INFO,
    /^Welcome to Appium v\d+\.\d+\.\d+(?:-[A-Za-z0-9.]+)?(?: \(REV [^\r\n]{1,64}\))?$/,
    '[Appium] server starting',
  ],
  // appium@3.9.1 build/lib/bootstrap/main-helpers.js:63 (Appium, info)
  [
    APPIUM,
    LEVEL_INFO,
    /^Appium REST http interface listener started on https?:\/\/[^\r\n]+$/,
    '[Appium] server started',
  ],
  // appium@3.9.1 build/lib/extension/index.js:92 (Appium, info)
  [
    APPIUM,
    LEVEL_INFO,
    /^Attempting to load driver [A-Za-z0-9_@/-]{1,64}\.\.\.$/,
    '[Appium] loading driver',
  ],
  // appium@3.9.1 build/lib/extension/driver-config.js:43 (Appium, info)
  [
    APPIUM,
    LEVEL_INFO,
    /^The '[A-Za-z0-9_@/-]{1,64}' driver was installed and matched caps\.$/,
    '[Appium] driver matched',
  ],
  // appium@3.9.1 build/lib/bootstrap/appium-main-runner.js:89 (Appium, info)
  [
    APPIUM,
    LEVEL_INFO,
    /^Received SIG[A-Z0-9]{1,12} - shutting down$/,
    '[Appium] shutdown signal received',
  ],
  // appium@3.9.1 build/lib/appium.js:169-171 (AppiumDriver, info)
  [
    APPIUM_DRIVER,
    LEVEL_INFO,
    /^Appium v\d+\.\d+\.\d+[^\r\n]{0,40} creating new [A-Za-z0-9_]{1,64}(?: \(v[^\r\n]{1,40}\))? session$/,
    '[Appium] creating session',
  ],
  // appium@3.9.1 build/lib/appium.js:284-285 (AppiumDriver, info)
  [
    APPIUM_DRIVER,
    LEVEL_INFO,
    /^New [A-Za-z0-9_]{1,64} session created successfully, session [^\s\r\n]+ added to master session list$/,
    '[Appium] session created',
  ],
  // appium@3.9.1 build/lib/appium.js:343,410 (AppiumDriver, info)
  [
    APPIUM_DRIVER,
    LEVEL_INFO,
    /^Removing session '?[^\s'\r\n]+'? from our master session list$/,
    '[Appium] session deleted',
  ],
  // appium@3.9.1 build/lib/appium.js:326 (AppiumDriver, warn)
  [
    APPIUM_DRIVER,
    LEVEL_WARN,
    /^Ending session, cause was '[\s\S]*'$/,
    '[Appium] unexpected session shutdown',
  ],
  // @appium/base-driver@10.8.3 build/lib/basedriver/driver.js:302 (BaseDriver subclasses, info)
  [
    BASE_DRIVER,
    LEVEL_INFO,
    /^Session created with session id: [^\s\r\n]+$/,
    '[BaseDriver] session created',
  ],
  // @appium/base-driver@10.8.3 build/lib/basedriver/driver.js:204 (BaseDriver subclasses, warn)
  [
    BASE_DRIVER,
    LEVEL_WARN,
    /^Shutting down because we waited \d+(?:\.\d+)? seconds for a command$/,
    '[BaseDriver] idle command timeout',
  ],
  // @appium/base-driver@10.8.3 build/lib/jsonwp-proxy/proxy.js:207 (WD Proxy / passed driver log, info)
  [
    WD_PROXY,
    LEVEL_INFO,
    /^Determined the downstream protocol as '(?:W3C|MJSONWP)'$/,
    '[WD Proxy] downstream protocol ready',
  ],
  // @appium/base-driver@10.8.3 build/lib/jsonwp-proxy/proxy.js:227-228 (WD Proxy / passed driver log, info)
  [
    WD_PROXY,
    LEVEL_INFO,
    /^Got response with status (\d{3}):[\s\S]*$/,
    match => {
      const status = parseStatusCode(match[1]);
      return status === null ? null : `[WD Proxy] response status ${status}`;
    },
  ],
  // @appium/base-driver@10.8.3 build/lib/jsonwp-proxy/proxy.js:227,229 (WD Proxy / passed driver log, info)
  [
    WD_PROXY,
    LEVEL_INFO,
    /^Got response with unknown status:[\s\S]*$/,
    '[WD Proxy] response status unknown',
  ],
  // appium-xcuitest-driver@12.22.8 build/lib/driver.js:1164 (XCUITestDriver, info)
  [XCUITEST_DRIVER, LEVEL_INFO, /^Setting up simulator$/, '[XCUITest] setting up simulator'],
  // appium-xcuitest-driver@12.22.8 build/lib/device/simulator-management.js:181 (XCUITestDriver, info)
  [
    XCUITEST_DRIVER,
    LEVEL_INFO,
    /^The app has been successfully installed in (\d+)ms$/,
    formatMs('[XCUITest] app installed'),
  ],
  // appium-xcuitest-driver@12.22.8 build/lib/commands/wda/startup.js:45 (XCUITestDriver, info)
  [
    XCUITEST_DRIVER,
    LEVEL_INFO,
    /^Installing prebuilt WDA at '[^'\r\n]+'\. Bundle identifier: [^\r\n]+\.$/,
    '[WDA] install started',
  ],
  // appium-xcuitest-driver@12.22.8 build/lib/commands/wda/startup.js:180 (XCUITestDriver, info)
  [XCUITEST_DRIVER, LEVEL_INFO, /^Retrying WDA startup \(\d+ of \d+\)$/, '[WDA] launch retry'],
  // appium-xcuitest-driver@12.22.8 build/lib/commands/wda/startup.js:343 (XCUITestDriver, info)
  [XCUITEST_DRIVER, LEVEL_INFO, /^Quitting WebDriverAgent$/, '[WDA] quitting'],
  // appium-xcuitest-driver@12.22.8 build/lib/commands/wda/startup.js:335 (XCUITestDriver, info)
  [
    XCUITEST_DRIVER,
    LEVEL_INFO,
    /^WDA session startup took (\d+)ms$/,
    formatMs('[WDA] session created'),
  ],
  // appium-xcuitest-driver@12.22.8 build/lib/commands/wda/startup.js:262 (XCUITestDriver, info)
  [XCUITEST_DRIVER, LEVEL_INFO, /^WebDriverAgent version: '[^'\r\n]+'$/, '[WDA] ready'],
  // appium-xcuitest-driver@12.22.8 build/lib/commands/wda/startup.js:265 (XCUITestDriver, warn)
  [
    XCUITEST_DRIVER,
    LEVEL_WARN,
    /^WebDriverAgent does not provide any version information\. This might indicate either a custom or an outdated build\.$/,
    '[WDA] ready',
  ],
  // appium-webdriveragent@16.17.7 build/lib/webdriveragent.js:256 (XCUITestDriver / WebDriverAgent, info)
  [
    WDA,
    LEVEL_INFO,
    /^Selected '(existing-url|simulator|real-device-preinstalled|real-device-xcodebuild)' WebDriverAgent startup strategy$/,
    match => WDA_STARTUP_STRATEGIES.get(match[1]) ?? null,
  ],
  // appium-webdriveragent@16.17.7 build/lib/wda-strategies.js:13 (XCUITestDriver / WebDriverAgent, info)
  [WDA, LEVEL_INFO, /^Using provided WebdriverAgent at '[^'\r\n]+'$/, '[WDA] using existing URL'],
  // appium-webdriveragent@16.17.7 build/lib/webdriveragent.js:336-338 (XCUITestDriver / WebDriverAgent, info)
  [
    WDA,
    LEVEL_INFO,
    /^Will reuse previously cached WDA instance at '[^'\r\n]+'(?: with '[^'\r\n]+')?\. Set the wdaLocalPort capability to a value different from \d+ if this is an undesired behavior\.$/,
    '[WDA] reusing cached instance',
  ],
  // appium-webdriveragent@16.17.7 build/lib/wda-strategies.js:161,188 (XCUITestDriver / WebDriverAgent, info)
  [
    WDA,
    LEVEL_INFO,
    /^Launching WebDriverAgent on the device(?: without xcodebuild)?$/,
    '[WDA] launch started',
  ],
  // appium-uiautomator2-driver@8.7.3 build/lib/uiautomator2-server/core.js:91 (AndroidUiautomator2Driver, info)
  [
    UIA2_DRIVER,
    LEVEL_INFO,
    /^Server packages are going to be \(re\)installed$/,
    '[UiAutomator2] installing server packages',
  ],
  // appium-uiautomator2-driver@8.7.3 build/lib/uiautomator2-server/core.js:125 (AndroidUiautomator2Driver, info)
  [
    UIA2_DRIVER,
    LEVEL_INFO,
    /^Starting UIAutomator2 server [^\r\n]+$/,
    '[UiAutomator2] starting server',
  ],
  // appium-uiautomator2-driver@8.7.3 build/lib/uiautomator2-server/core.js:134 (AndroidUiautomator2Driver, info)
  [
    UIA2_DRIVER,
    LEVEL_INFO,
    /^Waiting up to \d+ms for UiAutomator2 to be online\.\.\.$/,
    '[UiAutomator2] waiting for server',
  ],
  // appium-uiautomator2-driver@8.7.3 build/lib/uiautomator2-server/core.js:171 (AndroidUiautomator2Driver, warn)
  [
    UIA2_DRIVER,
    LEVEL_WARN,
    /^The instrumentation process has been unexpectedly terminated\. Retrying UiAutomator2 startup \(#\d+ of \d+\)$/,
    '[UiAutomator2] instrumentation terminated, retrying',
  ],
  // appium-uiautomator2-driver@8.7.3 build/lib/uiautomator2-server/core.js:158,168 (AndroidUiautomator2Driver, error)
  [
    UIA2_DRIVER,
    LEVEL_ERROR,
    /^The instrumentation process cannot be initialized(?: within \d+ms timeout)?\. [^\r\n]+$/,
    '[UiAutomator2] instrumentation startup failed',
  ],
];

type FilteredRecordResult = { keep: true; line: string } | { keep: false; timestamp: string };

const JSON_ARRAY_CONTAINER_OR_STRING_PREFIX_REGEX = /^\[\s*[{"[]/;
const JSON_ARRAY_EMPTY_REGEX = /^\[\s*\]\s*$/;
const JSON_ARRAY_SCALAR_REGEX =
  /^\[\s*(?:-?(?:0|[1-9]\d*)(?:\.\d+)?(?:[eE][+-]?\d+)?|true|false|null|"(?:\\.|[^"\\])*")\s*(?:,|\]\s*$)/;

function normalizeConsoleLinePrefix(line: string): string {
  // stripVTControlCharacters removes ANSI/VT escape sequences; trimStart removes leading
  // whitespace as well as UTF-8 BOM (\uFEFF).
  return stripVTControlCharacters(line).trimStart();
}

function isJsonArrayConsoleLine(clean: string): boolean {
  return (
    JSON_ARRAY_CONTAINER_OR_STRING_PREFIX_REGEX.test(clean) ||
    JSON_ARRAY_EMPTY_REGEX.test(clean) ||
    JSON_ARRAY_SCALAR_REGEX.test(clean)
  );
}

function hasAppiumConsoleJsonPrefix(line: string): boolean {
  const clean = normalizeConsoleLinePrefix(line);
  return clean.startsWith('{') || isJsonArrayConsoleLine(clean);
}

/**
 * Appium 3.9.1's `--log-format json` applies to both console and file transports, adding a
 * `context` object (which can carry caller headers such as `requestId`) to console error lines.
 * Extract only `message` from valid JSON log records to match text mode and drop `context`;
 * replace incomplete, malformed, or array JSON lines (anything starting with `{`, parsing as a
 * JSON array, or matching a JSON array shape after stripping ANSI/VT sequences, BOM, and leading
 * whitespace: `[` + `{`/`[`/`"`, empty `[ ]`, `[` + JSON scalar + `,`, or exact `[` + JSON
 * scalar + `]`) with a fixed omission label; forward plain-text lines unchanged.
 */
export function formatAppiumConsoleLine(line: string): string {
  const clean = normalizeConsoleLinePrefix(line);
  if (clean.startsWith('{')) {
    let parsed: unknown;
    try {
      parsed = JSON.parse(clean);
    } catch {
      return APPIUM_CONSOLE_RECORD_OMITTED;
    }
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
      return APPIUM_CONSOLE_RECORD_OMITTED;
    }
    const { level, message } = parsed as Record<string, unknown>;
    return typeof level === 'string' && typeof message === 'string'
      ? message
      : APPIUM_CONSOLE_RECORD_OMITTED;
  }
  if (clean.startsWith('[')) {
    if (isJsonArrayConsoleLine(clean)) {
      return APPIUM_CONSOLE_RECORD_OMITTED;
    }
    try {
      if (Array.isArray(JSON.parse(clean))) {
        return APPIUM_CONSOLE_RECORD_OMITTED;
      }
    } catch {
      // Plain bracket-prefixed lines (e.g. `[HTTP] warning`) pass through unchanged.
    }
  }
  return line;
}

export const APPIUM_CONSOLE_OUTPUT_OPTIONS: ProcessOutputOptions = {
  transformLine: formatAppiumConsoleLine,
  maxRawLineChars: MAX_APPIUM_CONSOLE_RECORD_CHARS,
  overlongRawLineLabel: linePrefix =>
    hasAppiumConsoleJsonPrefix(linePrefix) ? APPIUM_CONSOLE_RECORD_OMITTED : undefined,
};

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
  const emitter = prefixMatch[1];
  const body = cleanMessage.slice(prefixMatch[0].length);
  const allowedLevel = level as AllowedLogLevel;

  for (const [emitters, levels, pattern, formatter] of EVENT_RULES) {
    if (!emitters.has(emitter) || !levels.has(allowedLevel)) {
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

function extractSafeErrorCode(err: unknown): string {
  if (!err || typeof err !== 'object') {
    return 'UNKNOWN';
  }
  const { code, name, cause } = err as { code?: unknown; name?: unknown; cause?: unknown };
  if (name === 'TimeoutError') {
    return 'ETIMEDOUT';
  }
  if (cause && typeof cause === 'object' && (cause as { name?: unknown }).name === 'TimeoutError') {
    return 'ETIMEDOUT';
  }
  if (typeof code === 'string' && ALLOWED_ERROR_CODES.has(code)) {
    return code;
  }
  if (cause && typeof cause === 'object') {
    const causeCode = (cause as { code?: unknown }).code;
    if (typeof causeCode === 'string' && ALLOWED_ERROR_CODES.has(causeCode)) {
      return causeCode;
    }
  }
  return 'UNKNOWN';
}

export function sanitizeAppiumLogError(operation: string, err: unknown): SystemError {
  const code = extractSafeErrorCode(err);
  const error = new SystemError(`Failed to ${operation} (${code}).`);
  (error as NodeJS.ErrnoException).code = code;
  return error;
}
