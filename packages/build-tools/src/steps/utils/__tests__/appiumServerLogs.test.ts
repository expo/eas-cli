import { SystemError } from '@expo/eas-build-job';
import { type bunyan } from '@expo/logger';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';

import { type CustomBuildContext } from '../../../customBuildContext';
import { Sentry } from '../../../sentry';
import {
  APPIUM_SERVER_LOG_FILENAME,
  APPIUM_SERVER_LOG_FILTERS,
  APPIUM_SERVER_LOG_FILTER_RULES,
  APPIUM_SERVER_LOG_LEVEL,
  MAX_APPIUM_SERVER_LOG_BYTES,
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

describe('Appium server log CLI configuration', () => {
  it('keeps console at error and writes info to the log file', () => {
    expect(APPIUM_SERVER_LOG_LEVEL).toBe('error:info');
    expect(MAX_APPIUM_SERVER_LOG_BYTES).toBe(20 * 1024 * 1024);
  });

  it('redacts HTTP request bodies with and without ANSI styling while keeping routes and driver logs', () => {
    const parsed = JSON.parse(APPIUM_SERVER_LOG_FILTERS) as typeof APPIUM_SERVER_LOG_FILTER_RULES;
    expect(parsed).toEqual(APPIUM_SERVER_LOG_FILTER_RULES);
    // Match Appium's SecureValuesPreprocessor (`g` is always added alongside rule flags).
    const compiled = parsed.map(rule => ({
      pattern: new RegExp(rule.pattern, `g${rule.flags ?? ''}`),
      replacer: rule.replacer,
    }));
    const apply = (message: string): string =>
      compiled
        .reduce((acc, rule) => acc.replace(rule.pattern, rule.replacer), message)
        .replace(/\x1b\[[0-9;]*m/g, '');

    expect(
      apply(
        '\x1b[37m-->\x1b[39m \x1b[37mPOST\x1b[39m \x1b[37m/session\x1b[39m \x1b[90m{"capabilities":{"alwaysMatch":{"appium:app":"https://example.test/app.zip?sig=secret"}}}\x1b[39m'
      )
    ).toBe('--> POST /session [REDACTED]');

    expect(
      apply(
        '--> POST /session/abc-123/element/el-1/value {"text":"super-secret-password","value":["s","u"]}'
      )
    ).toBe('--> POST /session/abc-123/element/el-1/value [REDACTED]');

    expect(apply('--> POST /session/abc-123/actions {"actions":[{"value":"line1\nline2"}]}')).toBe(
      '--> POST /session/abc-123/actions [REDACTED]'
    );

    expect(
      apply('\x1b[37m-->\x1b[39m \x1b[37mGET\x1b[39m \x1b[37m/status\x1b[39m \x1b[90m\x1b[39m')
    ).toBe('--> GET /status ');

    expect(apply('<-- POST /session 200 4123 ms - 812')).toBe(
      '<-- POST /session 200 4123 ms - 812'
    );

    expect(apply('Launching WebDriverAgent on the device without xcodebuild')).toBe(
      'Launching WebDriverAgent on the device without xcodebuild'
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
});
