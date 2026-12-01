import { SystemError } from '@expo/eas-build-job';
import { type bunyan } from '@expo/logger';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';

import { type CustomBuildContext } from '../../../customBuildContext';
import { Sentry } from '../../../sentry';
import {
  APPIUM_SERVER_LOG_FILENAME,
  APPIUM_SERVER_LOG_FILTERS_FILENAME,
  APPIUM_SERVER_LOG_FILTER_RULES,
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

/**
 * Mirrors Appium `@appium/logger`'s `SecureValuesPreprocessor.parseRule` + `preprocess`, followed
 * by Winston file transport's ANSI color stripping.
 */
function createAppiumLogFilterApplier() {
  const compiled = APPIUM_SERVER_LOG_FILTER_RULES.map(rule => {
    const flags = ['g'];
    if (rule.flags != null) {
      for (const flag of ['i', 'g', 'm', 's', 'u', 'y']) {
        if (rule.flags.includes(flag)) {
          flags.push(flag);
        }
      }
    }
    return {
      pattern: new RegExp(rule.pattern, [...new Set(flags)].join('')),
      replacer: rule.replacer,
    };
  });
  return (message: string): string =>
    compiled
      .reduce((acc, rule) => acc.replace(rule.pattern, rule.replacer), message)
      .replace(/\x1b\[[0-9;]*m/g, '');
}

describe('Appium server log CLI configuration', () => {
  it('keeps console at error, writes info to the log file, and conforms to Appium logFilter schema', () => {
    expect(APPIUM_SERVER_LOG_LEVEL).toBe('error:info');
    expect(APPIUM_SERVER_LOG_FILTERS_FILENAME).toBe('filters.json');
    expect(APPIUM_SERVER_LOG_FILTERS_FILENAME).not.toContain(',');
    expect(MAX_APPIUM_SERVER_LOG_BYTES).toBe(20 * 1024 * 1024);

    // Match `@appium/schema` `$defs.logFilter` constraints so Ajv accepts every serialized rule.
    const serialized = JSON.parse(
      JSON.stringify(APPIUM_SERVER_LOG_FILTER_RULES)
    ) as typeof APPIUM_SERVER_LOG_FILTER_RULES;
    expect(serialized.length).toBeGreaterThan(0);
    for (const rule of serialized) {
      expect(typeof rule.pattern).toBe('string');
      expect(rule.pattern.length).toBeGreaterThan(0);
      expect(typeof rule.replacer).toBe('string');
      if (rule.flags !== undefined) {
        expect(rule.flags).toMatch(/^[igmsduy](,[igmsduy])*$/);
      }
    }
  });

  it('redacts HTTP request bodies and query strings on request/response lines while keeping method, path, status, and timing', () => {
    const apply = createAppiumLogFilterApplier();

    const ansiPostWithQueryAndBody = apply(
      '\x1b[37m-->\x1b[39m \x1b[37mPOST\x1b[39m \x1b[37m/session?token=QUERYSECRET&sig=QS2\x1b[39m \x1b[90m{"capabilities":{"alwaysMatch":{"appium:app":"https://example.test/app.zip?sig=BODYSECRET"}}}\x1b[39m'
    );
    expect(ansiPostWithQueryAndBody).toBe('--> POST /session [REDACTED]');
    expect(ansiPostWithQueryAndBody).not.toContain('QUERYSECRET');
    expect(ansiPostWithQueryAndBody).not.toContain('BODYSECRET');

    const ansiResponseWithQuery = apply(
      '\x1b[37m<-- POST /session?token=QUERYSECRET \x1b[39m\x1b[33m400\x1b[39m \x1b[90m1 ms - 2502\x1b[39m'
    );
    expect(ansiResponseWithQuery).toBe('<-- POST /session 400 1 ms - 2502');
    expect(ansiResponseWithQuery).not.toContain('QUERYSECRET');

    expect(
      apply('--> POST /session/abc-123/element/el-1/value {"text":"PASS_MARKER","value":["s","u"]}')
    ).toBe('--> POST /session/abc-123/element/el-1/value [REDACTED]');

    expect(
      apply('--> POST /session/abc-123/actions {"actions":[{"value":"line1\nSECRET_ML"}]}')
    ).toBe('--> POST /session/abc-123/actions [REDACTED]');

    expect(
      apply(
        '\x1b[37m-->\x1b[39m \x1b[37mGET\x1b[39m \x1b[37m/status?k=STATSECRET\x1b[39m \x1b[90m\x1b[39m'
      )
    ).toBe('--> GET /status ');

    expect(
      apply('\x1b[37m-->\x1b[39m \x1b[37mGET\x1b[39m \x1b[37m/status\x1b[39m \x1b[90m\x1b[39m')
    ).toBe('--> GET /status ');

    expect(apply('<-- POST /session 200 4123 ms - 812')).toBe(
      '<-- POST /session 200 4123 ms - 812'
    );
  });

  it('redacts secrets from Appium base-driver, XCUITest, UiAutomator2/Android driver, and support info/warn logs', () => {
    const apply = createAppiumLogFilterApplier();

    const cases: {
      name: string;
      input: string;
      markers: string[];
      expected: string;
    }[] = [
      {
        name: 'base-driver downloadable app URL',
        input:
          "Using downloadable app 'https://storage.example.test/builds/app.ipa?X-Amz-Signature=APP_SIGNED_SECRET'",
        markers: ['APP_SIGNED_SECRET', 'storage.example.test'],
        expected: "Using downloadable app '[REDACTED]'",
      },
      {
        name: 'base-driver cached remote app expiration',
        input:
          "The application 'https://storage.example.test/app.apk?sig=CACHE_SECRET' cached at '/tmp/app.apk' has expired after 600000ms",
        markers: ['CACHE_SECRET', 'storage.example.test'],
        expected:
          "The application '[REDACTED]' cached at '/tmp/app.apk' has expired after 600000ms",
      },
      {
        name: 'XCUITest cached remote app reuse',
        input:
          "Using '/tmp/cached.app' which was cached from 'https://storage.example.test/app.zip?token=XCUITEST_APP_SECRET'",
        markers: ['XCUITEST_APP_SECRET', 'storage.example.test'],
        expected: "Using '/tmp/cached.app' which was cached from '[REDACTED]'",
      },
      {
        name: 'support net.uploadFile remote upload URI',
        input:
          "Uploading '/tmp/rec.mp4' of 1.2 MB size to 'https://user:UPLOAD_PASS@s3.example.test/rec.mp4?sig=UPLOAD_SIG'",
        markers: ['UPLOAD_PASS', 'UPLOAD_SIG', 's3.example.test'],
        expected: "Uploading '/tmp/rec.mp4' of 1.2 MB size to '[REDACTED]'",
      },
      {
        name: 'XCUITest initialDeeplinkUrl with query and fragment',
        input:
          'The deeplink URL will be set to myapp://auth?token=DEEPLINK_TOKEN#state=FRAG_SECRET',
        markers: ['DEEPLINK_TOKEN', 'FRAG_SECRET'],
        expected: 'The deeplink URL will be set to myapp://auth',
      },
      {
        name: 'XCUITest Safari initial and current URLs',
        input:
          "About to set the initial Safari URL to 'https://example.test/login?code=SAFARI_INIT_SECRET'",
        markers: ['SAFARI_INIT_SECRET'],
        expected: "About to set the initial Safari URL to 'https://example.test/login'",
      },
      {
        name: 'XCUITest Safari current URL with fragment token',
        input:
          'Current URL: https://example.test/cb?session=SAFARI_CUR_SECRET#access_token=OAUTH_TOK',
        markers: ['SAFARI_CUR_SECRET', 'OAUTH_TOK'],
        expected: 'Current URL: https://example.test/cb',
      },
      {
        name: 'MJPEG stream URL with basic auth and query token',
        input:
          "Starting MJPEG stream reading URL: 'http://admin:MJPEG_P@SS@127.0.0.1:9100/stream?key=MJPEG_KEY'",
        markers: ['MJPEG_P@SS', 'MJPEG_KEY'],
        expected: "Starting MJPEG stream reading URL: 'http://[REDACTED]@127.0.0.1:9100/stream'",
      },
      {
        name: 'Android fastUnlock ADB credential',
        input:
          "Unlocking the device via ADB using password credential 'ADB_PASS_SECRET with spaces'",
        markers: ['ADB_PASS_SECRET'],
        expected: "Unlocking the device via ADB using password credential '[REDACTED]'",
      },
      {
        name: 'Android pinUnlock',
        input: 'Trying to unlock device using pin PIN_SECRET_1234',
        markers: ['PIN_SECRET_1234'],
        expected: 'Trying to unlock device using pin [REDACTED]',
      },
      {
        name: 'Android pinUnlockWithKeyEvent',
        input: 'Trying to unlock device using pin with keycode PIN_KEYCODE_5678',
        markers: ['PIN_KEYCODE_5678'],
        expected: 'Trying to unlock device using pin with keycode [REDACTED]',
      },
      {
        name: 'Android passwordUnlock',
        input: 'Trying to unlock device using password ANDROID_PASS_SECRET !@#',
        markers: ['ANDROID_PASS_SECRET'],
        expected: 'Trying to unlock device using password [REDACTED]',
      },
      {
        name: 'Android patternUnlock',
        input: 'Trying to unlock device using pattern PATTERN_147896',
        markers: ['PATTERN_147896'],
        expected: 'Trying to unlock device using pattern [REDACTED]',
      },
      {
        name: 'Android validateUnlockCapabilities error with stack trace',
        input:
          "Error: Unlock key value 'BAD_UNLOCK_SECRET' must only consist of digits\n    at validateUnlockCapabilities (/app/helpers.js:47:19)",
        markers: ['BAD_UNLOCK_SECRET'],
        expected:
          "Error: Unlock key value '[REDACTED]' must only consist of digits\n    at validateUnlockCapabilities (/app/helpers.js:47:19)",
      },
      {
        name: 'Android validateUnlockCapabilities minimum password length error',
        input: "The minimum allowed length of unlock key value 'PW!' is 4 characters",
        markers: ['PW!'],
        expected: "The minimum allowed length of unlock key value '[REDACTED]' is 4 characters",
      },
      {
        name: 'base-driver protocol-converter rewritten relative URL query string',
        input:
          "Rewrote the original URL '/wd/hub/session?k=REWRITE_Q1' to '/session?k=REWRITE_Q2' for W3C protocol",
        markers: ['REWRITE_Q1', 'REWRITE_Q2'],
        expected: "Rewrote the original URL '/wd/hub/session' to '/session' for W3C protocol",
      },
      {
        name: 'XCUITest unknown-route WDA proxy query string',
        input: 'Proxying to WDA with an unknown route: GET /wda/custom?token=WDA_Q_SECRET',
        markers: ['WDA_Q_SECRET'],
        expected: 'Proxying to WDA with an unknown route: GET /wda/custom',
      },
      {
        name: 'base-driver JWProxy invalid body payload warning',
        input: 'Invalid body payload (Unexpected token): {"password":"INVALID_JSON_SECRET"',
        markers: ['INVALID_JSON_SECRET'],
        expected: 'Invalid body payload (Unexpected token): [REDACTED]',
      },
    ];

    for (const testCase of cases) {
      const output = apply(testCase.input);
      for (const marker of testCase.markers) {
        expect(output).not.toContain(marker);
      }
      expect(output).toBe(testCase.expected);
    }

    // Verify benign diagnostic lines and local paths stay intact.
    expect(apply('Launching WebDriverAgent on the device without xcodebuild')).toBe(
      'Launching WebDriverAgent on the device without xcodebuild'
    );
    expect(apply('Appium REST http interface listener started on http://127.0.0.1:4723/')).toBe(
      'Appium REST http interface listener started on http://127.0.0.1:4723/'
    );
    expect(apply("Using '/tmp/local.app' which was cached from '/tmp/local.app'")).toBe(
      "Using '/tmp/local.app' which was cached from '/tmp/local.app'"
    );
  });
});

describe(uploadAppiumServerLogAsync, () => {
  it('uploads the finalized log file with simulator-log metadata and supports retries', async () => {
    const content = '2026-12-01 12:00:00:000 [HTTP] --> POST /session [REDACTED]\n';
    await writeFile(filePath, content);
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
    expect(streamedAttempts).toEqual([content, content]);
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
        originalSizeBytes: Buffer.byteLength(content),
        omittedBytes: 0,
        truncated: false,
      },
      size: Buffer.byteLength(content),
      openStream: expect.any(Function),
      signal: expect.any(AbortSignal),
      attempts: 2,
    });
    expect(logger.info).toHaveBeenCalledTimes(1);
    expect(logger.info.mock.calls[0][0]).not.toContain(directory);
  });

  it('caps uploaded size by streaming only the newest tail bytes and recording truncation metadata', async () => {
    await writeFile(filePath, '0123456789abcdefghij');
    let streamed = '';
    upload.mockImplementationOnce(async (_ctx, { openStream }) => {
      streamed = await readStreamToStringAsync(openStream());
    });

    const uploaded = await uploadAppiumServerLogAsync(ctx, {
      deviceRunSessionId: 'drs-2',
      filePath,
      platform: 'Android',
      logger: logger as unknown as bunyan,
      maxBytes: 8,
    });

    expect(uploaded).toBe(true);
    expect(streamed).toBe('cdefghij');
    expect(upload).toHaveBeenCalledWith(
      ctx,
      expect.objectContaining({
        size: 8,
        name: 'Appium server log (appium-server.log; truncated, last 8 B retained)',
        metadata: expect.objectContaining({
          platform: 'android',
          originalSizeBytes: 20,
          omittedBytes: 12,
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

  it('throws SystemError when maxBytes is not positive', async () => {
    await expect(
      uploadAppiumServerLogAsync(ctx, {
        deviceRunSessionId: 'drs-6',
        filePath,
        platform: 'iOS',
        logger: logger as unknown as bunyan,
        maxBytes: 0,
      })
    ).rejects.toThrow(SystemError);
  });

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
  it('redacts the log directory from message and strips fs path properties into a SystemError', () => {
    const fsError = Object.assign(new Error(`EACCES: permission denied, unlink '${filePath}'`), {
      code: 'EACCES',
      path: filePath,
    });

    const sanitized = sanitizeAppiumLogError(fsError, directory);
    expect(sanitized).toBeInstanceOf(SystemError);
    expect(sanitized.message).toBe(
      "EACCES: permission denied, unlink '<redacted>/appium-server.log'"
    );
    expect(sanitized).not.toHaveProperty('path');
    expect(JSON.stringify(sanitized)).not.toContain(directory);
  });

  it('strips a leaked path property even when the message does not contain the directory', () => {
    const fsError = Object.assign(new Error('permission denied'), { path: filePath });

    const sanitized = sanitizeAppiumLogError(fsError, directory);
    expect(sanitized).toBeInstanceOf(SystemError);
    expect(sanitized.message).toBe('permission denied');
    expect(sanitized).not.toHaveProperty('path');
  });
});
