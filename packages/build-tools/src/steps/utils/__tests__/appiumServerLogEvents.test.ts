import { SystemError } from '@expo/eas-build-job';
import { type bunyan } from '@expo/logger';
import { appendFile, mkdtemp, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';

import { type CustomBuildContext } from '../../../customBuildContext';
import RemoteLoggerStream from '../../../logging/RemoteLoggerStream';
import { Sentry } from '../../../sentry';
import { turtleFetch } from '../../../utils/turtleFetch';
import {
  APPIUM_CONSOLE_OUTPUT_OPTIONS,
  APPIUM_CONSOLE_RECORD_OMITTED,
  APPIUM_SERVER_LOG_FILENAME,
  APPIUM_SERVER_LOG_FORMAT,
  APPIUM_SERVER_LOG_LEVEL,
  MAX_APPIUM_CONSOLE_RECORD_CHARS,
  MAX_APPIUM_SERVER_LOG_EVENTS,
  MAX_APPIUM_SERVER_LOG_LINE_CHARS,
  createAppiumServerLogEventSource,
  formatAppiumConsoleLine,
  sanitizeAppiumLogError,
} from '../appiumServerLogEvents';
import {
  type DeviceRunSessionEvent,
  type DeviceRunSessionEventSource,
  startDeviceRunSessionEventCollectionAsync,
} from '../deviceRunSessionEvents';
import { DEVICE_RUN_SESSION_TOKEN_ENV } from '../deviceRunSessionWorkerApi';
import { createProcessOutput } from '../processOutput';

const mockEventLogStream = {
  init: jest.fn(async () => undefined),
  write: jest.fn(),
  cleanUp: jest.fn(async () => undefined),
};

jest.mock('../../../logging/RemoteLoggerStream', () => ({
  __esModule: true,
  default: jest.fn(() => mockEventLogStream),
}));
jest.mock('../../../sentry');
jest.mock('../../../utils/turtleFetch');
jest.unmock('fs');
jest.unmock('node:fs');
jest.unmock('fs/promises');
jest.unmock('node:fs/promises');

const { Response } = jest.requireActual('node-fetch') as typeof import('node-fetch');

let logger: { info: jest.Mock; warn: jest.Mock };
let directory: string;
let filePath: string;

const TS = '2026-12-03 23:54';

function rec(
  secMs: string,
  message: string,
  { level = 'info', context }: { level?: string; context?: Record<string, unknown> } = {}
): string {
  return JSON.stringify({
    ...(context ? { context } : {}),
    level,
    message,
    timestamp: `${TS}:${secMs}`,
  });
}

function expectedEvent(
  seq: number,
  secMs: string,
  type: string,
  summary: string,
  extra: Partial<DeviceRunSessionEvent> = {}
): DeviceRunSessionEvent {
  return {
    v: 1,
    eventId: `appium:session-test:appium-server:${seq}`,
    ts: `2026-12-03T23:54:${secMs.replace(':', '.')}Z`,
    producer: 'appium',
    type,
    summary,
    ...extra,
  };
}

function createContext(): CustomBuildContext {
  return {
    env: { [DEVICE_RUN_SESSION_TOKEN_ENV]: 'device-run-session-token-value' },
    expoApiV2BaseUrl: 'https://api.expo.test/v2/',
    job: { secrets: {} },
  } as unknown as CustomBuildContext;
}

function parseLines(lines: string[], { maxEvents }: { maxEvents?: number } = {}) {
  const source = createAppiumServerLogEventSource(filePath, { maxEvents });
  const sourceKey = source.sourceKeyForFile(filePath);
  const events: DeviceRunSessionEvent[] = [];
  const failures: unknown[] = [];
  lines.forEach((line, index) => {
    const result = source.parseLine({
      line,
      sourceKey,
      sequenceNumber: index + 1,
      deviceRunSessionId: 'session-test',
    });
    if (result.failure) {
      failures.push(result.failure);
    }
    if (result.event) {
      events.push(result.event);
    }
  });
  return { events, failures };
}

beforeEach(async () => {
  jest.clearAllMocks();
  jest.mocked(turtleFetch).mockImplementation(
    async () =>
      new Response(
        JSON.stringify({
          data: {
            uploadSession: {
              url: 'https://uploads.expo.test/events',
              headers: { 'content-disposition': 'attachment; filename="events.ndjson"' },
            },
          },
        }),
        { headers: { 'content-type': 'application/json' } }
      )
  );
  logger = { info: jest.fn(), warn: jest.fn() };
  directory = await mkdtemp(path.join(os.tmpdir(), 'appium-server-log-events-test-'));
  filePath = path.join(directory, APPIUM_SERVER_LOG_FILENAME);
});

afterEach(async () => {
  jest.restoreAllMocks();
  await rm(directory, { recursive: true, force: true });
});

describe('Appium server log configuration', () => {
  it('keeps console at error, writes info JSON to the log file, and defines bounded limits', () => {
    expect(APPIUM_SERVER_LOG_FILENAME).toBe('appium-server.log');
    expect(APPIUM_SERVER_LOG_LEVEL).toBe('error:info');
    expect(APPIUM_SERVER_LOG_FORMAT).toBe('json');
    expect(MAX_APPIUM_CONSOLE_RECORD_CHARS).toBe(262_144);
    expect(MAX_APPIUM_SERVER_LOG_LINE_CHARS).toBe(16 * 1024);
    expect(MAX_APPIUM_SERVER_LOG_EVENTS).toBe(500);
  });
});

describe(formatAppiumConsoleLine, () => {
  it('drops context from JSON console records, omits malformed/partial/non-Appium JSON, keeps plain text, and redacts secrets', () => {
    const requestIdMarker = 'REQ_ID_SECRET_MARKER_98765';
    const secretDir = '/tmp/eas-appium-log-secretdir';
    const output = createProcessOutput(
      logger as unknown as bunyan,
      [secretDir],
      APPIUM_CONSOLE_OUTPUT_OPTIONS
    );

    output.stderr.append(
      `${JSON.stringify({
        context: { isSensitive: false, requestId: requestIdMarker },
        level: 'error',
        message: `[HTTP] Uncaught error: cannot read ${secretDir}/appium-server.log`,
      })}\n`
    );
    output.stdout.append(`Plain console warning in ${secretDir}/appium-server.log\n`);
    output.stderr.append('{"notALogRecord":true,"requestId":"REVIEW_MARKER"}\n');
    output.stderr.append('  {"context":{"requestId":"REVIEW_MARKER"}, broken\n');
    output.stderr.append('\x1b[31m{"level":"error","context":{"requestId":"REVIEW_MARKER"}}\n');
    output.stderr.append('{"context":{"requestId":"REVIEW_MARKER"},');

    expect(output.stderr.getPending()).toBe(APPIUM_CONSOLE_RECORD_OMITTED);
    output.finish();

    expect(logger.info.mock.calls).toEqual([
      [{ source: 'stderr' }, '[HTTP] Uncaught error: cannot read [REDACTED]/appium-server.log'],
      [{ source: 'stdout' }, 'Plain console warning in [REDACTED]/appium-server.log'],
      [{ source: 'stderr' }, APPIUM_CONSOLE_RECORD_OMITTED],
      [{ source: 'stderr' }, APPIUM_CONSOLE_RECORD_OMITTED],
      [{ source: 'stderr' }, APPIUM_CONSOLE_RECORD_OMITTED],
      [{ source: 'stderr' }, APPIUM_CONSOLE_RECORD_OMITTED],
    ]);
    for (const text of [JSON.stringify(logger.info.mock.calls), output.getOutput()]) {
      expect(text).not.toContain(requestIdMarker);
      expect(text).not.toContain('REVIEW_MARKER');
      expect(text).not.toContain(secretDir);
    }
  });

  it('splits multi-line JSON console errors per line, redacts newline secrets, and enforces line and raw-record bounds', () => {
    const secretDir = '/tmp/eas-appium-log-secretdir';
    const output = createProcessOutput(
      logger as unknown as bunyan,
      [secretDir, 'first\nsecond'],
      APPIUM_CONSOLE_OUTPUT_OPTIONS
    );
    const longLine1 = 'a'.repeat(9_000);
    const longLine2 = 'b'.repeat(9_000);

    output.stderr.append(
      `${JSON.stringify({
        context: { requestId: 'REVIEW_MARKER' },
        level: 'error',
        message: `[HTTP] Error: boom\r\n    at ${secretDir}/driver.js:42`,
      })}\n`
    );
    output.stderr.append(
      `${JSON.stringify({ level: 'error', message: `${longLine1}\n${longLine2}` })}\n`
    );
    output.stderr.append(
      `${JSON.stringify({ level: 'error', message: `kept line\n${'x'.repeat(20_000)}` })}\n`
    );
    output.stderr.append(
      `${JSON.stringify({ level: 'error', message: 'No password:\nDriver failed' })}\n`
    );
    output.stderr.append(`${JSON.stringify({ level: 'error', message: 'first\nsecond' })}\n`);
    output.stdout.append(`[HTTP] ${'p'.repeat(MAX_APPIUM_CONSOLE_RECORD_CHARS + 1)}\n`);
    output.stderr.append(
      `{"context":{"tag":"sample"},"message":"${'z'.repeat(MAX_APPIUM_CONSOLE_RECORD_CHARS + 1)}\n`
    );
    output.stderr.append(`[1, ${'2,'.repeat(MAX_APPIUM_CONSOLE_RECORD_CHARS)}\n`);
    output.finish();

    expect(logger.info.mock.calls).toEqual([
      [{ source: 'stderr' }, '[HTTP] Error: boom'],
      [{ source: 'stderr' }, '    at [REDACTED]/driver.js:42'],
      [{ source: 'stderr' }, longLine1],
      [{ source: 'stderr' }, longLine2],
      [{ source: 'stderr' }, 'kept line'],
      [{ source: 'stderr' }, '[Overlong output line omitted.]'],
      [{ source: 'stderr' }, 'No password:'],
      [{ source: 'stderr' }, 'Driver failed'],
      [{ source: 'stderr' }, '[REDACTED]'],
      [{ source: 'stdout' }, '[Overlong output line omitted.]'],
      [{ source: 'stderr' }, APPIUM_CONSOLE_RECORD_OMITTED],
      [{ source: 'stderr' }, APPIUM_CONSOLE_RECORD_OMITTED],
    ]);
  });

  it('omits JSON arrays (complete or pending) while keeping plain bracket-prefixed lines unchanged', () => {
    const chunkedOutput = createProcessOutput(
      logger as unknown as bunyan,
      [],
      APPIUM_CONSOLE_OUTPUT_OPTIONS
    );
    chunkedOutput.stderr.append('[1,');
    expect(chunkedOutput.stderr.getPending()).toBe(APPIUM_CONSOLE_RECORD_OMITTED);
    chunkedOutput.stderr.append(' 2');
    expect(chunkedOutput.stderr.getPending()).toBe(APPIUM_CONSOLE_RECORD_OMITTED);
    chunkedOutput.finish();
    expect(logger.info.mock.calls).toEqual([[{ source: 'stderr' }, APPIUM_CONSOLE_RECORD_OMITTED]]);

    for (const line of [
      '[]',
      '[ ]',
      '\x1b[31m[ ]\x1b[39m',
      '[1,',
      '[true, false',
      '[null]',
      '["a"]',
      '[{"context":{"tag":"sample"}}]',
      '\uFEFF  \x1b[31m[  {"context":{"tag":"pending-sample"',
    ]) {
      expect(formatAppiumConsoleLine(line)).toBe(APPIUM_CONSOLE_RECORD_OMITTED);
    }
    for (const line of [
      '[ 1.2s ] building',
      '[HTTP] warning',
      '[ info ] plain',
      '[Appium] Welcome',
      '[XCUITestDriver@1a2b] text',
      '[',
      '[1] first item',
      '[ ] item',
    ]) {
      expect(formatAppiumConsoleLine(line)).toBe(line);
    }
  });
});

describe(createAppiumServerLogEventSource, () => {
  type MilestoneCase = [
    message: string,
    summary: string,
    opts?: {
      level?: string;
      type?: string;
      durationMs?: number;
      data?: Record<string, unknown>;
      forbidden?: string[];
    },
  ];

  it.each<MilestoneCase>([
    [
      '[Appium] Appium REST http interface listener started on http://127.0.0.1:4723',
      'Appium server started',
      { type: 'server.lifecycle', forbidden: ['127.0.0.1'] },
    ],
    [
      '[Appium] Received SIGTERM - shutting down',
      'Appium server received shutdown signal',
      { type: 'server.lifecycle' },
    ],
    [
      "[AppiumDriver@96f7] Ending session, cause was 'SECRET_CAUSE'",
      'Appium ended the session unexpectedly',
      { level: 'warn', type: 'server.lifecycle', forbidden: ['SECRET_CAUSE'] },
    ],
    [
      '[BaseDriver] Shutting down because we waited 60 seconds for a command',
      'Appium ended the session after waiting for a command',
      { level: 'warn', type: 'server.lifecycle' },
    ],
    [
      '[AppiumDriver@a1b2] Appium v3.9.1 creating new XCUITestDriver (v12.22.8) session',
      'Starting the iOS driver',
      { forbidden: ['XCUITestDriver', '12.22.8', '3.9.1'] },
    ],
    [
      '[AppiumDriver@a1b2] Appium v3.9.1 creating new XCUITestDriver session',
      'Starting the iOS driver',
      { forbidden: ['XCUITestDriver', '3.9.1'] },
    ],
    [
      '[AppiumDriver@a1b2] Appium v3.9.1 creating new AndroidUiautomator2Driver (v8.7.3) session',
      'Starting the Android driver',
      { forbidden: ['AndroidUiautomator2Driver', '8.7.3', '3.9.1'] },
    ],
    ['[XCUITestDriver@a1b2] Setting up simulator', 'Setting up the iOS simulator'],
    [
      '[XCUITestDriver@a1b2] The app has been successfully installed in 180ms',
      'Installed the app on the simulator',
      { durationMs: 180 },
    ],
    [
      "[XCUITestDriver@a1b2] Installing prebuilt WDA at '/tmp/secret/Runner.app'. Bundle identifier: com.example.wda.",
      'Installing prebuilt WebDriverAgent',
      { forbidden: ['/tmp/secret', 'com.example.wda'] },
    ],
    [
      "[XCUITestDriver@a1b2] Selected 'simulator' WebDriverAgent startup strategy",
      'Selected WebDriverAgent startup strategy: simulator',
      { data: { strategy: 'simulator' } },
    ],
    [
      "[WebDriverAgent] Using provided WebdriverAgent at 'http://wda-secret.internal:8100/token'",
      'Using an existing WebDriverAgent server',
      { forbidden: ['wda-secret.internal'] },
    ],
    [
      "[WebDriverAgent] Will reuse previously cached WDA instance at 'http://127.0.0.1:8100/' with 'com.example.wda'. Set the wdaLocalPort capability to a value different from 8100 if this is an undesired behavior.",
      'Reusing a cached WebDriverAgent instance',
      { forbidden: ['com.example.wda'] },
    ],
    ['[XCUITestDriver@a1b2] Launching WebDriverAgent on the device', 'Launching WebDriverAgent'],
    ['[XCUITestDriver@a1b2] Retrying WDA startup (2 of 4)', 'Retrying WebDriverAgent launch'],
    [
      '[XCUITestDriver@a1b2] WDA session startup took 460ms',
      'WebDriverAgent session created',
      { durationMs: 460 },
    ],
    [
      "[XCUITestDriver@a1b2] WebDriverAgent version: '9.0.0'",
      'WebDriverAgent is ready',
      { forbidden: ['9.0.0'] },
    ],
    [
      '[XCUITestDriver@a1b2] WebDriverAgent does not provide any version information. This might indicate either a custom or an outdated build.',
      'WebDriverAgent is ready',
      { level: 'warn' },
    ],
    ['[XCUITestDriver@a1b2] Quitting WebDriverAgent', 'Stopping WebDriverAgent'],
    [
      '[AndroidUiautomator2Driver@1234] Server packages are going to be (re)installed',
      'Installing UiAutomator2 server packages',
    ],
    [
      '[AndroidUiautomator2Driver@1234] Starting UIAutomator2 server 7.0.0',
      'Starting the UiAutomator2 server',
      { forbidden: ['7.0.0'] },
    ],
    [
      '[AndroidUiautomator2Driver@1234] Waiting up to 30000ms for UiAutomator2 to be online...',
      'Waiting for the UiAutomator2 server to come online',
    ],
    [
      '[AndroidUiautomator2Driver@1234] The instrumentation process has been unexpectedly terminated. Retrying UiAutomator2 startup (#1 of 2)',
      'UiAutomator2 instrumentation stopped unexpectedly; retrying',
      { level: 'warn' },
    ],
    [
      '[AndroidUiautomator2Driver@1234] The instrumentation process cannot be initialized within 30000ms timeout. Check logcat for secret details.',
      'UiAutomator2 instrumentation failed to start',
      { level: 'error', forbidden: ['secret details'] },
    ],
    [
      '[HTTP] Rerouting its response to the current request',
      'Found a cached response for a repeated request',
      { type: 'server.response' },
    ],
    [
      '[HTTP] Waiting for the response to be rerouted to the current request',
      'A repeated request is waiting for the original request',
      { type: 'server.request' },
    ],
  ])('emits fixed milestone: %s -> %s', (message, summary, opts = {}) => {
    const { level = 'info', type = 'driver.milestone', durationMs, data, forbidden = [] } = opts;
    const { events, failures } = parseLines([rec('01:000', message, { level })]);

    expect(failures).toEqual([]);
    expect(events).toEqual([
      expectedEvent(1, '01:000', type, summary, {
        ...(durationMs !== undefined ? { durationMs } : {}),
        ...(data ? { data } : {}),
      }),
    ]);
    expect(events[0]).not.toHaveProperty('operationId');
    const serialized = JSON.stringify(events);
    for (const secret of forbidden) {
      expect(serialized).not.toContain(secret);
    }
  });

  it('emits independent POST /session request/response events without operationId, including overlapping requests and idempotent retries', () => {
    const lines = [
      rec(
        '01:000',
        '[HTTP] \x1b[37m-->\x1b[39m POST /session?token=SECRET_Q {"capabilities":{"alwaysMatch":{"appium:token":"SECRET_TOKEN_123"}}}',
        { context: { requestId: 'REQ_ID_A' } }
      ),
      rec('01:050', '[HTTP] --> POST /session {}', { context: { requestId: 'REQ_ID_B' } }),
      rec('01:100', '[HTTP] <-- POST /session 200 50 ms - 812'),
      rec('01:150', '[HTTP] <-- POST /session 500 4 ms - 2517'),
      rec(
        '01:200',
        "[HTTP] The same request with the idempotency key 'SECRET_IDEMPOTENCY_KEY' has been already processed"
      ),
      rec('01:201', '[HTTP] Rerouting its response to the current request'),
      rec('01:202', '[HTTP] <-- POST /session - - ms - -'),
      rec(
        '01:300',
        "[HTTP] The same request with the idempotency key 'SECRET_IDEMPOTENCY_KEY_2' is being processed"
      ),
      rec('01:301', '[HTTP] Waiting for the response to be rerouted to the current request'),
    ];

    const { events, failures } = parseLines(lines);

    expect(failures).toEqual([]);
    expect(events).toEqual([
      expectedEvent(1, '01:000', 'server.request', 'Received a request to create a session', {
        data: { method: 'POST', route: '/session' },
      }),
      expectedEvent(2, '01:050', 'server.request', 'Received a request to create a session', {
        data: { method: 'POST', route: '/session' },
      }),
      expectedEvent(3, '01:100', 'server.response', 'Session creation succeeded (HTTP 200)', {
        outcome: 'success',
        durationMs: 50,
        data: { method: 'POST', route: '/session', status: 200 },
      }),
      expectedEvent(4, '01:150', 'server.response', 'Session creation failed (HTTP 500)', {
        outcome: 'failure',
        durationMs: 4,
        data: { method: 'POST', route: '/session', status: 500 },
      }),
      expectedEvent(
        6,
        '01:201',
        'server.response',
        'Found a cached response for a repeated request'
      ),
      expectedEvent(
        7,
        '01:202',
        'server.response',
        'No response status recorded for POST /session',
        { data: { method: 'POST', route: '/session' } }
      ),
      expectedEvent(
        9,
        '01:301',
        'server.request',
        'A repeated request is waiting for the original request'
      ),
    ]);
    for (const event of events) {
      expect(event).not.toHaveProperty('operationId');
    }
    expect(events[5]).not.toHaveProperty('outcome');
    expect(events[5]).not.toHaveProperty('durationMs');
    expect(events[5].data).not.toHaveProperty('status');

    const serialized = JSON.stringify(events);
    for (const secret of [
      'REQ_ID_A',
      'REQ_ID_B',
      'SECRET_Q',
      'SECRET_TOKEN_123',
      'SECRET_IDEMPOTENCY_KEY',
    ]) {
      expect(serialized).not.toContain(secret);
    }
  });

  const sessionId = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
  const elementId = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';

  it.each<[string, string, string, number | '-', string | null]>([
    [
      'literal precedence (/element/active)',
      'GET',
      `/session/${sessionId}/element/active`,
      500,
      '/session/:sessionId/element/active',
    ],
    [
      'parameter position (/element/:elementId)',
      'GET',
      `/session/${sessionId}/element/SECRET_ELEM`,
      500,
      '/session/:sessionId/element/:elementId',
    ],
    [
      'nested parameter positions (attribute/:name)',
      'GET',
      `/session/${sessionId}/element/${elementId}/attribute/SECRET_ATTR`,
      503,
      '/session/:sessionId/element/:elementId/attribute/:name',
    ],
    [
      'cookie parameter position',
      'DELETE',
      `/session/${sessionId}/cookie/SECRET_COOKIE`,
      500,
      '/session/:sessionId/cookie/:name',
    ],
    ['unknown route', 'GET', `/session/${sessionId}/SECRET_SEG`, 502, '<unknown route>'],
    ['empty segment as unknown route', 'GET', '//session', 500, '<unknown route>'],
    [
      'status "-" has no outcome',
      'POST',
      `/session/${sessionId}/screenshot`,
      '-',
      '/session/:sessionId/screenshot',
    ],
    [
      '200 command response dropped',
      'POST',
      `/session/${sessionId}/element/${elementId}/click`,
      200,
      null,
    ],
    ['404 unknown route dropped', 'GET', `/session/${sessionId}/SECRET_SEG`, 404, null],
    ['GET /status 500 dropped', 'GET', '/status', 500, null],
    ['GET /status "-" dropped', 'GET', '/status', '-', null],
    ['GET /appium/sessions 500 dropped', 'GET', '/appium/sessions', 500, null],
    [
      'POST /session/:id/appium/events 503 dropped',
      'POST',
      `/session/${sessionId}/appium/events`,
      503,
      null,
    ],
  ])('route handling: %s', (_label, method, rawPath, status, expectedRoute) => {
    const line =
      status === '-'
        ? `[aaaaaaaa][HTTP] <-- ${method} ${rawPath} - - ms - -`
        : `[aaaaaaaa][HTTP] <-- ${method} ${rawPath} ${status} 11 ms - 40`;
    const { events, failures } = parseLines([
      rec('01:000', line, { context: { sessionSignature: 'aaaaaaaa' } }),
    ]);
    expect(failures).toEqual([]);
    if (!expectedRoute) {
      expect(events).toEqual([]);
      return;
    }
    expect(events).toEqual([
      status === '-'
        ? expectedEvent(
            1,
            '01:000',
            'server.response',
            `No response status recorded for ${method} ${expectedRoute}`,
            { data: { method, route: expectedRoute } }
          )
        : expectedEvent(
            1,
            '01:000',
            'server.response',
            `${method} ${expectedRoute} failed (HTTP ${status})`,
            {
              outcome: 'failure',
              durationMs: 11,
              data: { method, route: expectedRoute, status },
            }
          ),
    ]);
    expect(events[0]).not.toHaveProperty('operationId');
    if (status === '-') {
      expect(events[0]).not.toHaveProperty('outcome');
    }
    const serialized = JSON.stringify(events);
    for (const secret of [
      sessionId,
      elementId,
      'SECRET_ELEM',
      'SECRET_ATTR',
      'SECRET_COOKIE',
      'SECRET_SEG',
    ]) {
      expect(serialized).not.toContain(secret);
    }
  });

  type CaseInsensitiveRouteCase = [
    label: string,
    line: string,
    expected: DeviceRunSessionEvent | null,
    forbidden: string[],
  ];

  it.each<CaseInsensitiveRouteCase>([
    [
      'POST /SESSION request',
      '[HTTP] --> POST /SESSION {}',
      expectedEvent(1, '01:000', 'server.request', 'Received a request to create a session', {
        data: { method: 'POST', route: '/session' },
      }),
      ['/SESSION', 'SESSION'],
    ],
    [
      'POST /Session 500 response',
      '[HTTP] <-- POST /Session 500 1 ms - 10',
      expectedEvent(1, '01:000', 'server.response', 'Session creation failed (HTTP 500)', {
        outcome: 'failure',
        durationMs: 1,
        data: { method: 'POST', route: '/session', status: 500 },
      }),
      ['/Session'],
    ],
    [
      'mixed-case non-create literal route 500 preserves literal precedence',
      `[aaaaaaaa][HTTP] <-- GET /Session/${sessionId}/Element/ACTIVE 500 11 ms - 40`,
      expectedEvent(
        1,
        '01:000',
        'server.response',
        'GET /session/:sessionId/element/active failed (HTTP 500)',
        {
          outcome: 'failure',
          durationMs: 11,
          data: { method: 'GET', route: '/session/:sessionId/element/active', status: 500 },
        }
      ),
      ['Session', 'Element', 'ACTIVE', sessionId],
    ],
    [
      'mixed-case non-create parameterized route 500 keeps parameter placeholders',
      `[aaaaaaaa][HTTP] <-- GET /SESSION/${sessionId}/Element/${elementId}/Attribute/SECRET_ATTR 500 11 ms - 40`,
      expectedEvent(
        1,
        '01:000',
        'server.response',
        'GET /session/:sessionId/element/:elementId/attribute/:name failed (HTTP 500)',
        {
          outcome: 'failure',
          durationMs: 11,
          data: {
            method: 'GET',
            route: '/session/:sessionId/element/:elementId/attribute/:name',
            status: 500,
          },
        }
      ),
      ['SESSION', 'Element', 'Attribute', 'SECRET_ATTR', sessionId, elementId],
    ],
    [
      'mixed-case unknown route 500 maps to <unknown route>',
      `[aaaaaaaa][HTTP] <-- GET /Session/${sessionId}/UnknownSeg 500 11 ms - 40`,
      expectedEvent(1, '01:000', 'server.response', 'GET <unknown route> failed (HTTP 500)', {
        outcome: 'failure',
        durationMs: 11,
        data: { method: 'GET', route: '<unknown route>', status: 500 },
      }),
      ['Session', 'UnknownSeg', sessionId],
    ],
    ['mixed-case ignored route dropped', '[HTTP] <-- GET /STATUS 500 1 ms - 10', null, []],
  ])('case-insensitive route handling: %s', (_label, line, expected, forbidden) => {
    const { events, failures } = parseLines([
      rec('01:000', line, { context: { sessionSignature: 'aaaaaaaa' } }),
    ]);
    expect(failures).toEqual([]);
    if (!expected) {
      expect(events).toEqual([]);
      return;
    }
    expect(events).toEqual([expected]);
    expect(events[0]).not.toHaveProperty('operationId');
    const serialized = JSON.stringify(events);
    for (const token of forbidden) {
      expect(serialized).not.toContain(token);
    }
  });

  it('silently skips malformed, forged, unknown-driver, debug, invalid-timestamp, wrong-emitter/level, and newline-injected records', () => {
    const lines = [
      '',
      'not json at all',
      '[]',
      '{"level":"info","message":"[Appium] Appium REST http interface listener started on http://127.0.0.1:4723"}',
      JSON.stringify({
        level: 'info',
        message: '[Appium] Appium REST http interface listener started on http://127.0.0.1:4723',
        timestamp: '2026-02-31 23:54:01:000',
      }),
      rec('01:000', '[XCUITestDriver@a1b2] WDA session startup took 43210ms', { level: 'debug' }),
      rec('01:001', '[HTTP] Rerouting its response to the current request', { level: 'debug' }),
      rec('01:002', '[Xcode] WDA session startup took 43210ms'),
      rec('01:003', '[Xcode] Appium v3.9.1 creating new XCUITestDriver (v12.22.8) session'),
      rec('01:004', '[Xcode] Rerouting its response to the current request'),
      rec(
        '01:005',
        '[AppiumDriver@a1b2] Appium v3.9.1 creating new EspressoDriver (v4.0.0) session'
      ),
      rec('01:006', '[BaseDriver] Shutting down because we waited 60 seconds for a command', {
        level: 'info',
      }),
      rec(
        '01:007',
        '[XCUITestDriver@a1b2] Capabilities: {"secret":"x"}\n[Appium] Received SIGTERM - shutting down'
      ),
    ];
    expect(parseLines(lines)).toEqual({ events: [], failures: [] });
  });

  it('caps emitted server-log events, emits one omitted notice on overflow, and stops', () => {
    const lines = [
      rec('01:000', '[XCUITestDriver@a1b2] Setting up simulator'),
      rec('01:001', '[XCUITestDriver@a1b2] Debug noise', { level: 'debug' }),
      rec('01:002', '[XCUITestDriver@a1b2] Launching WebDriverAgent on the device'),
      rec('01:003', '[HTTP] <-- GET /status 200 1 ms - 10'),
      rec('01:004', '[XCUITestDriver@a1b2] Retrying WDA startup (1 of 2)'),
      rec('01:005', '[XCUITestDriver@a1b2] Retrying WDA startup (2 of 2)'),
      rec('01:006', '[Appium] Received SIGTERM - shutting down'),
    ];
    expect(parseLines(lines, { maxEvents: 2 })).toEqual({
      failures: [],
      events: [
        expectedEvent(1, '01:000', 'driver.milestone', 'Setting up the iOS simulator'),
        expectedEvent(3, '01:002', 'driver.milestone', 'Launching WebDriverAgent'),
        expectedEvent(5, '01:004', 'server.lifecycle', 'Further Appium server events omitted'),
      ],
    });
  });
});

describe('deviceRunSessionEvents integration for Appium server log source', () => {
  it('does not update getLastEventObservedAt for server-log events while command events in the same collection still do', async () => {
    const commandsFile = path.join(directory, 'commands.ndjson');
    await writeFile(commandsFile, '');
    await writeFile(
      filePath,
      `${rec('01:000', '[Appium] Appium REST http interface listener started on http://127.0.0.1:4723')}\n` +
        `${rec('01:005', '[HTTP] --> POST /session {}')}\n`
    );

    const commandSource: DeviceRunSessionEventSource = {
      producer: 'appium',
      findEventFilesAsync: async () => [commandsFile],
      sourceKeyForFile: () => 'commands',
      parseLine: ({ line, sourceKey, sequenceNumber, deviceRunSessionId }) =>
        line.trim()
          ? {
              event: {
                v: 1,
                eventId: `appium:${deviceRunSessionId}:${sourceKey}:${sequenceNumber}`,
                ts: '2026-12-03T23:54:02.000Z',
                producer: 'appium',
                type: 'operation.completed',
                operationId: `${sourceKey}:${sequenceNumber}`,
                summary: 'Read the screen orientation',
              },
            }
          : {},
    };
    const collection = await startDeviceRunSessionEventCollectionAsync({
      ctx: createContext(),
      deviceRunSessionId: 'session-idle-test',
      sources: [commandSource, createAppiumServerLogEventSource(filePath)],
      logger: logger as unknown as bunyan,
      pollIntervalMs: 10,
    });

    try {
      await waitForAsync(() => expect(mockEventLogStream.write).toHaveBeenCalledTimes(2));
      expect(collection.getLastEventObservedAt()).toBeUndefined();

      await appendFile(commandsFile, '{"cmd":"getOrientation"}\n');
      await waitForAsync(() => expect(mockEventLogStream.write).toHaveBeenCalledTimes(3));
      const observedAfterCommand = collection.getLastEventObservedAt();
      expect(observedAfterCommand).toBeInstanceOf(Date);

      await appendFile(
        filePath,
        `${rec('01:010', '[XCUITestDriver@a1b2] Launching WebDriverAgent on the device')}\n`
      );
      await waitForAsync(() => expect(mockEventLogStream.write).toHaveBeenCalledTimes(4));
      expect(collection.getLastEventObservedAt()).toBe(observedAfterCommand);
    } finally {
      await collection.stopAsync();
    }

    expect(RemoteLoggerStream).toHaveBeenCalledTimes(1);
    expect(new Set(mockEventLogStream.write.mock.calls.map(([event]) => event.eventId)).size).toBe(
      4
    );
    expect(Sentry.capture).not.toHaveBeenCalled();
  });

  it('skips 1 MB records (split across polls and single-write) followed by normal records without parse failures', async () => {
    const oversizedPayload = 'x'.repeat(1024 * 1024);
    await writeFile(filePath, oversizedPayload.slice(0, 512 * 1024));

    const source = createAppiumServerLogEventSource(filePath);
    let pollCount = 0;
    const realFind = source.findEventFilesAsync;
    let firstPollDone!: () => void;
    const waitedForFirstPoll = new Promise<void>(resolve => {
      firstPollDone = resolve;
    });
    source.findEventFilesAsync = async () => {
      const files = await realFind();
      if (++pollCount >= 2) {
        firstPollDone();
      }
      return files;
    };

    const collection = await startDeviceRunSessionEventCollectionAsync({
      ctx: createContext(),
      deviceRunSessionId: 'session-bounded-test',
      source,
      logger: logger as unknown as bunyan,
      pollIntervalMs: 10,
    });

    try {
      await waitedForFirstPoll;
      expect(mockEventLogStream.write).not.toHaveBeenCalled();

      await appendFile(
        filePath,
        `${oversizedPayload.slice(512 * 1024)}\n` +
          `${rec('02:000', '[Appium] Appium REST http interface listener started on http://127.0.0.1:4723')}\n` +
          `${'y'.repeat(1024 * 1024)}\n` +
          `${rec('03:000', '[Appium] Received SIGTERM - shutting down')}\n`
      );
      await waitForAsync(() => expect(mockEventLogStream.write).toHaveBeenCalledTimes(2));
    } finally {
      await collection.stopAsync();
    }

    expect(mockEventLogStream.write.mock.calls.map(([event]) => event)).toEqual([
      {
        v: 1,
        eventId: 'appium:session-bounded-test:appium-server:2',
        ts: '2026-12-03T23:54:02.000Z',
        producer: 'appium',
        type: 'server.lifecycle',
        summary: 'Appium server started',
      },
      {
        v: 1,
        eventId: 'appium:session-bounded-test:appium-server:4',
        ts: '2026-12-03T23:54:03.000Z',
        producer: 'appium',
        type: 'server.lifecycle',
        summary: 'Appium server received shutdown signal',
      },
    ]);
    expect(logger.warn).not.toHaveBeenCalled();
    expect(Sentry.capture).not.toHaveBeenCalled();
  });

  it('sanitizes real ENOTDIR collector errors so temp paths never reach the logger or Sentry', async () => {
    const blockerFile = path.join(directory, 'not-a-directory');
    await writeFile(blockerFile, 'blocker');
    const invalidLogPath = path.join(blockerFile, APPIUM_SERVER_LOG_FILENAME);

    const collection = await startDeviceRunSessionEventCollectionAsync({
      ctx: createContext(),
      deviceRunSessionId: 'session-enotdir-test',
      source: createAppiumServerLogEventSource(invalidLogPath),
      logger: logger as unknown as bunyan,
      pollIntervalMs: 10,
    });

    try {
      await waitForAsync(() => expect(logger.warn).toHaveBeenCalledTimes(1));
    } finally {
      await collection.stopAsync();
    }

    const [warnPayload, warnMessage] = logger.warn.mock.calls[0];
    expect(warnMessage).toBe('Could not collect appium events.');
    expect(warnPayload.err).toBeInstanceOf(SystemError);
    expect(warnPayload.err.message).toBe('Failed to read the Appium server log (ENOTDIR).');
    expect((warnPayload.err as NodeJS.ErrnoException).code).toBe('ENOTDIR');

    expect(Sentry.capture).toHaveBeenCalledWith(
      'Could not collect appium events',
      expect.any(SystemError),
      {
        level: 'warning',
        tags: { phase: 'appium-event-collection' },
        extras: { deviceRunSessionId: 'session-enotdir-test' },
      }
    );
    const sentryError = (jest.mocked(Sentry.capture).mock.calls[0] as unknown[])[1] as Error;
    expect(sentryError.message).toBe('Failed to read the Appium server log (ENOTDIR).');

    const inspectText = [
      JSON.stringify(logger.warn.mock.calls),
      JSON.stringify(jest.mocked(Sentry.capture).mock.calls),
      warnPayload.err.message,
      warnPayload.err.stack ?? '',
      sentryError.message,
      sentryError.stack ?? '',
    ].join('\n');
    expect(inspectText).not.toContain(directory);
    expect(inspectText).not.toContain('not-a-directory');
  });
});

describe(sanitizeAppiumLogError, () => {
  it.each<[string, () => unknown, string]>([
    [
      'direct fs code',
      () =>
        Object.assign(new Error(`ENOSPC: '${filePath}'`), {
          code: 'ENOSPC',
          path: filePath,
          dest: filePath,
        }),
      'ENOSPC',
    ],
    [
      'nested cause fs code',
      () =>
        new Error(`failed at ${filePath}`, {
          cause: Object.assign(new Error(`EACCES: ${filePath}`), { code: 'EACCES' }),
        }),
      'EACCES',
    ],
    [
      'TimeoutError',
      () => Object.assign(new Error(`timed out at ${filePath}`), { name: 'TimeoutError' }),
      'ETIMEDOUT',
    ],
    [
      'unlisted uppercase code',
      () => Object.assign(new Error(`secret ${filePath}`), { code: 'PRIVATE_MARKER' }),
      'UNKNOWN',
    ],
    [
      'arbitrary code with path',
      () => Object.assign(new Error(`secret ${filePath}`), { code: `bad/code/${filePath}` }),
      'UNKNOWN',
    ],
  ])('maps %s to %s without copying paths or arbitrary messages', (_label, makeError, expected) => {
    const sanitized = sanitizeAppiumLogError('remove the Appium server log directory', makeError());
    expect(sanitized).toBeInstanceOf(SystemError);
    expect(sanitized.message).toBe(
      `Failed to remove the Appium server log directory (${expected}).`
    );
    expect((sanitized as NodeJS.ErrnoException).code).toBe(expected);
    expect(sanitized).not.toHaveProperty('path');
    expect(sanitized).not.toHaveProperty('dest');
    const serialized = JSON.stringify(sanitized);
    expect(serialized).not.toContain(directory);
    expect(serialized).not.toContain('PRIVATE_MARKER');
  });
});

async function waitForAsync(assertion: () => void): Promise<void> {
  const deadline = Date.now() + 2_000;
  for (;;) {
    try {
      assertion();
      return;
    } catch (err) {
      if (Date.now() >= deadline) {
        throw err;
      }
      await new Promise(resolve => setTimeout(resolve, 10));
    }
  }
}
