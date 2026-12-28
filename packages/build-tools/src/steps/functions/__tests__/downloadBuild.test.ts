jest.mock('node-fetch', () => {
  const actual = jest.requireActual('node-fetch');
  return {
    __esModule: true,
    ...actual,
    default: jest.fn(),
  };
});

import { ExpoError, SystemError, UserError } from '@expo/eas-build-job';
import { createLogger } from '@expo/logger';
import { Client, CombinedError } from '@urql/core';
import fetch, { FetchError, Response } from 'node-fetch';
import { randomUUID } from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { Readable } from 'node:stream';
import timers from 'node:timers/promises';
import { inspect } from 'node:util';
import * as tar from 'tar';

import { createGlobalContextMock } from '../../../__tests__/utils/context';
import { createMockLogger } from '../../../__tests__/utils/logger';
import { Datadog } from '../../../datadog';
import * as files from '../../../utils/files';
import { createDownloadBuildFunction, downloadBuildAsync } from '../downloadBuild';

// contains a 'TestApp.app/TestApp' file with 'i am executable' content
const APP_TAR_GZ_BUFFER = Buffer.from(
  'H4sIAMK9HGgAA+2SWwrDIBBF/e4qXIEZjY/v7qEbsMHQlASkGujyI40UWvqgEFNK5/xcYUSvHFlFigMARil6ST0nCDlnhnKVhrzWOg2Ai1pwQlX5aoSMIdpTqhKOzWHoXG+f7Evb2vbFOfkd1/wRWLVzIW69Z9b7Qn/hI/8Gkn8pNfpfhVv/eb3wHW/9i3v/yihDKCzc4yF/7r+jdqDu7Jox2n3vNt/ugyAIgqzDBKNW1bQAD' +
    Array.from({ length: 442 }, () => 'A') +
    '=',
  'base64'
);

const FLAT_APP_INFO_PLIST_BASE64 =
  'YnBsaXN0MDDSAQIDBF8QEkNGQnVuZGxlRXhlY3V0YWJsZV8QE0NGQnVuZGxlUGFja2FnZVR5cGVXVGVzdEFwcFRBUFBMCA0iOEAAAAAAAAABAQAAAAAAAAAFAAAAAAAAAAAAAAAAAAAARQ==';

const APPLICATION_ARCHIVE_URL = `https://expo.dev/artifacts/eas/${randomUUID()}.tar.gz`;
const SIGNED_ARCHIVE_URL = 'https://storage.example.test/app.tar.gz?signature=secret';

function createMockGraphqlClient({
  applicationArchiveUrl,
  error,
  transientError,
}: {
  applicationArchiveUrl?: string | null;
  error?: Error;
  transientError?: Error;
}): Client {
  const toPromise = jest.fn();
  if (transientError) {
    toPromise.mockResolvedValueOnce({ error: transientError, data: undefined });
  }
  toPromise.mockResolvedValue(
    error
      ? { error, data: undefined }
      : {
          data: {
            builds: {
              byId: {
                id: randomUUID(),
                platform: 'IOS',
                artifacts: {
                  applicationArchiveUrl: applicationArchiveUrl ?? null,
                },
              },
            },
          },
        }
  );

  return {
    query: jest.fn().mockReturnValue({ toPromise }),
  } as unknown as Client;
}

function createSuccessfulResponse({
  body,
  url,
  headers,
}: {
  body: Buffer | Readable;
  url: string;
  headers?: Record<string, string>;
}): Response {
  const normalizedHeaders = Object.fromEntries(
    Object.entries(headers ?? {}).map(([name, value]) => [name.toLowerCase(), value])
  );

  return {
    ok: true,
    body: body instanceof Readable ? body : Readable.from(body),
    url,
    headers: {
      get: (name: string): string | null => normalizedHeaders[name.toLowerCase()] ?? null,
    },
  } as unknown as Response;
}

function createUndiciNetworkError(code: string): CombinedError {
  return new CombinedError({
    networkError: Object.assign(new TypeError('fetch failed'), {
      cause: Object.assign(new Error(`read ${code}`), { code }),
    }),
  });
}

function createSocketFetchError(url: string, code: string): Error {
  return new FetchError(`request to ${url} failed, reason: connect ${code}`, 'system', {
    code,
  } as any);
}

function useFakeBackoffTimers(): void {
  // Streams and fs callbacks need the real nextTick and setImmediate; only the backoff timers are faked.
  jest.useFakeTimers({ doNotFake: ['nextTick', 'setImmediate', 'queueMicrotask'] });
}

const MAX_IO_TURNS_BEFORE_BACKOFF = 1000;

async function waitForBackoffTimerAsync(): Promise<void> {
  for (let turns = 0; jest.getTimerCount() === 0; turns++) {
    if (turns === MAX_IO_TURNS_BEFORE_BACKOFF) {
      throw new Error('No backoff timer was scheduled.');
    }
    await new Promise(resolve => setImmediate(resolve));
  }
}

async function fireBackoffTimersAsync(count: number): Promise<void> {
  for (let i = 0; i < count; i++) {
    await waitForBackoffTimerAsync();
    await jest.advanceTimersToNextTimerAsync();
  }
}

async function createTarGzBufferAsync(
  filesToArchive: Record<string, string | Buffer>,
  symlinks: Record<string, string> = {}
): Promise<Buffer> {
  const sourceDirectory = await fs.promises.mkdtemp(path.join(os.tmpdir(), 'archive-source-'));
  const archivePath = path.join(os.tmpdir(), `${randomUUID()}.tar.gz`);

  try {
    const topLevelEntries = new Set<string>();
    for (const [relativePath, content] of Object.entries(filesToArchive)) {
      const fullPath = path.join(sourceDirectory, relativePath);
      await fs.promises.mkdir(path.dirname(fullPath), { recursive: true });
      await fs.promises.writeFile(fullPath, content);
      const firstSegment = relativePath.split('/')[0];
      if (firstSegment) {
        topLevelEntries.add(firstSegment);
      }
    }
    for (const [relativePath, target] of Object.entries(symlinks)) {
      const fullPath = path.join(sourceDirectory, relativePath);
      await fs.promises.mkdir(path.dirname(fullPath), { recursive: true });
      await fs.promises.symlink(target, fullPath);
      const firstSegment = relativePath.split('/')[0];
      if (firstSegment) {
        topLevelEntries.add(firstSegment);
      }
    }
    await tar.create(
      {
        cwd: sourceDirectory,
        file: archivePath,
        gzip: true,
      },
      [...topLevelEntries]
    );
    return await fs.promises.readFile(archivePath);
  } finally {
    await Promise.all([
      fs.promises.rm(sourceDirectory, { recursive: true, force: true }),
      fs.promises.rm(archivePath, { force: true }),
    ]);
  }
}

async function createFlatAppTarGzBufferAsync(
  extraFiles: Record<string, string | Buffer> = {}
): Promise<Buffer> {
  return await createTarGzBufferAsync({
    'Info.plist': Buffer.from(FLAT_APP_INFO_PLIST_BASE64, 'base64'),
    TestApp: 'i am executable\n',
    ...extraFiles,
  });
}

afterEach(() => {
  jest.useRealTimers();
  jest.restoreAllMocks();
});

describe('downloadBuild', () => {
  it.each([404, 410])('identifies the unavailable build on HTTP %s', async status => {
    const buildId = randomUUID();
    const { Response: ActualResponse } =
      jest.requireActual<typeof import('node-fetch')>('node-fetch');
    jest
      .mocked(fetch)
      .mockResolvedValue(new ActualResponse('<Error>NoSuchKey</Error>', { status }));

    await expect(
      downloadBuildAsync({
        logger: createLogger({ name: 'test' }),
        buildId,
        graphqlClient: createMockGraphqlClient({ applicationArchiveUrl: APPLICATION_ARCHIVE_URL }),
        robotAccessToken: null,
        extensions: ['app'],
      })
    ).rejects.toMatchObject({
      errorCode: 'EAS_DOWNLOAD_BUILD_ARCHIVE_UNAVAILABLE',
      message:
        `Failed to download the application archive for build ${buildId} (HTTP ${status}). ` +
        'The archive is unavailable. Check that the archive still exists and try again.',
    });
    expect(fetch).toHaveBeenCalledTimes(1);
  });

  it.each([404, 410, 429, 500])(
    'names only the host of the application URL on HTTP %s',
    async status => {
      useFakeBackoffTimers();
      const { Response: ActualResponse } =
        jest.requireActual<typeof import('node-fetch')>('node-fetch');
      jest
        .mocked(fetch)
        .mockImplementation(async () => new ActualResponse('download failed', { status }));

      const download = downloadBuildAsync({
        logger: createLogger({ name: 'test' }),
        applicationArchiveUrl:
          'https://user:password@example.test/app.tar.gz?token=secret#fragment',
        graphqlClient: createMockGraphqlClient({}),
        robotAccessToken: null,
        extensions: ['app'],
      });

      const prefix = `Failed to download the archive at example.test (HTTP ${status})`;
      const unavailable = status === 404 || status === 410;
      const rejection = expect(download).rejects.toThrow(
        unavailable
          ? `${prefix}. The archive is unavailable. ` +
              'Check that the URL is correct and the archive still exists, then try again.'
          : `${prefix}: download failed`
      );
      if (!unavailable) {
        await fireBackoffTimersAsync(5);
      }
      await rejection;
      await expect(download).rejects.not.toThrow(/password|app\.tar\.gz|secret|fragment/);
      if (!unavailable) {
        await expect(download).rejects.toMatchObject({ name: 'ArchiveHttpError' });
      }
      expect(fetch).toHaveBeenCalledTimes(unavailable ? 1 : 6);
    }
  );

  it('downloads from applicationArchiveUrl returned by GraphQL', async () => {
    const buildId = randomUUID();
    const graphqlClient = createMockGraphqlClient({
      applicationArchiveUrl: APPLICATION_ARCHIVE_URL,
    });

    jest.mocked(fetch).mockResolvedValue(
      createSuccessfulResponse({
        body: APP_TAR_GZ_BUFFER,
        url: APPLICATION_ARCHIVE_URL,
      })
    );

    const { artifactPath } = await downloadBuildAsync({
      logger: createLogger({ name: 'test' }),
      buildId,
      graphqlClient,
      robotAccessToken: null,
      extensions: ['app'],
    });

    expect(jest.mocked(fetch)).toHaveBeenCalledWith(
      APPLICATION_ARCHIVE_URL,
      expect.objectContaining({ headers: undefined })
    );
    expect(artifactPath).toBeDefined();
    expect(await fs.promises.readFile(path.join(artifactPath, 'TestApp'), 'utf8')).toBe(
      'i am executable\n'
    );
  });

  it('downloads an archive containing app bundle contents at its root', async () => {
    jest.mocked(fetch).mockResolvedValue(
      createSuccessfulResponse({
        body: await createFlatAppTarGzBufferAsync(),
        url: APPLICATION_ARCHIVE_URL,
      })
    );

    const { artifactPath } = await downloadBuildAsync({
      logger: createLogger({ name: 'test' }),
      applicationArchiveUrl: APPLICATION_ARCHIVE_URL,
      graphqlClient: createMockGraphqlClient({}),
      robotAccessToken: null,
      extensions: ['app'],
    });

    expect(path.extname(artifactPath)).toBe('.app');
    expect(await fs.promises.readFile(path.join(artifactPath, 'TestApp'), 'utf8')).toBe(
      'i am executable\n'
    );
  });

  it('should handle a straight-up file', async () => {
    const applicationArchiveUrl = `https://expo.dev/artifacts/eas/${randomUUID()}.apk`;
    const graphqlClient = createMockGraphqlClient({
      applicationArchiveUrl,
    });

    jest
      .mocked(fetch)
      .mockResolvedValue(
        createSuccessfulResponse({ body: Buffer.from('hello'), url: applicationArchiveUrl })
      );

    const { artifactPath } = await downloadBuildAsync({
      logger: createLogger({ name: 'test' }),
      buildId: randomUUID(),
      graphqlClient,
      robotAccessToken: null,
      extensions: ['app'],
    });

    expect(artifactPath).toBeDefined();
    expect(await fs.promises.readFile(artifactPath, 'utf-8')).toBe('hello');
  });

  it('logs the downloaded size without a redundant bytes suffix', async () => {
    const applicationArchiveUrl = `https://expo.dev/artifacts/eas/${randomUUID()}.apk`;
    jest.mocked(fetch).mockResolvedValue(
      createSuccessfulResponse({
        body: Buffer.alloc(2.5 * 1024 * 1024),
        url: applicationArchiveUrl,
      })
    );
    const logger = createMockLogger();

    const { artifactPath } = await downloadBuildAsync({
      logger,
      applicationArchiveUrl,
      graphqlClient: createMockGraphqlClient({}),
      robotAccessToken: null,
      extensions: ['apk'],
    });

    expect(logger.info).toHaveBeenCalledWith(`Downloaded ${artifactPath} (2.5 MB).`);
  });

  it('downloads a direct application archive URL without querying GraphQL or forwarding the EAS token', async () => {
    const applicationArchiveUrl = `https://artifacts.example.test/${randomUUID()}.apk`;
    const graphqlClient = createMockGraphqlClient({
      applicationArchiveUrl: APPLICATION_ARCHIVE_URL,
    });

    jest
      .mocked(fetch)
      .mockResolvedValue(
        createSuccessfulResponse({ body: Buffer.from('hello'), url: applicationArchiveUrl })
      );

    const { artifactPath } = await downloadBuildAsync({
      logger: createLogger({ name: 'test' }),
      applicationArchiveUrl,
      graphqlClient,
      robotAccessToken: 'scoped-eas-token',
      extensions: ['apk'],
    });

    expect(graphqlClient.query).not.toHaveBeenCalled();
    expect(jest.mocked(fetch)).toHaveBeenCalledWith(
      applicationArchiveUrl,
      expect.objectContaining({ headers: undefined })
    );
    expect(await fs.promises.readFile(artifactPath, 'utf-8')).toBe('hello');
  });

  it('uses the Content-Disposition filename for an extensionless URL', async () => {
    const applicationArchiveUrl = 'https://artifacts.example.test/download';
    jest.mocked(fetch).mockResolvedValue(
      createSuccessfulResponse({
        body: Buffer.from('hello'),
        url: applicationArchiveUrl,
        headers: { 'content-disposition': 'attachment; filename="app.apk"' },
      })
    );

    const { artifactPath } = await downloadBuildAsync({
      logger: createLogger({ name: 'test' }),
      applicationArchiveUrl,
      graphqlClient: createMockGraphqlClient({}),
      robotAccessToken: null,
      extensions: ['apk'],
    });

    expect(path.basename(artifactPath)).toBe('app.apk');
    expect(await fs.promises.readFile(artifactPath, 'utf-8')).toBe('hello');
  });

  it('uses the expected extension when the URL has no filename', async () => {
    const applicationArchiveUrl = 'https://artifacts.example.test/';
    jest
      .mocked(fetch)
      .mockResolvedValue(
        createSuccessfulResponse({ body: Buffer.from('hello'), url: applicationArchiveUrl })
      );

    const { artifactPath } = await downloadBuildAsync({
      logger: createLogger({ name: 'test' }),
      applicationArchiveUrl,
      graphqlClient: createMockGraphqlClient({}),
      robotAccessToken: null,
      extensions: ['apk'],
    });

    expect(path.basename(artifactPath)).toBe('application.apk');
    expect(await fs.promises.readFile(artifactPath, 'utf-8')).toBe('hello');
  });

  it('preserves the original download URL extension when redirecting to an extensionless URL', async () => {
    const archiveFilename = `${randomUUID()}.aab`;
    const applicationArchiveUrl = `https://expo.dev/artifacts/eas/${archiveFilename}`;
    const redirectedUrl = `https://storage.googleapis.com/eas-artifacts/${randomUUID()}?X-Goog-Signature=abc`;
    jest
      .mocked(fetch)
      .mockResolvedValue(
        createSuccessfulResponse({ body: Buffer.from('aab-content'), url: redirectedUrl })
      );

    const { artifactPath } = await downloadBuildAsync({
      logger: createLogger({ name: 'test' }),
      buildId: randomUUID(),
      graphqlClient: createMockGraphqlClient({ applicationArchiveUrl }),
      robotAccessToken: null,
      extensions: ['apk'],
    });

    expect(path.basename(artifactPath)).toBe(archiveFilename);
    expect(await fs.promises.readFile(artifactPath, 'utf-8')).toBe('aab-content');
  });

  it('preserves the original download URL extension when Content-Disposition and redirected URL lack an extension', async () => {
    const applicationArchiveUrl = 'https://expo.dev/artifacts/eas/store-build.aab';
    const redirectedUrl = 'https://storage.googleapis.com/eas-artifacts/12345';
    jest.mocked(fetch).mockResolvedValue(
      createSuccessfulResponse({
        body: Buffer.from('aab-content'),
        url: redirectedUrl,
        headers: { 'content-disposition': 'attachment; filename="12345"' },
      })
    );

    const { artifactPath } = await downloadBuildAsync({
      logger: createLogger({ name: 'test' }),
      applicationArchiveUrl,
      graphqlClient: createMockGraphqlClient({}),
      robotAccessToken: null,
      extensions: ['apk'],
    });

    expect(path.basename(artifactPath)).toBe('12345.aab');
  });

  it('keeps the Content-Disposition filename with .apk fallback when redirecting to a generic .zip CDN URL', async () => {
    const applicationArchiveUrl = 'https://artifacts.example.test/start.apk';
    const redirectedUrl = 'https://cdn.example.test/cdn.zip';
    jest.mocked(fetch).mockResolvedValue(
      createSuccessfulResponse({
        body: Buffer.from('apk-content'),
        url: redirectedUrl,
        headers: { 'content-disposition': 'attachment; filename="Demo"' },
      })
    );

    const { artifactPath } = await downloadBuildAsync({
      logger: createLogger({ name: 'test' }),
      applicationArchiveUrl,
      graphqlClient: createMockGraphqlClient({}),
      robotAccessToken: null,
      extensions: ['apk'],
    });

    expect(path.basename(artifactPath)).toBe('Demo.apk');
  });

  it('keeps an extensionless Content-Disposition filename with .apk fallback when served from a generic .zip path', async () => {
    const applicationArchiveUrl = 'https://cdn.example.test/releases/object.zip';
    jest.mocked(fetch).mockResolvedValue(
      createSuccessfulResponse({
        body: Buffer.from('apk-content'),
        url: applicationArchiveUrl,
        headers: { 'content-disposition': 'attachment; filename="release"' },
      })
    );

    const { artifactPath } = await downloadBuildAsync({
      logger: createLogger({ name: 'test' }),
      applicationArchiveUrl,
      graphqlClient: createMockGraphqlClient({}),
      robotAccessToken: null,
      extensions: ['apk'],
    });

    expect(path.basename(artifactPath)).toBe('release.apk');
  });

  it('preserves explicit .aab from the original URL over a generic .zip redirect when Content-Disposition lacks an extension', async () => {
    const applicationArchiveUrl = 'https://artifacts.example.test/start.aab';
    const redirectedUrl = 'https://cdn.example.test/cdn.zip';
    jest.mocked(fetch).mockResolvedValue(
      createSuccessfulResponse({
        body: Buffer.from('aab-content'),
        url: redirectedUrl,
        headers: { 'content-disposition': 'attachment; filename="Demo"' },
      })
    );

    const { artifactPath } = await downloadBuildAsync({
      logger: createLogger({ name: 'test' }),
      applicationArchiveUrl,
      graphqlClient: createMockGraphqlClient({}),
      robotAccessToken: null,
      extensions: ['apk'],
    });

    expect(path.basename(artifactPath)).toBe('Demo.aab');
  });

  it('caps the basename to 255 bytes when appending an inferred extension to a long Content-Disposition filename', async () => {
    const applicationArchiveUrl = 'https://artifacts.example.test/download.apk';
    const longHeaderName = 'a'.repeat(255);
    jest.mocked(fetch).mockResolvedValue(
      createSuccessfulResponse({
        body: Buffer.from('apk-content'),
        url: applicationArchiveUrl,
        headers: { 'content-disposition': `attachment; filename="${longHeaderName}"` },
      })
    );

    const { artifactPath } = await downloadBuildAsync({
      logger: createLogger({ name: 'test' }),
      applicationArchiveUrl,
      graphqlClient: createMockGraphqlClient({}),
      robotAccessToken: null,
      extensions: ['apk', 'aab', 'ipa', 'app'],
    });

    const filename = path.basename(artifactPath);
    expect(filename).toBe(`${'a'.repeat(251)}.apk`);
    expect(Buffer.byteLength(filename)).toBeLessThanOrEqual(255);
    expect(await fs.promises.readFile(artifactPath, 'utf-8')).toBe('apk-content');
  });

  it('caps an overlong original URL filename to 255 bytes while preserving its extension on redirect', async () => {
    const applicationArchiveUrl = `https://artifacts.example.test/${'a'.repeat(252)}.apk`;
    const redirectedUrl = 'https://cdn.example.test/42';
    jest
      .mocked(fetch)
      .mockResolvedValue(
        createSuccessfulResponse({ body: Buffer.from('apk-content'), url: redirectedUrl })
      );

    const { artifactPath } = await downloadBuildAsync({
      logger: createLogger({ name: 'test' }),
      applicationArchiveUrl,
      graphqlClient: createMockGraphqlClient({}),
      robotAccessToken: null,
      extensions: ['apk'],
    });

    const filename = path.basename(artifactPath);
    expect(filename).toBe(`${'a'.repeat(251)}.apk`);
    expect(Buffer.byteLength(filename)).toBeLessThanOrEqual(255);
    expect(await fs.promises.readFile(artifactPath, 'utf-8')).toBe('apk-content');
  });

  it('appends the single expected extension for an extensionless URL without Content-Disposition', async () => {
    const applicationArchiveUrl = 'https://artifacts.example.test/builds/2123268320665243870';
    const redirectedUrl = 'https://storage.example.test/blobs/2123268320665243870';
    jest
      .mocked(fetch)
      .mockResolvedValue(
        createSuccessfulResponse({ body: Buffer.from('hello'), url: redirectedUrl })
      );

    const { artifactPath } = await downloadBuildAsync({
      logger: createLogger({ name: 'test' }),
      applicationArchiveUrl,
      graphqlClient: createMockGraphqlClient({}),
      robotAccessToken: null,
      extensions: ['apk'],
    });

    expect(path.basename(artifactPath)).toBe('2123268320665243870.apk');
  });

  it('ignores a trailing dot on the redirected URL when falling back to the original download URL extension', async () => {
    const applicationArchiveUrl = 'https://expo.dev/artifacts/eas/store-build.aab';
    const redirectedUrl = 'https://storage.googleapis.com/eas-artifacts/build.';
    jest
      .mocked(fetch)
      .mockResolvedValue(
        createSuccessfulResponse({ body: Buffer.from('aab-content'), url: redirectedUrl })
      );

    const { artifactPath } = await downloadBuildAsync({
      logger: createLogger({ name: 'test' }),
      applicationArchiveUrl,
      graphqlClient: createMockGraphqlClient({}),
      robotAccessToken: null,
      extensions: ['apk'],
    });

    expect(path.basename(artifactPath)).toBe('store-build.aab');
  });

  it('preserves a known archive suffix from the original URL on a headerless extensionless redirect', async () => {
    const applicationArchiveUrl = 'https://artifacts.example.test/bundle.zip';
    const redirectedUrl = 'https://cdn.example.test/blob/42';
    jest
      .mocked(fetch)
      .mockResolvedValue(
        createSuccessfulResponse({ body: Buffer.from('zip-content'), url: redirectedUrl })
      );

    const { artifactPath } = await downloadBuildAsync({
      logger: createLogger({ name: 'test' }),
      applicationArchiveUrl,
      graphqlClient: createMockGraphqlClient({}),
      robotAccessToken: null,
      extensions: ['apk'],
    });

    expect(path.basename(artifactPath)).toBe('bundle.zip');
  });

  it('does not adopt non-artifact endpoint extensions from the original download URL on redirect', async () => {
    const applicationArchiveUrl = 'https://artifacts.example.test/download.php?id=42';
    const redirectedUrl = 'https://cdn.example.test/blob/42';
    jest
      .mocked(fetch)
      .mockResolvedValue(
        createSuccessfulResponse({ body: Buffer.from('apk-content'), url: redirectedUrl })
      );

    const { artifactPath } = await downloadBuildAsync({
      logger: createLogger({ name: 'test' }),
      applicationArchiveUrl,
      graphqlClient: createMockGraphqlClient({}),
      robotAccessToken: null,
      extensions: ['apk'],
    });

    expect(path.basename(artifactPath)).toBe('42.apk');
  });

  it('preserves an extensionless Content-Disposition filename when the final URL is a download endpoint', async () => {
    const applicationArchiveUrl = 'https://artifacts.example.test/download.php?id=42';
    jest.mocked(fetch).mockResolvedValue(
      createSuccessfulResponse({
        body: Buffer.from('apk-content'),
        url: applicationArchiveUrl,
        headers: { 'content-disposition': 'attachment; filename="release"' },
      })
    );

    const { artifactPath } = await downloadBuildAsync({
      logger: createLogger({ name: 'test' }),
      applicationArchiveUrl,
      graphqlClient: createMockGraphqlClient({}),
      robotAccessToken: null,
      extensions: ['apk'],
    });

    expect(path.basename(artifactPath)).toBe('release.apk');
  });

  it('decodes percent-encoded extensions on the original download URL when redirecting to an extensionless URL', async () => {
    const applicationArchiveUrl = 'https://expo.dev/artifacts/eas/build%2Eaab';
    const redirectedUrl = 'https://cdn.example.test/blob/42';
    jest
      .mocked(fetch)
      .mockResolvedValue(
        createSuccessfulResponse({ body: Buffer.from('aab-content'), url: redirectedUrl })
      );

    const { artifactPath } = await downloadBuildAsync({
      logger: createLogger({ name: 'test' }),
      applicationArchiveUrl,
      graphqlClient: createMockGraphqlClient({}),
      robotAccessToken: null,
      extensions: ['apk'],
    });

    expect(path.basename(artifactPath)).toBe('build.aab');
  });

  it('keeps the .apk fallback when percent-decoding only reveals a non-artifact suffix like a version dot', async () => {
    const applicationArchiveUrl = 'https://artifacts.example.test/release-v1%2E2';
    jest
      .mocked(fetch)
      .mockResolvedValue(
        createSuccessfulResponse({ body: Buffer.from('apk-content'), url: applicationArchiveUrl })
      );

    const { artifactPath } = await downloadBuildAsync({
      logger: createLogger({ name: 'test' }),
      applicationArchiveUrl,
      graphqlClient: createMockGraphqlClient({}),
      robotAccessToken: null,
      extensions: ['apk'],
    });

    expect(path.basename(artifactPath)).toBe('release-v1_2E2.apk');
  });

  it('preserves an uppercase .APK extension from the original download URL on redirect', async () => {
    const applicationArchiveUrl = 'https://artifacts.example.test/release.APK';
    const redirectedUrl = 'https://cdn.example.test/blob/42';
    jest
      .mocked(fetch)
      .mockResolvedValue(
        createSuccessfulResponse({ body: Buffer.from('apk-content'), url: redirectedUrl })
      );

    const { artifactPath } = await downloadBuildAsync({
      logger: createLogger({ name: 'test' }),
      applicationArchiveUrl,
      graphqlClient: createMockGraphqlClient({}),
      robotAccessToken: null,
      extensions: ['apk'],
    });

    expect(path.basename(artifactPath)).toBe('release.APK');
  });

  it('passes the abort signal to the build lookup', async () => {
    const graphqlClient = createMockGraphqlClient({
      applicationArchiveUrl: APPLICATION_ARCHIVE_URL,
    });
    jest
      .mocked(fetch)
      .mockResolvedValue(
        createSuccessfulResponse({ body: APP_TAR_GZ_BUFFER, url: APPLICATION_ARCHIVE_URL })
      );
    const buildId = randomUUID();

    await downloadBuildAsync({
      logger: createLogger({ name: 'test' }),
      buildId,
      graphqlClient,
      robotAccessToken: null,
      extensions: ['app'],
      signal: new AbortController().signal,
    });

    expect(graphqlClient.query).toHaveBeenCalledWith(
      expect.anything(),
      { buildId },
      { fetch: expect.any(Function) }
    );
    expect(jest.mocked(fetch)).toHaveBeenCalledWith(
      APPLICATION_ARCHIVE_URL,
      expect.objectContaining({ signal: expect.any(Object) })
    );
  });

  it('stops a pending build lookup when aborted', async () => {
    // The lookup request runs through the abort-aware fetch from graphqlAbortContext and
    // hangs until its signal fires, like a stalled API call.
    const realFetch = globalThis.fetch;
    globalThis.fetch = jest.fn(
      (_input: unknown, init?: RequestInit) =>
        new Promise<never>((_resolve, reject) => {
          init!.signal!.addEventListener('abort', () => reject(init!.signal!.reason));
        })
    ) as typeof globalThis.fetch;
    const graphqlClient = {
      query: jest.fn((_query, _variables, context: { fetch: typeof globalThis.fetch }) => ({
        toPromise: () =>
          context.fetch('https://api.expo.dev/graphql', {}).then(
            () => ({ data: undefined }),
            (networkError: Error) => ({ error: new CombinedError({ networkError }) })
          ),
      })),
    } as unknown as Client;
    const controller = new AbortController();
    const failure = new Error('daemon failed');

    try {
      const download = downloadBuildAsync({
        logger: createLogger({ name: 'test' }),
        buildId: randomUUID(),
        graphqlClient,
        robotAccessToken: null,
        extensions: ['app'],
        signal: controller.signal,
      });
      await new Promise(resolve => setImmediate(resolve));
      expect(globalThis.fetch).toHaveBeenCalledTimes(1);

      controller.abort(failure);

      await expect(download).rejects.toBe(failure);
      expect(jest.mocked(fetch)).not.toHaveBeenCalled();
    } finally {
      globalThis.fetch = realFetch;
    }
  });

  it('lets a started extraction finish before it reports an abort', async () => {
    jest
      .mocked(fetch)
      .mockResolvedValue(
        createSuccessfulResponse({ body: APP_TAR_GZ_BUFFER, url: APPLICATION_ARCHIVE_URL })
      );
    const { decompressTarAsync } = jest.requireActual<typeof files>('../../../utils/files');
    const controller = new AbortController();
    const failure = new Error('daemon failed');
    let extractionDirectory: string | undefined;
    let extractionFinished = false;
    const decompressSpy = jest.spyOn(files, 'decompressTarAsync').mockImplementation(async args => {
      extractionDirectory = args.destinationDirectory;
      // The startup fails while the archive is being extracted.
      controller.abort(failure);
      await decompressTarAsync(args);
      extractionFinished = true;
    });

    try {
      await expect(
        downloadBuildAsync({
          logger: createLogger({ name: 'test' }),
          applicationArchiveUrl: APPLICATION_ARCHIVE_URL,
          graphqlClient: createMockGraphqlClient({}),
          robotAccessToken: null,
          extensions: ['app'],
          signal: controller.signal,
        })
      ).rejects.toBe(failure);

      // The download settled only after the extraction wrote its last file.
      expect(extractionFinished).toBe(true);
      expect(
        await fs.promises.readFile(
          path.join(extractionDirectory!, 'TestApp.app', 'TestApp'),
          'utf8'
        )
      ).toBe('i am executable\n');
    } finally {
      decompressSpy.mockRestore();
    }
  });

  it('does not look up the build when already aborted', async () => {
    const graphqlClient = createMockGraphqlClient({
      applicationArchiveUrl: APPLICATION_ARCHIVE_URL,
    });
    const failure = new Error('boot failed');

    await expect(
      downloadBuildAsync({
        logger: createLogger({ name: 'test' }),
        buildId: randomUUID(),
        graphqlClient,
        robotAccessToken: null,
        extensions: ['app'],
        signal: AbortSignal.abort(failure),
      })
    ).rejects.toBe(failure);
    expect(graphqlClient.query).not.toHaveBeenCalled();
    expect(jest.mocked(fetch)).not.toHaveBeenCalled();
  });

  it('rejects missing or ambiguous build sources', async () => {
    const graphqlClient = createMockGraphqlClient({
      applicationArchiveUrl: APPLICATION_ARCHIVE_URL,
    });

    await expect(
      // @ts-expect-error Verify the runtime guard for callers without TypeScript.
      downloadBuildAsync({
        logger: createLogger({ name: 'test' }),
        graphqlClient,
        robotAccessToken: null,
        extensions: ['app'],
      })
    ).rejects.toMatchObject({
      errorCode: 'EAS_DOWNLOAD_BUILD_INVALID_SOURCE',
      message: 'Pass buildId or applicationArchiveUrl.',
    });

    await expect(
      // @ts-expect-error Verify the runtime guard for callers without TypeScript.
      downloadBuildAsync({
        logger: createLogger({ name: 'test' }),
        buildId: randomUUID(),
        applicationArchiveUrl: APPLICATION_ARCHIVE_URL,
        graphqlClient,
        robotAccessToken: null,
        extensions: ['app'],
      })
    ).rejects.toMatchObject({
      errorCode: 'EAS_DOWNLOAD_BUILD_INVALID_SOURCE',
      message: 'Pass only one of buildId or applicationArchiveUrl.',
    });

    expect(graphqlClient.query).not.toHaveBeenCalled();
    expect(jest.mocked(fetch)).not.toHaveBeenCalled();
  });

  it('rejects a non-HTTP application archive URL', async () => {
    await expect(
      downloadBuildAsync({
        logger: createLogger({ name: 'test' }),
        applicationArchiveUrl: 'file:///tmp/app.apk',
        graphqlClient: createMockGraphqlClient({}),
        robotAccessToken: null,
        extensions: ['apk'],
      })
    ).rejects.toMatchObject({
      errorCode: 'EAS_DOWNLOAD_BUILD_INVALID_APPLICATION_ARCHIVE_URL',
      message: 'application_archive_url must be a valid HTTP or HTTPS URL.',
    });
  });

  it('throws UserError when the build has no application archive url', async () => {
    const graphqlClient = createMockGraphqlClient({ applicationArchiveUrl: null });

    await expect(
      downloadBuildAsync({
        logger: createLogger({ name: 'test' }),
        buildId: randomUUID(),
        graphqlClient,
        robotAccessToken: null,
        extensions: ['app'],
      })
    ).rejects.toMatchObject({
      errorCode: 'EAS_DOWNLOAD_BUILD_NO_APPLICATION_ARCHIVE',
      message: 'Build does not have an application archive url',
    });

    expect(jest.mocked(fetch)).not.toHaveBeenCalled();
  });

  it('throws SystemError with the cause code after retrying a failing build lookup', async () => {
    useFakeBackoffTimers();
    const buildId = randomUUID();
    const graphqlClient = createMockGraphqlClient({
      error: createUndiciNetworkError('ECONNRESET'),
    });
    const datadogLog = jest.spyOn(Datadog, 'log');

    const promise = downloadBuildAsync({
      logger: createLogger({ name: 'test' }),
      buildId,
      graphqlClient,
      robotAccessToken: null,
      extensions: ['app'],
    });
    const rejection = expect(promise).rejects.toBeInstanceOf(SystemError);
    await fireBackoffTimersAsync(5);

    await rejection;
    await expect(promise).rejects.toMatchObject({
      message: `Could not fetch build ${buildId}: [Network] fetch failed (ECONNRESET)`,
    });
    expect(graphqlClient.query).toHaveBeenCalledTimes(6);
    expect(datadogLog).toHaveBeenCalledWith('download_build.build_lookup failed on attempt 6', {
      event: 'network_retry',
      operation: 'download_build.build_lookup',
      outcome: 'failed',
      attempts: '6',
      code: 'ECONNRESET',
    });
    expect(jest.mocked(fetch)).not.toHaveBeenCalled();
  });

  it.each([
    ['a network error', createUndiciNetworkError('ECONNRESET'), 'ECONNRESET'],
    [
      'a transient GraphQL error',
      new CombinedError({
        graphQLErrors: [
          {
            message: 'Too many requests',
            extensions: { isTransient: true, errorCode: 'TOO_MANY_REQUESTS' },
          },
        ],
        response: { status: 200 },
      }),
      'TOO_MANY_REQUESTS',
    ],
  ])('downloads after a build lookup that failed once with %s', async (_, transientError, code) => {
    useFakeBackoffTimers();
    const buildId = randomUUID();
    const graphqlClient = createMockGraphqlClient({
      applicationArchiveUrl: APPLICATION_ARCHIVE_URL,
      transientError,
    });
    jest
      .mocked(fetch)
      .mockResolvedValue(
        createSuccessfulResponse({ body: Buffer.from('hello'), url: 'https://cdn.test/app.apk' })
      );

    const datadogLog = jest.spyOn(Datadog, 'log');

    const promise = downloadBuildAsync({
      logger: createLogger({ name: 'test' }),
      buildId,
      graphqlClient,
      robotAccessToken: null,
      extensions: ['apk'],
    });
    await fireBackoffTimersAsync(1);

    const { artifactPath } = await promise;
    expect(path.basename(artifactPath)).toBe('app.apk');
    expect(graphqlClient.query).toHaveBeenCalledTimes(2);
    expect(datadogLog).toHaveBeenCalledWith('download_build.build_lookup recovered on attempt 2', {
      event: 'network_retry',
      operation: 'download_build.build_lookup',
      outcome: 'recovered',
      attempts: '2',
      code,
    });
  });

  it('throws SystemError when GraphQL request returns 5xx', async () => {
    useFakeBackoffTimers();
    const buildId = randomUUID();
    const graphqlClient = createMockGraphqlClient({
      error: new CombinedError({
        graphQLErrors: [{ message: 'Internal Server Error' }],
        response: { status: 500 },
      }),
    });

    const promise = downloadBuildAsync({
      logger: createLogger({ name: 'test' }),
      buildId,
      graphqlClient,
      robotAccessToken: null,
      extensions: ['app'],
    });
    const rejection = expect(promise).rejects.toBeInstanceOf(SystemError);
    await fireBackoffTimersAsync(5);

    await rejection;
    await expect(promise).rejects.toMatchObject({
      message: `Could not fetch build ${buildId}: [GraphQL] Internal Server Error`,
    });
    expect(graphqlClient.query).toHaveBeenCalledTimes(6);
    expect(jest.mocked(fetch)).not.toHaveBeenCalled();
  });

  it('throws UserError when GraphQL returns a client error', async () => {
    const buildId = randomUUID();
    const graphqlClient = createMockGraphqlClient({
      error: new CombinedError({
        graphQLErrors: [{ message: 'Build not found' }],
      }),
    });

    const promise = downloadBuildAsync({
      logger: createLogger({ name: 'test' }),
      buildId,
      graphqlClient,
      robotAccessToken: null,
      extensions: ['app'],
    });

    await expect(promise).rejects.toBeInstanceOf(UserError);
    await expect(promise).rejects.toMatchObject({
      errorCode: 'EAS_DOWNLOAD_BUILD_FETCH_FAILED',
      message: `Could not fetch build ${buildId}: [GraphQL] Build not found`,
    });
    expect(graphqlClient.query).toHaveBeenCalledTimes(1);
    expect(jest.mocked(fetch)).not.toHaveBeenCalled();
  });

  it.each([408, 429, 500, 502, 503, 504])('recovers from archive HTTP %s', async status => {
    useFakeBackoffTimers();
    const { Response: ActualResponse } =
      jest.requireActual<typeof import('node-fetch')>('node-fetch');
    const graphqlClient = createMockGraphqlClient({
      applicationArchiveUrl: APPLICATION_ARCHIVE_URL,
    });
    const errorResponse = new ActualResponse('Try again later', { status });
    jest
      .mocked(fetch)
      .mockResolvedValueOnce(errorResponse)
      .mockResolvedValueOnce(
        createSuccessfulResponse({ body: APP_TAR_GZ_BUFFER, url: APPLICATION_ARCHIVE_URL })
      );
    const datadogLog = jest.spyOn(Datadog, 'log');

    const download = downloadBuildAsync({
      logger: createLogger({ name: 'test' }),
      buildId: randomUUID(),
      graphqlClient,
      robotAccessToken: null,
      extensions: ['app'],
    });
    await fireBackoffTimersAsync(1);

    const { artifactPath } = await download;
    expect(await fs.promises.readFile(path.join(artifactPath, 'TestApp'), 'utf8')).toBe(
      'i am executable\n'
    );
    expect(errorResponse.bodyUsed).toBe(true);
    expect(fetch).toHaveBeenCalledTimes(2);
    expect(graphqlClient.query).toHaveBeenCalledTimes(1);
    expect(datadogLog).toHaveBeenCalledWith(
      'download_build.archive_download recovered on attempt 2',
      expect.objectContaining({ outcome: 'recovered', attempts: '2', code: `HTTP_${status}` })
    );
  });

  it.each([
    [429, '60', 60_000],
    [503, '60', 60_000],
    [429, 'Wed, 01 Jan 2025 00:01:00 GMT', 60_000],
    [429, 'Wednesday, 01-Jan-25 00:00:30 GMT', 30_000],
    [429, 'Wed Jan  1 00:00:30 2025', 30_000],
    [429, '0', 1_000],
    [429, 'invalid', 1_000],
  ])('honors the archive HTTP %s cooldown %s', async (status, retryAfter, delayMs) => {
    useFakeBackoffTimers();
    jest.setSystemTime(new Date('2025-01-01T00:00:00Z'));
    // Jest only fakes the global timer, so route the cooldown through it.
    jest
      .spyOn(timers, 'setTimeout')
      .mockImplementationOnce(
        async (delay, value) => await new Promise(resolve => setTimeout(resolve, delay, value))
      );
    const { Response: ActualResponse } =
      jest.requireActual<typeof import('node-fetch')>('node-fetch');
    jest
      .mocked(fetch)
      .mockResolvedValueOnce(
        new ActualResponse('Try again later', {
          status,
          headers: { 'Retry-After': retryAfter },
        })
      )
      .mockResolvedValueOnce(
        createSuccessfulResponse({ body: Buffer.from('hello'), url: 'https://cdn.test/app.apk' })
      );
    const download = downloadBuildAsync({
      logger: createLogger({ name: 'test' }),
      applicationArchiveUrl: APPLICATION_ARCHIVE_URL,
      graphqlClient: createMockGraphqlClient({}),
      robotAccessToken: null,
      extensions: ['apk'],
    });
    await waitForBackoffTimerAsync();

    await jest.advanceTimersByTimeAsync(delayMs - 1);
    expect(fetch).toHaveBeenCalledTimes(1);
    await jest.advanceTimersByTimeAsync(1);
    const { artifactPath } = await download;
    expect(await fs.promises.readFile(artifactPath, 'utf8')).toBe('hello');
    expect(fetch).toHaveBeenCalledTimes(2);
  });

  it('surfaces HTTP 429 when Retry-After exceeds the wait budget', async () => {
    const { Response: ActualResponse } =
      jest.requireActual<typeof import('node-fetch')>('node-fetch');
    jest
      .mocked(fetch)
      .mockResolvedValueOnce(
        new ActualResponse('Try again later', { status: 429, headers: { 'Retry-After': '61' } })
      );

    await expect(
      downloadBuildAsync({
        logger: createLogger({ name: 'test' }),
        buildId: randomUUID(),
        graphqlClient: createMockGraphqlClient({ applicationArchiveUrl: APPLICATION_ARCHIVE_URL }),
        robotAccessToken: null,
        extensions: ['apk'],
      })
    ).rejects.toMatchObject({ errorCode: 'SERVER_ERROR', cause: { code: 'HTTP_429' } });
    expect(fetch).toHaveBeenCalledTimes(1);
  });

  it('cancels an archive download during the server cooldown', async () => {
    useFakeBackoffTimers();
    const cooldown = jest.spyOn(timers, 'setTimeout');
    const datadogLog = jest.spyOn(Datadog, 'log');
    const { Response: ActualResponse } =
      jest.requireActual<typeof import('node-fetch')>('node-fetch');
    jest
      .mocked(fetch)
      .mockResolvedValueOnce(
        new ActualResponse('Try again later', { status: 429, headers: { 'Retry-After': '60' } })
      );
    const controller = new AbortController();
    const reason = new Error('step timed out');
    const download = downloadBuildAsync({
      logger: createLogger({ name: 'test' }),
      buildId: randomUUID(),
      graphqlClient: createMockGraphqlClient({ applicationArchiveUrl: APPLICATION_ARCHIVE_URL }),
      robotAccessToken: null,
      extensions: ['apk'],
      signal: controller.signal,
    });
    const result = download.catch(error => error);
    try {
      await fireBackoffTimersAsync(1);
      expect(cooldown).toHaveBeenCalledWith(59_000, undefined, { signal: controller.signal });
    } finally {
      controller.abort(reason);
    }
    expect(await result).toBe(reason);
    expect(fetch).toHaveBeenCalledTimes(1);
    expect(datadogLog).not.toHaveBeenCalled();
  });

  it.each([
    { seconds: 60, attempts: 2 },
    { seconds: 30, attempts: 3 },
  ])(
    'shares the cooldown budget across repeated $seconds-second 429s',
    async ({ seconds, attempts }) => {
      useFakeBackoffTimers();
      jest
        .spyOn(timers, 'setTimeout')
        .mockImplementation(
          async (delay, value) => await new Promise(resolve => setTimeout(resolve, delay, value))
        );
      const { Response: ActualResponse } =
        jest.requireActual<typeof import('node-fetch')>('node-fetch');
      jest.mocked(fetch).mockImplementation(
        async () =>
          new ActualResponse('Try again later', {
            status: 429,
            headers: { 'Retry-After': String(seconds) },
          })
      );
      const result = downloadBuildAsync({
        logger: createLogger({ name: 'test' }),
        buildId: randomUUID(),
        graphqlClient: createMockGraphqlClient({ applicationArchiveUrl: APPLICATION_ARCHIVE_URL }),
        robotAccessToken: null,
        extensions: ['apk'],
      }).catch(error => error);
      await waitForBackoffTimerAsync();

      await jest.advanceTimersByTimeAsync(60_000);
      expect(fetch).toHaveBeenCalledTimes(attempts);
      expect(jest.getTimerCount()).toBe(0);
      expect(await result).toMatchObject({
        errorCode: 'SERVER_ERROR',
        cause: { code: 'HTTP_429' },
      });
    }
  );

  it.each([408, 429, 500, 502, 503, 504])('throws SystemError after six HTTP %s', async status => {
    useFakeBackoffTimers();
    const { Response: ActualResponse } =
      jest.requireActual<typeof import('node-fetch')>('node-fetch');
    const responseBody = '<html>Internal proxy error page</html>';
    jest.mocked(fetch).mockImplementation(async () => new ActualResponse(responseBody, { status }));
    const datadogLog = jest.spyOn(Datadog, 'log');
    const buildId = randomUUID();
    const download = downloadBuildAsync({
      logger: createLogger({ name: 'test' }),
      buildId,
      graphqlClient: createMockGraphqlClient({ applicationArchiveUrl: APPLICATION_ARCHIVE_URL }),
      robotAccessToken: null,
      extensions: ['app'],
    });
    const rejection = expect(download).rejects.toBeInstanceOf(SystemError);
    await fireBackoffTimersAsync(5);

    await rejection;
    await expect(download).rejects.toMatchObject({
      errorCode: 'SERVER_ERROR',
      message: `Failed to download the application archive for build ${buildId} (HTTP ${status}).`,
      cause: {
        name: 'ArchiveHttpError',
        code: `HTTP_${status}`,
        status,
        message: expect.stringContaining(responseBody),
      },
    });
    expect(fetch).toHaveBeenCalledTimes(6);
    expect(datadogLog).toHaveBeenCalledWith(
      'download_build.archive_download failed on attempt 6',
      expect.objectContaining({ outcome: 'failed', attempts: '6', code: `HTTP_${status}` })
    );
  });

  it.each([400, 401, 403, 501, 505])('does not retry archive HTTP %s', async status => {
    const { Response: ActualResponse } =
      jest.requireActual<typeof import('node-fetch')>('node-fetch');
    jest.mocked(fetch).mockResolvedValue(new ActualResponse('download failed', { status }));
    const datadogLog = jest.spyOn(Datadog, 'log');

    await expect(
      downloadBuildAsync({
        logger: createLogger({ name: 'test' }),
        buildId: randomUUID(),
        graphqlClient: createMockGraphqlClient({ applicationArchiveUrl: APPLICATION_ARCHIVE_URL }),
        robotAccessToken: null,
        extensions: ['app'],
      })
    ).rejects.toMatchObject({
      name: 'ArchiveHttpError',
      message: expect.stringContaining(`HTTP ${status}`),
    });
    expect(fetch).toHaveBeenCalledTimes(1);
    expect(datadogLog).not.toHaveBeenCalled();
  });

  it('downloads after an archive request that failed once with a socket error', async () => {
    useFakeBackoffTimers();
    const graphqlClient = createMockGraphqlClient({});
    jest
      .mocked(fetch)
      .mockRejectedValueOnce(createSocketFetchError(APPLICATION_ARCHIVE_URL, 'ECONNRESET'))
      .mockResolvedValueOnce(
        createSuccessfulResponse({ body: Buffer.from('hello'), url: 'https://cdn.test/app.apk' })
      );

    const promise = downloadBuildAsync({
      logger: createLogger({ name: 'test' }),
      applicationArchiveUrl: APPLICATION_ARCHIVE_URL,
      graphqlClient,
      robotAccessToken: null,
      extensions: ['apk'],
    });
    await fireBackoffTimersAsync(1);

    const { artifactPath } = await promise;
    expect(path.basename(artifactPath)).toBe('app.apk');
    expect(jest.mocked(fetch)).toHaveBeenCalledTimes(2);
  });

  it('throws SystemError without the signed URL after retrying a failing build archive request', async () => {
    useFakeBackoffTimers();
    const buildId = randomUUID();
    const graphqlClient = createMockGraphqlClient({
      applicationArchiveUrl: APPLICATION_ARCHIVE_URL,
    });
    jest.mocked(fetch).mockRejectedValue(createSocketFetchError(SIGNED_ARCHIVE_URL, 'ETIMEDOUT'));
    const datadogLog = jest.spyOn(Datadog, 'log');

    const settled = downloadBuildAsync({
      logger: createLogger({ name: 'test' }),
      buildId,
      graphqlClient,
      robotAccessToken: null,
      extensions: ['apk'],
    }).catch(error => error);
    await fireBackoffTimersAsync(5);
    const error = await settled;

    expect(error).toBeInstanceOf(SystemError);
    expect(error.message).toBe(
      `Failed to download the application archive for build ${buildId} (ETIMEDOUT).`
    );
    expect(inspect(error)).not.toContain('secret');
    expect(jest.mocked(fetch)).toHaveBeenCalledTimes(6);
    expect(datadogLog).toHaveBeenCalledWith('download_build.archive_download failed on attempt 6', {
      event: 'network_retry',
      operation: 'download_build.archive_download',
      outcome: 'failed',
      attempts: '6',
      code: 'ETIMEDOUT',
    });
  });

  it('throws SystemError without the signed URL when the build archive request redirects too often', async () => {
    const buildId = randomUUID();
    jest
      .mocked(fetch)
      .mockRejectedValue(
        new FetchError(`maximum redirect reached at: ${SIGNED_ARCHIVE_URL}`, 'max-redirect')
      );

    const error = await downloadBuildAsync({
      logger: createLogger({ name: 'test' }),
      buildId,
      graphqlClient: createMockGraphqlClient({ applicationArchiveUrl: APPLICATION_ARCHIVE_URL }),
      robotAccessToken: null,
      extensions: ['apk'],
    }).catch(error => error);

    expect(error).toBeInstanceOf(SystemError);
    expect(error.message).toBe(
      `Failed to download the application archive for build ${buildId} (max-redirect).`
    );
    expect(inspect(error)).not.toContain('secret');
  });

  function createBrokenBody(code: string): Readable {
    return Readable.from(
      (async function* () {
        yield Buffer.from('he');
        throw Object.assign(new Error(`body failed with ${code}`), { code });
      })()
    );
  }

  it.each(['ERR_STREAM_PREMATURE_CLOSE', 'ECONNRESET'])(
    'downloads again when the archive body breaks off with %s after the headers arrived',
    async code => {
      useFakeBackoffTimers();
      const graphqlClient = createMockGraphqlClient({});
      const brokenBody = createBrokenBody(code);
      jest
        .mocked(fetch)
        .mockResolvedValueOnce(
          createSuccessfulResponse({ body: brokenBody, url: 'https://cdn.test/app.apk' })
        )
        .mockResolvedValueOnce(
          createSuccessfulResponse({ body: Buffer.from('hello'), url: 'https://cdn.test/app.apk' })
        );
      const datadogLog = jest.spyOn(Datadog, 'log');

      const promise = downloadBuildAsync({
        logger: createLogger({ name: 'test' }),
        applicationArchiveUrl: APPLICATION_ARCHIVE_URL,
        graphqlClient,
        robotAccessToken: null,
        extensions: ['apk'],
      });
      await fireBackoffTimersAsync(1);

      const { artifactPath } = await promise;
      expect(await fs.promises.readFile(artifactPath, 'utf-8')).toBe('hello');
      expect(jest.mocked(fetch)).toHaveBeenCalledTimes(2);
      expect(datadogLog).toHaveBeenCalledWith(
        'download_build.archive_download recovered on attempt 2',
        expect.objectContaining({ outcome: 'recovered', code })
      );
    }
  );

  it('throws SystemError when the build archive body keeps breaking off', async () => {
    useFakeBackoffTimers();
    const graphqlClient = createMockGraphqlClient({
      applicationArchiveUrl: APPLICATION_ARCHIVE_URL,
    });
    jest.mocked(fetch).mockImplementation(async () =>
      createSuccessfulResponse({
        body: createBrokenBody('ECONNRESET'),
        url: 'https://cdn.test/app.apk',
      })
    );
    const datadogLog = jest.spyOn(Datadog, 'log');

    const promise = downloadBuildAsync({
      logger: createLogger({ name: 'test' }),
      buildId: randomUUID(),
      graphqlClient,
      robotAccessToken: null,
      extensions: ['apk'],
    });
    const rejection = expect(promise).rejects.toBeInstanceOf(SystemError);
    await fireBackoffTimersAsync(5);

    await rejection;
    await expect(promise).rejects.toMatchObject({
      message: 'Could not download the application archive: body failed with ECONNRESET',
    });
    expect(jest.mocked(fetch)).toHaveBeenCalledTimes(6);
    expect(datadogLog).toHaveBeenCalledWith(
      'download_build.archive_download failed on attempt 6',
      expect.objectContaining({ outcome: 'failed', code: 'ECONNRESET' })
    );
  });

  it.each(['socket error', 'HTTP 500'])(
    'does not start another archive attempt after an abort during the %s backoff',
    async failure => {
      useFakeBackoffTimers();
      const graphqlClient = createMockGraphqlClient({});
      const { Response: ActualResponse } =
        jest.requireActual<typeof import('node-fetch')>('node-fetch');
      if (failure === 'HTTP 500') {
        jest
          .mocked(fetch)
          .mockResolvedValueOnce(new ActualResponse('server failure', { status: 500 }));
      } else {
        jest
          .mocked(fetch)
          .mockRejectedValueOnce(createSocketFetchError(APPLICATION_ARCHIVE_URL, 'ECONNRESET'));
      }
      const datadogLog = jest.spyOn(Datadog, 'log');
      const controller = new AbortController();
      const reason = new Error('step timed out');

      const promise = downloadBuildAsync({
        logger: createLogger({ name: 'test' }),
        applicationArchiveUrl: APPLICATION_ARCHIVE_URL,
        graphqlClient,
        robotAccessToken: null,
        extensions: ['apk'],
        signal: controller.signal,
      });
      const rejection = expect(promise).rejects.toBe(reason);
      await waitForBackoffTimerAsync();
      controller.abort(reason);
      await jest.advanceTimersToNextTimerAsync();

      await rejection;
      expect(jest.mocked(fetch)).toHaveBeenCalledTimes(1);
      expect(datadogLog).not.toHaveBeenCalled();
    }
  );

  it.each([
    {
      fetchError: createSocketFetchError(SIGNED_ARCHIVE_URL, 'ENOTFOUND'),
      reason: 'ENOTFOUND',
      attempts: 6,
    },
    {
      fetchError: new FetchError(
        `maximum redirect reached at: ${SIGNED_ARCHIVE_URL}`,
        'max-redirect'
      ),
      reason: 'max-redirect',
      attempts: 1,
    },
  ])(
    'names only the host of a failing user-supplied archive URL on $reason',
    async ({ fetchError, reason, attempts }) => {
      useFakeBackoffTimers();
      jest.mocked(fetch).mockRejectedValue(fetchError);

      const settled = downloadBuildAsync({
        logger: createLogger({ name: 'test' }),
        applicationArchiveUrl: SIGNED_ARCHIVE_URL,
        graphqlClient: createMockGraphqlClient({}),
        robotAccessToken: null,
        extensions: ['apk'],
      }).catch(error => error);
      await fireBackoffTimersAsync(attempts - 1);
      const error = await settled;

      expect(error).not.toBeInstanceOf(ExpoError);
      expect(error.message).toBe(
        `Failed to download the archive at storage.example.test (${reason}).`
      );
      expect(inspect(error)).not.toContain('app.tar.gz');
      expect(jest.mocked(fetch)).toHaveBeenCalledTimes(attempts);
    }
  );

  it('skips AppleDouble and __MACOSX entries when extracting a .app archive', async () => {
    const archiveBuffer = await createTarGzBufferAsync({
      '._MyApp.app': 'appledouble-app',
      'MyApp.app/Info.plist': Buffer.from(FLAT_APP_INFO_PLIST_BASE64, 'base64'),
      'MyApp.app/._Info.plist': 'appledouble-plist',
      'MyApp.app/MyApp': 'i am executable\n',
      'MyApp.app/PlugIns/._CommasNotificationServiceExtension.appex': 'appledouble-appex',
      'MyApp.app/PlugIns/CommasNotificationServiceExtension.appex/Info.plist': 'ext-plist',
      '__MACOSX/MyApp.app/._Info.plist': 'macosx-plist',
    });

    jest.mocked(fetch).mockResolvedValue(
      createSuccessfulResponse({
        body: archiveBuffer,
        url: APPLICATION_ARCHIVE_URL,
      })
    );

    const { artifactPath } = await downloadBuildAsync({
      logger: createLogger({ name: 'test' }),
      applicationArchiveUrl: APPLICATION_ARCHIVE_URL,
      graphqlClient: createMockGraphqlClient({}),
      robotAccessToken: null,
      extensions: ['app'],
    });

    expect(path.basename(artifactPath)).toBe('MyApp.app');
    expect((await fs.promises.stat(artifactPath)).isDirectory()).toBe(true);
    expect(await fs.promises.readFile(path.join(artifactPath, 'MyApp'), 'utf8')).toBe(
      'i am executable\n'
    );
    expect(
      await fs.promises.readFile(
        path.join(
          artifactPath,
          'PlugIns',
          'CommasNotificationServiceExtension.appex',
          'Info.plist'
        ),
        'utf8'
      )
    ).toBe('ext-plist');
    expect(fs.existsSync(path.join(path.dirname(artifactPath), '._MyApp.app'))).toBe(false);
    expect(fs.existsSync(path.join(path.dirname(artifactPath), '__MACOSX'))).toBe(false);
    expect(fs.existsSync(path.join(artifactPath, '._Info.plist'))).toBe(false);
    expect(
      fs.existsSync(
        path.join(artifactPath, 'PlugIns', '._CommasNotificationServiceExtension.appex')
      )
    ).toBe(false);
  });

  it('ignores nested .app bundles inside another .app directory', async () => {
    const archiveBuffer = await createTarGzBufferAsync({
      'MyApp.app/Info.plist': Buffer.from(FLAT_APP_INFO_PLIST_BASE64, 'base64'),
      'MyApp.app/MyApp': 'main-app',
      'MyApp.app/Watch/WatchApp.app/WatchApp': 'watch-app',
      'MyApp.app/PlugIns/Ext.appex/Helper.app/Helper': 'helper-app',
    });

    jest.mocked(fetch).mockResolvedValue(
      createSuccessfulResponse({
        body: archiveBuffer,
        url: APPLICATION_ARCHIVE_URL,
      })
    );

    const { artifactPath } = await downloadBuildAsync({
      logger: createLogger({ name: 'test' }),
      applicationArchiveUrl: APPLICATION_ARCHIVE_URL,
      graphqlClient: createMockGraphqlClient({}),
      robotAccessToken: null,
      extensions: ['app'],
    });

    expect(path.basename(artifactPath)).toBe('MyApp.app');
    expect(await fs.promises.readFile(path.join(artifactPath, 'MyApp'), 'utf8')).toBe('main-app');
  });

  it('selects the root bundle for a flat .app archive even when it contains a nested Watch .app', async () => {
    jest.mocked(fetch).mockResolvedValue(
      createSuccessfulResponse({
        body: await createFlatAppTarGzBufferAsync({
          'Watch/WatchApp.app/WatchApp': 'watch-app',
          'PlugIns/._Ext.appex': 'appledouble-ext',
        }),
        url: APPLICATION_ARCHIVE_URL,
      })
    );

    const { artifactPath } = await downloadBuildAsync({
      logger: createLogger({ name: 'test' }),
      applicationArchiveUrl: APPLICATION_ARCHIVE_URL,
      graphqlClient: createMockGraphqlClient({}),
      robotAccessToken: null,
      extensions: ['app'],
    });

    expect(path.extname(artifactPath)).toBe('.app');
    expect(path.basename(artifactPath)).not.toBe('WatchApp.app');
    expect(await fs.promises.readFile(path.join(artifactPath, 'TestApp'), 'utf8')).toBe(
      'i am executable\n'
    );
    expect(fs.existsSync(path.join(artifactPath, 'PlugIns', '._Ext.appex'))).toBe(false);
  });

  it('ignores symlinks ending in .app that point to a nested .app bundle', async () => {
    const archiveBuffer = await createTarGzBufferAsync(
      {
        'ZMain.app/Info.plist': Buffer.from(FLAT_APP_INFO_PLIST_BASE64, 'base64'),
        'ZMain.app/ZMain': 'main-app',
        'ZMain.app/Watch/Nested.app/Nested': 'watch-app',
      },
      {
        'AAlias.app': 'ZMain.app/Watch/Nested.app',
      }
    );

    jest.mocked(fetch).mockResolvedValue(
      createSuccessfulResponse({
        body: archiveBuffer,
        url: APPLICATION_ARCHIVE_URL,
      })
    );

    const { artifactPath } = await downloadBuildAsync({
      logger: createLogger({ name: 'test' }),
      applicationArchiveUrl: APPLICATION_ARCHIVE_URL,
      graphqlClient: createMockGraphqlClient({}),
      robotAccessToken: null,
      extensions: ['app'],
    });

    expect(path.basename(artifactPath)).toBe('ZMain.app');
    expect(await fs.promises.readFile(path.join(artifactPath, 'ZMain'), 'utf8')).toBe('main-app');
  });

  it('preserves literal backslashes in POSIX .app bundle names', async () => {
    const infoPlistBuffer = Buffer.from(FLAT_APP_INFO_PLIST_BASE64, 'base64');
    const archiveBuffer = await createTarGzBufferAsync({
      'Release\\._Build.app/Info.plist': infoPlistBuffer,
      'Release\\._Build.app/ReleaseBuild': 'binary',
    });

    jest.mocked(fetch).mockResolvedValue(
      createSuccessfulResponse({
        body: archiveBuffer,
        url: APPLICATION_ARCHIVE_URL,
      })
    );

    const { artifactPath } = await downloadBuildAsync({
      logger: createLogger({ name: 'test' }),
      applicationArchiveUrl: APPLICATION_ARCHIVE_URL,
      graphqlClient: createMockGraphqlClient({}),
      robotAccessToken: null,
      extensions: ['app'],
    });

    expect(path.basename(artifactPath)).toBe('Release\\._Build.app');
    expect(await fs.promises.readFile(path.join(artifactPath, 'Info.plist'))).toEqual(
      infoPlistBuffer
    );
  });

  it('ignores plain files ending in .app and selects the .app directory', async () => {
    const archiveBuffer = await createTarGzBufferAsync({
      'Alpha.app': 'not-a-directory',
      'Beta.app/Beta': 'real-app',
    });

    jest.mocked(fetch).mockResolvedValue(
      createSuccessfulResponse({
        body: archiveBuffer,
        url: APPLICATION_ARCHIVE_URL,
      })
    );

    const { artifactPath } = await downloadBuildAsync({
      logger: createLogger({ name: 'test' }),
      applicationArchiveUrl: APPLICATION_ARCHIVE_URL,
      graphqlClient: createMockGraphqlClient({}),
      robotAccessToken: null,
      extensions: ['app'],
    });

    expect(path.basename(artifactPath)).toBe('Beta.app');
    expect((await fs.promises.stat(artifactPath)).isDirectory()).toBe(true);
  });

  it('throws when an archive only contains a plain file ending in .app', async () => {
    const archiveBuffer = await createTarGzBufferAsync({
      'NotABundle.app': 'not-a-directory',
      '._Ghost.app': 'appledouble',
    });

    jest.mocked(fetch).mockResolvedValue(
      createSuccessfulResponse({
        body: archiveBuffer,
        url: APPLICATION_ARCHIVE_URL,
      })
    );

    await expect(
      downloadBuildAsync({
        logger: createLogger({ name: 'test' }),
        applicationArchiveUrl: APPLICATION_ARCHIVE_URL,
        graphqlClient: createMockGraphqlClient({}),
        robotAccessToken: null,
        extensions: ['app'],
      })
    ).rejects.toMatchObject({
      errorCode: 'EAS_DOWNLOAD_BUILD_NO_MATCHING_FILES',
      message: 'No .app entries found in the archive.',
    });
  });

  it('sorts matched artifacts deterministically by shallowest depth first, then lexicographically', async () => {
    const shallowWinsArchive = await createTarGzBufferAsync({
      'a/Deep.app/Deep': 'deep',
      'Zeta.app/Zeta': 'shallow',
    });

    jest.mocked(fetch).mockResolvedValueOnce(
      createSuccessfulResponse({
        body: shallowWinsArchive,
        url: APPLICATION_ARCHIVE_URL,
      })
    );

    const { artifactPath: shallowPath } = await downloadBuildAsync({
      logger: createLogger({ name: 'test' }),
      applicationArchiveUrl: APPLICATION_ARCHIVE_URL,
      graphqlClient: createMockGraphqlClient({}),
      robotAccessToken: null,
      extensions: ['app'],
    });
    expect(path.basename(shallowPath)).toBe('Zeta.app');

    const lexicographicArchive = await createTarGzBufferAsync({
      'Beta.app/Beta': 'beta',
      'Alpha.app/Alpha': 'alpha',
    });

    jest.mocked(fetch).mockResolvedValueOnce(
      createSuccessfulResponse({
        body: lexicographicArchive,
        url: APPLICATION_ARCHIVE_URL,
      })
    );

    const { artifactPath: lexPath } = await downloadBuildAsync({
      logger: createLogger({ name: 'test' }),
      applicationArchiveUrl: APPLICATION_ARCHIVE_URL,
      graphqlClient: createMockGraphqlClient({}),
      robotAccessToken: null,
      extensions: ['app'],
    });
    expect(path.basename(lexPath)).toBe('Alpha.app');
  });

  it.each(['apk', 'ipa', 'aab'])(
    'extracts .%s artifacts from a .tar.gz while skipping AppleDouble entries',
    async ext => {
      const archiveBuffer = await createTarGzBufferAsync({
        [`._app.${ext}`]: 'appledouble',
        [`__MACOSX/app.${ext}`]: 'macosx-meta',
        [`app.${ext}`]: `valid-${ext}`,
      });

      jest.mocked(fetch).mockResolvedValue(
        createSuccessfulResponse({
          body: archiveBuffer,
          url: APPLICATION_ARCHIVE_URL,
        })
      );

      const { artifactPath } = await downloadBuildAsync({
        logger: createLogger({ name: 'test' }),
        applicationArchiveUrl: APPLICATION_ARCHIVE_URL,
        graphqlClient: createMockGraphqlClient({}),
        robotAccessToken: null,
        extensions: [ext],
      });

      expect(path.basename(artifactPath)).toBe(`app.${ext}`);
      expect(await fs.promises.readFile(artifactPath, 'utf8')).toBe(`valid-${ext}`);
      expect(fs.existsSync(path.join(path.dirname(artifactPath), `._app.${ext}`))).toBe(false);
      expect(fs.existsSync(path.join(path.dirname(artifactPath), '__MACOSX'))).toBe(false);
    }
  );

  it('should throw an error if no matching files are found', async () => {
    const graphqlClient = createMockGraphqlClient({
      applicationArchiveUrl: APPLICATION_ARCHIVE_URL,
    });

    jest.mocked(fetch).mockResolvedValue(
      createSuccessfulResponse({
        body: APP_TAR_GZ_BUFFER,
        url: APPLICATION_ARCHIVE_URL,
      })
    );

    await expect(
      downloadBuildAsync({
        logger: createLogger({ name: 'test' }),
        buildId: randomUUID(),
        graphqlClient,
        robotAccessToken: null,
        extensions: ['apk'],
      })
    ).rejects.toThrow('No .apk entries found in the archive.');
    expect(fetch).toHaveBeenCalledTimes(1);
  });
});

describe('createDownloadBuildFunction', () => {
  it('aborts a pending archive request when the step times out', async () => {
    let requestAborted = false;
    jest.mocked(fetch).mockImplementation(
      async (_url, options) =>
        await new Promise<Response>((_resolve, reject) => {
          options?.signal?.addEventListener('abort', () => {
            requestAborted = true;
            reject(new Error('Archive request aborted'));
          });
        })
    );
    const graphqlClient = createMockGraphqlClient({});
    const step = createDownloadBuildFunction({
      graphqlClient,
    } as any).createBuildStepFromFunctionCall(
      createGlobalContextMock({ staticContextContent: { job: {} } }),
      {
        callInputs: { application_archive_url: APPLICATION_ARCHIVE_URL, extensions: ['ipa'] },
        timeoutMs: 100,
      }
    );

    await expect(step.executeAsync()).rejects.toThrow('timed out');
    expect(fetch).toHaveBeenCalledTimes(1);
    expect(requestAborted).toBe(true);
    expect(graphqlClient.query).not.toHaveBeenCalled();
  });

  describe('with a device run session token in the job env', () => {
    const { Response: ActualResponse } = jest.requireActual(
      'node-fetch'
    ) as typeof import('node-fetch');
    const workerApiUrl = 'https://api.expo.test/v2/device-run-session-worker/application';

    function createSessionCtx(graphqlClient: Client): any {
      return {
        graphqlClient,
        env: { EAS_DEVICE_RUN_SESSION_TOKEN: 'session-token' },
        expoApiV2BaseUrl: 'https://api.expo.test/v2/',
      };
    }

    function createApplicationResponse(buildId: string): Response {
      return new ActualResponse(
        JSON.stringify({
          data: {
            build: {
              id: buildId,
              gitCommitHash: null,
              applicationArchiveUrl: APPLICATION_ARCHIVE_URL,
            },
          },
        }),
        { status: 200 }
      );
    }

    function createStep(ctx: any, callInputs: Record<string, unknown>) {
      return createDownloadBuildFunction(ctx).createBuildStepFromFunctionCall(
        createGlobalContextMock({
          logger: createMockLogger(),
          staticContextContent: { job: { secrets: { robotAccessToken: 'session-token' } } },
        }),
        { callInputs }
      );
    }

    it('looks up build_id through the worker API and downloads without an Authorization header', async () => {
      const buildId = randomUUID();
      const graphqlClient = createMockGraphqlClient({});
      jest.mocked(fetch).mockImplementation(async url => {
        if (url === workerApiUrl) {
          return createApplicationResponse(buildId);
        }
        return {
          ok: false,
          text: () => Promise.resolve('Bad Request'),
          status: 400,
        } as unknown as Response;
      });

      await expect(
        createStep(createSessionCtx(graphqlClient), {
          build_id: buildId,
          extensions: ['app'],
        }).executeAsync()
      ).rejects.toThrow('Bad Request');

      expect(jest.mocked(fetch)).toHaveBeenCalledWith(
        workerApiUrl,
        expect.objectContaining({
          method: 'GET',
          headers: { 'expo-device-run-session-token': 'session-token' },
        })
      );
      expect(jest.mocked(fetch)).toHaveBeenCalledWith(
        APPLICATION_ARCHIVE_URL,
        expect.objectContaining({ headers: undefined })
      );
      expect(graphqlClient.query).not.toHaveBeenCalled();
    });

    it('retries the worker API lookup after a 5xx response', async () => {
      useFakeBackoffTimers();
      const buildId = randomUUID();
      const graphqlClient = createMockGraphqlClient({});
      jest
        .mocked(fetch)
        .mockResolvedValueOnce(new ActualResponse('Service Unavailable', { status: 503 }))
        .mockResolvedValueOnce(createApplicationResponse(buildId))
        .mockResolvedValueOnce(
          createSuccessfulResponse({ body: Buffer.from('hello'), url: 'https://cdn.test/app.apk' })
        );

      const execution = createStep(createSessionCtx(graphqlClient), {
        build_id: buildId,
        extensions: ['apk'],
      }).executeAsync();
      await fireBackoffTimersAsync(1);

      await execution;
      expect(jest.mocked(fetch)).toHaveBeenCalledTimes(3);
      expect(jest.mocked(fetch).mock.calls.map(([url]) => url)).toEqual([
        workerApiUrl,
        workerApiUrl,
        APPLICATION_ARCHIVE_URL,
      ]);
    });

    it('does not call the worker API for an application_archive_url input', async () => {
      const graphqlClient = createMockGraphqlClient({});
      jest.mocked(fetch).mockResolvedValue({
        ok: false,
        text: () => Promise.resolve('Bad Request'),
        status: 400,
      } as unknown as Response);

      await expect(
        createStep(createSessionCtx(graphqlClient), {
          application_archive_url: APPLICATION_ARCHIVE_URL,
          extensions: ['app'],
        }).executeAsync()
      ).rejects.toThrow('Bad Request');

      expect(jest.mocked(fetch)).toHaveBeenCalledTimes(1);
      expect(jest.mocked(fetch)).toHaveBeenCalledWith(
        APPLICATION_ARCHIVE_URL,
        expect.objectContaining({ headers: undefined })
      );
      expect(graphqlClient.query).not.toHaveBeenCalled();
    });
  });

  it('should download a build', async () => {
    const buildId = randomUUID();
    const graphqlClient = createMockGraphqlClient({
      applicationArchiveUrl: APPLICATION_ARCHIVE_URL,
    });
    const downloadBuild = createDownloadBuildFunction({ graphqlClient } as any);
    const logger = createMockLogger();

    const buildStep = downloadBuild.createBuildStepFromFunctionCall(
      createGlobalContextMock({
        logger,
        staticContextContent: {
          expoApiServerURL: 'http://api.expo.test',
          job: {},
        },
      }),
      {
        callInputs: {
          build_id: buildId,
          extensions: ['app'],
        },
      }
    );

    jest.mocked(fetch).mockResolvedValue({
      ok: false,
      text: () => Promise.resolve('Bad Request'),
      status: 400,
    } as unknown as Response);

    await expect(buildStep.executeAsync()).rejects.toThrow('Bad Request');
    expect(jest.mocked(fetch)).toHaveBeenCalledWith(
      APPLICATION_ARCHIVE_URL,
      expect.objectContaining({ headers: undefined })
    );
  });
});
