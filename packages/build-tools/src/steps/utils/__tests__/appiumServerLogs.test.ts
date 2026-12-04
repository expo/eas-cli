import { SystemError } from '@expo/eas-build-job';
import { type bunyan } from '@expo/logger';
import { mkdtemp, readdir, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { performance } from 'node:perf_hooks';

import { type CustomBuildContext } from '../../../customBuildContext';
import { Sentry } from '../../../sentry';
import {
  APPIUM_SERVER_LOG_FILENAME,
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
  it('keeps console at error, writes info to the log file, and caps uploads at 20 MiB', () => {
    expect(APPIUM_SERVER_LOG_FILENAME).toBe('appium-server.log');
    expect(APPIUM_SERVER_LOG_LEVEL).toBe('error:info');
    expect(MAX_APPIUM_SERVER_LOG_BYTES).toBe(20 * 1024 * 1024);
  });
});

describe(uploadAppiumServerLogAsync, () => {
  it('keeps allowlisted HTTP, lifecycle, driver milestone, and WD Proxy status lines with method, route shape, status, and timing', async () => {
    const sessionUuid = '123e4567-e89b-12d3-a456-426614174000';
    const elementUuid = '01234567-89ab-cdef-0123-456789abcdef';
    const rawLog = [
      '2026-12-03 23:54:25:922 [Appium] Welcome to Appium v3.9.1',
      '2026-12-03 23:54:25:930 [Appium] Appium REST http interface listener started on http://127.0.0.1:4723',
      '2026-12-03 23:54:25:931 [Appium] Attempting to load driver xcuitest...',
      "2026-12-03 23:54:25:932 [Appium] The 'xcuitest' driver was installed and matched caps.",
      '2026-12-03 23:54:25:972 [HTTP] \x1b[37m-->\x1b[39m \x1b[37mGET\x1b[39m \x1b[37m/status?k=SECRET_QUERY\x1b[39m \x1b[90m\x1b[39m',
      '2026-12-03 23:54:25:974 [HTTP] \x1b[37m<-- GET /status?k=SECRET_QUERY \x1b[39m\x1b[32m200\x1b[39m \x1b[90m2 ms - 110\x1b[39m',
      `2026-12-03 23:54:26:000 [HTTP] --> POST /session?token=SECRET_Q {"capabilities":{"alwaysMatch":{"appium:token":"SECRET_CAP"}}}`,
      '2026-12-03 23:54:26:001 [Appium] Appium v3.9.1 creating new XCUITestDriver (v12.22.8) session',
      '2026-12-03 23:54:26:010 [XCUITestDriver@a1b2] Launching WebDriverAgent on the device without xcodebuild',
      '2026-12-03 23:54:26:500 [WebDriverAgent] WebDriverAgent successfully started after 490ms',
      "2026-12-03 23:54:26:505 [WD Proxy] Determined the downstream protocol as 'W3C'",
      `2026-12-03 23:54:26:510 [Appium] New XCUITestDriver session created successfully, session ${sessionUuid} added to master session list`,
      `2026-12-03 23:54:26:512 [HTTP] <-- POST /session?token=SECRET_Q 200 512 ms - 812`,
      `2026-12-03 23:54:26:600 [123e4567][HTTP] --> POST /session/${sessionUuid}/element/${elementUuid}/value {"text":"SECRET_INPUT"}`,
      `2026-12-03 23:54:26:615 [123e4567][WD Proxy] Got response with status 500: {"value":{"message":"SECRET_WDA_BODY"}}`,
      `2026-12-03 23:54:26:620 [123e4567][HTTP] <-- POST /session/${sessionUuid}/element/${elementUuid}/value 500 20 ms - 128`,
      '2026-12-03 23:54:27:000 [UiAutomator2] Waiting up to 30000ms for UiAutomator2 to be online...',
      '2026-12-03 23:54:27:250 [UiAutomator2] The initialization of the instrumentation process took 250ms',
      `2026-12-03 23:54:28:000 [Appium] Removing session '${sessionUuid}' from our master session list`,
      '2026-12-03 23:54:29:000 [Appium] Received SIGTERM - shutting down',
      '',
    ].join('\n');

    const uploadedContent = await uploadAndCaptureAsync(rawLog);

    expect(uploadedContent).toBe(
      [
        '2026-12-03 23:54:25:922 [Appium] Welcome to Appium v3.9.1',
        '2026-12-03 23:54:25:930 [Appium] Appium REST http interface listener started on http://127.0.0.1:4723',
        '2026-12-03 23:54:25:931 [Appium] Attempting to load driver xcuitest...',
        "2026-12-03 23:54:25:932 [Appium] The 'xcuitest' driver was installed and matched caps.",
        '2026-12-03 23:54:25:972 [HTTP] --> GET /status',
        '2026-12-03 23:54:25:974 [HTTP] <-- GET /status 200 2 ms - 110',
        '2026-12-03 23:54:26:000 [HTTP] --> POST /session',
        '2026-12-03 23:54:26:001 [Appium] Appium v3.9.1 creating new XCUITestDriver (v12.22.8) session',
        '2026-12-03 23:54:26:010 [XCUITestDriver@a1b2] Launching WebDriverAgent on the device without xcodebuild',
        '2026-12-03 23:54:26:500 [WebDriverAgent] WebDriverAgent successfully started after 490ms',
        "2026-12-03 23:54:26:505 [WD Proxy] Determined the downstream protocol as 'W3C'",
        `2026-12-03 23:54:26:510 [Appium] New XCUITestDriver session created successfully, session ${sessionUuid} added to master session list`,
        '2026-12-03 23:54:26:512 [HTTP] <-- POST /session 200 512 ms - 812',
        `2026-12-03 23:54:26:600 [123e4567][HTTP] --> POST /session/${sessionUuid}/element/${elementUuid}/value`,
        '2026-12-03 23:54:26:615 [123e4567][WD Proxy] Got response with status 500',
        `2026-12-03 23:54:26:620 [123e4567][HTTP] <-- POST /session/${sessionUuid}/element/${elementUuid}/value 500 20 ms - 128`,
        '2026-12-03 23:54:27:000 [UiAutomator2] Waiting up to 30000ms for UiAutomator2 to be online...',
        '2026-12-03 23:54:27:250 [UiAutomator2] The initialization of the instrumentation process took 250ms',
        `2026-12-03 23:54:28:000 [Appium] Removing session '${sessionUuid}' from our master session list`,
        '2026-12-03 23:54:29:000 [Appium] Received SIGTERM - shutting down',
        '',
      ].join('\n')
    );
    expect(uploadedContent).not.toContain('SECRET_');
    expect(uploadedContent).not.toContain('\x1b[');
    // Filtered temp file is cleaned up after upload.
    expect(await readdir(directory)).toEqual([APPIUM_SERVER_LOG_FILENAME]);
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
    ];

    const rawLog = [
      // Proxied WDA/driver error body
      '2026-12-03 23:54:25:100 [WD Proxy] Got response with status 500: {"value":{"error":"unknown error","message":"SECRET_WDA_ERR_123"}}',
      // Capability dumps in validation/merge errors
      '2026-12-03 23:54:25:101 [Appium] Could not parse W3C capabilities: {"appium:token":"SECRET_CAP_VALIDATION_123"}',
      '2026-12-03 23:54:25:102 [BaseDriver] Merging capabilities failed for {"appium:secret":"SECRET_CAP_MERGE_123"}',
      // Chromedriver session capabilities
      '2026-12-03 23:54:25:103 [Chromedriver] Starting session with capabilities {"goog:chromeOptions":{"args":["--auth=SECRET_CHROMEDRIVER_123"]}}',
      // Applying initial values to Appium settings
      '2026-12-03 23:54:25:104 [Appium] Applying the initial values to Appium settings parsed from W3C caps: {"custom":"SECRET_SETTINGS_123"}',
      // Selector rewrites
      "2026-12-03 23:54:25:105 [BaseDriver] Rewrote selector 'SECRET_SELECTOR_123' to predicate",
      // Safari console/network and iOS syslog lines
      '2026-12-03 23:54:25:106 [Safari] Console log: Authorization Bearer SECRET_SAFARI_CONSOLE_123',
      '2026-12-03 23:54:25:107 [Safari] Network request https://api.example.test/v1?key=SECRET_SAFARI_NET_123',
      '2026-12-03 23:54:25:108 [Syslog] Dec  3 23:54:25 sim App[123]: token=SECRET_SYSLOG_123',
      // xcodebuild output
      '2026-12-03 23:54:25:109 [Xcode] xcodebuild output: API_KEY=SECRET_XCODEBUILD_123',
      // Web Inspector RPC dumps
      '2026-12-03 23:54:25:110 [RemoteDebugger] Received Web Inspector RPC: {"params":{"cookie":"SECRET_WEB_INSPECTOR_123"}}',
      // Tokens in URL paths (including non-hex session signature derived from URL)
      '2026-12-03 23:54:25:111 [SECRET_P][HTTP] --> GET /session/SECRET_PATH_TOKEN_123/cookie/SECRET_COOKIE_123?sig=SECRET_QUERY_123#frag=SECRET_FRAG_123',
      '2026-12-03 23:54:25:112 [SECRET_P][HTTP] <-- GET /session/SECRET_PATH_TOKEN_123/cookie/SECRET_COOKIE_123?sig=SECRET_QUERY_123 200 3 ms - 42',
      // JSON parse errors that quote the body
      '2026-12-03 23:54:25:113 [WD Proxy] Invalid body payload (Unexpected token): {"password":"SECRET_JSON_PARSE_123"',
      // Request body starting with whitespace (and ANSI escapes)
      '2026-12-03 23:54:25:114 [HTTP] --> POST /session    {"capabilities":{"alwaysMatch":{"appium:token":"SECRET_WS_BODY_123"}}}',
      '2026-12-03 23:54:25:115 [HTTP] \x1b[37m-->\x1b[39m \x1b[37mPOST\x1b[39m \x1b[37m/session\x1b[39m   \x1b[90m   {"token":"SECRET_TOKEN_123"}\x1b[39m',
      // Downloadable app URL & Android unlock credential
      "2026-12-03 23:54:25:116 [BaseDriver] Using downloadable app 'https://storage.example.test/app.ipa?sig=SECRET_DOWNLOAD_URL_123'",
      '2026-12-03 23:54:25:117 [AndroidDriver] Trying to unlock device using pin SECRET_UNLOCK_PIN_123',
      '',
    ].join('\n');

    const uploadedContent = await uploadAndCaptureAsync(rawLog);

    for (const secret of secrets) {
      expect(uploadedContent).not.toContain(secret);
    }
    expect(uploadedContent).not.toContain('SECRET_P');
    expect(uploadedContent).toContain(
      '2026-12-03 23:54:25:100 [WD Proxy] Got response with status 500'
    );
    expect(uploadedContent).toContain(
      '2026-12-03 23:54:25:111 [HTTP] --> GET /session/:param/cookie/:param'
    );
    expect(uploadedContent).toContain(
      '2026-12-03 23:54:25:112 [HTTP] <-- GET /session/:param/cookie/:param 200 3 ms - 42'
    );
    expect(uploadedContent).toContain('2026-12-03 23:54:25:114 [HTTP] --> POST /session');
    expect(uploadedContent).toContain('2026-12-03 23:54:25:115 [HTTP] --> POST /session');
  });

  it('collapses runs of consecutive omitted lines into a single placeholder with a count', async () => {
    const rawLog = [
      '2026-12-03 23:54:25:922 [Appium] Welcome to Appium v3.9.1',
      '2026-12-03 23:54:25:923 [Appium] Non-default server args:',
      "2026-12-03 23:54:25:923 [Appium] { address: '127.0.0.1',",
      "  allowInsecure: [ '*:session_discovery' ],",
      '  port: 4723 }',
      '2026-12-03 23:54:25:930 [Appium] Appium REST http interface listener started on http://127.0.0.1:4723',
      '2026-12-03 23:54:25:940 [Appium] Single omitted line',
      '2026-12-03 23:54:25:972 [HTTP] --> GET /status ',
      '2026-12-03 23:54:25:973 [Safari] secret console line',
      '2026-12-03 23:54:25:974 [Syslog] secret syslog line',
      '2026-12-03 23:54:25:975 [HTTP] <-- GET /status 200 3 ms - 110',
      '',
    ].join('\n');

    const uploadedContent = await uploadAndCaptureAsync(rawLog);

    expect(uploadedContent).toBe(
      [
        '2026-12-03 23:54:25:922 [Appium] Welcome to Appium v3.9.1',
        '2026-12-03 23:54:25:923 [Appium] [omitted 4 lines]',
        '2026-12-03 23:54:25:930 [Appium] Appium REST http interface listener started on http://127.0.0.1:4723',
        '2026-12-03 23:54:25:940 [Appium] [omitted]',
        '2026-12-03 23:54:25:972 [HTTP] --> GET /status',
        '2026-12-03 23:54:25:973 [omitted 2 lines]',
        '2026-12-03 23:54:25:975 [HTTP] <-- GET /status 200 3 ms - 110',
        '',
      ].join('\n')
    );
  });

  it('filters a 1 MB line with no newline and a 50 KB alphanumeric line in linear time (well under 100 ms each)', async () => {
    const oneMbNoNewline = `2026-12-03 23:54:25:981 [HTTP] --> POST /session ${'x'.repeat(1024 * 1024)}`;
    await writeFile(filePath, oneMbNoNewline);
    let uploadedOneMb = '';
    upload.mockImplementationOnce(async (_ctx, { openStream }) => {
      uploadedOneMb = await readStreamToStringAsync(openStream());
    });
    const start1Mb = performance.now();
    await uploadAppiumServerLogAsync(ctx, {
      deviceRunSessionId: 'drs-perf-1mb',
      filePath,
      platform: 'iOS',
      logger: logger as unknown as bunyan,
    });
    const elapsed1MbMs = performance.now() - start1Mb;
    expect(elapsed1MbMs).toBeLessThan(100);
    expect(uploadedOneMb).toBe('2026-12-03 23:54:25:981 [HTTP] --> POST /session\n');

    const oneMbUnmatched = 'a'.repeat(1024 * 1024);
    await writeFile(filePath, oneMbUnmatched);
    let uploadedUnmatched = '';
    upload.mockImplementationOnce(async (_ctx, { openStream }) => {
      uploadedUnmatched = await readStreamToStringAsync(openStream());
    });
    const startUnmatched = performance.now();
    await uploadAppiumServerLogAsync(ctx, {
      deviceRunSessionId: 'drs-perf-1mb-unmatched',
      filePath,
      platform: 'iOS',
      logger: logger as unknown as bunyan,
    });
    const elapsedUnmatchedMs = performance.now() - startUnmatched;
    expect(elapsedUnmatchedMs).toBeLessThan(100);
    expect(uploadedUnmatched).toBe('[omitted]\n');

    const fiftyKbAlnum = `2026-12-03 23:54:25:982 [Appium] ${'A1b2C'.repeat(10_000)}\n`;
    await writeFile(filePath, fiftyKbAlnum);
    let uploaded50Kb = '';
    upload.mockImplementationOnce(async (_ctx, { openStream }) => {
      uploaded50Kb = await readStreamToStringAsync(openStream());
    });
    const start50Kb = performance.now();
    await uploadAppiumServerLogAsync(ctx, {
      deviceRunSessionId: 'drs-perf-50kb',
      filePath,
      platform: 'iOS',
      logger: logger as unknown as bunyan,
    });
    const elapsed50KbMs = performance.now() - start50Kb;
    expect(elapsed50KbMs).toBeLessThan(100);
    expect(uploaded50Kb).toBe('2026-12-03 23:54:25:982 [Appium] [omitted]\n');
  });

  it('uploads the filtered log file with simulator-log metadata and supports retries', async () => {
    const rawLine = '2026-12-01 12:00:00:000 [HTTP] --> POST /session {"secret":"SECRET_1"}\n';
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
      `2026-12-01 12:00:00:000 [HTTP] --> POST /session ${'z'.repeat(600)}`,
      '2026-12-01 12:00:00:005 [HTTP] <-- POST /session 200 5 ms - 10',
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

  it('warns and reports to Sentry without rejecting when upload fails, and redacts the log directory path', async () => {
    await writeFile(filePath, 'log line\n');
    upload.mockRejectedValueOnce(new SystemError(`read failed at ${filePath}`));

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
      expect.objectContaining({ message: 'read failed at <redacted>/appium-server.log' }),
      { level: 'warning' }
    );
    expect(logger.warn).toHaveBeenCalledWith(
      { err: expect.objectContaining({ message: 'read failed at <redacted>/appium-server.log' }) },
      'Could not upload the Appium server log.'
    );
    expect(JSON.stringify(logger.warn.mock.calls)).not.toContain(directory);
  });

  it('aborts the upload on a file read error and ignores an aborted request body', async () => {
    await writeFile(filePath, 'appium log\n');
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
    await writeFile(filePath, 'appium log\n');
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

  it('aborts an in-flight upload promptly when the caller signal aborts', async () => {
    await writeFile(filePath, 'appium log\n');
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
  it('redacts the log directory from message, preserves code, and strips fs path properties into a SystemError', () => {
    const fsError = Object.assign(new Error(`EACCES: permission denied, unlink '${filePath}'`), {
      code: 'EACCES',
      path: filePath,
    });

    const sanitized = sanitizeAppiumLogError(fsError, directory);
    expect(sanitized).toBeInstanceOf(SystemError);
    expect(sanitized.message).toBe(
      "EACCES: permission denied, unlink '<redacted>/appium-server.log'"
    );
    expect((sanitized as NodeJS.ErrnoException).code).toBe('EACCES');
    expect(sanitized).not.toHaveProperty('path');
    expect(JSON.stringify(sanitized)).not.toContain(directory);
  });

  it('strips a leaked path property even when the message does not contain the directory', () => {
    const fsError = Object.assign(new Error('permission denied'), {
      code: 'EPERM',
      path: filePath,
    });

    const sanitized = sanitizeAppiumLogError(fsError, directory);
    expect(sanitized).toBeInstanceOf(SystemError);
    expect(sanitized.message).toBe('permission denied');
    expect((sanitized as NodeJS.ErrnoException).code).toBe('EPERM');
    expect(sanitized).not.toHaveProperty('path');
  });

  it('redacts the temp directory recursively in err.cause and preserves err.code', () => {
    const rootCause = Object.assign(new Error(`ENOSPC: no space left on '${filePath}'`), {
      code: 'ENOSPC',
      path: filePath,
    });
    const middleError = Object.assign(new Error('filter write failed', { cause: rootCause }), {
      code: 'EIO',
    });
    const outerError = Object.assign(new Error('log upload failed', { cause: middleError }), {
      code: 'EFAIL',
    });

    const sanitized = sanitizeAppiumLogError(outerError, directory);
    expect(sanitized).toBeInstanceOf(SystemError);
    expect(sanitized.message).toBe('log upload failed');
    expect((sanitized as NodeJS.ErrnoException).code).toBe('EFAIL');

    const sanitizedMiddle = sanitized.cause as SystemError & NodeJS.ErrnoException;
    expect(sanitizedMiddle).toBeInstanceOf(SystemError);
    expect(sanitizedMiddle.message).toBe('filter write failed');
    expect(sanitizedMiddle.code).toBe('EIO');

    const sanitizedRoot = sanitizedMiddle.cause as SystemError & NodeJS.ErrnoException;
    expect(sanitizedRoot).toBeInstanceOf(SystemError);
    expect(sanitizedRoot.message).toBe("ENOSPC: no space left on '<redacted>/appium-server.log'");
    expect(sanitizedRoot.code).toBe('ENOSPC');
    expect(sanitizedRoot).not.toHaveProperty('path');
  });

  it('redacts the temp directory in AggregateError.errors and handles deep or cyclic cause chains', () => {
    const childA = Object.assign(new Error(`failed at ${filePath}`), {
      code: 'EACCES',
      dest: filePath,
    });
    const childB = new Error('unrelated error');
    const aggregate = Object.assign(new AggregateError([childA, childB], 'multiple failures'), {
      code: 'EAGG',
    });

    const sanitizedAggregate = sanitizeAppiumLogError(aggregate, directory) as SystemError & {
      code?: string;
      errors?: Error[];
    };
    expect(sanitizedAggregate).toBeInstanceOf(SystemError);
    expect(sanitizedAggregate.code).toBe('EAGG');
    expect(sanitizedAggregate.errors).toHaveLength(2);
    expect(sanitizedAggregate.errors![0]).toBeInstanceOf(SystemError);
    expect(sanitizedAggregate.errors![0].message).toBe('failed at <redacted>/appium-server.log');
    expect((sanitizedAggregate.errors![0] as NodeJS.ErrnoException).code).toBe('EACCES');
    expect(sanitizedAggregate.errors![0]).not.toHaveProperty('dest');
    expect(sanitizedAggregate.errors![1]).toBe(childB);

    // Cyclic cause chain terminates cleanly without infinite recursion.
    const cyclic = new Error(`cycle at ${filePath}`) as Error & { cause?: unknown };
    cyclic.cause = cyclic;
    const sanitizedCyclic = sanitizeAppiumLogError(cyclic, directory);
    expect(sanitizedCyclic).toBeInstanceOf(SystemError);
    expect(sanitizedCyclic.message).toBe('cycle at <redacted>/appium-server.log');
    expect((sanitizedCyclic.cause as Error).message).toBe('cycle at <redacted>/appium-server.log');
    expect((sanitizedCyclic.cause as Error).cause).toBeUndefined();
  });
});
