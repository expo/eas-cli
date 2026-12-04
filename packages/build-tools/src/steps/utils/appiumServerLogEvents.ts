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
const DRIVER_START_SUMMARIES = new Map<string, string>([
  ['XCUITestDriver', 'Starting the iOS driver'],
  ['AndroidUiautomator2Driver', 'Starting the Android driver'],
]);
const WDA_STRATEGY_LABELS = new Map<string, readonly [strategy: string, label: string]>([
  ['existing-url', ['existing-url', 'existing URL']],
  ['simulator', ['simulator', 'simulator']],
  ['real-device-preinstalled', ['real-device-preinstalled', 'preinstalled on device']],
  ['real-device-xcodebuild', ['real-device-xcodebuild', 'xcodebuild on device']],
]);

// Known W3C WebDriver and Appium 3 route templates. Sorted so literal segments precede `:param`
// segments at the first differing index (e.g. `/element/active` beats `/element/:elementId`).
const KNOWN_ROUTE_MATCHERS: readonly { template: string; segments: readonly string[] }[] = [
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
]
  .map(template => ({
    template,
    segments: template
      .slice(1)
      .split('/')
      .map(segment => (segment.startsWith(':') ? segment : segment.toLowerCase())),
  }))
  .sort((left, right) => {
    const length = Math.min(left.segments.length, right.segments.length);
    for (let i = 0; i < length; i += 1) {
      const leftParam = left.segments[i].startsWith(':');
      const rightParam = right.segments[i].startsWith(':');
      if (leftParam !== rightParam) {
        return leftParam ? 1 : -1;
      }
    }
    return 0;
  });

function matchAppiumRouteTemplate(rawUrl: string): string {
  let pathname = rawUrl.split(/[?#]/, 1)[0];
  if (!pathname.startsWith('/') || pathname === '/') {
    return UNKNOWN_ROUTE;
  }
  if (pathname.endsWith('/')) {
    pathname = pathname.slice(0, -1);
  }
  const segments = pathname.slice(1).split('/');
  if (segments.some(segment => !segment)) {
    return UNKNOWN_ROUTE;
  }
  const matched = KNOWN_ROUTE_MATCHERS.find(
    ({ segments: pattern }) =>
      pattern.length === segments.length &&
      pattern.every(
        (part, i) =>
          part.startsWith(':') ||
          (part.length === segments[i].length && part === segments[i].toLowerCase())
      )
  );
  return matched ? matched.template : UNKNOWN_ROUTE;
}

function isIgnoredHttpRoute(method: string, route: string): boolean {
  return (
    (method === 'GET' && (route === '/status' || route === '/appium/sessions')) ||
    (method === 'POST' && route === '/session/:sessionId/appium/events')
  );
}

type MatchedEventPayload = {
  type: string;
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
const HTTP = new Set(['HTTP']);
const BASE_DRIVER = new Set(['BaseDriver', 'XCUITestDriver', 'AndroidUiautomator2Driver']);
const XCUITEST_DRIVER = new Set(['XCUITestDriver']);
const WDA = new Set(['XCUITestDriver', 'WebDriverAgent']);
const UIA2_DRIVER = new Set(['AndroidUiautomator2Driver']);

function parseNonNegativeInt(raw: string): number | null {
  const value = Number.parseInt(raw, 10);
  return Number.isSafeInteger(value) && value >= 0 ? value : null;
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

// Single emitter- and level-scoped rule table for lifecycle, idempotency, and driver milestones.
// Every rule emits fixed customer-facing text (never copied substrings); only Appium-measured
// integers and fixed enum labels are parsed.
const MILESTONE_RULES: readonly StaticEventRule[] = [
  // appium@3.9.1 build/lib/bootstrap/main-helpers.js:63 & appium-main-runner.js:89
  [
    APPIUM,
    'info',
    /^Appium REST http interface listener started on https?:\/\/[^\r\n]+$/,
    'server.lifecycle',
    'Appium server started',
  ],
  [
    APPIUM,
    'info',
    /^Received SIG[A-Z0-9]{1,12} - shutting down$/,
    'server.lifecycle',
    'Appium server received shutdown signal',
  ],
  // appium@3.9.1 build/lib/appium.js:169-171 & :326
  [
    APPIUM_DRIVER,
    'info',
    /^Appium v[^\s\r\n]+ creating new ([A-Za-z0-9_]+)(?: \(v[^\s)\r\n]+\))? session$/,
    'driver.milestone',
    match => {
      const summary = DRIVER_START_SUMMARIES.get(match[1]);
      return summary ? { summary } : null;
    },
  ],
  [
    APPIUM_DRIVER,
    'warn',
    /^Ending session, cause was '[\s\S]*'$/,
    'server.lifecycle',
    'Appium ended the session unexpectedly',
  ],
  // @appium/base-driver@10.8.3 build/lib/express/idempotency.js:56,65 & basedriver/driver.js:204
  [
    HTTP,
    'info',
    /^Rerouting its response to the current request$/,
    'server.response',
    'Found a cached response for a repeated request',
  ],
  [
    HTTP,
    'info',
    /^Waiting for the response to be rerouted to the current request$/,
    'server.request',
    'A repeated request is waiting for the original request',
  ],
  [
    BASE_DRIVER,
    'warn',
    /^Shutting down because we waited \d+(?:\.\d+)? seconds for a command$/,
    'server.lifecycle',
    'Appium ended the session after waiting for a command',
  ],
  // appium-xcuitest-driver@12.22.8 driver.js:1164, simulator-management.js:181, commands/wda/startup.js:45,180,262,265,335,343
  [
    XCUITEST_DRIVER,
    'info',
    /^Setting up simulator$/,
    'driver.milestone',
    'Setting up the iOS simulator',
  ],
  [
    XCUITEST_DRIVER,
    'info',
    /^The app has been successfully installed in (\d+)ms$/,
    'driver.milestone',
    timedSummary('Installed the app on the simulator'),
  ],
  [
    XCUITEST_DRIVER,
    'info',
    /^Installing prebuilt WDA at '[^'\r\n]+'\. Bundle identifier: [^\r\n]+\.$/,
    'driver.milestone',
    'Installing prebuilt WebDriverAgent',
  ],
  [
    XCUITEST_DRIVER,
    'info',
    /^Retrying WDA startup \(\d+ of \d+\)$/,
    'driver.milestone',
    'Retrying WebDriverAgent launch',
  ],
  [
    XCUITEST_DRIVER,
    'info',
    /^Quitting WebDriverAgent$/,
    'driver.milestone',
    'Stopping WebDriverAgent',
  ],
  [
    XCUITEST_DRIVER,
    'info',
    /^WDA session startup took (\d+)ms$/,
    'driver.milestone',
    timedSummary('WebDriverAgent session created'),
  ],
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
  // appium-webdriveragent@16.17.7 webdriveragent.js:256,336-338 & wda-strategies.js:13,161,188
  [
    WDA,
    'info',
    /^Selected '(existing-url|simulator|real-device-preinstalled|real-device-xcodebuild)' WebDriverAgent startup strategy$/,
    'driver.milestone',
    match => {
      const entry = WDA_STRATEGY_LABELS.get(match[1]);
      return entry
        ? {
            summary: `Selected WebDriverAgent startup strategy: ${entry[1]}`,
            data: { strategy: entry[0] },
          }
        : null;
    },
  ],
  [
    WDA,
    'info',
    /^Using provided WebdriverAgent at '[^'\r\n]+'$/,
    'driver.milestone',
    'Using an existing WebDriverAgent server',
  ],
  [
    WDA,
    'info',
    /^Will reuse previously cached WDA instance at '[^'\r\n]+'(?: with '[^'\r\n]+')?\. Set the wdaLocalPort capability to a value different from \d+ if this is an undesired behavior\.$/,
    'driver.milestone',
    'Reusing a cached WebDriverAgent instance',
  ],
  [
    WDA,
    'info',
    /^Launching WebDriverAgent on the device(?: without xcodebuild)?$/,
    'driver.milestone',
    'Launching WebDriverAgent',
  ],
  // appium-uiautomator2-driver@8.7.3 uiautomator2-server/core.js:91,125,134,158,168,171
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

const JSON_ARRAY_PREFIX_REGEX =
  /^\[\s*(?:[{"[]|\]\s*$|(?:-?(?:0|[1-9]\d*)(?:\.\d+)?(?:[eE][+-]?\d+)?|true|false|null|"(?:\\.|[^"\\])*")\s*(?:,|\]\s*$))/;

function normalizeConsoleLinePrefix(line: string): string {
  // stripVTControlCharacters removes ANSI/VT escape sequences; trimStart removes leading
  // whitespace as well as UTF-8 BOM (\uFEFF).
  return stripVTControlCharacters(line).trimStart();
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
    try {
      const parsed: unknown = JSON.parse(clean);
      if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
        const { level, message } = parsed as Record<string, unknown>;
        if (typeof level === 'string' && typeof message === 'string') {
          return message;
        }
      }
    } catch {
      // Fall through to omission label.
    }
    return APPIUM_CONSOLE_RECORD_OMITTED;
  }
  if (clean.startsWith('[')) {
    if (JSON_ARRAY_PREFIX_REGEX.test(clean)) {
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
  overlongRawLineLabel: linePrefix => {
    const clean = normalizeConsoleLinePrefix(linePrefix);
    return clean.startsWith('{') || JSON_ARRAY_PREFIX_REGEX.test(clean)
      ? APPIUM_CONSOLE_RECORD_OMITTED
      : undefined;
  },
};

function stripSessionSignaturePrefix(message: string, context: unknown): string {
  const sig =
    context && typeof context === 'object'
      ? (context as { sessionSignature?: unknown }).sessionSignature
      : undefined;
  if (typeof sig === 'string' && sig.length > 0 && message.startsWith(`[${sig}]`)) {
    return message.slice(sig.length + 2);
  }
  const sigMatch = LEADING_SIGNATURE_REGEX.exec(message);
  return sigMatch ? message.slice(sigMatch[0].length) : message;
}

function matchHttpRecord(body: string): MatchedEventPayload | null {
  const requestMatch = HTTP_REQUEST_REGEX.exec(body);
  if (requestMatch) {
    const method = ALLOWED_HTTP_METHODS.get(requestMatch[1]);
    return method === 'POST' && matchAppiumRouteTemplate(requestMatch[2]) === '/session'
      ? {
          type: 'server.request',
          summary: 'Received a request to create a session',
          data: { method: 'POST', route: '/session' },
        }
      : null;
  }

  const responseMatch = HTTP_RESPONSE_REGEX.exec(body);
  const method = responseMatch ? ALLOWED_HTTP_METHODS.get(responseMatch[1]) : undefined;
  if (!responseMatch || !method) {
    return null;
  }
  const route = matchAppiumRouteTemplate(responseMatch[2]);
  if (isIgnoredHttpRoute(method, route)) {
    return null;
  }
  const durationMs = responseMatch[4] === '-' ? undefined : Number(responseMatch[4]);
  if (
    (durationMs !== undefined && (!Number.isFinite(durationMs) || durationMs < 0)) ||
    (responseMatch[5] !== '-' && parseNonNegativeInt(responseMatch[5]) === null)
  ) {
    return null;
  }
  const timing = durationMs !== undefined ? { durationMs } : {};

  if (responseMatch[3] === '-') {
    return {
      type: 'server.response',
      ...timing,
      summary: `No response status recorded for ${method} ${route}`,
      data: { method, route },
    };
  }
  const status = Number.parseInt(responseMatch[3], 10);
  if (!Number.isInteger(status) || status < 100 || status > 599) {
    return null;
  }
  if (method === 'POST' && route === '/session') {
    const isSuccess = status >= 200 && status < 300;
    return {
      type: 'server.response',
      outcome: isSuccess ? 'success' : 'failure',
      ...timing,
      summary: isSuccess
        ? `Session creation succeeded (HTTP ${status})`
        : `Session creation failed (HTTP ${status})`,
      data: { method: 'POST', route: '/session', status },
    };
  }
  return status >= 500
    ? {
        type: 'server.response',
        outcome: 'failure',
        ...timing,
        summary: `${method} ${route} failed (HTTP ${status})`,
        data: { method, route, status },
      }
    : null;
}

/**
 * Create a {@link DeviceRunSessionEventSource} that tails Appium's NDJSON server log and emits
 * reconstructed, fixed-summary session events for `POST /session` requests and responses, server
 * errors (status >= 500 or unavailable status `-`), idempotent replays, Appium lifecycle
 * transitions, and driver startup milestones. Never refreshes the idle timer
 * (`countsAsActivity: false`) and caps both line length and total emitted events per session.
 */
export function createAppiumServerLogEventSource(
  logFilePath: string,
  { maxEvents = MAX_APPIUM_SERVER_LOG_EVENTS }: { maxEvents?: number } = {}
): DeviceRunSessionEventSource {
  let emittedEventCount = 0;
  let limitReached = false;

  return {
    producer: APPIUM_PRODUCER,
    countsAsActivity: false,
    maxLineChars: MAX_APPIUM_SERVER_LOG_LINE_CHARS,
    describeError: err => sanitizeAppiumLogError('read the Appium server log', err),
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
      const { level, message, timestamp, context } = parsed as Record<string, unknown>;
      if (
        typeof level !== 'string' ||
        !ALLOWED_LOG_LEVELS.has(level) ||
        typeof message !== 'string' ||
        typeof timestamp !== 'string'
      ) {
        return {};
      }
      const ts = parseAppiumTimestampToIso(timestamp);
      const cleanMessage = ts
        ? stripSessionSignaturePrefix(stripVTControlCharacters(message), context)
        : '';
      const prefixMatch = ts ? COMPONENT_PREFIX_REGEX.exec(cleanMessage) : null;
      if (!ts || !prefixMatch) {
        return {};
      }
      const emitter = prefixMatch[1];
      const body = cleanMessage.slice(prefixMatch[0].length);

      let matched = emitter === 'HTTP' && level === 'info' ? matchHttpRecord(body) : null;
      if (!matched) {
        for (const [emitters, ruleLevel, pattern, type, build] of MILESTONE_RULES) {
          if (level !== ruleLevel || !emitters.has(emitter)) {
            continue;
          }
          const match = pattern.exec(body);
          const payload = match
            ? typeof build === 'string'
              ? { summary: build }
              : build(match)
            : null;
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
      return {
        event: {
          v: 1,
          eventId,
          ts,
          producer: APPIUM_PRODUCER,
          type: matched.type,
          ...(matched.outcome ? { outcome: matched.outcome } : {}),
          ...(matched.durationMs !== undefined ? { durationMs: matched.durationMs } : {}),
          summary: matched.summary,
          ...(matched.data ? { data: matched.data } : {}),
        },
      };
    },
  };
}

function extractSafeErrorCode(err: unknown): string {
  const candidates = [err, (err as { cause?: unknown } | null)?.cause].filter(
    (value): value is Record<string, unknown> => Boolean(value && typeof value === 'object')
  );
  if (candidates.some(candidate => candidate.name === 'TimeoutError')) {
    return 'ETIMEDOUT';
  }
  const code = candidates.find(
    candidate => typeof candidate.code === 'string' && ALLOWED_ERROR_CODES.has(candidate.code)
  )?.code;
  return typeof code === 'string' ? code : 'UNKNOWN';
}

export function sanitizeAppiumLogError(operation: string, err: unknown): SystemError {
  const code = extractSafeErrorCode(err);
  const error = new SystemError(`Failed to ${operation} (${code}).`);
  (error as NodeJS.ErrnoException).code = code;
  return error;
}
