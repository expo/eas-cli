import { SystemError } from '@expo/eas-build-job';
import { type bunyan } from '@expo/logger';
import fs from 'node:fs';
import { mkdtemp, readdir, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';

import { type CustomBuildContext } from '../../../customBuildContext';
import { Sentry } from '../../../sentry';
import {
  APPIUM_SERVER_LOG_FILENAME,
  APPIUM_SERVER_LOG_FORMAT,
  APPIUM_SERVER_LOG_LEVEL,
  MAX_APPIUM_SERVER_LOG_BYTES,
  sanitizeAppiumLogError,
  uploadAppiumServerLogAsync,
} from '../appiumServerLogs';
import { uploadDeviceRunSessionArtifactAsync } from '../deviceRunSessionArtifacts';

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

function jsonRecord(
  timestamp: string,
  message: string,
  { level = 'info', context }: { level?: string; context?: Record<string, unknown> } = {}
): string {
  return JSON.stringify({
    ...(context ? { context } : {}),
    level,
    message,
    timestamp,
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

async function readStreamToStringAsync(stream: AsyncIterable<Buffer | string>): Promise<string> {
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
    uploadedContent = await readStreamToStringAsync(openStream());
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

describe('Appium server log configuration', () => {
  it('keeps console at error, writes info JSON to the log file, and caps uploads at 20 MiB', () => {
    expect(APPIUM_SERVER_LOG_FILENAME).toBe('appium-server.log');
    expect(APPIUM_SERVER_LOG_LEVEL).toBe('error:info');
    expect(APPIUM_SERVER_LOG_FORMAT).toBe('json');
    expect(MAX_APPIUM_SERVER_LOG_BYTES).toBe(20 * 1024 * 1024);
  });
});

describe(uploadAppiumServerLogAsync, () => {
  it('reconstructs HTTP, Appium lifecycle, WDA, UiAutomator2, and WD Proxy events with fixed labels', async () => {
    const sessionUuid = '123e4567-e89b-12d3-a456-426614174000';
    const elementUuid = '01234567-89ab-cdef-0123-456789abcdef';
    const rawLog = [
      jsonRecord('2026-12-03 23:54:25:922', '[Appium] Welcome to Appium v3.9.1'),
      jsonRecord(
        '2026-12-03 23:54:25:930',
        '[Appium] Appium REST http interface listener started on http://127.0.0.1:4723'
      ),
      jsonRecord('2026-12-03 23:54:25:931', '[Appium] Attempting to load driver xcuitest...'),
      jsonRecord(
        '2026-12-03 23:54:25:932',
        "[Appium] The 'xcuitest' driver was installed and matched caps."
      ),
      jsonRecord(
        '2026-12-03 23:54:25:972',
        '[HTTP] \x1b[37m-->\x1b[39m \x1b[37mGET\x1b[39m \x1b[37m/status?k=SECRET_QUERY\x1b[39m \x1b[90m\x1b[39m'
      ),
      jsonRecord(
        '2026-12-03 23:54:25:974',
        '[HTTP] \x1b[37m<-- GET /status?k=SECRET_QUERY \x1b[39m\x1b[32m200\x1b[39m \x1b[90m2 ms - 110\x1b[39m'
      ),
      jsonRecord(
        '2026-12-03 23:54:26:000',
        '[HTTP] --> POST /session?token=SECRET_Q {"capabilities":{"alwaysMatch":{"appium:token":"SECRET_CAP"}}}'
      ),
      jsonRecord(
        '2026-12-03 23:54:26:001',
        '[Appium] Appium v3.9.1 creating new XCUITestDriver (v12.22.8) session'
      ),
      jsonRecord(
        '2026-12-03 23:54:26:010',
        "[XCUITestDriver@a1b2] Installing prebuilt WDA at '/tmp/prebuilt/WebDriverAgentRunner-Runner.app'. Bundle identifier: com.example.wda.xctrunner."
      ),
      jsonRecord(
        '2026-12-03 23:54:26:020',
        '[XCUITestDriver@a1b2] The app has been successfully installed in 180ms'
      ),
      jsonRecord('2026-12-03 23:54:26:025', '[XCUITestDriver@a1b2] Retrying WDA startup (2 of 4)'),
      jsonRecord(
        '2026-12-03 23:54:26:030',
        '[XCUITestDriver@a1b2] Launching WebDriverAgent on the device without xcodebuild'
      ),
      jsonRecord('2026-12-03 23:54:26:490', '[XCUITestDriver@a1b2] WDA session startup took 460ms'),
      jsonRecord(
        '2026-12-03 23:54:26:500',
        "[XCUITestDriver@a1b2] WebDriverAgent version: '9.0.0'"
      ),
      jsonRecord(
        '2026-12-03 23:54:26:505',
        "[WD Proxy] Determined the downstream protocol as 'W3C'"
      ),
      jsonRecord(
        '2026-12-03 23:54:26:510',
        `[Appium] New XCUITestDriver session created successfully, session ${sessionUuid} added to master session list`
      ),
      jsonRecord(
        '2026-12-03 23:54:26:512',
        '[HTTP] <-- POST /session?token=SECRET_Q 200 512 ms - 812'
      ),
      jsonRecord(
        '2026-12-03 23:54:26:550',
        `[123e4567][HTTP] --> GET /session/${sessionUuid}/element/active `,
        { context: { sessionId: sessionUuid, sessionSignature: '123e4567' } }
      ),
      jsonRecord(
        '2026-12-03 23:54:26:600',
        `[123e4567][HTTP] --> POST /session/${sessionUuid}/element/${elementUuid}/value {"text":"SECRET_INPUT"}`,
        { context: { sessionId: sessionUuid, sessionSignature: '123e4567' } }
      ),
      jsonRecord(
        '2026-12-03 23:54:26:615',
        '[123e4567][WD Proxy] Got response with status 500: {"value":{"message":"SECRET_WDA_BODY"}}',
        { context: { sessionId: sessionUuid, sessionSignature: '123e4567' } }
      ),
      jsonRecord(
        '2026-12-03 23:54:26:620',
        `[123e4567][HTTP] <-- POST /session/${sessionUuid}/element/${elementUuid}/value 500 20 ms - 128`,
        { context: { sessionId: sessionUuid, sessionSignature: '123e4567' } }
      ),
      jsonRecord(
        '2026-12-03 23:54:27:000',
        '[UiAutomator2] Waiting up to 43210ms for UiAutomator2 to be online...'
      ),
      jsonRecord(
        '2026-12-03 23:54:27:100',
        '[UiAutomator2] The instrumentation process has been unexpectedly terminated. Retrying UiAutomator2 startup (#1 of 1)',
        { level: 'warn' }
      ),
      jsonRecord(
        '2026-12-03 23:54:28:000',
        `[Appium] Removing session '${sessionUuid}' from our master session list`
      ),
      jsonRecord('2026-12-03 23:54:29:000', '[Appium] Received SIGTERM - shutting down'),
      '',
    ].join('\n');

    const uploadedContent = await uploadAndCaptureAsync(rawLog);

    expect(uploadedContent).toBe(
      [
        '2026-12-03 23:54:25:922 [Appium] server starting',
        '2026-12-03 23:54:25:930 [Appium] server started',
        '2026-12-03 23:54:25:931 [Appium] loading driver',
        '2026-12-03 23:54:25:932 [Appium] driver matched',
        '2026-12-03 23:54:25:972 [HTTP] --> GET /status',
        '2026-12-03 23:54:25:974 [HTTP] <-- GET /status 200 2 ms - 110',
        '2026-12-03 23:54:26:000 [HTTP] --> POST /session',
        '2026-12-03 23:54:26:001 [Appium] creating session',
        '2026-12-03 23:54:26:010 [WDA] install started',
        '2026-12-03 23:54:26:020 [XCUITest] app installed (180 ms)',
        '2026-12-03 23:54:26:025 [WDA] install retry',
        '2026-12-03 23:54:26:030 [WDA] launch started',
        '2026-12-03 23:54:26:490 [WDA] session created (460 ms)',
        '2026-12-03 23:54:26:500 [WDA] ready',
        '2026-12-03 23:54:26:505 [WD Proxy] downstream protocol ready',
        '2026-12-03 23:54:26:510 [Appium] session created',
        '2026-12-03 23:54:26:512 [HTTP] <-- POST /session 200 512 ms - 812',
        '2026-12-03 23:54:26:550 [HTTP] --> GET /session/:sessionId/element/active',
        '2026-12-03 23:54:26:600 [HTTP] --> POST /session/:sessionId/element/:elementId/value',
        '2026-12-03 23:54:26:615 [WD Proxy] response status 500',
        '2026-12-03 23:54:26:620 [HTTP] <-- POST /session/:sessionId/element/:elementId/value 500 20 ms - 128',
        '2026-12-03 23:54:27:000 [UiAutomator2] waiting for server',
        '2026-12-03 23:54:27:100 [UiAutomator2] instrumentation terminated, retrying',
        '2026-12-03 23:54:28:000 [Appium] session deleted',
        '2026-12-03 23:54:29:000 [Appium] shutdown signal received',
        '',
      ].join('\n')
    );
    expect(uploadedContent).not.toContain('SECRET_');
    expect(uploadedContent).not.toContain('123e4567');
    expect(uploadedContent).not.toContain(sessionUuid);
    expect(uploadedContent).not.toContain(elementUuid);
    expect(uploadedContent).not.toContain('43210');
    expect(uploadedContent).not.toContain('com.example.wda');
    expect(uploadedContent).not.toContain('\x1b[');
    // Filtered temp file is cleaned up after upload.
    expect(await readdir(directory)).toEqual([APPIUM_SERVER_LOG_FILENAME]);
  });

  it('prevents caller path, signature, capability timeout, and newline-injection leaks', async () => {
    const rawLog = [
      // P1: UUID-shaped path segment on an unknown route must not echo the UUID.
      jsonRecord(
        '2026-12-03 23:54:25:100',
        '[HTTP] --> GET /aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa '
      ),
      jsonRecord(
        '2026-12-03 23:54:25:101',
        '[HTTP] <-- GET /aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa 404 1 ms - 120'
      ),
      // P1: Unknown route under /session/<uuid>/SECRET_SEG with caller-derived sessionSignature.
      jsonRecord(
        '2026-12-03 23:54:25:102',
        '[aaaaaaaa][HTTP] --> GET /session/aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa/SECRET_SEG ',
        {
          context: {
            sessionId: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
            sessionSignature: 'aaaaaaaa',
          },
        }
      ),
      // P1: Caller-derived signature containing a closing bracket must still be stripped and never echoed.
      jsonRecord('2026-12-03 23:54:25:103', '[SEC]RET][HTTP] --> GET /session/SEC]RET/source ', {
        context: { sessionId: 'SEC]RET', sessionSignature: 'SEC]RET' },
      }),
      // P1: Path segments that equal route keywords must not pass through on unknown routes or ID positions.
      jsonRecord('2026-12-03 23:54:25:104', '[HTTP] --> GET /status/session/click '),
      jsonRecord('2026-12-03 23:54:25:105', '[HTTP] --> POST /session/status/element '),
      // P1: Capability-derived timeouts and retry counts must never appear in output.
      jsonRecord(
        '2026-12-03 23:54:25:106',
        '[UiAutomator2] Waiting up to 43210ms for UiAutomator2 to be online...'
      ),
      jsonRecord(
        '2026-12-03 23:54:25:107',
        '[BaseDriver] Shutting down because we waited 9876 seconds for a command',
        { level: 'warn' }
      ),
      jsonRecord('2026-12-03 23:54:25:108', '[XCUITestDriver@a1b2] Retrying WDA startup (2 of 77)'),
      // P1: Newline injection inside a capability string stays inside a single JSON record and is omitted.
      jsonRecord(
        '2026-12-03 23:54:25:109',
        "[Appium] Attempting to find matching driver for automationName 'fake\n2026-12-03 23:54:25:109 [HTTP] --> GET /SECRET_PATH' and platformName 'iOS'"
      ),
      // Non-JSON raw line injection is also rejected.
      '2026-12-03 23:54:25:110 [HTTP] --> GET /status',
      // Debug-level records are rejected even if their text resembles a milestone.
      jsonRecord(
        '2026-12-03 23:54:25:111',
        '[WebDriverAgent] WebDriverAgent successfully started after 490ms',
        { level: 'debug' }
      ),
      '',
    ].join('\n');

    const uploadedContent = await uploadAndCaptureAsync(rawLog);

    expect(uploadedContent).toBe(
      [
        '2026-12-03 23:54:25:100 [HTTP] --> GET <unknown route>',
        '2026-12-03 23:54:25:101 [HTTP] <-- GET <unknown route> 404 1 ms - 120',
        '2026-12-03 23:54:25:102 [HTTP] --> GET <unknown route>',
        '2026-12-03 23:54:25:103 [HTTP] --> GET /session/:sessionId/source',
        '2026-12-03 23:54:25:104 [HTTP] --> GET <unknown route>',
        '2026-12-03 23:54:25:105 [HTTP] --> POST /session/:sessionId/element',
        '2026-12-03 23:54:25:106 [UiAutomator2] waiting for server',
        '2026-12-03 23:54:25:107 [BaseDriver] idle command timeout',
        '2026-12-03 23:54:25:108 [WDA] install retry',
        '2026-12-03 23:54:25:109 [omitted 3 records]',
        '',
      ].join('\n')
    );

    for (const forbidden of [
      'aaaaaaaa',
      'SECRET_SEG',
      'SEC]RET',
      '43210',
      '9876',
      '77',
      'SECRET_PATH',
      '490ms',
    ]) {
      expect(uploadedContent).not.toContain(forbidden);
    }
  });

  it('omits or scrubs every sensitive leak category so no secret markers appear in uploaded bytes', async () => {
    const secrets = [
      'SECRET_TOKEN_123',
      'SECRET_WDA_ERR_123',
      'SECRET_CAP_VALIDATION_123',
      'SECRET_CAP_MERGE_123',
      'SECRET_CHROMEDRIVER_123',
      'SECRET_SETTINGS_123',
      'SECRET_SELECTOR_123',
      'SECRET_SAFARI_CONSOLE_123',
      'SECRET_SAFARI_NET_123',
      'SECRET_SYSLOG_123',
      'SECRET_XCODEBUILD_123',
      'SECRET_WEB_INSPECTOR_123',
      'SECRET_PATH_TOKEN_123',
      'SECRET_COOKIE_123',
      'SECRET_QUERY_123',
      'SECRET_FRAG_123',
      'SECRET_JSON_PARSE_123',
      'SECRET_WS_BODY_123',
      'SECRET_DOWNLOAD_URL_123',
      'SECRET_UNLOCK_PIN_123',
      'SECRET_P',
    ];

    const rawLog = [
      jsonRecord(
        '2026-12-03 23:54:25:100',
        '[WD Proxy] Got response with status 500: {"value":{"error":"unknown error","message":"SECRET_WDA_ERR_123"}}'
      ),
      jsonRecord(
        '2026-12-03 23:54:25:101',
        '[Appium] Could not parse W3C capabilities: {"appium:token":"SECRET_CAP_VALIDATION_123"}'
      ),
      jsonRecord(
        '2026-12-03 23:54:25:102',
        '[BaseDriver] Merging capabilities failed for {"appium:secret":"SECRET_CAP_MERGE_123"}'
      ),
      jsonRecord(
        '2026-12-03 23:54:25:103',
        '[Chromedriver] Starting session with capabilities {"goog:chromeOptions":{"args":["--auth=SECRET_CHROMEDRIVER_123"]}}'
      ),
      jsonRecord(
        '2026-12-03 23:54:25:104',
        '[Appium] Applying the initial values to Appium settings parsed from W3C caps: {"custom":"SECRET_SETTINGS_123"}'
      ),
      jsonRecord(
        '2026-12-03 23:54:25:105',
        "[BaseDriver] Rewrote selector 'SECRET_SELECTOR_123' to predicate"
      ),
      jsonRecord(
        '2026-12-03 23:54:25:106',
        '[Safari] Console log: Authorization Bearer SECRET_SAFARI_CONSOLE_123'
      ),
      jsonRecord(
        '2026-12-03 23:54:25:107',
        '[Safari] Network request https://api.example.test/v1?key=SECRET_SAFARI_NET_123'
      ),
      jsonRecord(
        '2026-12-03 23:54:25:108',
        '[Syslog] Dec  3 23:54:25 sim App[123]: token=SECRET_SYSLOG_123'
      ),
      jsonRecord(
        '2026-12-03 23:54:25:109',
        '[Xcode] xcodebuild output: API_KEY=SECRET_XCODEBUILD_123'
      ),
      jsonRecord(
        '2026-12-03 23:54:25:110',
        '[RemoteDebugger] Received Web Inspector RPC: {"params":{"cookie":"SECRET_WEB_INSPECTOR_123"}}'
      ),
      jsonRecord(
        '2026-12-03 23:54:25:111',
        '[SECRET_P][HTTP] --> GET /session/SECRET_PATH_TOKEN_123/cookie/SECRET_COOKIE_123?sig=SECRET_QUERY_123#frag=SECRET_FRAG_123',
        { context: { sessionId: 'SECRET_PATH_TOKEN_123', sessionSignature: 'SECRET_P' } }
      ),
      jsonRecord(
        '2026-12-03 23:54:25:112',
        '[SECRET_P][HTTP] <-- GET /session/SECRET_PATH_TOKEN_123/cookie/SECRET_COOKIE_123?sig=SECRET_QUERY_123 200 3 ms - 42',
        { context: { sessionId: 'SECRET_PATH_TOKEN_123', sessionSignature: 'SECRET_P' } }
      ),
      jsonRecord(
        '2026-12-03 23:54:25:113',
        '[WD Proxy] Invalid body payload (Unexpected token): {"password":"SECRET_JSON_PARSE_123"',
        { level: 'warn' }
      ),
      jsonRecord(
        '2026-12-03 23:54:25:114',
        '[HTTP] --> POST /session    {"capabilities":{"alwaysMatch":{"appium:token":"SECRET_WS_BODY_123"}}}'
      ),
      jsonRecord(
        '2026-12-03 23:54:25:115',
        '[HTTP] \x1b[37m-->\x1b[39m \x1b[37mPOST\x1b[39m \x1b[37m/session\x1b[39m   \x1b[90m   {"token":"SECRET_TOKEN_123"}\x1b[39m'
      ),
      jsonRecord(
        '2026-12-03 23:54:25:116',
        "[BaseDriver] Using downloadable app 'https://storage.example.test/app.ipa?sig=SECRET_DOWNLOAD_URL_123'"
      ),
      jsonRecord(
        '2026-12-03 23:54:25:117',
        '[AndroidDriver] Trying to unlock device using pin SECRET_UNLOCK_PIN_123'
      ),
      '',
    ].join('\n');

    const uploadedContent = await uploadAndCaptureAsync(rawLog);

    for (const secret of secrets) {
      expect(uploadedContent).not.toContain(secret);
    }
    expect(uploadedContent).toContain('2026-12-03 23:54:25:100 [WD Proxy] response status 500');
    expect(uploadedContent).toContain(
      '2026-12-03 23:54:25:111 [HTTP] --> GET /session/:sessionId/cookie/:name'
    );
    expect(uploadedContent).toContain(
      '2026-12-03 23:54:25:112 [HTTP] <-- GET /session/:sessionId/cookie/:name 200 3 ms - 42'
    );
    expect(uploadedContent).toContain('2026-12-03 23:54:25:114 [HTTP] --> POST /session');
    expect(uploadedContent).toContain('2026-12-03 23:54:25:115 [HTTP] --> POST /session');
  });

  it('collapses runs of consecutive omitted records into a single placeholder with a count', async () => {
    const rawLog = [
      jsonRecord('2026-12-03 23:54:25:922', '[Appium] Welcome to Appium v3.9.1'),
      jsonRecord('2026-12-03 23:54:25:923', '[Appium] Non-default server args:'),
      jsonRecord('2026-12-03 23:54:25:923', "[Appium] { address: '127.0.0.1',\n  port: 4723 }"),
      jsonRecord(
        '2026-12-03 23:54:25:930',
        '[Appium] Appium REST http interface listener started on http://127.0.0.1:4723'
      ),
      jsonRecord('2026-12-03 23:54:25:940', '[Appium] Single omitted record'),
      jsonRecord('2026-12-03 23:54:25:972', '[HTTP] --> GET /status '),
      jsonRecord('2026-12-03 23:54:25:973', '[Safari] secret console line'),
      jsonRecord('2026-12-03 23:54:25:974', '[Syslog] secret syslog line'),
      jsonRecord('2026-12-03 23:54:25:975', '[HTTP] <-- GET /status 200 3 ms - 110'),
      '',
    ].join('\n');

    const uploadedContent = await uploadAndCaptureAsync(rawLog);

    expect(uploadedContent).toBe(
      [
        '2026-12-03 23:54:25:922 [Appium] server starting',
        '2026-12-03 23:54:25:923 [omitted 2 records]',
        '2026-12-03 23:54:25:930 [Appium] server started',
        '2026-12-03 23:54:25:940 [omitted]',
        '2026-12-03 23:54:25:972 [HTTP] --> GET /status',
        '2026-12-03 23:54:25:973 [omitted 2 records]',
        '2026-12-03 23:54:25:975 [HTTP] <-- GET /status 200 3 ms - 110',
        '',
      ].join('\n')
    );
  });

  it('skips a 1 MB record with no newline and a 50 KB alphanumeric record without crashing', async () => {
    const oneMbNoNewline = jsonRecord(
      '2026-12-03 23:54:25:981',
      `[HTTP] --> POST /session ${'x'.repeat(1024 * 1024)}`
    );
    expect(await uploadAndCaptureAsync(oneMbNoNewline)).toBe('[omitted]\n');

    const oneMbUnmatched = 'a'.repeat(1024 * 1024);
    expect(await uploadAndCaptureAsync(oneMbUnmatched)).toBe('[omitted]\n');

    const fiftyKbAlnum = `${jsonRecord(
      '2026-12-03 23:54:25:982',
      `[Appium] ${'A1b2C'.repeat(10_000)}`
    )}\n${jsonRecord('2026-12-03 23:54:25:983', '[HTTP] --> GET /status ')}\n`;
    expect(await uploadAndCaptureAsync(fiftyKbAlnum)).toBe(
      '[omitted]\n2026-12-03 23:54:25:983 [HTTP] --> GET /status\n'
    );
  });

  it('uploads the filtered log file with simulator-log metadata and supports retries', async () => {
    const rawLine = `${jsonRecord(
      '2026-12-01 12:00:00:000',
      '[HTTP] --> POST /session {"secret":"SECRET_1"}'
    )}\n`;
    const expected = '2026-12-01 12:00:00:000 [HTTP] --> POST /session\n';
    await writeFile(filePath, rawLine);
    const streamedAttempts: string[] = [];
    upload.mockImplementationOnce(async (_ctx, { openStream }) => {
      streamedAttempts.push(await readStreamToStringAsync(openStream()));
      streamedAttempts.push(await readStreamToStringAsync(openStream()));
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
    // Raw log exceeds maxBytes (500 bytes), but filtered output fits under maxBytes (200 bytes).
    const rawWithHugeBody = [
      jsonRecord('2026-12-01 12:00:00:000', `[HTTP] --> POST /session ${'z'.repeat(600)}`),
      jsonRecord('2026-12-01 12:00:00:005', '[HTTP] <-- POST /session 200 5 ms - 10'),
      '',
    ].join('\n');
    const expectedFiltered = [
      '2026-12-01 12:00:00:000 [HTTP] --> POST /session',
      '2026-12-01 12:00:00:005 [HTTP] <-- POST /session 200 5 ms - 10',
      '',
    ].join('\n');

    const fullFiltered = await uploadAndCaptureAsync(rawWithHugeBody, {
      platform: 'Android',
      maxBytes: 200,
    });
    expect(fullFiltered).toBe(expectedFiltered);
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

    // When the filtered output itself exceeds maxBytes, keep only the newest maxBytes tail.
    const maxBytes = 30;
    const truncatedFiltered = await uploadAndCaptureAsync(rawWithHugeBody, {
      platform: 'Android',
      maxBytes,
    });
    const filteredSize = Buffer.byteLength(expectedFiltered);
    expect(truncatedFiltered).toBe(expectedFiltered.slice(filteredSize - maxBytes));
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

  it('skips missing and empty log files without uploading or warning', async () => {
    expect(
      await uploadAppiumServerLogAsync(ctx, {
        deviceRunSessionId: 'drs-3',
        filePath,
        platform: 'iOS',
        logger: logger as unknown as bunyan,
      })
    ).toBe(false);

    await writeFile(filePath, '');
    expect(
      await uploadAppiumServerLogAsync(ctx, {
        deviceRunSessionId: 'drs-3',
        filePath,
        platform: 'iOS',
        logger: logger as unknown as bunyan,
      })
    ).toBe(false);

    expect(upload).not.toHaveBeenCalled();
    expect(logger.warn).not.toHaveBeenCalled();
    expect(Sentry.capture).not.toHaveBeenCalled();
  });

  it('warns and reports to Sentry with a sanitized operation error without rejecting when upload fails', async () => {
    await writeFile(
      filePath,
      `${jsonRecord('2026-12-01 12:00:00:000', '[HTTP] --> GET /status ')}\n`
    );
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

    expect(Sentry.capture).toHaveBeenCalledWith(
      'Could not upload the Appium server log',
      expect.objectContaining({
        message: 'Failed to upload the Appium server log (EIO).',
        code: 'EIO',
      }),
      { level: 'warning' }
    );
    expect(logger.warn).toHaveBeenCalledWith(
      {
        err: expect.objectContaining({
          message: 'Failed to upload the Appium server log (EIO).',
          code: 'EIO',
        }),
      },
      'Could not upload the Appium server log.'
    );
    expect(JSON.stringify(logger.warn.mock.calls)).not.toContain(directory);
  });

  it('aborts the upload on a file read error and ignores an aborted request body', async () => {
    await writeFile(
      filePath,
      `${jsonRecord('2026-12-01 12:00:00:000', '[HTTP] --> GET /status ')}\n`
    );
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

  it('skips uploading without warning or Sentry when the caller signal is already aborted', async () => {
    await writeFile(
      filePath,
      `${jsonRecord('2026-12-01 12:00:00:000', '[HTTP] --> GET /status ')}\n`
    );
    const controller = new AbortController();
    controller.abort(new Error('job cancelled'));

    await expect(
      uploadAppiumServerLogAsync(ctx, {
        deviceRunSessionId: 'drs-7',
        filePath,
        platform: 'iOS',
        logger: logger as unknown as bunyan,
        signal: controller.signal,
      })
    ).resolves.toBe(false);

    expect(upload).not.toHaveBeenCalled();
    expect(logger.warn).not.toHaveBeenCalled();
    expect(Sentry.capture).not.toHaveBeenCalled();
  });

  it('settles cleanly without unhandled stream errors and removes the filtered temp file when aborted during filtering', async () => {
    const line = `${jsonRecord('2026-12-01 12:00:00:000', '[HTTP] --> GET /status ')}\n`;
    await writeFile(filePath, line.repeat(20_000));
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

  it('uses one 30 s deadline for both filtering and upload and reports ETIMEDOUT if filtering times out', async () => {
    const line = `${jsonRecord('2026-12-01 12:00:00:000', '[HTTP] --> GET /status ')}\n`;
    await writeFile(filePath, line.repeat(20_000));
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
      stream.once('open', () => {
        timeoutController.abort(timeoutErr);
      });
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

  it('aborts an in-flight upload promptly when the caller signal aborts', async () => {
    await writeFile(
      filePath,
      `${jsonRecord('2026-12-01 12:00:00:000', '[HTTP] --> GET /status ')}\n`
    );
    const controller = new AbortController();
    let uploadStarted!: () => void;
    const started = new Promise<void>(resolve => {
      uploadStarted = resolve;
    });
    upload.mockImplementationOnce((_ctx, { signal }) => {
      uploadStarted();
      return new Promise((_resolve, reject) => {
        if (signal?.aborted) {
          reject(signal.reason);
          return;
        }
        signal?.addEventListener('abort', () => reject(signal.reason), { once: true });
      });
    });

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
  it('reports only the operation and validated fs error code without copying paths or arbitrary messages', () => {
    const fsError = Object.assign(new Error(`ENOSPC: no space left, write '${filePath}'`), {
      code: 'ENOSPC',
      path: filePath,
      dest: filePath,
    });

    const sanitized = sanitizeAppiumLogError('filter the Appium server log', fsError);
    expect(sanitized).toBeInstanceOf(SystemError);
    expect(sanitized.message).toBe('Failed to filter the Appium server log (ENOSPC).');
    expect((sanitized as NodeJS.ErrnoException).code).toBe('ENOSPC');
    expect(sanitized).not.toHaveProperty('path');
    expect(sanitized).not.toHaveProperty('dest');
    expect(JSON.stringify(sanitized)).not.toContain(directory);
  });

  it('extracts a validated code from err.cause and maps TimeoutError to ETIMEDOUT', () => {
    const wrapped = new Error(`failed at ${filePath}`, {
      cause: Object.assign(new Error(`EACCES: ${filePath}`), { code: 'EACCES' }),
    });
    const sanitizedWrapped = sanitizeAppiumLogError('upload the Appium server log', wrapped);
    expect(sanitizedWrapped).toBeInstanceOf(SystemError);
    expect(sanitizedWrapped.message).toBe('Failed to upload the Appium server log (EACCES).');
    expect((sanitizedWrapped as NodeJS.ErrnoException).code).toBe('EACCES');

    const timeout = Object.assign(new Error(`timed out at ${filePath}`), { name: 'TimeoutError' });
    const sanitizedTimeout = sanitizeAppiumLogError('filter the Appium server log', timeout);
    expect(sanitizedTimeout.message).toBe('Failed to filter the Appium server log (ETIMEDOUT).');
    expect((sanitizedTimeout as NodeJS.ErrnoException).code).toBe('ETIMEDOUT');
  });

  it('drops non-standard error codes and arbitrary error messages', () => {
    const invalidCode = Object.assign(new Error(`secret ${filePath}`), {
      code: `bad/code/${filePath}`,
    });
    const sanitized = sanitizeAppiumLogError(
      'prepare the Appium server log directory',
      invalidCode
    );
    expect(sanitized).toBeInstanceOf(SystemError);
    expect(sanitized.message).toBe('Failed to prepare the Appium server log directory.');
    expect((sanitized as NodeJS.ErrnoException).code).toBeUndefined();
    expect(JSON.stringify(sanitized)).not.toContain(directory);
  });
});
