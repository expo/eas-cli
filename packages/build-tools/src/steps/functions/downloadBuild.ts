import { SystemError, UserError, formatBytes } from '@expo/eas-build-job';
import { bunyan } from '@expo/logger';
import { asyncResult } from '@expo/results';
import {
  BuildFunction,
  BuildStepInput,
  BuildStepInputValueTypeName,
  BuildStepOutput,
} from '@expo/steps';
import { Client, CombinedError } from '@urql/core';
import contentDisposition from 'content-disposition';
import { glob } from 'fast-glob';
import { graphql } from 'gql.tada';
import fetch, { FetchError } from 'node-fetch';
import assert from 'node:assert';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import stream from 'stream';
import { setTimeout as delayAsync } from 'node:timers/promises';
import { promisify } from 'util';
import { z } from 'zod';
import bplistParser from 'bplist-parser';
import plist from 'plist';

import { CustomBuildContext } from '../../customBuildContext';
import {
  decompressTarAsync,
  isFileTarGzAsync,
  isMacOsArchiveMetadataEntry,
} from '../../utils/files';
import { graphqlAbortContext } from '../../utils/graphqlAbort';
import {
  describeError,
  isTransferFailure,
  isTransientGraphqlError,
} from '../../utils/networkErrors';
import { retryOnNetworkFailureAsync } from '../../utils/retryOnNetworkFailure';
import { pluralize } from '../../utils/strings';
import {
  type DeviceRunSessionWorkerApi,
  getDeviceRunSessionWorkerApi,
} from '../utils/deviceRunSessionWorkerApi';
import { WorkerApiError } from '../utils/workerApi';

const streamPipeline = promisify(stream.pipeline);

// Match signed URL uploads: retry request timeouts, rate limits, and transient server errors.
const RETRYABLE_ARCHIVE_HTTP_STATUSES = [408, 429, 500, 502, 503, 504];
const ARCHIVE_COOLDOWN_BUDGET_MS = 60_000;

class ArchiveHttpError extends Error {
  readonly code: string;

  constructor(
    message: string,
    readonly status: number
  ) {
    super(message);
    this.name = 'ArchiveHttpError';
    this.code = `HTTP_${status}`;
  }
}

function isRetryableArchiveDownloadError(error: unknown): boolean {
  return error instanceof ArchiveHttpError
    ? RETRYABLE_ARCHIVE_HTTP_STATUSES.includes(error.status)
    : isTransferFailure(error);
}

function parseRetryAfterMs(header: string | null): number {
  const value = header?.trim();
  if (!value) {
    return 0;
  }
  if (/^\d+$/.test(value)) {
    return Number(value) * 1_000;
  }
  // The legacy asctime HTTP-date omits the zone but denotes UTC (RFC 9110).
  const asctime = /^[A-Za-z]{3} [A-Za-z]{3} (?: \d|\d{2}) \d{2}:\d{2}:\d{2} \d{4}$/;
  const retryAt = Date.parse(asctime.test(value) ? `${value} GMT` : value);
  return Number.isNaN(retryAt) ? 0 : Math.max(0, retryAt - Date.now());
}

type DownloadBuildSource =
  | { buildId: string; applicationArchiveUrl?: never }
  | { buildId?: never; applicationArchiveUrl: string };

const BUILD_BY_ID_QUERY = graphql(`
  query DownloadBuildByIdQuery($buildId: ID!) {
    builds {
      byId(buildId: $buildId) {
        id
        platform
        artifacts {
          applicationArchiveUrl
        }
      }
    }
  }
`);

export function createDownloadBuildFunction(ctx: CustomBuildContext): BuildFunction {
  return new BuildFunction({
    namespace: 'eas',
    id: 'download_build',
    name: 'Download build',
    __metricsId: 'eas/download_build',
    inputProviders: [
      BuildStepInput.createProvider({
        id: 'build_id',
        required: false,
        allowedValueTypeName: BuildStepInputValueTypeName.STRING,
      }),
      BuildStepInput.createProvider({
        id: 'application_archive_url',
        required: false,
        allowedValueTypeName: BuildStepInputValueTypeName.STRING,
      }),
      BuildStepInput.createProvider({
        id: 'extensions',
        required: false,
        allowedValueTypeName: BuildStepInputValueTypeName.JSON,
        defaultValue: ['apk', 'aab', 'ipa', 'app'],
      }),
    ],
    outputProviders: [
      BuildStepOutput.createProvider({
        id: 'artifact_path',
        required: true,
      }),
    ],
    fn: async (stepsCtx, { inputs, outputs, signal }) => {
      const { logger } = stepsCtx;

      const extensions = z.array(z.string()).parse(inputs.extensions.value);
      logger.info(`Expected extensions: [${extensions.join(', ')}]`);
      const buildId = inputs.build_id.value
        ? z.string().uuid().parse(inputs.build_id.value)
        : undefined;
      const applicationArchiveUrl = inputs.application_archive_url.value
        ? parseHttpApplicationArchiveUrl(inputs.application_archive_url.value)
        : undefined;

      let source: DownloadBuildSource;
      if (buildId) {
        if (applicationArchiveUrl) {
          throw new UserError(
            'EAS_DOWNLOAD_BUILD_INVALID_SOURCE',
            'Pass only one of build_id or application_archive_url.'
          );
        }
        source = { buildId };
      } else {
        if (!applicationArchiveUrl) {
          throw new UserError(
            'EAS_DOWNLOAD_BUILD_INVALID_SOURCE',
            'Pass build_id or application_archive_url.'
          );
        }
        source = { applicationArchiveUrl };
      }

      logger.info(
        buildId ? `Downloading build ${buildId}...` : `Downloading application archive...`
      );

      const { artifactPath } = await downloadBuildAsync({
        logger,
        ...source,
        graphqlClient: ctx.graphqlClient,
        deviceRunSessionWorkerApi: buildId ? getDeviceRunSessionWorkerApi(ctx) : null,
        robotAccessToken: stepsCtx.global.staticContext.job.secrets?.robotAccessToken ?? null,
        extensions,
        signal,
      });

      outputs.artifact_path.set(artifactPath);
    },
  });
}

async function fetchApplicationArchiveUrlAsync({
  buildId,
  graphqlClient,
  deviceRunSessionWorkerApi,
  signal,
}: {
  buildId: string;
  graphqlClient: Client;
  deviceRunSessionWorkerApi?: DeviceRunSessionWorkerApi | null;
  signal?: AbortSignal;
}): Promise<string> {
  signal?.throwIfAborted();
  if (deviceRunSessionWorkerApi) {
    return await fetchDeviceRunSessionApplicationArchiveUrlAsync({
      buildId,
      deviceRunSessionWorkerApi,
      signal,
    });
  }
  let data;
  try {
    data = await retryOnNetworkFailureAsync(
      async () => {
        const queryResult = await graphqlClient
          .query(BUILD_BY_ID_QUERY, { buildId }, graphqlAbortContext(signal))
          .toPromise();
        if (queryResult.error) {
          throw queryResult.error;
        }
        return queryResult.data;
      },
      {
        operation: 'download_build.build_lookup',
        signal,
        isRetryable: error => error instanceof CombinedError && isTransientGraphqlError(error),
      }
    );
  } catch (error) {
    signal?.throwIfAborted();
    const message = `Could not fetch build ${buildId}: ${describeError(error)}`;
    throw error instanceof CombinedError && !isTransientGraphqlError(error)
      ? new UserError('EAS_DOWNLOAD_BUILD_FETCH_FAILED', message, { cause: error })
      : new SystemError(message, { cause: error });
  }
  signal?.throwIfAborted();

  const applicationArchiveUrl = data?.builds.byId?.artifacts?.applicationArchiveUrl;
  if (!applicationArchiveUrl) {
    throw new UserError(
      'EAS_DOWNLOAD_BUILD_NO_APPLICATION_ARCHIVE',
      'Build does not have an application archive url'
    );
  }

  return applicationArchiveUrl;
}

/**
 * A device run session token can read only the build of its own session, so the build comes from
 * `GET /v2/device-run-session-worker/application` instead of the builds GraphQL query.
 *
 * Only device run session jobs, whose steps www generates from the session, reach this path, so
 * every failure here is a system error: neither the request nor `build_id` comes from the user.
 */
async function fetchDeviceRunSessionApplicationArchiveUrlAsync({
  buildId,
  deviceRunSessionWorkerApi,
  signal,
}: {
  buildId: string;
  deviceRunSessionWorkerApi: DeviceRunSessionWorkerApi;
  signal?: AbortSignal;
}): Promise<string> {
  let application;
  try {
    application = await retryOnNetworkFailureAsync(
      () => deviceRunSessionWorkerApi.getApplicationAsync({ signal }),
      {
        operation: 'download_build.session_build_lookup',
        signal,
        isRetryable: error => error instanceof WorkerApiError && error.isTransient,
      }
    );
  } catch (err) {
    signal?.throwIfAborted();
    throw new SystemError(
      `Could not fetch build ${buildId} for this device run session: ${describeError(err)}`,
      { cause: err }
    );
  }
  signal?.throwIfAborted();

  if (application.build?.id !== buildId) {
    throw new SystemError(
      `Could not fetch build ${buildId}: this device run session runs ${
        application.build ? `build ${application.build.id}` : 'no build'
      }, and its session token can read only that build. www generates this step from the ` +
        'session, so the two should always match. Start a new session, and contact support if ' +
        'it happens again.'
    );
  }
  if (!application.build.applicationArchiveUrl) {
    throw new UserError(
      'EAS_DOWNLOAD_BUILD_NO_APPLICATION_ARCHIVE',
      'Build does not have an application archive url'
    );
  }
  return application.build.applicationArchiveUrl;
}

export async function downloadBuildAsync(
  params: DownloadBuildSource & {
    logger: bunyan;
    graphqlClient: Client;
    /**
     * Set in a device run session job that has a session token. The build lookup then uses the
     * device run session worker API instead of GraphQL.
     */
    deviceRunSessionWorkerApi?: DeviceRunSessionWorkerApi | null;
    robotAccessToken: string | null;
    extensions: string[];
    /** Stops the build lookup, the request and the file write when aborted, and skips the rest. */
    signal?: AbortSignal;
  }
): Promise<{ artifactPath: string }> {
  const { logger, graphqlClient, deviceRunSessionWorkerApi, robotAccessToken, extensions, signal } =
    params;

  let downloadUrl: string;
  let headers: { Authorization: string } | undefined;
  if (params.applicationArchiveUrl) {
    if (params.buildId) {
      throw new UserError(
        'EAS_DOWNLOAD_BUILD_INVALID_SOURCE',
        'Pass only one of buildId or applicationArchiveUrl.'
      );
    }
    downloadUrl = parseHttpApplicationArchiveUrl(params.applicationArchiveUrl);
    headers = undefined;
  } else if (params.buildId) {
    const buildId = z.string().uuid().parse(params.buildId);
    downloadUrl = await fetchApplicationArchiveUrlAsync({
      buildId,
      graphqlClient,
      deviceRunSessionWorkerApi,
      signal,
    });
    // The archive URL from the device run session worker API points to an artifact route that
    // needs no auth. After www stops minting EXPO_TOKEN for session jobs, robotAccessToken is the
    // session token, and www rejects it as a bearer credential on every route.
    headers =
      robotAccessToken && !deviceRunSessionWorkerApi
        ? { Authorization: `Bearer ${robotAccessToken}` }
        : undefined;
  } else {
    throw new UserError(
      'EAS_DOWNLOAD_BUILD_INVALID_SOURCE',
      'Pass buildId or applicationArchiveUrl.'
    );
  }

  const downloadDestinationDirectory = await fs.promises.mkdtemp(
    path.join(os.tmpdir(), 'download_build-downloaded-')
  );

  const source = params.buildId
    ? `application archive for build ${params.buildId}`
    : `archive at ${new URL(downloadUrl).host}`;

  signal?.throwIfAborted();
  let archivePath: string;
  let retryAt = 0;
  let cooldownBudgetMs = ARCHIVE_COOLDOWN_BUDGET_MS;
  try {
    archivePath = await retryOnNetworkFailureAsync(
      async () => {
        // The retry helper has already waited its usual backoff. Wait out any remaining cooldown.
        const cooldownMs = Math.ceil(retryAt - performance.now());
        if (cooldownMs > 0) {
          await delayAsync(cooldownMs, undefined, { signal });
          signal?.throwIfAborted();
        }
        retryAt = 0;
        const response = await fetch(downloadUrl, { headers, signal });
        if (!response.ok) {
          if (response.status === 429 || response.status === 503) {
            retryAt = performance.now() + parseRetryAfterMs(response.headers.get('retry-after'));
          }
          const textResult = await asyncResult(response.text());
          if (response.status === 404 || response.status === 410) {
            throw new UserError(
              'EAS_DOWNLOAD_BUILD_ARCHIVE_UNAVAILABLE',
              `Failed to download the ${source} (HTTP ${response.status}). ` +
                'The archive is unavailable. ' +
                (params.buildId
                  ? 'Check that the archive still exists and try again.'
                  : 'Check that the URL is correct and the archive still exists, then try again.')
            );
          }
          throw new ArchiveHttpError(
            `Failed to download the ${source} (HTTP ${response.status}): ${textResult.value}`,
            response.status
          );
        }
        const archiveFilename = resolveArchiveFilename({ response, downloadUrl, extensions });
        const attemptArchivePath = path.join(downloadDestinationDirectory, archiveFilename);
        // On abort, node-fetch emits an error on the body stream, which fails the pipeline.
        await streamPipeline(response.body, fs.createWriteStream(attemptArchivePath));
        return attemptArchivePath;
      },
      {
        operation: 'download_build.archive_download',
        signal,
        isRetryable: error => {
          if (!isRetryableArchiveDownloadError(error)) {
            return false;
          }
          // Reserve the remaining server cooldown from one budget for the whole download.
          const cooldownMs = Math.max(0, Math.ceil(retryAt - performance.now()));
          if (cooldownMs > cooldownBudgetMs) {
            return false;
          }
          cooldownBudgetMs -= cooldownMs;
          return true;
        },
      }
    );
  } catch (error) {
    signal?.throwIfAborted();
    if (error instanceof FetchError) {
      const messageWithoutUrl = `Failed to download the ${source} (${error.code ?? error.type}).`;
      throw params.buildId ? new SystemError(messageWithoutUrl) : new Error(messageWithoutUrl);
    }
    if (params.buildId && isRetryableArchiveDownloadError(error)) {
      const message =
        error instanceof ArchiveHttpError
          ? `Failed to download the ${source} (HTTP ${error.status}).`
          : `Could not download the application archive: ${describeError(error)}`;
      throw new SystemError(message, { cause: error });
    }
    throw error;
  }
  signal?.throwIfAborted();

  const { size } = await fs.promises.stat(archivePath);

  logger.info(`Downloaded ${archivePath} (${formatBytes(size)}).`);

  const isFileATarGzArchive = await isFileTarGzAsync(archivePath);

  if (!isFileATarGzArchive) {
    logger.info(`Artifact is not a .tar.gz archive, skipping decompression and validation.`);
    return { artifactPath: archivePath };
  }

  const extractionDirectory = await fs.promises.mkdtemp(
    path.join(os.tmpdir(), 'download_build-extracted-')
  );
  // Not interrupted on abort: tar cannot stop its in-flight file writes, so an abort during
  // the extraction lets it finish (local, bounded work) and is reported right after it.
  // This way no file is written after this function settles.
  signal?.throwIfAborted();
  await decompressTarAsync({
    archivePath,
    destinationDirectory: extractionDirectory,
    filter: entryPath => !isMacOsArchiveMetadataEntry(entryPath),
  });
  signal?.throwIfAborted();

  let matchingFiles: string[] = [];
  let matchingFilesRoot = extractionDirectory;

  if (extensions.includes('app') && (await isIosAppBundleAsync(extractionDirectory))) {
    const appBundlePath = `${extractionDirectory}.app`;
    await fs.promises.rename(extractionDirectory, appBundlePath);
    matchingFiles.push(appBundlePath);
    matchingFilesRoot = path.dirname(appBundlePath);
  } else {
    const globEntries = await glob(`**/*.(${extensions.join('|')})`, {
      cwd: extractionDirectory,
      onlyFiles: false,
      onlyDirectories: false,
      followSymbolicLinks: false,
      objectMode: true,
    });

    matchingFiles = globEntries
      .filter(entry => {
        if (isMacOsArchiveMetadataEntry(entry.path)) {
          return false;
        }
        if (path.extname(entry.name) === '.app') {
          if (!entry.dirent.isDirectory()) {
            return false;
          }
          if (isNestedInsideAppBundle(entry.path)) {
            return false;
          }
        }
        return true;
      })
      .map(entry => entry.path)
      .sort(compareRelativeArtifactPaths)
      .map(relativePath =>
        path.join(extractionDirectory, ...relativePath.split('/').filter(Boolean))
      );
  }

  if (matchingFiles.length === 0) {
    throw new UserError(
      'EAS_DOWNLOAD_BUILD_NO_MATCHING_FILES',
      `No ${extensions.map(ext => `.${ext}`).join(', ')} entries found in the archive.`
    );
  }

  logger.info(
    `Found ${matchingFiles.length} matching ${pluralize(
      matchingFiles.length,
      'entry'
    )}:\n${matchingFiles.map(f => `- ${path.relative(matchingFilesRoot, f)}`).join('\n')}`
  );

  return { artifactPath: matchingFiles[0] };
}

function isNestedInsideAppBundle(relativePath: string): boolean {
  const segments = relativePath.split('/').filter(Boolean);
  return segments.slice(0, -1).some(segment => segment.endsWith('.app'));
}

function compareRelativeArtifactPaths(a: string, b: string): number {
  const segmentsA = a.split('/').filter(Boolean);
  const segmentsB = b.split('/').filter(Boolean);
  if (segmentsA.length !== segmentsB.length) {
    return segmentsA.length - segmentsB.length;
  }
  for (let i = 0; i < segmentsA.length; i++) {
    if (segmentsA[i] < segmentsB[i]) {
      return -1;
    }
    if (segmentsA[i] > segmentsB[i]) {
      return 1;
    }
  }
  return 0;
}

async function isIosAppBundleAsync(directory: string): Promise<boolean> {
  try {
    const infoPlist = await fs.promises.readFile(path.join(directory, 'Info.plist'));
    const isBinaryPlist = infoPlist.subarray(0, 8).toString('ascii') === 'bplist00';
    const parsedInfoPlist = (
      isBinaryPlist
        ? bplistParser.parseBuffer(infoPlist)[0]
        : plist.parse(infoPlist.toString('utf8'))
    ) as Record<string, unknown> | undefined;

    return parsedInfoPlist?.CFBundlePackageType === 'APPL';
  } catch {
    return false;
  }
}

function parseHttpApplicationArchiveUrl(value: unknown): string {
  try {
    const applicationArchiveUrl = z.string().parse(value);
    const parsedUrl = new URL(applicationArchiveUrl);
    assert(parsedUrl.protocol === 'http:' || parsedUrl.protocol === 'https:');
    return applicationArchiveUrl;
  } catch {
    throw new UserError(
      'EAS_DOWNLOAD_BUILD_INVALID_APPLICATION_ARCHIVE_URL',
      'application_archive_url must be a valid HTTP or HTTPS URL.'
    );
  }
}

const MAX_ARCHIVE_FILENAME_BYTES = 255;

const EXPLICIT_ARTIFACT_EXTENSIONS = new Set(['apk', 'aab', 'ipa', 'app', 'xapk', 'apks']);
const KNOWN_ARCHIVE_EXTENSIONS = new Set([
  ...EXPLICIT_ARTIFACT_EXTENSIONS,
  'tar',
  'gz',
  'tgz',
  'zip',
]);

function sanitizeArchiveFilenameComponent(value: string): string {
  return value.replace(/([^a-z0-9.-]+)/gi, '_');
}

function limitArchiveFilenameLength(filename: string): string {
  const sanitized = sanitizeArchiveFilenameComponent(filename);
  if (sanitized.length <= MAX_ARCHIVE_FILENAME_BYTES) {
    return sanitized;
  }
  const ext = hasFileExtension(sanitized) ? path.extname(sanitized) : '';
  if (ext && ext.length < MAX_ARCHIVE_FILENAME_BYTES) {
    const stem = sanitized.slice(0, -ext.length);
    const maxStemLength = Math.max(1, MAX_ARCHIVE_FILENAME_BYTES - ext.length);
    return `${stem.slice(0, maxStemLength)}${ext}`;
  }
  return sanitized.slice(0, MAX_ARCHIVE_FILENAME_BYTES);
}

function getSanitizedFilename(filename: string | undefined): string | undefined {
  if (!filename) {
    return undefined;
  }
  const basename = path.basename(filename.trim());
  if (!basename || basename === '.' || basename === '..') {
    return undefined;
  }
  return basename;
}

function safeDecodeURIComponent(value: string): string {
  try {
    return decodeURIComponent(value);
  } catch {
    return value;
  }
}

function hasFileExtension(filename: string): boolean {
  return path.extname(filename).length > 1;
}

function matchesExtensionSet(
  filename: string,
  knownExtensions: ReadonlySet<string>,
  requestedExtensions: string[]
): boolean {
  const ext = path.extname(filename).slice(1).toLowerCase();
  if (!ext) {
    return false;
  }
  if (knownExtensions.has(ext)) {
    return true;
  }
  return requestedExtensions.some(expected => expected.replace(/^\./, '').toLowerCase() === ext);
}

function getUrlFilename(url: string | undefined, extensions: string[]): string | undefined {
  if (!url) {
    return undefined;
  }
  try {
    const rawSegment = path.basename(new URL(url).pathname);
    if (!rawSegment) {
      return undefined;
    }
    const rawFilename = getSanitizedFilename(rawSegment);
    const decodedFilename = getSanitizedFilename(safeDecodeURIComponent(rawSegment));
    if (!decodedFilename) {
      return undefined;
    }
    // Only treat a suffix revealed by percent-decoding (e.g. %2Eaab vs %2E2 in v1%2E2) as a file
    // extension when it matches a known or requested artifact/archive type.
    if (
      rawFilename &&
      !hasFileExtension(rawFilename) &&
      hasFileExtension(decodedFilename) &&
      !matchesExtensionSet(decodedFilename, KNOWN_ARCHIVE_EXTENSIONS, extensions)
    ) {
      return rawFilename;
    }
    return decodedFilename;
  } catch {
    return undefined;
  }
}

function resolveArchiveFilename({
  response,
  downloadUrl,
  extensions,
}: {
  response: Awaited<ReturnType<typeof fetch>>;
  downloadUrl: string;
  extensions: string[];
}): string {
  const contentDispositionHeader = response.headers.get('content-disposition');
  let headerFilename: string | undefined;
  if (contentDispositionHeader) {
    try {
      headerFilename = getSanitizedFilename(
        contentDisposition.parse(contentDispositionHeader).parameters.filename
      );
    } catch {
      // Ignore malformed Content-Disposition headers and fall back to the URLs.
    }
  }

  const responseUrlFilename = getUrlFilename(response.url, extensions);
  const downloadUrlFilename = getUrlFilename(downloadUrl, extensions);

  let archiveFilename: string;
  if (headerFilename) {
    if (hasFileExtension(headerFilename)) {
      archiveFilename = headerFilename;
    } else {
      const explicitUrlFilename =
        (responseUrlFilename &&
        matchesExtensionSet(responseUrlFilename, EXPLICIT_ARTIFACT_EXTENSIONS, extensions)
          ? responseUrlFilename
          : undefined) ??
        (downloadUrlFilename &&
        matchesExtensionSet(downloadUrlFilename, EXPLICIT_ARTIFACT_EXTENSIONS, extensions)
          ? downloadUrlFilename
          : undefined);
      if (explicitUrlFilename) {
        const baseName = headerFilename.replace(/\.+$/, '') || 'application';
        archiveFilename = `${baseName}${path.extname(explicitUrlFilename)}`;
      } else {
        archiveFilename = headerFilename;
      }
    }
  } else if (responseUrlFilename && hasFileExtension(responseUrlFilename)) {
    archiveFilename = responseUrlFilename;
  } else if (
    downloadUrlFilename &&
    matchesExtensionSet(downloadUrlFilename, KNOWN_ARCHIVE_EXTENSIONS, extensions)
  ) {
    archiveFilename = downloadUrlFilename;
  } else {
    const fallbackDownloadFilename =
      downloadUrlFilename && !hasFileExtension(downloadUrlFilename)
        ? downloadUrlFilename
        : undefined;
    archiveFilename = responseUrlFilename ?? fallbackDownloadFilename ?? 'application';
  }

  if (!hasFileExtension(archiveFilename) && extensions.length === 1) {
    const baseName = archiveFilename.replace(/\.+$/, '') || 'application';
    archiveFilename = `${baseName}.${extensions[0]}`;
  }

  // URL and header filenames may contain percent-encoded, unsafe, or overlong filesystem characters.
  return limitArchiveFilenameLength(archiveFilename);
}
