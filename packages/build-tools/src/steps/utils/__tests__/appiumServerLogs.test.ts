import { SystemError } from '@expo/eas-build-job';
import { type bunyan } from '@expo/logger';
import fs from 'node:fs';
import { mkdtemp, readdir, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';

import { type CustomBuildContext } from '../../../customBuildContext';
import { Sentry } from '../../../sentry';
import {
  APPIUM_CONSOLE_OUTPUT_OPTIONS,
  APPIUM_CONSOLE_RECORD_OMITTED,
  APPIUM_SERVER_LOG_FILENAME,
  APPIUM_SERVER_LOG_FORMAT,
  APPIUM_SERVER_LOG_LEVEL,
  MAX_APPIUM_CONSOLE_RECORD_CHARS,
  MAX_APPIUM_SERVER_LOG_BYTES,
  formatAppiumConsoleLine,
  sanitizeAppiumLogError,
  uploadAppiumServerLogAsync,
} from '../appiumServerLogs';
import { uploadDeviceRunSessionArtifactAsync } from '../deviceRunSessionArtifacts';
import { createProcessOutput } from '../processOutput';

jest.mock('../../../sentry');
jest.mock('../deviceRunSessionArtifacts');
jest.unmock('fs');
jest.unmock('node:fs');
jest.unmock('fs/promises');
jest.unmock('node:fs/promises');

const ctx = {} as CustomBuildContext;
const upload = jest.mocked(uploadDeviceRunSessionArtifactAsync);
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

beforeEach(async () => {
  jest.clearAllMocks();
  logger = { info: jest.fn(), warn: jest.fn() };
  directory = await mkdtemp(path.join(os.tmpdir(), 'appium-server-logs-test-'));
  filePath = path.join(directory, APPIUM_SERVER_LOG_FILENAME);
});

afterEach(async () => {
  jest.restoreAllMocks();
  await rm(directory, { recursive: true, force: true });
});

async function readStreamAsync(stream: AsyncIterable<Buffer | string>): Promise<string> {
  const chunks: Buffer[] = [];
  for await (const chunk of stream) {
    chunks.push(Buffer.from(chunk));
  }
  return Buffer.concat(chunks).toString('utf8');
}

async function uploadAndCaptureAsync(
  rawLog: string,
  options: { platform?: 'iOS' | 'Android'; maxBytes?: number } = {}
): Promise<string> {
  await writeFile(filePath, rawLog);
  let uploadedContent = '';
  upload.mockImplementationOnce(async (_ctx, { openStream }) => {
    uploadedContent = await readStreamAsync(openStream());
  });
  const uploaded = await uploadAppiumServerLogAsync(ctx, {
    deviceRunSessionId: 'drs-filter-test',
    filePath,
    platform: options.platform ?? 'iOS',
    logger: logger as unknown as bunyan,
    maxBytes: options.maxBytes,
  });
  expect(uploaded).toBe(true);
  return uploadedContent;
}

function mockAbortableUpload(): {
  started: Promise<void>;
  getSignal: () => AbortSignal | undefined;
} {
  let uploadStarted!: () => void;
  const started = new Promise<void>(resolve => {
    uploadStarted = resolve;
  });
  let observedSignal: AbortSignal | undefined;
  upload.mockImplementationOnce((_ctx, { signal }) => {
    observedSignal = signal;
    uploadStarted();
    return new Promise((_resolve, reject) => {
      if (signal?.aborted) {
        reject(signal.reason);
        return;
      }
      signal?.addEventListener('abort', () => reject(signal.reason), { once: true });
    });
  });
  return { started, getSignal: () => observedSignal };
}

describe('Appium server log configuration', () => {
  it('keeps console at error, writes info JSON to the log file, and caps uploads at 20 MiB', () => {
    expect(APPIUM_SERVER_LOG_FILENAME).toBe('appium-server.log');
    expect(APPIUM_SERVER_LOG_LEVEL).toBe('error:info');
    expect(APPIUM_SERVER_LOG_FORMAT).toBe('json');
    expect(MAX_APPIUM_SERVER_LOG_BYTES).toBe(20 * 1024 * 1024);
    expect(MAX_APPIUM_CONSOLE_RECORD_CHARS).toBe(262_144);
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
    expect(output.getOutput()).toContain(
      '[HTTP] Uncaught error: cannot read [REDACTED]/appium-server.log'
    );
  });

  it('omits partial JSON at end of stream and malformed JSON lines without leaking REVIEW_MARKER, while keeping plain-text lines unchanged', () => {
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

    // Before finish(), getOutput() / getPending() must never expose the partial JSON fragment.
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
    for (const text of [JSON.stringify(logger.info.mock.calls), output.getOutput()]) {
      expect(text).not.toContain('REVIEW_MARKER');
      expect(text).not.toContain(secretDir);
    }
  });

  it('splits multi-line JSON console errors into one job-log entry per line, including two 9,000-character lines', () => {
    const secretDir = '/tmp/eas-appium-log-secretdir';
    const output = createProcessOutput(
      logger as unknown as bunyan,
      [secretDir],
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
    expect(JSON.stringify(logger.info.mock.calls)).not.toContain('REVIEW_MARKER');
    expect(output.getOutput()).not.toContain('REVIEW_MARKER');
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
    for (const text of [JSON.stringify(logger.info.mock.calls), output.getOutput()]) {
      expect(text).not.toContain('REVIEW_MARKER');
      expect(text).not.toContain(secretDir);
    }
  });

  it('omits complete and pending JSON arrays while keeping plain bracket-prefixed lines unchanged', () => {
    const output = createProcessOutput(
      logger as unknown as bunyan,
      [],
      APPIUM_CONSOLE_OUTPUT_OPTIONS
    );

    output.stderr.append('[{"context":{"tag":"sample"}}]\n');
    output.stderr.append('\uFEFF  \x1b[31m[{"context":{"tag":"sample"}}]\x1b[39m\n');
    output.stderr.append('[1, 2, 3]\n');
    output.stdout.append('[HTTP] warning\n');
    output.stdout.append('[Appium] Welcome\n');
    output.stdout.append('[XCUITestDriver@1a2b] text\n');
    output.stderr.append('\uFEFF \x1b[31m[  {"context":{"tag":"pending-sample"');

    expect(logger.info.mock.calls).toEqual([
      [{ source: 'stderr' }, APPIUM_CONSOLE_RECORD_OMITTED],
      [{ source: 'stderr' }, APPIUM_CONSOLE_RECORD_OMITTED],
      [{ source: 'stderr' }, APPIUM_CONSOLE_RECORD_OMITTED],
      [{ source: 'stdout' }, '[HTTP] warning'],
      [{ source: 'stdout' }, '[Appium] Welcome'],
      [{ source: 'stdout' }, '[XCUITestDriver@1a2b] text'],
    ]);
    expect(output.stderr.getPending()).toBe(APPIUM_CONSOLE_RECORD_OMITTED);
    expect(output.getOutput()).toBe(
      [
        APPIUM_CONSOLE_RECORD_OMITTED,
        APPIUM_CONSOLE_RECORD_OMITTED,
        APPIUM_CONSOLE_RECORD_OMITTED,
        '[HTTP] warning',
        '[Appium] Welcome',
        '[XCUITestDriver@1a2b] text',
        APPIUM_CONSOLE_RECORD_OMITTED,
      ].join('\n')
    );
    expect(output.getOutput()).not.toContain('sample');

    output.finish();

    expect(logger.info.mock.calls).toEqual([
      [{ source: 'stderr' }, APPIUM_CONSOLE_RECORD_OMITTED],
      [{ source: 'stderr' }, APPIUM_CONSOLE_RECORD_OMITTED],
      [{ source: 'stderr' }, APPIUM_CONSOLE_RECORD_OMITTED],
      [{ source: 'stdout' }, '[HTTP] warning'],
      [{ source: 'stdout' }, '[Appium] Welcome'],
      [{ source: 'stdout' }, '[XCUITestDriver@1a2b] text'],
      [{ source: 'stderr' }, APPIUM_CONSOLE_RECORD_OMITTED],
    ]);
    expect(output.stderr.getPending()).toBe('');
    for (const text of [JSON.stringify(logger.info.mock.calls), output.getOutput()]) {
      expect(text).not.toContain('sample');
    }
    expect(formatAppiumConsoleLine('[\t"cut-off')).toBe(APPIUM_CONSOLE_RECORD_OMITTED);
    expect(formatAppiumConsoleLine('[ [1')).toBe(APPIUM_CONSOLE_RECORD_OMITTED);
    expect(formatAppiumConsoleLine('[]')).toBe(APPIUM_CONSOLE_RECORD_OMITTED);
    expect(formatAppiumConsoleLine('[ ]')).toBe(APPIUM_CONSOLE_RECORD_OMITTED);
    expect(formatAppiumConsoleLine('[ ]  ')).toBe(APPIUM_CONSOLE_RECORD_OMITTED);
  });

  it('omits pending and single-scalar JSON arrays (including chunked "[1," / " 2") while keeping plain bracketed lines unchanged', () => {
    const chunkedOutput = createProcessOutput(
      logger as unknown as bunyan,
      [],
      APPIUM_CONSOLE_OUTPUT_OPTIONS
    );
    chunkedOutput.stderr.append('[1,');
    expect(logger.info).not.toHaveBeenCalled();
    expect(chunkedOutput.stderr.getPending()).toBe(APPIUM_CONSOLE_RECORD_OMITTED);
    expect(chunkedOutput.getOutput()).toBe(APPIUM_CONSOLE_RECORD_OMITTED);

    chunkedOutput.stderr.append(' 2');
    expect(logger.info).not.toHaveBeenCalled();
    expect(chunkedOutput.stderr.getPending()).toBe(APPIUM_CONSOLE_RECORD_OMITTED);
    expect(chunkedOutput.getOutput()).toBe(APPIUM_CONSOLE_RECORD_OMITTED);

    chunkedOutput.finish();
    expect(logger.info.mock.calls).toEqual([[{ source: 'stderr' }, APPIUM_CONSOLE_RECORD_OMITTED]]);
    expect(chunkedOutput.stderr.getPending()).toBe('');
    expect(chunkedOutput.getOutput()).toBe(`${APPIUM_CONSOLE_RECORD_OMITTED}\n`);
    for (const text of [JSON.stringify(logger.info.mock.calls), chunkedOutput.getOutput()]) {
      expect(text).not.toContain('[1, 2');
    }

    const omittedArrays = [
      '[]',
      '[ ]',
      '[ ]   ',
      '\x1b[31m[ ]\x1b[39m',
      '[1,',
      '[1, 2',
      '[ -3.14e+2 , 0',
      '[true, false',
      '[false,',
      '[null, 1',
      '["a", "b"',
      '\uFEFF  \x1b[31m[1, 2\x1b[39m',
      '[1]',
      '[ -0.5e2 ]  ',
      '[true]',
      '[false]',
      '[null]',
      '["a"]',
      '\x1b[31m[true]\x1b[39m',
    ];
    for (const line of omittedArrays) {
      expect(formatAppiumConsoleLine(line)).toBe(APPIUM_CONSOLE_RECORD_OMITTED);
    }

    const plainLines = [
      '[ 1.2s ] building',
      '[HTTP] warning',
      '[ info ] plain',
      '[Appium] Welcome',
      '[XCUITestDriver@1a2b] text',
      '[',
      '[1] first item',
      '[ ] item',
    ];
    logger.info.mockClear();
    const plainOutput = createProcessOutput(
      logger as unknown as bunyan,
      [],
      APPIUM_CONSOLE_OUTPUT_OPTIONS
    );
    for (const line of plainLines) {
      expect(formatAppiumConsoleLine(line)).toBe(line);
      plainOutput.stdout.append(`${line}\n`);
    }
    plainOutput.finish();
    expect(logger.info.mock.calls).toEqual(plainLines.map(line => [{ source: 'stdout' }, line]));
    expect(plainOutput.getOutput()).toBe(`${plainLines.join('\n')}\n`);
  });

  it('does not redact across newlines in decoded JSON messages', () => {
    const output = createProcessOutput(
      logger as unknown as bunyan,
      [],
      APPIUM_CONSOLE_OUTPUT_OPTIONS
    );

    output.stderr.append(
      JSON.stringify({
        context: { tag: 'sample' },
        level: 'error',
        message: 'No password:\nDriver failed',
      })
    );
    expect(output.stderr.getPending()).toBe('No password:\nDriver failed');
    expect(output.getOutput()).toBe('No password:\nDriver failed');

    output.stderr.append('\n');
    output.finish();

    expect(logger.info.mock.calls).toEqual([
      [{ source: 'stderr' }, 'No password:'],
      [{ source: 'stderr' }, 'Driver failed'],
    ]);
    expect(JSON.stringify(logger.info.mock.calls)).not.toContain('sample');
  });

  it('redacts newline-containing secrets in decoded JSON messages for live logs and pending reads', () => {
    const output = createProcessOutput(
      logger as unknown as bunyan,
      ['first\nsecond'],
      APPIUM_CONSOLE_OUTPUT_OPTIONS
    );

    output.stderr.append(
      JSON.stringify({
        context: { tag: 'sample' },
        level: 'error',
        message: 'first\nsecond',
      }) + '\n'
    );
    expect(logger.info.mock.calls).toEqual([[{ source: 'stderr' }, '[REDACTED]']]);
    expect(output.getOutput()).toBe('[REDACTED]\n');

    output.stderr.append(
      JSON.stringify({
        context: { tag: 'sample' },
        level: 'error',
        message: 'first\nsecond',
      })
    );
    expect(logger.info).toHaveBeenCalledTimes(1);
    expect(output.stderr.getPending()).toBe('[REDACTED]');
    expect(output.getOutput()).toBe('[REDACTED]\n[REDACTED]');
    expect(output.getOutput()).not.toMatch(/first|second/);

    output.finish();

    expect(logger.info.mock.calls).toEqual([
      [{ source: 'stderr' }, '[REDACTED]'],
      [{ source: 'stderr' }, '[REDACTED]'],
    ]);
    expect(output.stderr.getPending()).toBe('');
    for (const text of [JSON.stringify(logger.info.mock.calls), output.getOutput()]) {
      expect(text).not.toMatch(/first|second|sample/);
    }
  });

  it('uses the plain-text overlong label for non-JSON lines and the Appium record label for JSON-prefixed lines above 262,144 characters', () => {
    const plainOutput = createProcessOutput(
      logger as unknown as bunyan,
      [],
      APPIUM_CONSOLE_OUTPUT_OPTIONS
    );
    plainOutput.stderr.append('p'.repeat(MAX_APPIUM_CONSOLE_RECORD_CHARS + 1));
    expect(plainOutput.stderr.getPending()).toBe('[Overlong output line omitted.]');
    expect(plainOutput.getOutput()).toBe('[Overlong output line omitted.]');
    plainOutput.finish();
    expect(logger.info.mock.calls).toEqual([
      [{ source: 'stderr' }, '[Overlong output line omitted.]'],
    ]);
    expect(plainOutput.getOutput()).toBe('[Overlong output line omitted.]\n');

    logger.info.mockClear();
    const mixedOutput = createProcessOutput(
      logger as unknown as bunyan,
      [],
      APPIUM_CONSOLE_OUTPUT_OPTIONS
    );
    mixedOutput.stdout.append(`[HTTP] ${'p'.repeat(MAX_APPIUM_CONSOLE_RECORD_CHARS + 1)}\n`);
    mixedOutput.stdout.append(`[ ] item ${'p'.repeat(MAX_APPIUM_CONSOLE_RECORD_CHARS + 1)}\n`);
    mixedOutput.stderr.append(
      `{"context":{"tag":"sample"},"message":"${'z'.repeat(MAX_APPIUM_CONSOLE_RECORD_CHARS + 1)}`
    );
    expect(mixedOutput.stderr.getPending()).toBe(APPIUM_CONSOLE_RECORD_OMITTED);
    mixedOutput.stderr.append('\n');
    mixedOutput.stderr.append('\uFEFF  \x1b[31m[  ');
    mixedOutput.stderr.append(
      `{"context":{"tag":"sample"},"message":"${'z'.repeat(MAX_APPIUM_CONSOLE_RECORD_CHARS + 1)}`
    );
    expect(mixedOutput.stderr.getPending()).toBe(APPIUM_CONSOLE_RECORD_OMITTED);
    mixedOutput.stderr.append('\n');
    mixedOutput.stderr.append(`[1, ${'2,'.repeat(MAX_APPIUM_CONSOLE_RECORD_CHARS)}`);
    expect(mixedOutput.stderr.getPending()).toBe(APPIUM_CONSOLE_RECORD_OMITTED);
    mixedOutput.finish();

    expect(logger.info.mock.calls).toEqual([
      [{ source: 'stdout' }, '[Overlong output line omitted.]'],
      [{ source: 'stdout' }, '[Overlong output line omitted.]'],
      [{ source: 'stderr' }, APPIUM_CONSOLE_RECORD_OMITTED],
      [{ source: 'stderr' }, APPIUM_CONSOLE_RECORD_OMITTED],
      [{ source: 'stderr' }, APPIUM_CONSOLE_RECORD_OMITTED],
    ]);
    for (const text of [JSON.stringify(logger.info.mock.calls), mixedOutput.getOutput()]) {
      expect(text).not.toContain('sample');
    }
  });
});

describe(uploadAppiumServerLogAsync, () => {
  it('reconstructs HTTP, Appium, WDA, UiAutomator2, and WD Proxy events with fixed labels', async () => {
    const sessionUuid = '123e4567-e89b-12d3-a456-426614174000';
    const elementUuid = '01234567-89ab-cdef-0123-456789abcdef';
    const sessionCtx = { context: { sessionId: sessionUuid, sessionSignature: '123e4567' } };
    const rawLog = [
      rec('25:922', '[Appium] Welcome to Appium v3.9.1'),
      rec(
        '25:930',
        '[Appium] Appium REST http interface listener started on http://127.0.0.1:4723'
      ),
      rec('25:931', '[Appium] Attempting to load driver xcuitest...'),
      rec('25:932', "[Appium] The 'xcuitest' driver was installed and matched caps."),
      rec(
        '25:972',
        '[HTTP] \x1b[37m-->\x1b[39m \x1b[37mGET\x1b[39m \x1b[37m/status?k=SECRET_QUERY\x1b[39m '
      ),
      rec(
        '25:974',
        '[HTTP] \x1b[37m<-- GET /status?k=SECRET_QUERY \x1b[39m\x1b[32m200\x1b[39m \x1b[90m2 ms - 110\x1b[39m'
      ),
      rec(
        '26:000',
        '[HTTP] --> POST /session?token=SECRET_Q {"capabilities":{"alwaysMatch":{"appium:token":"SECRET_CAP"}}}'
      ),
      rec(
        '26:001',
        '[AppiumDriver@96f7] Appium v3.9.1 creating new XCUITestDriver (v12.22.8) session'
      ),
      rec('26:005', '[XCUITestDriver@a1b2] Setting up simulator'),
      rec(
        '26:010',
        "[XCUITestDriver@a1b2] Installing prebuilt WDA at '/tmp/prebuilt/Runner.app'. Bundle identifier: com.example.wda.xctrunner."
      ),
      rec('26:020', '[XCUITestDriver@a1b2] The app has been successfully installed in 180ms'),
      rec('26:022', "[XCUITestDriver@a1b2] Selected 'simulator' WebDriverAgent startup strategy"),
      rec(
        '26:023',
        "[XCUITestDriver@a1b2] Selected 'existing-url' WebDriverAgent startup strategy"
      ),
      rec(
        '26:024',
        "[XCUITestDriver@a1b2] Using provided WebdriverAgent at 'http://wda-secret.internal:8100/token'"
      ),
      rec(
        '26:025',
        "[XCUITestDriver@a1b2] Will reuse previously cached WDA instance at 'http://127.0.0.1:8100/' with 'com.example.wda'. Set the wdaLocalPort capability to a value different from 8100 if this is an undesired behavior."
      ),
      rec('26:026', '[XCUITestDriver@a1b2] Quitting WebDriverAgent'),
      rec('26:027', '[XCUITestDriver@a1b2] Retrying WDA startup (2 of 4)'),
      rec(
        '26:030',
        '[XCUITestDriver@a1b2] Launching WebDriverAgent on the device without xcodebuild'
      ),
      rec('26:490', '[XCUITestDriver@a1b2] WDA session startup took 460ms'),
      rec('26:500', "[XCUITestDriver@a1b2] WebDriverAgent version: '9.0.0'"),
      rec('26:505', "[WD Proxy] Determined the downstream protocol as 'W3C'"),
      rec(
        '26:510',
        `[AppiumDriver@96f7] New XCUITestDriver session created successfully, session ${sessionUuid} added to master session list`
      ),
      rec('26:512', '[HTTP] <-- POST /session?token=SECRET_Q 200 512 ms - 812'),
      rec('26:550', `[123e4567][HTTP] --> GET /session/${sessionUuid}/element/active `, sessionCtx),
      rec(
        '26:600',
        `[123e4567][HTTP] --> POST /session/${sessionUuid}/element/${elementUuid}/value {"text":"SECRET_INPUT"}`,
        sessionCtx
      ),
      rec(
        '26:615',
        '[123e4567][WD Proxy] Got response with status 500: {"value":{"message":"SECRET_WDA_BODY"}}',
        sessionCtx
      ),
      rec(
        '26:620',
        `[123e4567][HTTP] <-- POST /session/${sessionUuid}/element/${elementUuid}/value 500 20 ms - 128`,
        sessionCtx
      ),
      rec(
        '27:000',
        '[AndroidUiautomator2Driver@b2c3] Waiting up to 43210ms for UiAutomator2 to be online...'
      ),
      rec(
        '27:100',
        '[AndroidUiautomator2Driver@b2c3] The instrumentation process has been unexpectedly terminated. Retrying UiAutomator2 startup (#1 of 1)',
        { level: 'warn' }
      ),
      rec(
        '27:200',
        '[AndroidUiautomator2Driver@b2c3] The instrumentation process cannot be initialized within 30000ms timeout. Make sure the application under test does not crash.',
        { level: 'error' }
      ),
      rec(
        '28:000',
        `[AppiumDriver@96f7] Removing session '${sessionUuid}' from our master session list`
      ),
      rec('29:000', '[Appium] Received SIGTERM - shutting down'),
      '',
    ].join('\n');

    const uploadedContent = await uploadAndCaptureAsync(rawLog);

    expect(uploadedContent).toBe(
      [
        `${TS}:25:922 [Appium] server starting`,
        `${TS}:25:930 [Appium] server started`,
        `${TS}:25:931 [Appium] loading driver`,
        `${TS}:25:932 [Appium] driver matched`,
        `${TS}:25:972 [HTTP] --> GET /status`,
        `${TS}:25:974 [HTTP] <-- GET /status 200 2 ms - 110`,
        `${TS}:26:000 [HTTP] --> POST /session`,
        `${TS}:26:001 [Appium] creating session`,
        `${TS}:26:005 [XCUITest] setting up simulator`,
        `${TS}:26:010 [WDA] install started`,
        `${TS}:26:020 [XCUITest] app installed (180 ms)`,
        `${TS}:26:022 [WDA] startup strategy: simulator`,
        `${TS}:26:023 [WDA] startup strategy: existing-url`,
        `${TS}:26:024 [WDA] using existing URL`,
        `${TS}:26:025 [WDA] reusing cached instance`,
        `${TS}:26:026 [WDA] quitting`,
        `${TS}:26:027 [WDA] launch retry`,
        `${TS}:26:030 [WDA] launch started`,
        `${TS}:26:490 [WDA] session created (460 ms)`,
        `${TS}:26:500 [WDA] ready`,
        `${TS}:26:505 [WD Proxy] downstream protocol ready`,
        `${TS}:26:510 [Appium] session created`,
        `${TS}:26:512 [HTTP] <-- POST /session 200 512 ms - 812`,
        `${TS}:26:550 [HTTP] --> GET /session/:sessionId/element/active`,
        `${TS}:26:600 [HTTP] --> POST /session/:sessionId/element/:elementId/value`,
        `${TS}:26:615 [WD Proxy] response status 500`,
        `${TS}:26:620 [HTTP] <-- POST /session/:sessionId/element/:elementId/value 500 20 ms - 128`,
        `${TS}:27:000 [UiAutomator2] waiting for server`,
        `${TS}:27:100 [UiAutomator2] instrumentation terminated, retrying`,
        `${TS}:27:200 [UiAutomator2] instrumentation startup failed`,
        `${TS}:28:000 [Appium] session deleted`,
        `${TS}:29:000 [Appium] shutdown signal received`,
        '',
      ].join('\n')
    );
    for (const forbidden of [
      'SECRET_',
      '123e4567',
      sessionUuid,
      elementUuid,
      '43210',
      'wda-secret',
      'com.example.wda',
      '\x1b[',
    ]) {
      expect(uploadedContent).not.toContain(forbidden);
    }
    expect(await readdir(directory)).toEqual([APPIUM_SERVER_LOG_FILENAME]);
  });

  it('formats unavailable response status and preserves idempotent retry labels without keys', async () => {
    const rawLog = [
      rec('26:000', '[HTTP] --> POST /session {"capabilities":{}}'),
      rec(
        '26:100',
        "[HTTP] The same request with the idempotency key 'SECRET_IDEMP_1' is being processed",
        {
          context: { idempotencyKey: 'SECRET_IDEMP_1' },
        }
      ),
      rec('26:100', '[HTTP] Waiting for the response to be rerouted to the current request', {
        context: { idempotencyKey: 'SECRET_IDEMP_1' },
      }),
      rec(
        '26:200',
        "[HTTP] The same request with the idempotency key 'SECRET_IDEMP_2' has been already processed",
        {
          context: { idempotencyKey: 'SECRET_IDEMP_2' },
        }
      ),
      rec('26:200', '[HTTP] Rerouting its response to the current request', {
        context: { idempotencyKey: 'SECRET_IDEMP_2' },
      }),
      rec(
        '26:500',
        '[HTTP] \x1b[37m<-- POST /session?k=SECRET_Q \x1b[39m\x1b[32m-\x1b[39m \x1b[90m- ms - -\x1b[39m'
      ),
      '',
    ].join('\n');

    const uploadedContent = await uploadAndCaptureAsync(rawLog);

    expect(uploadedContent).toBe(
      [
        `${TS}:26:000 [HTTP] --> POST /session`,
        `${TS}:26:100 [omitted]`,
        `${TS}:26:100 [HTTP] duplicate request waiting for original`,
        `${TS}:26:200 [omitted]`,
        `${TS}:26:200 [HTTP] duplicate request replaying cached response`,
        `${TS}:26:500 [HTTP] <-- POST /session response status unavailable`,
        '',
      ].join('\n')
    );
    expect(uploadedContent).not.toContain('SECRET_');
    expect(uploadedContent).not.toContain('connection closed');
  });

  it('rejects forged milestones from Xcode or mismatched emitters and levels', async () => {
    const rawLog = [
      rec('26:490', '[Xcode] WDA session startup took 43210ms'),
      rec('26:491', '[Appium] WDA session startup took 12345ms'),
      rec('26:492', '[WebDriverAgent] Welcome to Appium v3.9.1'),
      rec('26:493', '[XCUITestDriver@a1b2] WDA session startup took 999ms', { level: 'debug' }),
      rec('26:494', '[HTTP] --> GET /status ', { level: 'warn' }),
      rec('26:495', '[BaseDriver] Shutting down because we waited 60 seconds for a command', {
        level: 'info',
      }),
      '',
    ].join('\n');

    const uploadedContent = await uploadAndCaptureAsync(rawLog);

    expect(uploadedContent).toBe(`${TS}:26:490 [omitted 6 records]\n`);
    expect(uploadedContent).not.toContain('[WDA] session created');
    expect(uploadedContent).not.toContain('43210');
    expect(uploadedContent).not.toContain('12345');
  });

  it('prevents caller path, signature, capability, newline-injection, and sensitive-category leaks', async () => {
    const secrets = [
      'aaaaaaaa',
      'SECRET_SEG',
      'SEC]RET',
      '43210',
      '9876',
      '77',
      'SECRET_PATH',
      'SECRET_TOKEN_123',
      'SECRET_WDA_ERR_123',
      'SECRET_CAP_123',
      'SECRET_CHROMEDRIVER_123',
      'SECRET_SELECTOR_123',
      'SECRET_SAFARI_123',
      'SECRET_SYSLOG_123',
      'SECRET_XCODEBUILD_123',
      'SECRET_WEB_INSPECTOR_123',
      'SECRET_COOKIE_123',
      'SECRET_QUERY_123',
      'SECRET_FRAG_123',
      'SECRET_DOWNLOAD_URL_123',
      'SECRET_UNLOCK_PIN_123',
      'SECRET_P',
    ];
    const rawLog = [
      rec('25:100', '[HTTP] --> GET /aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa '),
      rec('25:101', '[HTTP] <-- GET /aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa 404 1 ms - 120'),
      rec(
        '25:102',
        '[aaaaaaaa][HTTP] --> GET /session/aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa/SECRET_SEG ',
        {
          context: {
            sessionId: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
            sessionSignature: 'aaaaaaaa',
          },
        }
      ),
      rec('25:103', '[SEC]RET][HTTP] --> GET /session/SEC]RET/source ', {
        context: { sessionId: 'SEC]RET', sessionSignature: 'SEC]RET' },
      }),
      rec('25:104', '[HTTP] --> GET /status/session/click '),
      rec('25:105', '[HTTP] --> POST /session/status/element '),
      rec(
        '25:106',
        '[AndroidUiautomator2Driver@b2c3] Waiting up to 43210ms for UiAutomator2 to be online...'
      ),
      rec('25:107', '[BaseDriver] Shutting down because we waited 9876 seconds for a command', {
        level: 'warn',
      }),
      rec('25:108', '[XCUITestDriver@a1b2] Retrying WDA startup (2 of 77)'),
      rec(
        '25:109',
        "[Appium] Attempting to find matching driver for automationName 'fake\n2026-12-03 23:54:25:109 [HTTP] --> GET /SECRET_PATH' and platformName 'iOS'"
      ),
      '2026-12-03 23:54:25:110 [HTTP] --> GET /status',
      rec(
        '25:111',
        '[WD Proxy] Got response with status 500: {"value":{"message":"SECRET_WDA_ERR_123"}}'
      ),
      rec('25:112', '[Appium] Could not parse W3C capabilities: {"appium:token":"SECRET_CAP_123"}'),
      rec(
        '25:113',
        '[Chromedriver] Starting session with capabilities {"args":["--auth=SECRET_CHROMEDRIVER_123"]}'
      ),
      rec('25:114', "[BaseDriver] Rewrote selector 'SECRET_SELECTOR_123' to predicate"),
      rec('25:115', '[Safari] Console log: Bearer SECRET_SAFARI_123'),
      rec('25:116', '[Syslog] sim App[123]: token=SECRET_SYSLOG_123'),
      rec('25:117', '[Xcode] API_KEY=SECRET_XCODEBUILD_123'),
      rec('25:118', '[RemoteDebugger] RPC: {"cookie":"SECRET_WEB_INSPECTOR_123"}'),
      rec(
        '25:119',
        "[BaseDriver] Using downloadable app 'https://storage.example.test/app.ipa?sig=SECRET_DOWNLOAD_URL_123'"
      ),
      rec('25:120', '[AndroidDriver] Trying to unlock device using pin SECRET_UNLOCK_PIN_123'),
      rec(
        '25:121',
        '[SECRET_P][HTTP] --> GET /session/SECRET_TOKEN_123/cookie/SECRET_COOKIE_123?sig=SECRET_QUERY_123#frag=SECRET_FRAG_123',
        {
          context: { sessionId: 'SECRET_TOKEN_123', sessionSignature: 'SECRET_P' },
        }
      ),
      rec(
        '25:122',
        '[HTTP] \x1b[37m-->\x1b[39m \x1b[37mPOST\x1b[39m \x1b[37m/session\x1b[39m   \x1b[90m{"token":"SECRET_TOKEN_123"}\x1b[39m'
      ),
      '',
    ].join('\n');

    const uploadedContent = await uploadAndCaptureAsync(rawLog);

    expect(uploadedContent).toBe(
      [
        `${TS}:25:100 [HTTP] --> GET <unknown route>`,
        `${TS}:25:101 [HTTP] <-- GET <unknown route> 404 1 ms - 120`,
        `${TS}:25:102 [HTTP] --> GET <unknown route>`,
        `${TS}:25:103 [HTTP] --> GET /session/:sessionId/source`,
        `${TS}:25:104 [HTTP] --> GET <unknown route>`,
        `${TS}:25:105 [HTTP] --> POST /session/:sessionId/element`,
        `${TS}:25:106 [UiAutomator2] waiting for server`,
        `${TS}:25:107 [BaseDriver] idle command timeout`,
        `${TS}:25:108 [WDA] launch retry`,
        `${TS}:25:109 [omitted 2 records]`,
        `${TS}:25:111 [WD Proxy] response status 500`,
        `${TS}:25:112 [omitted 9 records]`,
        `${TS}:25:121 [HTTP] --> GET /session/:sessionId/cookie/:name`,
        `${TS}:25:122 [HTTP] --> POST /session`,
        '',
      ].join('\n')
    );
    for (const secret of secrets) {
      expect(uploadedContent).not.toContain(secret);
    }
  });

  it('skips a 1 MB record with no newline and a 50 KB alphanumeric record without crashing', async () => {
    expect(
      await uploadAndCaptureAsync(
        rec('25:981', `[HTTP] --> POST /session ${'x'.repeat(1024 * 1024)}`)
      )
    ).toBe('[omitted]\n');
    expect(await uploadAndCaptureAsync('a'.repeat(1024 * 1024))).toBe('[omitted]\n');
    const fiftyKb = `${rec('25:982', `[Appium] ${'A1b2C'.repeat(10_000)}`)}\n${rec('25:983', '[HTTP] --> GET /status ')}\n`;
    expect(await uploadAndCaptureAsync(fiftyKb)).toBe(
      `[omitted]\n${TS}:25:983 [HTTP] --> GET /status\n`
    );
  });

  it('uploads the filtered log file with simulator-log metadata and supports retries', async () => {
    const expected = `${TS}:00:000 [HTTP] --> POST /session\n`;
    await writeFile(
      filePath,
      `${rec('00:000', '[HTTP] --> POST /session {"secret":"SECRET_1"}')}\n`
    );
    const streamedAttempts: string[] = [];
    upload.mockImplementationOnce(async (_ctx, { openStream }) => {
      streamedAttempts.push(await readStreamAsync(openStream()));
      streamedAttempts.push(await readStreamAsync(openStream()));
    });

    const uploaded = await uploadAppiumServerLogAsync(ctx, {
      deviceRunSessionId: 'drs-1',
      filePath,
      platform: 'iOS',
      logger: logger as unknown as bunyan,
    });

    expect(uploaded).toBe(true);
    expect(streamedAttempts).toEqual([expected, expected]);
    expect(upload).toHaveBeenCalledWith(ctx, {
      deviceRunSessionId: 'drs-1',
      artifactId: 'appium-server.log',
      name: 'Appium server log (appium-server.log)',
      filename: 'appium-server.log',
      kind: 'simulator-log',
      metadata: {
        __eas_type: 'simulator-log',
        platform: 'ios',
        source: 'appium-server',
        scope: 'appium-process',
        originalSizeBytes: Buffer.byteLength(expected),
        omittedBytes: 0,
        truncated: false,
      },
      size: Buffer.byteLength(expected),
      openStream: expect.any(Function),
      signal: expect.any(AbortSignal),
      attempts: 2,
    });
    expect(logger.info).toHaveBeenCalledTimes(1);
    expect(logger.info.mock.calls[0][0]).not.toContain(directory);
  });

  it('applies the tail cap to the filtered output rather than the raw log size', async () => {
    const rawWithHugeBody = [
      rec('00:000', `[HTTP] --> POST /session ${'z'.repeat(600)}`),
      rec('00:005', '[HTTP] <-- POST /session 200 5 ms - 10'),
      '',
    ].join('\n');
    const expectedFiltered = [
      `${TS}:00:000 [HTTP] --> POST /session`,
      `${TS}:00:005 [HTTP] <-- POST /session 200 5 ms - 10`,
      '',
    ].join('\n');

    expect(
      await uploadAndCaptureAsync(rawWithHugeBody, { platform: 'Android', maxBytes: 200 })
    ).toBe(expectedFiltered);
    expect(upload).toHaveBeenLastCalledWith(
      ctx,
      expect.objectContaining({
        size: Buffer.byteLength(expectedFiltered),
        metadata: expect.objectContaining({
          platform: 'android',
          originalSizeBytes: Buffer.byteLength(expectedFiltered),
          omittedBytes: 0,
          truncated: false,
        }),
      })
    );

    const maxBytes = 30;
    const filteredSize = Buffer.byteLength(expectedFiltered);
    expect(await uploadAndCaptureAsync(rawWithHugeBody, { platform: 'Android', maxBytes })).toBe(
      expectedFiltered.slice(filteredSize - maxBytes)
    );
    expect(upload).toHaveBeenLastCalledWith(
      ctx,
      expect.objectContaining({
        size: maxBytes,
        name: `Appium server log (appium-server.log; truncated, last ${maxBytes} B retained)`,
        metadata: expect.objectContaining({
          platform: 'android',
          originalSizeBytes: filteredSize,
          omittedBytes: filteredSize - maxBytes,
          truncated: true,
        }),
      })
    );
  });

  it('skips missing, empty, or already-aborted uploads without warning or Sentry', async () => {
    const baseOpts = {
      deviceRunSessionId: 'drs-skip',
      filePath,
      platform: 'iOS' as const,
      logger: logger as unknown as bunyan,
    };
    expect(await uploadAppiumServerLogAsync(ctx, baseOpts)).toBe(false);
    await writeFile(filePath, '');
    expect(await uploadAppiumServerLogAsync(ctx, baseOpts)).toBe(false);

    await writeFile(filePath, `${rec('00:000', '[HTTP] --> GET /status ')}\n`);
    const controller = new AbortController();
    controller.abort(new Error('job cancelled'));
    expect(await uploadAppiumServerLogAsync(ctx, { ...baseOpts, signal: controller.signal })).toBe(
      false
    );
    expect(upload).not.toHaveBeenCalled();
    expect(logger.warn).not.toHaveBeenCalled();
    expect(Sentry.capture).not.toHaveBeenCalled();
  });

  it('warns and reports to Sentry with a sanitized operation error without rejecting when upload fails', async () => {
    await writeFile(filePath, `${rec('00:000', '[HTTP] --> GET /status ')}\n`);
    upload.mockRejectedValueOnce(
      Object.assign(new SystemError(`read failed at ${filePath}`), { code: 'EIO', path: filePath })
    );

    await expect(
      uploadAppiumServerLogAsync(ctx, {
        deviceRunSessionId: 'drs-4',
        filePath,
        platform: 'iOS',
        logger: logger as unknown as bunyan,
      })
    ).resolves.toBe(false);

    const expectedError = expect.objectContaining({
      message: 'Failed to upload the Appium server log (EIO).',
      code: 'EIO',
    });
    expect(Sentry.capture).toHaveBeenCalledWith(
      'Could not upload the Appium server log',
      expectedError,
      { level: 'warning' }
    );
    expect(logger.warn).toHaveBeenCalledWith(
      { err: expectedError },
      'Could not upload the Appium server log.'
    );
    expect(JSON.stringify(logger.warn.mock.calls)).not.toContain(directory);
  });

  it('aborts the upload on a file read error and ignores an aborted request body', async () => {
    await writeFile(filePath, `${rec('00:000', '[HTTP] --> GET /status ')}\n`);
    const readError = Object.assign(new Error('read failed'), { code: 'EIO' });
    upload.mockImplementationOnce(async (_ctx, { openStream, signal }) => {
      const aborted = openStream();
      aborted.destroy(Object.assign(new Error('request body aborted'), { name: 'AbortError' }));
      await new Promise<void>(resolve => aborted.once('close', resolve));
      expect(signal?.aborted).toBe(false);
      const failed = openStream();
      failed.destroy(readError);
      await new Promise<void>(resolve => failed.once('close', resolve));
      expect(signal?.reason).toBe(readError);
    });

    await expect(
      uploadAppiumServerLogAsync(ctx, {
        deviceRunSessionId: 'drs-5',
        filePath,
        platform: 'iOS',
        logger: logger as unknown as bunyan,
      })
    ).resolves.toBe(true);
  });

  it.each([0, -1, Number.NaN, Number.POSITIVE_INFINITY, 1.5, Number.MAX_SAFE_INTEGER + 1])(
    'throws SystemError when maxBytes is not a positive safe integer (%p)',
    async invalidMaxBytes => {
      await expect(
        uploadAppiumServerLogAsync(ctx, {
          deviceRunSessionId: 'drs-6',
          filePath,
          platform: 'iOS',
          logger: logger as unknown as bunyan,
          maxBytes: invalidMaxBytes,
        })
      ).rejects.toThrow(SystemError);
    }
  );

  it('settles cleanly without unhandled stream errors and removes the filtered temp file when aborted during filtering', async () => {
    await writeFile(filePath, `${rec('00:000', '[HTTP] --> GET /status ')}\n`.repeat(20_000));
    const controller = new AbortController();
    const uncaught: unknown[] = [];
    const onUncaught = (err: unknown): void => {
      uncaught.push(err);
    };
    process.on('uncaughtException', onUncaught);
    process.on('unhandledRejection', onUncaught);

    let abortedWhileFiltering = false;
    const realCreateWriteStream = fs.createWriteStream.bind(fs);
    jest.spyOn(fs, 'createWriteStream').mockImplementation((...args) => {
      const stream = realCreateWriteStream(...args);
      stream.once('open', () => {
        abortedWhileFiltering = true;
        controller.abort(new Error('step aborted during filter'));
      });
      return stream;
    });

    try {
      await expect(
        uploadAppiumServerLogAsync(ctx, {
          deviceRunSessionId: 'drs-abort-filter',
          filePath,
          platform: 'iOS',
          logger: logger as unknown as bunyan,
          signal: controller.signal,
        })
      ).resolves.toBe(false);
      await new Promise(resolve => setImmediate(resolve));

      expect(abortedWhileFiltering).toBe(true);
      expect(uncaught).toEqual([]);
      expect(upload).not.toHaveBeenCalled();
      expect(logger.warn).not.toHaveBeenCalled();
      expect(Sentry.capture).not.toHaveBeenCalled();
      expect(await readdir(directory)).toEqual([APPIUM_SERVER_LOG_FILENAME]);
    } finally {
      process.off('uncaughtException', onUncaught);
      process.off('unhandledRejection', onUncaught);
    }
  });

  it('aborts filtering when the single 30 s deadline expires during filtering', async () => {
    await writeFile(filePath, `${rec('00:000', '[HTTP] --> GET /status ')}\n`.repeat(20_000));
    const timeoutController = new AbortController();
    const timeoutSpy = jest
      .spyOn(AbortSignal, 'timeout')
      .mockReturnValueOnce(timeoutController.signal);
    const timeoutErr = Object.assign(new Error('The operation was aborted due to timeout'), {
      name: 'TimeoutError',
    });
    const realCreateWriteStream = fs.createWriteStream.bind(fs);
    jest.spyOn(fs, 'createWriteStream').mockImplementation((...args) => {
      const stream = realCreateWriteStream(...args);
      stream.once('open', () => timeoutController.abort(timeoutErr));
      return stream;
    });

    await expect(
      uploadAppiumServerLogAsync(ctx, {
        deviceRunSessionId: 'drs-timeout-filter',
        filePath,
        platform: 'iOS',
        logger: logger as unknown as bunyan,
      })
    ).resolves.toBe(false);
    expect(timeoutSpy).toHaveBeenCalledTimes(1);
    expect(timeoutSpy).toHaveBeenCalledWith(30_000);
    expect(upload).not.toHaveBeenCalled();
    expect(Sentry.capture).toHaveBeenCalledWith(
      'Could not upload the Appium server log',
      expect.objectContaining({
        message: 'Failed to filter the Appium server log (ETIMEDOUT).',
        code: 'ETIMEDOUT',
      }),
      { level: 'warning' }
    );
    expect(await readdir(directory)).toEqual([APPIUM_SERVER_LOG_FILENAME]);
  });

  it('aborts the upload when the original 30 s deadline expires after the upload starts', async () => {
    await writeFile(filePath, `${rec('00:000', '[HTTP] --> GET /status ')}\n`);
    const timeoutController = new AbortController();
    const timeoutSpy = jest
      .spyOn(AbortSignal, 'timeout')
      .mockReturnValueOnce(timeoutController.signal);
    const timeoutErr = Object.assign(new Error('The operation was aborted due to timeout'), {
      name: 'TimeoutError',
    });
    const { started, getSignal } = mockAbortableUpload();

    const pending = uploadAppiumServerLogAsync(ctx, {
      deviceRunSessionId: 'drs-timeout-upload',
      filePath,
      platform: 'iOS',
      logger: logger as unknown as bunyan,
    });
    await started;
    expect(getSignal()?.aborted).toBe(false);

    timeoutController.abort(timeoutErr);

    await expect(pending).resolves.toBe(false);
    expect(timeoutSpy).toHaveBeenCalledTimes(1);
    expect(timeoutSpy).toHaveBeenCalledWith(30_000);
    expect(getSignal()?.aborted).toBe(true);
    expect(Sentry.capture).toHaveBeenCalledWith(
      'Could not upload the Appium server log',
      expect.objectContaining({
        message: 'Failed to upload the Appium server log (ETIMEDOUT).',
        code: 'ETIMEDOUT',
      }),
      { level: 'warning' }
    );
    expect(await readdir(directory)).toEqual([APPIUM_SERVER_LOG_FILENAME]);
  });

  it('aborts an in-flight upload promptly when the caller signal aborts', async () => {
    await writeFile(filePath, `${rec('00:000', '[HTTP] --> GET /status ')}\n`);
    const controller = new AbortController();
    const { started } = mockAbortableUpload();

    const pending = uploadAppiumServerLogAsync(ctx, {
      deviceRunSessionId: 'drs-8',
      filePath,
      platform: 'iOS',
      logger: logger as unknown as bunyan,
      signal: controller.signal,
    });
    await started;
    controller.abort(new Error('job cancelled'));

    await expect(pending).resolves.toBe(false);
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
    const sanitized = sanitizeAppiumLogError('filter the Appium server log', makeError());
    expect(sanitized).toBeInstanceOf(SystemError);
    expect(sanitized.message).toBe(`Failed to filter the Appium server log (${expected}).`);
    expect((sanitized as NodeJS.ErrnoException).code).toBe(expected);
    expect(sanitized).not.toHaveProperty('path');
    expect(sanitized).not.toHaveProperty('dest');
    const serialized = JSON.stringify(sanitized);
    expect(serialized).not.toContain(directory);
    expect(serialized).not.toContain('PRIVATE_MARKER');
  });
});
