import { SystemError } from '@expo/eas-build-job';
import fs from 'node:fs';
import path from 'node:path';
import { stripVTControlCharacters } from 'node:util';

import {
  type DeviceRunSessionEvent,
  type DeviceRunSessionEventSource,
} from './deviceRunSessionEvents';
import { type ProcessOutputOptions } from './processOutput';

export const APPIUM_SERVER_LOG_FILENAME = 'appium-server.log';
// Keep job console output at `error` while recording incoming HTTP requests, driver progress,
// warnings, and errors to the log file at `info` (verified against Appium 3.9.1's logsink).
export const APPIUM_SERVER_LOG_LEVEL = 'error:info';
// Use Appium's NDJSON format (available since Appium 2.10.0, covering all Appium 3.x releases)
// so each log entry stays a single JSON line with escaped newlines, level, and timestamp.
export const APPIUM_SERVER_LOG_FORMAT = 'json';
export const APPIUM_CONSOLE_RECORD_OMITTED = '[Appium console record omitted]';
// Maximum raw console line length in characters (UTF-16 code units) before omission.
export const MAX_APPIUM_CONSOLE_RECORD_CHARS = 262_144;
export const MAX_APPIUM_SERVER_LOG_LINE_CHARS = 16 * 1024;
export const MAX_APPIUM_SERVER_LOG_EVENTS = 500;

const APPIUM_PRODUCER = 'appium';
const UNKNOWN_ROUTE = '<unknown route>';
const MAX_OPEN_SESSION_REQUESTS = 64;

type AllowedLogLevel = 'info' | 'warn' | 'error';

const ALLOWED_LOG_LEVELS: ReadonlySet<string> = new Set<AllowedLogLevel>(['info', 'warn', 'error']);
const TIMESTAMP_REGEX = /^(\d{4})-(\d{2})-(\d{2}) (\d{2}):(\d{2}):(\d{2})[:.](\d{3})$/;
const COMPONENT_PREFIX_REGEX = /^\[([A-Za-z][A-Za-z0-9 ]{0,40})(?:@(?:[0-9a-fA-F]{4,8}|\?{4}))?\] /;
const LEADING_SIGNATURE_REGEX = /^\[[^\]\r\n]{1,8}\](?=\[)/;
const HTTP_REQUEST_REGEX = /^--> (GET|POST|PUT|PATCH|DELETE|HEAD|OPTIONS) (\S+)(?:\s[\s\S]*)?$/;
const HTTP_RESPONSE_REGEX =
  /^<-- (GET|POST|PUT|PATCH|DELETE|HEAD|OPTIONS) (\S+) (\d{3}|-) (\d+(?:\.\d+)?|-) ms - (\d+|-)$/;

const ALLOWED_HTTP_METHODS = new Map(
  ['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'HEAD', 'OPTIONS'].map(method => [method, method])
);

const ALLOWED_ERROR_CODES = new Set(
  'ENOENT EACCES EPERM ENOSPC EROFS EIO EMFILE ENFILE EEXIST ENOTDIR EISDIR ETIMEDOUT ECONNRESET ECONNREFUSED EPIPE ABORT_ERR ERR_STREAM_PREMATURE_CLOSE'.split(
    ' '
  )
);

const WDA_STARTUP_STRATEGIES = new Map<string, readonly [strategy: string, summary: string]>([
  ['existing-url', ['existing-url', 'Selected WebDriverAgent startup strategy: existing URL']],
  ['simulator', ['simulator', 'Selected WebDriverAgent startup strategy: simulator']],
  [
    'real-device-preinstalled',
    [
      'real-device-preinstalled',
      'Selected WebDriverAgent startup strategy: preinstalled on device',
    ],
  ],
  [
    'real-device-xcodebuild',
    ['real-device-xcodebuild', 'Selected WebDriverAgent startup strategy: xcodebuild on device'],
  ],
]);

// Known W3C WebDriver and Appium 3 route templates. Every parameter position becomes its fixed
// placeholder regardless of shape, and any unrecognized path becomes `<unknown route>`.
const KNOWN_APPIUM_ROUTES: readonly string[] = [
  '/status',
  '/sessions',
  '/appium/sessions',
  '/session',
  '/session/:sessionId',
  ...'timeouts url title window window/handles window/rect frame frame/parent element elements element/active element/:elementId source execute/sync execute/async cookie cookie/:name actions keys alert/dismiss alert/accept alert/text screenshot orientation location context contexts log se/log appium/context appium/contexts appium/capabilities appium/settings appium/events appium/log_event appium/start_recording_screen appium/stop_recording_screen'
    .split(' ')
    .map(suffix => `/session/:sessionId/${suffix}`),
  ...'element elements selected displayed attribute/:name property/:name text name rect enabled click clear value screenshot'
    .split(' ')
    .map(suffix => `/session/:sessionId/element/:elementId/${suffix}`),
  ...'activate_app terminate_app app_state install_app remove_app app_installed hide_keyboard push_file pull_file lock unlock press_keycode current_activity current_package'
    .split(' ')
    .map(suffix => `/session/:sessionId/appium/device/${suffix}`),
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
  if (!segment) {
    return null;
  }
  // Prefer literal segment matches over `:param` so e.g. `/element/active` beats `/element/:elementId`.
  const literalChild = node.literals.get(segment);
  const literalMatch = literalChild ? matchRouteSegments(literalChild, segments, index + 1) : null;
  return literalMatch ?? (node.param ? matchRouteSegments(node.param, segments, index + 1) : null);
}

function matchAppiumRouteTemplate(rawUrl: string): string {
  let pathname = rawUrl.split(/[?#]/, 1)[0];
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

function isIgnoredHttpRoute(method: string, route: string): boolean {
  return (
    (method === 'GET' && (route === '/status' || route === '/appium/sessions')) ||
    (method === 'POST' && route === '/session/:sessionId/appium/events')
  );
}

type MatchedEventPayload = {
  type: string;
  operationId?: string;
  outcome?: 'success' | 'failure';
  durationMs?: number;
  summary: string;
  data?: Record<string, unknown>;
};

type StaticEventRule = readonly [
  emitters: ReadonlySet<string>,
  level: AllowedLogLevel,
  pattern: RegExp,
  type: string,
  build: string | ((match: RegExpExecArray) => Omit<MatchedEventPayload, 'type'> | null),
];

// Exact logger prefixes verified in appium@3.9.1, @appium/base-driver@10.8.3,
// appium-xcuitest-driver@12.22.8, appium-webdriveragent@16.17.7, and
// appium-uiautomator2-driver@8.7.3. Subprocess loggers such as `Xcode` are never trusted.
const APPIUM = new Set(['Appium']);
const APPIUM_DRIVER = new Set(['AppiumDriver']);
const BASE_DRIVER = new Set(['BaseDriver', 'XCUITestDriver', 'AndroidUiautomator2Driver']);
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

function parseNonNegativeNumber(raw: string): number | null {
  const value = Number(raw);
  return Number.isFinite(value) && value >= 0 ? value : null;
}

function parseAppiumTimestampToIso(raw: string): string | null {
  const match = TIMESTAMP_REGEX.exec(raw);
  if (!match) {
    return null;
  }
  const [year, month, day, hour, minute, second, ms] = match.slice(1).map(Number);
  const date = new Date(Date.UTC(year, month - 1, day, hour, minute, second, ms));
  const valid =
    !Number.isNaN(date.getTime()) &&
    date.getUTCFullYear() === year &&
    date.getUTCMonth() === month - 1 &&
    date.getUTCDate() === day &&
    date.getUTCHours() === hour &&
    date.getUTCMinutes() === minute &&
    date.getUTCSeconds() === second &&
    date.getUTCMilliseconds() === ms;
  return valid ? date.toISOString() : null;
}

function timedSummary(
  summary: string
): (match: RegExpExecArray) => Omit<MatchedEventPayload, 'type'> | null {
  return match => {
    const durationMs = parseNonNegativeInt(match[1]);
    return durationMs === null ? null : { durationMs, summary };
  };
}

// Single emitter- and level-scoped rule table for lifecycle and driver milestones. Every rule emits
// fixed customer-facing text (never copied substrings); only Appium-measured integers and fixed
// enum labels are parsed.
const MILESTONE_RULES: readonly StaticEventRule[] = [
  // appium@3.9.1 build/lib/bootstrap/main-helpers.js:63
  [
    APPIUM,
    'info',
    /^Appium REST http interface listener started on https?:\/\/[^\r\n]+$/,
    'server.lifecycle',
    'Appium server started',
  ],
  // appium@3.9.1 build/lib/bootstrap/appium-main-runner.js:89
  [
    APPIUM,
    'info',
    /^Received SIG[A-Z0-9]{1,12} - shutting down$/,
    'server.lifecycle',
    'Appium server received shutdown signal',
  ],
  // appium@3.9.1 build/lib/appium.js:326
  [
    APPIUM_DRIVER,
    'warn',
    /^Ending session, cause was '[\s\S]*'$/,
    'server.lifecycle',
    'Appium ended the session unexpectedly',
  ],
  // @appium/base-driver@10.8.3 build/lib/basedriver/driver.js:204
  [
    BASE_DRIVER,
    'warn',
    /^Shutting down because we waited \d+(?:\.\d+)? seconds for a command$/,
    'server.lifecycle',
    'Appium ended the session after waiting for a command',
  ],
  // appium-xcuitest-driver@12.22.8 build/lib/driver.js:1164
  [
    XCUITEST_DRIVER,
    'info',
    /^Setting up simulator$/,
    'driver.milestone',
    'Setting up the iOS simulator',
  ],
  // appium-xcuitest-driver@12.22.8 build/lib/device/simulator-management.js:181
  [
    XCUITEST_DRIVER,
    'info',
    /^The app has been successfully installed in (\d+)ms$/,
    'driver.milestone',
    timedSummary('Installed the app on the simulator'),
  ],
  // appium-xcuitest-driver@12.22.8 build/lib/commands/wda/startup.js:45
  [
    XCUITEST_DRIVER,
    'info',
    /^Installing prebuilt WDA at '[^'\r\n]+'\. Bundle identifier: [^\r\n]+\.$/,
    'driver.milestone',
    'Installing prebuilt WebDriverAgent',
  ],
  // appium-xcuitest-driver@12.22.8 build/lib/commands/wda/startup.js:180
  [
    XCUITEST_DRIVER,
    'info',
    /^Retrying WDA startup \(\d+ of \d+\)$/,
    'driver.milestone',
    'Retrying WebDriverAgent launch',
  ],
  // appium-xcuitest-driver@12.22.8 build/lib/commands/wda/startup.js:343
  [
    XCUITEST_DRIVER,
    'info',
    /^Quitting WebDriverAgent$/,
    'driver.milestone',
    'Stopping WebDriverAgent',
  ],
  // appium-xcuitest-driver@12.22.8 build/lib/commands/wda/startup.js:335
  [
    XCUITEST_DRIVER,
    'info',
    /^WDA session startup took (\d+)ms$/,
    'driver.milestone',
    timedSummary('WebDriverAgent session created'),
  ],
  // appium-xcuitest-driver@12.22.8 build/lib/commands/wda/startup.js:262,265
  [
    XCUITEST_DRIVER,
    'info',
    /^WebDriverAgent version: '[^'\r\n]+'$/,
    'driver.milestone',
    'WebDriverAgent is ready',
  ],
  [
    XCUITEST_DRIVER,
    'warn',
    /^WebDriverAgent does not provide any version information\. This might indicate either a custom or an outdated build\.$/,
    'driver.milestone',
    'WebDriverAgent is ready',
  ],
  // appium-webdriveragent@16.17.7 build/lib/webdriveragent.js:256
  [
    WDA,
    'info',
    /^Selected '(existing-url|simulator|real-device-preinstalled|real-device-xcodebuild)' WebDriverAgent startup strategy$/,
    'driver.milestone',
    match => {
      const entry = WDA_STARTUP_STRATEGIES.get(match[1]);
      return entry ? { summary: entry[1], data: { strategy: entry[0] } } : null;
    },
  ],
  // appium-webdriveragent@16.17.7 build/lib/wda-strategies.js:13
  [
    WDA,
    'info',
    /^Using provided WebdriverAgent at '[^'\r\n]+'$/,
    'driver.milestone',
    'Using an existing WebDriverAgent server',
  ],
  // appium-webdriveragent@16.17.7 build/lib/webdriveragent.js:336-338
  [
    WDA,
    'info',
    /^Will reuse previously cached WDA instance at '[^'\r\n]+'(?: with '[^'\r\n]+')?\. Set the wdaLocalPort capability to a value different from \d+ if this is an undesired behavior\.$/,
    'driver.milestone',
    'Reusing a cached WebDriverAgent instance',
  ],
  // appium-webdriveragent@16.17.7 build/lib/wda-strategies.js:161,188
  [
    WDA,
    'info',
    /^Launching WebDriverAgent on the device(?: without xcodebuild)?$/,
    'driver.milestone',
    'Launching WebDriverAgent',
  ],
  // appium-uiautomator2-driver@8.7.3 build/lib/uiautomator2-server/core.js:91,125,134,171,158,168
  [
    UIA2_DRIVER,
    'info',
    /^Server packages are going to be \(re\)installed$/,
    'driver.milestone',
    'Installing UiAutomator2 server packages',
  ],
  [
    UIA2_DRIVER,
    'info',
    /^Starting UIAutomator2 server [^\r\n]+$/,
    'driver.milestone',
    'Starting the UiAutomator2 server',
  ],
  [
    UIA2_DRIVER,
    'info',
    /^Waiting up to \d+ms for UiAutomator2 to be online\.\.\.$/,
    'driver.milestone',
    'Waiting for the UiAutomator2 server to come online',
  ],
  [
    UIA2_DRIVER,
    'warn',
    /^The instrumentation process has been unexpectedly terminated\. Retrying UiAutomator2 startup \(#\d+ of \d+\)$/,
    'driver.milestone',
    'UiAutomator2 instrumentation stopped unexpectedly; retrying',
  ],
  [
    UIA2_DRIVER,
    'error',
    /^The instrumentation process cannot be initialized(?: within \d+ms timeout)?\. [^\r\n]+$/,
    'driver.milestone',
    'UiAutomator2 instrumentation failed to start',
  ],
];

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
 * replace incomplete, malformed, or array JSON lines with a fixed omission label; forward
 * plain-text lines unchanged.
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

function extractInternalRequestId(context: unknown): string | undefined {
  if (!context || typeof context !== 'object' || Array.isArray(context)) {
    return undefined;
  }
  const raw = (context as { requestId?: unknown }).requestId;
  return typeof raw === 'string' && raw.length > 0 && raw.length <= 256 ? raw : undefined;
}

/**
 * Create a {@link DeviceRunSessionEventSource} that tails Appium's NDJSON server log and emits
 * reconstructed, fixed-summary session events for `POST /session` lifecycles, server errors
 * (status >= 500 or unavailable status `-`), Appium lifecycle transitions, and driver startup
 * milestones. Never refreshes the idle timer (`countsAsActivity: false`) and caps both line
 * length and total emitted events per session.
 */
export function createAppiumServerLogEventSource(
  logFilePath: string,
  { maxEvents = MAX_APPIUM_SERVER_LOG_EVENTS }: { maxEvents?: number } = {}
): DeviceRunSessionEventSource {
  let emittedEventCount = 0;
  let limitReached = false;
  let nextSessionOpNumber = 1;
  const openSessionQueue: { operationId: string; requestId?: string }[] = [];
  const openSessionByRequestId = new Map<string, string>();

  const dropTrackedRequestId = (entry: { operationId: string; requestId?: string } | undefined) => {
    if (entry?.requestId && openSessionByRequestId.get(entry.requestId) === entry.operationId) {
      openSessionByRequestId.delete(entry.requestId);
    }
  };

  const openSessionOperation = (sourceKey: string, requestId: string | undefined): string => {
    const operationId = `${sourceKey}:session:${nextSessionOpNumber++}`;
    if (openSessionQueue.length >= MAX_OPEN_SESSION_REQUESTS) {
      dropTrackedRequestId(openSessionQueue.shift());
    }
    openSessionQueue.push({ operationId, requestId });
    if (requestId) {
      openSessionByRequestId.set(requestId, operationId);
    }
    return operationId;
  };

  const closeSessionOperation = (sourceKey: string, requestId: string | undefined): string => {
    if (requestId) {
      const matched = openSessionByRequestId.get(requestId);
      if (matched) {
        openSessionByRequestId.delete(requestId);
        const index = openSessionQueue.findIndex(entry => entry.operationId === matched);
        if (index !== -1) {
          openSessionQueue.splice(index, 1);
        }
        return matched;
      }
      // A response with an unseen requestId (e.g. body-parser 400 before the request logger ran)
      // must not claim a different in-flight POST /session's operationId.
      return `${sourceKey}:session:${nextSessionOpNumber++}`;
    }
    const unnamedIndex = openSessionQueue.findIndex(entry => entry.requestId === undefined);
    const oldest =
      unnamedIndex !== -1 ? openSessionQueue.splice(unnamedIndex, 1)[0] : openSessionQueue.shift();
    dropTrackedRequestId(oldest);
    return oldest?.operationId ?? `${sourceKey}:session:${nextSessionOpNumber++}`;
  };

  const matchHttpRecord = (
    body: string,
    sourceKey: string,
    sequenceNumber: number,
    requestId: string | undefined
  ): MatchedEventPayload | null => {
    const requestMatch = HTTP_REQUEST_REGEX.exec(body);
    if (requestMatch) {
      const method = ALLOWED_HTTP_METHODS.get(requestMatch[1]);
      const route = method ? matchAppiumRouteTemplate(requestMatch[2]) : UNKNOWN_ROUTE;
      if (method === 'POST' && route === '/session') {
        return {
          type: 'operation.started',
          operationId: openSessionOperation(sourceKey, requestId),
          summary: 'Creating the session',
          data: { method: 'POST', route: '/session' },
        };
      }
      return null;
    }

    const responseMatch = HTTP_RESPONSE_REGEX.exec(body);
    if (!responseMatch) {
      return null;
    }
    const method = ALLOWED_HTTP_METHODS.get(responseMatch[1]);
    if (!method) {
      return null;
    }
    const route = matchAppiumRouteTemplate(responseMatch[2]);
    if (isIgnoredHttpRoute(method, route)) {
      return null;
    }
    let durationMs: number | undefined;
    if (responseMatch[4] !== '-') {
      const parsedDuration = parseNonNegativeNumber(responseMatch[4]);
      if (parsedDuration === null) {
        return null;
      }
      durationMs = parsedDuration;
    }
    if (responseMatch[5] !== '-' && parseNonNegativeInt(responseMatch[5]) === null) {
      return null;
    }

    const isSessionCreation = method === 'POST' && route === '/session';
    if (responseMatch[3] === '-') {
      return {
        type: 'operation.completed',
        operationId: isSessionCreation
          ? closeSessionOperation(sourceKey, requestId)
          : `${sourceKey}:http:${sequenceNumber}`,
        outcome: 'failure',
        ...(durationMs !== undefined ? { durationMs } : {}),
        summary: `No response status recorded for ${method} ${route}`,
        data: { method, route },
      };
    }

    const status = parseStatusCode(responseMatch[3]);
    if (status === null) {
      return null;
    }
    if (isSessionCreation) {
      const isSuccess = status >= 200 && status < 300;
      return {
        type: 'operation.completed',
        operationId: closeSessionOperation(sourceKey, requestId),
        outcome: isSuccess ? 'success' : 'failure',
        ...(durationMs !== undefined ? { durationMs } : {}),
        summary: isSuccess ? 'Created the session' : `Session creation failed (HTTP ${status})`,
        data: { method: 'POST', route: '/session', status },
      };
    }
    if (status >= 500) {
      return {
        type: 'operation.completed',
        operationId: `${sourceKey}:http:${sequenceNumber}`,
        outcome: 'failure',
        ...(durationMs !== undefined ? { durationMs } : {}),
        summary: `${method} ${route} failed (HTTP ${status})`,
        data: { method, route, status },
      };
    }
    return null;
  };

  return {
    producer: APPIUM_PRODUCER,
    countsAsActivity: false,
    maxLineChars: MAX_APPIUM_SERVER_LOG_LINE_CHARS,
    findEventFilesAsync: async () => {
      try {
        await fs.promises.access(logFilePath);
        return [logFilePath];
      } catch (err) {
        if ((err as NodeJS.ErrnoException).code === 'ENOENT') {
          return [];
        }
        throw err;
      }
    },
    sourceKeyForFile: file => path.basename(file, path.extname(file)),
    parseLine: ({ line, sourceKey, sequenceNumber, deviceRunSessionId }) => {
      if (limitReached || !line.trim()) {
        return {};
      }
      let parsed: unknown;
      try {
        parsed = JSON.parse(line);
      } catch {
        return {};
      }
      if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
        return {};
      }
      const {
        level,
        message,
        timestamp: rawTimestamp,
        context,
      } = parsed as Record<string, unknown>;
      if (
        typeof level !== 'string' ||
        !ALLOWED_LOG_LEVELS.has(level) ||
        typeof message !== 'string' ||
        typeof rawTimestamp !== 'string'
      ) {
        return {};
      }
      const ts = parseAppiumTimestampToIso(rawTimestamp);
      if (!ts) {
        return {};
      }

      const cleanMessage = stripSessionSignaturePrefix(stripVTControlCharacters(message), context);
      const prefixMatch = COMPONENT_PREFIX_REGEX.exec(cleanMessage);
      if (!prefixMatch) {
        return {};
      }
      const emitter = prefixMatch[1];
      const body = cleanMessage.slice(prefixMatch[0].length);

      let matched: MatchedEventPayload | null = null;
      if (emitter === 'HTTP' && level === 'info') {
        matched = matchHttpRecord(
          body,
          sourceKey,
          sequenceNumber,
          extractInternalRequestId(context)
        );
      } else {
        for (const [emitters, ruleLevel, pattern, type, build] of MILESTONE_RULES) {
          if (level !== ruleLevel || !emitters.has(emitter)) {
            continue;
          }
          const match = pattern.exec(body);
          if (!match) {
            continue;
          }
          const payload = typeof build === 'string' ? { summary: build } : build(match);
          if (payload) {
            matched = { type, ...payload };
            break;
          }
        }
      }
      if (!matched) {
        return {};
      }

      const eventId = `${APPIUM_PRODUCER}:${deviceRunSessionId}:${sourceKey}:${sequenceNumber}`;
      if (emittedEventCount >= maxEvents) {
        limitReached = true;
        openSessionByRequestId.clear();
        openSessionQueue.length = 0;
        return {
          event: {
            v: 1,
            eventId,
            ts,
            producer: APPIUM_PRODUCER,
            type: 'server.lifecycle',
            summary: 'Further Appium server events omitted',
          },
        };
      }

      emittedEventCount += 1;
      const event: DeviceRunSessionEvent = {
        v: 1,
        eventId,
        ts,
        producer: APPIUM_PRODUCER,
        type: matched.type,
        ...(matched.operationId ? { operationId: matched.operationId } : {}),
        ...(matched.outcome ? { outcome: matched.outcome } : {}),
        ...(matched.durationMs !== undefined ? { durationMs: matched.durationMs } : {}),
        summary: matched.summary,
        ...(matched.data ? { data: matched.data } : {}),
      };
      return { event };
    },
  };
}

function extractSafeErrorCode(err: unknown): string {
  const candidates = [err, (err as { cause?: unknown } | null)?.cause];
  for (const candidate of candidates) {
    if (
      candidate &&
      typeof candidate === 'object' &&
      (candidate as { name?: unknown }).name === 'TimeoutError'
    ) {
      return 'ETIMEDOUT';
    }
  }
  for (const candidate of candidates) {
    if (candidate && typeof candidate === 'object') {
      const code = (candidate as { code?: unknown }).code;
      if (typeof code === 'string' && ALLOWED_ERROR_CODES.has(code)) {
        return code;
      }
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
