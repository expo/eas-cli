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

function createContext(): CustomBuildContext {
  return {
    env: {
      [DEVICE_RUN_SESSION_TOKEN_ENV]: 'device-run-session-token-value',
    },
    expoApiV2BaseUrl: 'https://api.expo.test/v2/',
    job: { secrets: {} },
  } as unknown as CustomBuildContext;
}

function eventLogUploadSessionResponse(): InstanceType<typeof Response> {
  return new Response(
    JSON.stringify({
      data: {
        uploadSession: {
          url: 'https://uploads.expo.test/events',
          headers: { 'content-disposition': 'attachment; filename="events.ndjson"' },
        },
      },
    }),
    { headers: { 'content-type': 'application/json' } }
  );
}

function parseLines(
  lines: string[],
  { maxEvents }: { maxEvents?: number } = {}
): { events: DeviceRunSessionEvent[]; failures: unknown[] } {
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
  jest.mocked(turtleFetch).mockImplementation(async () => eventLogUploadSessionResponse());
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
  it('drops context (including requestId) from JSON console records, omits non-Appium JSON objects, keeps plain-text lines, and preserves secrets redaction', () => {
    const requestIdMarker = 'REQ_ID_SECRET_MARKER_98765';
    const secretDir = '/tmp/eas-appium-log-secretdir';
    const output = createProcessOutput(
      logger as unknown as bunyan,
      [secretDir],
      APPIUM_CONSOLE_OUTPUT_OPTIONS
    );

    output.stderr.append(
      JSON.stringify({
        context: { isSensitive: false, requestId: requestIdMarker },
        level: 'error',
        message: `[HTTP] Uncaught error: cannot read ${secretDir}/appium-server.log`,
      }) + '\n'
    );
    output.stdout.append(`Plain console warning in ${secretDir}/appium-server.log\n`);
    output.stderr.append('{"notALogRecord":true,"requestId":"REVIEW_MARKER"}\n');
    output.finish();

    expect(logger.info.mock.calls).toEqual([
      [{ source: 'stderr' }, '[HTTP] Uncaught error: cannot read [REDACTED]/appium-server.log'],
      [{ source: 'stdout' }, 'Plain console warning in [REDACTED]/appium-server.log'],
      [{ source: 'stderr' }, APPIUM_CONSOLE_RECORD_OMITTED],
    ]);
    for (const text of [JSON.stringify(logger.info.mock.calls), output.getOutput()]) {
      expect(text).not.toContain(requestIdMarker);
      expect(text).not.toContain('REVIEW_MARKER');
      expect(text).not.toContain(secretDir);
    }
  });

  it('omits partial JSON at end of stream and malformed JSON lines without leaking markers, while keeping plain-text lines unchanged', () => {
    const secretDir = '/tmp/eas-appium-log-secretdir';
    const output = createProcessOutput(
      logger as unknown as bunyan,
      [secretDir],
      APPIUM_CONSOLE_OUTPUT_OPTIONS
    );

    output.stderr.append('  {"context":{"requestId":"REVIEW_MARKER"}, broken\n');
    output.stderr.append('\x1b[31m{"level":"error","context":{"requestId":"REVIEW_MARKER"}}\n');
    output.stdout.append(`Plain error in ${secretDir}/app.log\n`);
    output.stderr.append('{"context":{"requestId":"REVIEW_MARKER"},');

    expect(output.stderr.getPending()).toBe(APPIUM_CONSOLE_RECORD_OMITTED);
    expect(output.getOutput()).not.toContain('REVIEW_MARKER');
    expect(output.getOutput()).toBe(
      [
        APPIUM_CONSOLE_RECORD_OMITTED,
        APPIUM_CONSOLE_RECORD_OMITTED,
        'Plain error in [REDACTED]/app.log',
        APPIUM_CONSOLE_RECORD_OMITTED,
      ].join('\n')
    );

    output.finish();

    expect(logger.info.mock.calls).toEqual([
      [{ source: 'stderr' }, APPIUM_CONSOLE_RECORD_OMITTED],
      [{ source: 'stderr' }, APPIUM_CONSOLE_RECORD_OMITTED],
      [{ source: 'stdout' }, 'Plain error in [REDACTED]/app.log'],
      [{ source: 'stderr' }, APPIUM_CONSOLE_RECORD_OMITTED],
    ]);
  });

  it('splits multi-line JSON console errors into one job-log entry per line, including two 9,000-character lines', () => {
    const output = createProcessOutput(
      logger as unknown as bunyan,
      ['/tmp/eas-appium-log-secretdir'],
      APPIUM_CONSOLE_OUTPUT_OPTIONS
    );

    const line1 = 'a'.repeat(9_000);
    const line2 = 'b'.repeat(9_000);
    output.stderr.append(
      JSON.stringify({
        context: { isSensitive: false, requestId: 'REVIEW_MARKER' },
        level: 'error',
        message: `${line1}\n${line2}`,
      }) + '\n'
    );
    output.finish();

    expect(logger.info.mock.calls).toEqual([
      [{ source: 'stderr' }, line1],
      [{ source: 'stderr' }, line2],
    ]);
    expect(output.getOutput()).toBe(`${line1}\n${line2}\n`);
  });

  it('splits short multi-line errors, redacts secrets per line, omits overlong decoded lines, and omits raw JSON records above 262,144 characters', () => {
    const secretDir = '/tmp/eas-appium-log-secretdir';
    const output = createProcessOutput(
      logger as unknown as bunyan,
      [secretDir],
      APPIUM_CONSOLE_OUTPUT_OPTIONS
    );

    output.stderr.append(
      JSON.stringify({
        context: { requestId: 'REVIEW_MARKER' },
        level: 'error',
        message: `[HTTP] Error: boom\r\n    at ${secretDir}/driver.js:42`,
      }) + '\n'
    );
    output.stderr.append(
      JSON.stringify({
        context: { requestId: 'REVIEW_MARKER' },
        level: 'error',
        message: `kept line\n${'x'.repeat(20_000)}`,
      }) + '\n'
    );
    output.stderr.append(
      JSON.stringify({
        context: { requestId: 'REVIEW_MARKER' },
        level: 'error',
        message: 'z'.repeat(MAX_APPIUM_CONSOLE_RECORD_CHARS + 1),
      }) + '\n'
    );
    output.finish();

    expect(logger.info.mock.calls).toEqual([
      [{ source: 'stderr' }, '[HTTP] Error: boom'],
      [{ source: 'stderr' }, '    at [REDACTED]/driver.js:42'],
      [{ source: 'stderr' }, 'kept line'],
      [{ source: 'stderr' }, '[Overlong output line omitted.]'],
      [{ source: 'stderr' }, APPIUM_CONSOLE_RECORD_OMITTED],
    ]);
  });

  it('omits complete, pending, and single-scalar JSON arrays while keeping plain bracket-prefixed lines unchanged', () => {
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

  it('does not redact across newlines in decoded JSON messages and redacts newline-containing secrets', () => {
    const output = createProcessOutput(
      logger as unknown as bunyan,
      ['first\nsecond'],
      APPIUM_CONSOLE_OUTPUT_OPTIONS
    );
    output.stderr.append(
      JSON.stringify({
        context: { tag: 'sample' },
        level: 'error',
        message: 'No password:\nDriver failed',
      }) + '\n'
    );
    output.stderr.append(
      JSON.stringify({
        context: { tag: 'sample' },
        level: 'error',
        message: 'first\nsecond',
      }) + '\n'
    );
    output.finish();

    expect(logger.info.mock.calls).toEqual([
      [{ source: 'stderr' }, 'No password:'],
      [{ source: 'stderr' }, 'Driver failed'],
      [{ source: 'stderr' }, '[REDACTED]'],
    ]);
  });

  it('uses the plain-text overlong label for non-JSON lines and the Appium record label for JSON-prefixed lines above 262,144 characters', () => {
    const mixedOutput = createProcessOutput(
      logger as unknown as bunyan,
      [],
      APPIUM_CONSOLE_OUTPUT_OPTIONS
    );
    mixedOutput.stdout.append(`[HTTP] ${'p'.repeat(MAX_APPIUM_CONSOLE_RECORD_CHARS + 1)}\n`);
    mixedOutput.stderr.append(
      `{"context":{"tag":"sample"},"message":"${'z'.repeat(MAX_APPIUM_CONSOLE_RECORD_CHARS + 1)}\n`
    );
    mixedOutput.stderr.append(`[1, ${'2,'.repeat(MAX_APPIUM_CONSOLE_RECORD_CHARS)}\n`);
    mixedOutput.finish();

    expect(logger.info.mock.calls).toEqual([
      [{ source: 'stdout' }, '[Overlong output line omitted.]'],
      [{ source: 'stderr' }, APPIUM_CONSOLE_RECORD_OMITTED],
      [{ source: 'stderr' }, APPIUM_CONSOLE_RECORD_OMITTED],
    ]);
  });
});

describe(createAppiumServerLogEventSource, () => {
  it('emits correlated POST /session lifecycle events, driver milestones, and server lifecycle events with fixed summaries', () => {
    const reqId = 'REQ_ID_PRIVATE_999';
    const lines = [
      rec(
        '25:930',
        '[Appium] Appium REST http interface listener started on http://127.0.0.1:4723'
      ),
      rec(
        '26:000',
        '[HTTP] \x1b[37m-->\x1b[39m POST /session?token=SECRET_Q {"capabilities":{"alwaysMatch":{"appium:token":"SECRET_TOKEN_123"}}}',
        { context: { requestId: reqId } }
      ),
      rec('26:005', '[XCUITestDriver@a1b2] Setting up simulator'),
      rec(
        '26:010',
        "[XCUITestDriver@a1b2] Installing prebuilt WDA at '/tmp/secret/Runner.app'. Bundle identifier: com.example.wda."
      ),
      rec('26:020', '[XCUITestDriver@a1b2] The app has been successfully installed in 180ms'),
      rec('26:022', "[XCUITestDriver@a1b2] Selected 'simulator' WebDriverAgent startup strategy"),
      rec(
        '26:023',
        "[WebDriverAgent] Using provided WebdriverAgent at 'http://wda-secret.internal:8100/token'"
      ),
      rec(
        '26:024',
        "[WebDriverAgent] Will reuse previously cached WDA instance at 'http://127.0.0.1:8100/' with 'com.example.wda'. Set the wdaLocalPort capability to a value different from 8100 if this is an undesired behavior."
      ),
      rec('26:025', '[XCUITestDriver@a1b2] Launching WebDriverAgent on the device'),
      rec('26:027', '[XCUITestDriver@a1b2] Retrying WDA startup (2 of 4)'),
      rec('26:490', '[XCUITestDriver@a1b2] WDA session startup took 460ms'),
      rec('26:500', "[XCUITestDriver@a1b2] WebDriverAgent version: '9.0.0'"),
      rec('26:512', '[HTTP] <-- POST /session?token=SECRET_Q 200 512 ms - 812', {
        context: { requestId: reqId },
      }),
      rec('26:600', '[XCUITestDriver@a1b2] Quitting WebDriverAgent'),
      rec('26:900', '[Appium] Received SIGTERM - shutting down'),
    ];

    const { events, failures } = parseLines(lines);

    expect(failures).toEqual([]);
    expect(events).toEqual([
      {
        v: 1,
        eventId: 'appium:session-test:appium-server:1',
        ts: '2026-12-03T23:54:25.930Z',
        producer: 'appium',
        type: 'server.lifecycle',
        summary: 'Appium server started',
      },
      {
        v: 1,
        eventId: 'appium:session-test:appium-server:2',
        ts: '2026-12-03T23:54:26.000Z',
        producer: 'appium',
        type: 'operation.started',
        operationId: 'appium-server:session:1',
        summary: 'Creating the session',
        data: { method: 'POST', route: '/session' },
      },
      {
        v: 1,
        eventId: 'appium:session-test:appium-server:3',
        ts: '2026-12-03T23:54:26.005Z',
        producer: 'appium',
        type: 'driver.milestone',
        summary: 'Setting up the iOS simulator',
      },
      {
        v: 1,
        eventId: 'appium:session-test:appium-server:4',
        ts: '2026-12-03T23:54:26.010Z',
        producer: 'appium',
        type: 'driver.milestone',
        summary: 'Installing prebuilt WebDriverAgent',
      },
      {
        v: 1,
        eventId: 'appium:session-test:appium-server:5',
        ts: '2026-12-03T23:54:26.020Z',
        producer: 'appium',
        type: 'driver.milestone',
        durationMs: 180,
        summary: 'Installed the app on the simulator',
      },
      {
        v: 1,
        eventId: 'appium:session-test:appium-server:6',
        ts: '2026-12-03T23:54:26.022Z',
        producer: 'appium',
        type: 'driver.milestone',
        summary: 'Selected WebDriverAgent startup strategy: simulator',
        data: { strategy: 'simulator' },
      },
      {
        v: 1,
        eventId: 'appium:session-test:appium-server:7',
        ts: '2026-12-03T23:54:26.023Z',
        producer: 'appium',
        type: 'driver.milestone',
        summary: 'Using an existing WebDriverAgent server',
      },
      {
        v: 1,
        eventId: 'appium:session-test:appium-server:8',
        ts: '2026-12-03T23:54:26.024Z',
        producer: 'appium',
        type: 'driver.milestone',
        summary: 'Reusing a cached WebDriverAgent instance',
      },
      {
        v: 1,
        eventId: 'appium:session-test:appium-server:9',
        ts: '2026-12-03T23:54:26.025Z',
        producer: 'appium',
        type: 'driver.milestone',
        summary: 'Launching WebDriverAgent',
      },
      {
        v: 1,
        eventId: 'appium:session-test:appium-server:10',
        ts: '2026-12-03T23:54:26.027Z',
        producer: 'appium',
        type: 'driver.milestone',
        summary: 'Retrying WebDriverAgent launch',
      },
      {
        v: 1,
        eventId: 'appium:session-test:appium-server:11',
        ts: '2026-12-03T23:54:26.490Z',
        producer: 'appium',
        type: 'driver.milestone',
        durationMs: 460,
        summary: 'WebDriverAgent session created',
      },
      {
        v: 1,
        eventId: 'appium:session-test:appium-server:12',
        ts: '2026-12-03T23:54:26.500Z',
        producer: 'appium',
        type: 'driver.milestone',
        summary: 'WebDriverAgent is ready',
      },
      {
        v: 1,
        eventId: 'appium:session-test:appium-server:13',
        ts: '2026-12-03T23:54:26.512Z',
        producer: 'appium',
        type: 'operation.completed',
        operationId: 'appium-server:session:1',
        outcome: 'success',
        durationMs: 512,
        summary: 'Created the session',
        data: { method: 'POST', route: '/session', status: 200 },
      },
      {
        v: 1,
        eventId: 'appium:session-test:appium-server:14',
        ts: '2026-12-03T23:54:26.600Z',
        producer: 'appium',
        type: 'driver.milestone',
        summary: 'Stopping WebDriverAgent',
      },
      {
        v: 1,
        eventId: 'appium:session-test:appium-server:15',
        ts: '2026-12-03T23:54:26.900Z',
        producer: 'appium',
        type: 'server.lifecycle',
        summary: 'Appium server received shutdown signal',
      },
    ]);

    const serialized = JSON.stringify(events);
    for (const secret of [
      reqId,
      'SECRET_Q',
      'SECRET_TOKEN_123',
      '/tmp/secret',
      'com.example.wda',
      'wda-secret.internal',
    ]) {
      expect(serialized).not.toContain(secret);
    }
  });

  it('emits UiAutomator2 and session shutdown milestones with customer-facing wording', () => {
    const lines = [
      rec(
        '01:000',
        '[AndroidUiautomator2Driver@1234] Server packages are going to be (re)installed'
      ),
      rec('01:100', '[AndroidUiautomator2Driver@1234] Starting UIAutomator2 server 7.0.0'),
      rec(
        '01:200',
        '[AndroidUiautomator2Driver@1234] Waiting up to 30000ms for UiAutomator2 to be online...'
      ),
      rec(
        '01:300',
        '[AndroidUiautomator2Driver@1234] The instrumentation process has been unexpectedly terminated. Retrying UiAutomator2 startup (#1 of 2)',
        { level: 'warn' }
      ),
      rec(
        '01:400',
        '[AndroidUiautomator2Driver@1234] The instrumentation process cannot be initialized within 30000ms timeout. Check logcat for secret details.',
        { level: 'error' }
      ),
      rec('01:500', "[AppiumDriver@96f7] Ending session, cause was 'SECRET_CAUSE'", {
        level: 'warn',
      }),
      rec('01:600', '[BaseDriver] Shutting down because we waited 60 seconds for a command', {
        level: 'warn',
      }),
    ];

    const { events, failures } = parseLines(lines);

    expect(failures).toEqual([]);
    expect(events.map(event => [event.type, event.summary])).toEqual([
      ['driver.milestone', 'Installing UiAutomator2 server packages'],
      ['driver.milestone', 'Starting the UiAutomator2 server'],
      ['driver.milestone', 'Waiting for the UiAutomator2 server to come online'],
      ['driver.milestone', 'UiAutomator2 instrumentation stopped unexpectedly; retrying'],
      ['driver.milestone', 'UiAutomator2 instrumentation failed to start'],
      ['server.lifecycle', 'Appium ended the session unexpectedly'],
      ['server.lifecycle', 'Appium ended the session after waiting for a command'],
    ]);
    expect(JSON.stringify(events)).not.toContain('SECRET_CAUSE');
    expect(JSON.stringify(events)).not.toContain('secret details');
  });

  it('handles POST /session failures, unavailable status "-", and concurrent requests without stealing operationIds', () => {
    const lines = [
      // Request 1 starts and hangs.
      rec('01:000', '[HTTP] --> POST /session {}', { context: { requestId: 'req-hang' } }),
      // Unrelated invalid-JSON POST /session logs only the 400 response with a different requestId.
      rec('01:050', '[HTTP] <-- POST /session 400 7 ms - 1703', {
        context: { requestId: 'req-bad-json' },
      }),
      // Request 2 starts and closes before response headers (status '-').
      rec('01:100', '[HTTP] --> POST /session {}', { context: { requestId: 'req-drop' } }),
      rec('01:200', '[HTTP] <-- POST /session - - ms - -', {
        context: { requestId: 'req-drop' },
      }),
      // Request 3 without requestId correlates via FIFO with its 500 response.
      rec('01:300', '[HTTP] --> POST /session {}'),
      rec('01:304', '[HTTP] <-- POST /session 500 4 ms - 2517'),
    ];

    const { events, failures } = parseLines(lines);

    expect(failures).toEqual([]);
    expect(events).toEqual([
      expect.objectContaining({
        type: 'operation.started',
        operationId: 'appium-server:session:1',
        summary: 'Creating the session',
      }),
      expect.objectContaining({
        type: 'operation.completed',
        operationId: 'appium-server:session:2',
        outcome: 'failure',
        durationMs: 7,
        summary: 'Session creation failed (HTTP 400)',
        data: { method: 'POST', route: '/session', status: 400 },
      }),
      expect.objectContaining({
        type: 'operation.started',
        operationId: 'appium-server:session:3',
        summary: 'Creating the session',
      }),
      expect.objectContaining({
        type: 'operation.completed',
        operationId: 'appium-server:session:3',
        outcome: 'failure',
        summary: 'No response status recorded for POST /session',
        data: { method: 'POST', route: '/session' },
      }),
      expect.objectContaining({
        type: 'operation.started',
        operationId: 'appium-server:session:4',
        summary: 'Creating the session',
      }),
      // Without requestId on response, FIFO shifts the oldest open unnamed session (session:4),
      // leaving the in-flight requestId-tracked session:1 open.
      expect.objectContaining({
        type: 'operation.completed',
        operationId: 'appium-server:session:4',
        outcome: 'failure',
        durationMs: 4,
        summary: 'Session creation failed (HTTP 500)',
        data: { method: 'POST', route: '/session', status: 500 },
      }),
    ]);
    // Status '-' has no `status` field and no `durationMs`.
    expect(events[3].data).not.toHaveProperty('status');
    expect(events[3]).not.toHaveProperty('durationMs');
    expect(JSON.stringify(events)).not.toContain('req-hang');
    expect(JSON.stringify(events)).not.toContain('req-bad-json');
    expect(JSON.stringify(events)).not.toContain('req-drop');
  });

  it('for non-session routes emits only status >= 500 or "-", drops poller and /status routes, and uses route templates', () => {
    const uuid = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
    const elemId = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
    const lines = [
      // Always dropped, even on 500 or '-'
      rec('01:000', '[HTTP] --> GET /status '),
      rec('01:001', '[HTTP] <-- GET /status 200 1 ms - 110'),
      rec('01:002', '[HTTP] <-- GET /status 500 1 ms - 110'),
      rec('01:003', '[HTTP] <-- GET /status - - ms - -'),
      rec('01:004', '[HTTP] --> GET /appium/sessions '),
      rec('01:005', '[HTTP] <-- GET /appium/sessions 200 2 ms - 12'),
      rec('01:006', '[HTTP] <-- GET /appium/sessions 500 2 ms - 12'),
      rec('01:007', `[HTTP] --> POST /session/${uuid}/appium/events {}`),
      rec('01:008', `[HTTP] <-- POST /session/${uuid}/appium/events 200 3 ms - 50`),
      rec('01:009', `[HTTP] <-- POST /session/${uuid}/appium/events 503 3 ms - 50`),
      // Normal command routes (< 500) are skipped to avoid duplicating appiumEvents.ts
      rec('01:010', `[aaaaaaaa][HTTP] --> POST /session/${uuid}/element/${elemId}/click {}`, {
        context: { sessionSignature: 'aaaaaaaa' },
      }),
      rec(
        '01:011',
        `[aaaaaaaa][HTTP] <-- POST /session/${uuid}/element/${elemId}/click 200 15 ms - 14`,
        {
          context: { sessionSignature: 'aaaaaaaa' },
        }
      ),
      rec('01:012', `[HTTP] <-- GET /session/${uuid}/SECRET_SEG 404 2 ms - 1858`),
      // Server errors (>= 500) and status '-' on known and unknown routes ARE emitted
      rec(
        '01:020',
        `[aaaaaaaa][HTTP] <-- POST /session/${uuid}/element/${elemId}/value 500 20 ms - 128`,
        {
          context: { sessionSignature: 'aaaaaaaa' },
        }
      ),
      rec('01:030', `[HTTP] <-- GET /session/${uuid}/SECRET_SEG 502 12 ms - 64`),
      rec('01:040', `[HTTP] <-- POST /session/${uuid}/screenshot - - ms - -`),
    ];

    const { events, failures } = parseLines(lines);

    expect(failures).toEqual([]);
    expect(events).toEqual([
      {
        v: 1,
        eventId: 'appium:session-test:appium-server:14',
        ts: '2026-12-03T23:54:01.020Z',
        producer: 'appium',
        type: 'operation.completed',
        operationId: 'appium-server:http:14',
        outcome: 'failure',
        durationMs: 20,
        summary: 'POST /session/:sessionId/element/:elementId/value failed (HTTP 500)',
        data: {
          method: 'POST',
          route: '/session/:sessionId/element/:elementId/value',
          status: 500,
        },
      },
      {
        v: 1,
        eventId: 'appium:session-test:appium-server:15',
        ts: '2026-12-03T23:54:01.030Z',
        producer: 'appium',
        type: 'operation.completed',
        operationId: 'appium-server:http:15',
        outcome: 'failure',
        durationMs: 12,
        summary: 'GET <unknown route> failed (HTTP 502)',
        data: {
          method: 'GET',
          route: '<unknown route>',
          status: 502,
        },
      },
      {
        v: 1,
        eventId: 'appium:session-test:appium-server:16',
        ts: '2026-12-03T23:54:01.040Z',
        producer: 'appium',
        type: 'operation.completed',
        operationId: 'appium-server:http:16',
        outcome: 'failure',
        summary: 'No response status recorded for POST /session/:sessionId/screenshot',
        data: {
          method: 'POST',
          route: '/session/:sessionId/screenshot',
        },
      },
    ]);
    const serialized = JSON.stringify(events);
    expect(serialized).not.toContain('aaaaaaaa');
    expect(serialized).not.toContain('bbbbbbbb');
    expect(serialized).not.toContain('SECRET_SEG');
  });

  it('silently skips malformed, unknown, debug, invalid-timestamp, and wrong-emitter/level records without parse failures', () => {
    const lines = [
      '',
      'not json at all',
      '[]',
      '{"level":"info","message":"[Appium] Appium REST http interface listener started on http://127.0.0.1:4723"}',
      // Invalid calendar date
      JSON.stringify({
        level: 'info',
        message: '[Appium] Appium REST http interface listener started on http://127.0.0.1:4723',
        timestamp: '2026-02-31 23:54:01:000',
      }),
      // Debug level skipped
      rec('01:000', '[XCUITestDriver@a1b2] WDA session startup took 43210ms', { level: 'debug' }),
      // Untrusted subprocess emitter rejected
      rec('01:001', '[Xcode] WDA session startup took 43210ms'),
      // Wrong level for warn-only rule
      rec('01:002', '[BaseDriver] Shutting down because we waited 60 seconds for a command', {
        level: 'info',
      }),
      // Newline-injected capability cannot forge another rule
      rec(
        '01:003',
        '[XCUITestDriver@a1b2] Capabilities: {"secret":"x"}\n[Appium] Received SIGTERM - shutting down'
      ),
    ];

    const { events, failures } = parseLines(lines);

    expect(failures).toEqual([]);
    expect(events).toEqual([]);
  });

  it('caps emitted server-log events, emits one omitted notice on overflow, and stops', () => {
    const lines = [
      rec('01:000', '[XCUITestDriver@a1b2] Setting up simulator'),
      // Skipped debug line should not count toward cap
      rec('01:001', '[XCUITestDriver@a1b2] Debug noise', { level: 'debug' }),
      rec('01:002', '[XCUITestDriver@a1b2] Launching WebDriverAgent on the device'),
      // Skipped line right at the cap should not trigger the omitted event
      rec('01:003', '[HTTP] <-- GET /status 200 1 ms - 10'),
      // 3rd matched event exceeds maxEvents=2 -> triggers the single omitted notice
      rec('01:004', '[XCUITestDriver@a1b2] Retrying WDA startup (1 of 2)'),
      // Further matched events are silently dropped
      rec('01:005', '[XCUITestDriver@a1b2] Retrying WDA startup (2 of 2)'),
      rec('01:006', '[Appium] Received SIGTERM - shutting down'),
    ];

    const { events, failures } = parseLines(lines, { maxEvents: 2 });

    expect(failures).toEqual([]);
    expect(events).toEqual([
      expect.objectContaining({
        eventId: 'appium:session-test:appium-server:1',
        summary: 'Setting up the iOS simulator',
      }),
      expect.objectContaining({
        eventId: 'appium:session-test:appium-server:3',
        summary: 'Launching WebDriverAgent',
      }),
      {
        v: 1,
        eventId: 'appium:session-test:appium-server:5',
        ts: '2026-12-03T23:54:01.004Z',
        producer: 'appium',
        type: 'server.lifecycle',
        summary: 'Further Appium server events omitted',
      },
    ]);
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
      parseLine: ({ line, sourceKey, sequenceNumber, deviceRunSessionId }) => {
        if (!line.trim()) {
          return {};
        }
        return {
          event: {
            v: 1,
            eventId: `appium:${deviceRunSessionId}:${sourceKey}:${sequenceNumber}`,
            ts: '2026-12-03T23:54:02.000Z',
            producer: 'appium',
            type: 'operation.completed',
            operationId: `${sourceKey}:${sequenceNumber}`,
            summary: 'Read the screen orientation',
          },
        };
      },
    };
    const serverLogSource = createAppiumServerLogEventSource(filePath);

    const collection = await startDeviceRunSessionEventCollectionAsync({
      ctx: createContext(),
      deviceRunSessionId: 'session-idle-test',
      sources: [commandSource, serverLogSource],
      logger: logger as unknown as bunyan,
      pollIntervalMs: 10,
    });

    try {
      await waitForAsync(() => expect(mockEventLogStream.write).toHaveBeenCalledTimes(2));
      // Server-log events alone must never advance the idle timer.
      expect(collection.getLastEventObservedAt()).toBeUndefined();

      await appendFile(commandsFile, '{"cmd":"getOrientation"}\n');
      await waitForAsync(() => expect(mockEventLogStream.write).toHaveBeenCalledTimes(3));
      const observedAfterCommand = collection.getLastEventObservedAt();
      expect(observedAfterCommand).toBeInstanceOf(Date);

      // More server-log events must not advance the timestamp recorded by the command event.
      await appendFile(
        filePath,
        `${rec('01:010', '[XCUITestDriver@a1b2] Launching WebDriverAgent on the device')}\n`
      );
      await waitForAsync(() => expect(mockEventLogStream.write).toHaveBeenCalledTimes(4));
      expect(collection.getLastEventObservedAt()).toBe(observedAfterCommand);
    } finally {
      await collection.stopAsync();
    }

    // Both sources share one RemoteLoggerStream upload session and produce distinct event IDs.
    expect(RemoteLoggerStream).toHaveBeenCalledTimes(1);
    const writtenIds = mockEventLogStream.write.mock.calls.map(([event]) => event.eventId);
    expect(new Set(writtenIds).size).toBe(4);
    expect(Sentry.capture).not.toHaveBeenCalled();
  });

  it('skips a 1 MB record without newline across polls and parses a normal record after it without parse failures', async () => {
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
      pollCount += 1;
      if (pollCount >= 2) {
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
      // Wait until at least one full poll cycle has consumed the first 512 KiB without newline.
      await waitedForFirstPoll;
      expect(mockEventLogStream.write).not.toHaveBeenCalled();

      // Append the remainder of the 1 MB line, newline, and a valid record after it.
      await appendFile(
        filePath,
        `${oversizedPayload.slice(512 * 1024)}\n${rec(
          '02:000',
          '[Appium] Appium REST http interface listener started on http://127.0.0.1:4723'
        )}\n`
      );
      await waitForAsync(() => expect(mockEventLogStream.write).toHaveBeenCalledTimes(1));
    } finally {
      await collection.stopAsync();
    }

    expect(mockEventLogStream.write).toHaveBeenCalledWith({
      v: 1,
      eventId: 'appium:session-bounded-test:appium-server:2',
      ts: '2026-12-03T23:54:02.000Z',
      producer: 'appium',
      type: 'server.lifecycle',
      summary: 'Appium server started',
    });
    expect(logger.warn).not.toHaveBeenCalled();
    expect(Sentry.capture).not.toHaveBeenCalled();
  });

  it('skips a single-write 1 MB record with a normal record right after it', async () => {
    const oversizedLine = `${'y'.repeat(1024 * 1024)}\n`;
    const normalLine = `${rec('03:000', '[Appium] Received SIGTERM - shutting down')}\n`;
    await writeFile(filePath, `${oversizedLine}${normalLine}`);

    const collection = await startDeviceRunSessionEventCollectionAsync({
      ctx: createContext(),
      deviceRunSessionId: 'session-bounded-single-write',
      source: createAppiumServerLogEventSource(filePath),
      logger: logger as unknown as bunyan,
      pollIntervalMs: 10,
    });

    try {
      await waitForAsync(() => expect(mockEventLogStream.write).toHaveBeenCalledTimes(1));
    } finally {
      await collection.stopAsync();
    }

    expect(mockEventLogStream.write).toHaveBeenCalledWith({
      v: 1,
      eventId: 'appium:session-bounded-single-write:appium-server:2',
      ts: '2026-12-03T23:54:03.000Z',
      producer: 'appium',
      type: 'server.lifecycle',
      summary: 'Appium server received shutdown signal',
    });
    expect(logger.warn).not.toHaveBeenCalled();
    expect(Sentry.capture).not.toHaveBeenCalled();
  });
});

describe(sanitizeAppiumLogError, () => {
  it.each([
    [
      'direct fs code',
      () =>
        Object.assign(new Error(`ENOSPC: no space left, write '${filePath}'`), {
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
      'unlisted uppercase code (PRIVATE_MARKER)',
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
