import crypto from 'node:crypto';

import FormData from 'form-data';
import fs from 'fs-extra';
import promiseRetry from 'promise-retry';

import { ExpoGraphqlClient } from './commandUtils/context/contextUtils/createGraphqlClient';
import fetch, { Headers, RequestError, RequestInit, Response } from './fetch';
import {
  AccountUploadSessionType,
  AppUploadSessionType,
  UploadSessionType,
} from './graphql/generated';
import { SignedUrl, UploadSessionMutation } from './graphql/mutations/UploadSessionMutation';
import Log from './log';
import { ProgressHandler } from './utils/progress';

const MAX_RESPONSE_BODY_BYTES = 16_384;
const RESPONSE_BODY_READ_TIMEOUT_MS = 5000;
const SAFE_RESPONSE_HEADERS = [
  'content-type',
  'server',
  'x-guploader-uploadid',
  'x-request-id',
  'cf-ray',
  'via',
  'date',
] as const;
const GCS_HOSTNAME = 'storage.googleapis.com';
// The HTTP date format that Cloud Storage sends (RFC 9110 IMF-fixdate), for example "Thu, 10 Dec 2026 21:04:05 GMT".
const IMF_FIXDATE_REGEX =
  /^(?:Mon|Tue|Wed|Thu|Fri|Sat|Sun), \d{2} (?:Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec) \d{4} \d{2}:\d{2}:\d{2} GMT$/;
const TRAILING_TOKEN_DELIMITERS = new Set(["'", '"', '>', ')', ',', ';', '.']);
const SENSITIVE_QUERY_PARAM_REGEX =
  /\b(X-Goog-(?:Signature|Credential|Security-Token)|GoogleAccessId|Signature|AWSAccessKeyId)=([^\s&'"<>(),;]+)/gi;

function redactSensitiveUrlsAndParams(value: string): string {
  return value.replace(/\S+/g, token => {
    let end = token.length;
    while (end > 0 && TRAILING_TOKEN_DELIMITERS.has(token[end - 1])) {
      end--;
    }
    const core = token.slice(0, end);
    const trailing = token.slice(end);
    const queryIndex = core.indexOf('?');

    let redacted = core;
    if (queryIndex > 0 && queryIndex < core.length - 1) {
      const beforeQuery = core.slice(0, queryIndex);
      const afterQuery = core.slice(queryIndex + 1);
      const looksLikeUrlOrPath =
        /^['"<(]*https?:\/\//i.test(beforeQuery) ||
        beforeQuery.includes('/') ||
        afterQuery.includes('=');
      if (looksLikeUrlOrPath) {
        redacted = `${beforeQuery}?<redacted>`;
      }
    }

    redacted = redacted.replace(SENSITIVE_QUERY_PARAM_REGEX, '$1=<redacted>');
    return `${redacted}${trailing}`;
  });
}

export interface GcsErrorDetails {
  code?: string;
  message?: string;
  details?: string;
}

export interface PresignedPost {
  url: string;
  fields: Record<string, string>;
}

class GcsUploadRequestError extends RequestError {
  constructor(
    message: string,
    response: Response,
    public readonly gcsErrorCode?: string,
    // The message without the per-request support details, so analytics can group the same failure.
    public readonly analyticsReason?: string
  ) {
    super(message, response);
  }
}

export async function uploadFileAtPathToGCSAsync(
  graphqlClient: ExpoGraphqlClient,
  type: UploadSessionType,
  path: string,
  handleProgressEvent: ProgressHandler = () => {}
): Promise<string> {
  const signedUrl = await UploadSessionMutation.createUploadSessionAsync(
    graphqlClient,
    type,
    // The server derives the bucket key's file extension from this filename.
    [UploadSessionType.EasShareGcsAppArchive, UploadSessionType.EasUpdateSourceMaps].includes(type)
      ? path
      : undefined
  );

  await uploadWithSignedUrlWithProgressAsync(path, signedUrl, handleProgressEvent);
  return signedUrl.bucketKey;
}

export async function uploadAccountScopedFileAtPathToGCSAsync(
  graphqlClient: ExpoGraphqlClient,
  {
    type,
    accountId,
    path,
    handleProgressEvent,
  }: {
    type: AccountUploadSessionType;
    accountId: string;
    path: string;
    handleProgressEvent: ProgressHandler;
  }
): Promise<string> {
  const signedUrl = await UploadSessionMutation.createAccountScopedUploadSessionAsync(
    graphqlClient,
    { type, accountID: accountId }
  );

  await uploadWithSignedUrlWithProgressAsync(path, signedUrl, handleProgressEvent);
  return signedUrl.bucketKey;
}

export async function uploadAppScopedFileAtPathToGCSAsync(
  graphqlClient: ExpoGraphqlClient,
  {
    type,
    appId,
    path,
    handleProgressEvent = () => {},
  }: {
    type: AppUploadSessionType;
    appId: string;
    path: string;
    handleProgressEvent?: ProgressHandler;
  }
): Promise<string> {
  const signedUrl = await UploadSessionMutation.createAppScopedUploadSessionAsync(graphqlClient, {
    type,
    appID: appId,
  });

  await uploadWithSignedUrlWithProgressAsync(path, signedUrl, handleProgressEvent);
  return signedUrl.bucketKey;
}

export async function uploadWithPresignedPostWithRetryAsync(
  file: string,
  presignedPost: PresignedPost,
  onAssetUploadBegin: () => void
): Promise<Response> {
  return await promiseRetry(
    async retry => {
      // retry fetch errors (usually connection or DNS errors)
      let response: Response;
      try {
        onAssetUploadBegin();
        response = await uploadWithPresignedPostAsync(file, presignedPost);
      } catch (e: any) {
        if (e instanceof RequestError) {
          const { status } = e.response;
          const gcsErrorCode = e instanceof GcsUploadRequestError ? e.gcsErrorCode : undefined;
          const isRetryableStatus =
            status === 408 ||
            status === 429 ||
            (status === 400 && gcsErrorCode === 'RequestTimeout') ||
            (status >= 500 && status <= 599);
          if (!isRetryableStatus) {
            throw e;
          }
        }
        return retry(e);
      }

      // retry 408, 429, 5xx as suggested by google
      if (
        response.status === 408 ||
        response.status === 429 ||
        (response.status >= 500 && response.status <= 599)
      ) {
        return retry(new Error(`Presigned upload responded with a ${response.status} status`));
      }

      // don't retry other errors
      if (!response.ok) {
        throw new Error(`Presigned upload responded with a ${response.status} status`);
      }

      return response;
    },
    // retry parameters match google suggested defaults: https://cloud.google.com/storage/docs/retry-strategy#node.js
    {
      retries: 3,
      factor: 2,
    }
  );
}

async function uploadWithPresignedPostAsync(
  file: string,
  presignedPost: PresignedPost
): Promise<Response> {
  const fileStat = await fs.stat(file);
  const fileSize = fileStat.size;
  const form = new FormData();
  for (const [fieldKey, fieldValue] of Object.entries(presignedPost.fields)) {
    form.append(fieldKey, fieldValue);
  }
  const fileStream = fs.createReadStream(file);
  const destroyFileStream = (): void => {
    if (!fileStream.destroyed) {
      fileStream.on('error', () => {});
      fileStream.destroy();
    }
  };
  form.append('file', fileStream, { knownLength: fileSize });
  const formHeaders = form.getHeaders();
  const abortController = new AbortController();
  const abortRequest = (): void => {
    form.on('error', () => {});
    destroyFileStream();
    abortController.abort();
  };
  try {
    return await fetch(presignedPost.url, {
      method: 'POST',
      body: form,
      headers: {
        ...formHeaders,
      },
      signal: abortController.signal as RequestInit['signal'],
    });
  } catch (error: any) {
    try {
      throw await enrichGcsUploadErrorAsync(error, {
        url: presignedPost.url,
        method: 'POST',
        fileSize,
        onAbort: abortRequest,
      });
    } finally {
      destroyFileStream();
    }
  }
}

async function uploadWithSignedUrlWithProgressAsync(
  file: string,
  signedUrl: SignedUrl,
  handleProgressEvent: ProgressHandler
): Promise<Response> {
  const fileStat = await fs.stat(file);
  const fileSize = fileStat.size;
  if (fileSize === 0) {
    throw new Error(
      `Failed to upload ${file}: the file is empty. It may not have been written correctly. Retry the command, and report this issue if it persists.`
    );
  }

  const contentMd5 = await computeFileMd5Base64Async(file);

  const readStream = fs.createReadStream(file);
  const abortController = new AbortController();
  const abortRequest = (): void => {
    readStream.on('error', () => {});
    abortController.abort();
  };
  const uploadPromise = fetch(signedUrl.url, {
    method: 'PUT',
    body: readStream,
    headers: {
      ...signedUrl.headers,
      'Content-Length': String(fileSize), // make GCS reject the request if the file size changes during the upload
      'Content-MD5': contentMd5, // make GCS reject the request if the uploaded bytes do not match this checksum
    },
    signal: abortController.signal as RequestInit['signal'],
  });

  let currentSize = 0;
  readStream.addListener('data', (chunk: Buffer | string) => {
    currentSize += Buffer.byteLength(chunk);
    handleProgressEvent({
      progress: {
        total: fileSize,
        percent: currentSize / fileSize,
        transferred: currentSize,
      },
    });
  });
  try {
    const response = await uploadPromise;
    if (currentSize !== fileSize) {
      throw new Error(
        `Failed to upload ${file}: sent ${currentSize} of ${fileSize} bytes. The file may have changed during the upload. Retry the command, and report this issue if it persists.`
      );
    }
    handleProgressEvent({ isComplete: true });
    return response;
  } catch (error: any) {
    const bytesReadFromFile = currentSize;
    const enrichedError = await enrichGcsUploadErrorAsync(error, {
      url: signedUrl.url,
      method: 'PUT',
      fileSize,
      bytesReadFromFile,
      onAbort: abortRequest,
    });
    if (!readStream.destroyed) {
      readStream.on('error', () => {});
      readStream.destroy();
    }
    handleProgressEvent({ isComplete: true, error: enrichedError as Error });
    throw enrichedError;
  }
}

function decodeXmlEntities(value: string): string {
  return (
    value
      .replace(/&lt;/g, '<')
      .replace(/&gt;/g, '>')
      .replace(/&quot;/g, '"')
      .replace(/&apos;/g, "'")
      .replace(/&#(\d+);/g, (match, dec) => {
        const codePoint = Number.parseInt(dec, 10);
        return codePoint >= 0 && codePoint <= 0x10ffff ? String.fromCodePoint(codePoint) : match;
      })
      .replace(/&#x([0-9a-fA-F]+);/g, (match, hex) => {
        const codePoint = Number.parseInt(hex, 16);
        return codePoint >= 0 && codePoint <= 0x10ffff ? String.fromCodePoint(codePoint) : match;
      })
      // Decode &amp; last so double-encoded entities such as &amp;lt; become &lt; instead of <.
      .replace(/&amp;/g, '&')
  );
}

function sanitizeDiagnosticField(value: string, maxLength: number): string {
  const cleaned = redactSensitiveUrlsAndParams(
    value
      // Strip C0/C1 control characters (except tab/newline/CR) and Unicode format characters before collapsing whitespace.
      .replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f-\u009f\p{Cf}]/gu, '')
      .replace(/\s+/g, ' ')
      .trim()
  );
  if (cleaned.length <= maxLength) {
    return cleaned;
  }
  return maxLength >= 3 ? `${cleaned.slice(0, maxLength - 3)}...` : cleaned.slice(0, maxLength);
}

function extractXmlTagValue(xmlBlock: string, tagName: string): string {
  const match = xmlBlock.match(new RegExp(`<${tagName}(?:\\s[^>]*)?>([\\s\\S]*?)<\\/${tagName}>`));
  if (!match) {
    return '';
  }
  return decodeXmlEntities(match[1]);
}

/**
 * Extracts safe summary fields (`Code`, `Message`, `Details`) from a Google Cloud Storage
 * XML `<Error>` response body, excluding signature-calculation blobs.
 */
export function parseGcsXmlError(body: string): GcsErrorDetails | null {
  const errorBlockMatch = body.match(/<Error(?:\s[^>]*)?>([\s\S]*?)(?:<\/Error>|$)/);
  if (!errorBlockMatch) {
    return null;
  }

  const errorBlock = errorBlockMatch[1];
  const code = sanitizeDiagnosticField(extractXmlTagValue(errorBlock, 'Code'), 100);
  const message = sanitizeDiagnosticField(extractXmlTagValue(errorBlock, 'Message'), 300);
  const details = sanitizeDiagnosticField(extractXmlTagValue(errorBlock, 'Details'), 500);

  if (!code && !message && !details) {
    return null;
  }

  return {
    ...(code ? { code } : {}),
    ...(message ? { message } : {}),
    ...(details ? { details } : {}),
  };
}

/**
 * Extracts safe summary fields from a Google Cloud Storage JSON error response body.
 */
export function parseGcsJsonError(body: string): GcsErrorDetails | null {
  let parsed: unknown;
  try {
    parsed = JSON.parse(body);
  } catch {
    return null;
  }

  if (!parsed || typeof parsed !== 'object') {
    return null;
  }

  const errorObj = (parsed as { error?: unknown }).error;
  if (!errorObj || typeof errorObj !== 'object' || Array.isArray(errorObj)) {
    return null;
  }

  const typedError = errorObj as {
    message?: unknown;
    errors?: { reason?: unknown; message?: unknown }[];
  };
  const firstEntry = Array.isArray(typedError.errors) ? typedError.errors[0] : undefined;

  const code =
    typeof firstEntry?.reason === 'string' ? sanitizeDiagnosticField(firstEntry.reason, 100) : '';
  const message =
    typeof typedError.message === 'string' ? sanitizeDiagnosticField(typedError.message, 300) : '';
  const rawDetails =
    typeof firstEntry?.message === 'string' ? sanitizeDiagnosticField(firstEntry.message, 500) : '';
  const details = rawDetails && rawDetails !== message ? rawDetails : '';

  if (!code && !message && !details) {
    return null;
  }

  return {
    ...(code ? { code } : {}),
    ...(message ? { message } : {}),
    ...(details ? { details } : {}),
  };
}

/**
 * Formats parsed GCS error details into a concise single-line summary.
 */
export function formatGcsErrorSummary(gcsError: GcsErrorDetails): string {
  const base =
    gcsError.code && gcsError.message
      ? `${gcsError.code}: ${gcsError.message}`
      : (gcsError.code ?? gcsError.message ?? '');

  if (
    gcsError.details &&
    gcsError.details.replace(/\.$/, '').toLowerCase() !==
      (gcsError.message ?? '').replace(/\.$/, '').toLowerCase()
  ) {
    return base ? `${base} (${gcsError.details})` : gcsError.details;
  }

  return base;
}

function sanitizeUrlForDebug(rawUrl: string): string {
  try {
    const parsed = new URL(rawUrl);
    return `${parsed.origin}${parsed.pathname}`;
  } catch {
    return rawUrl.split('?')[0];
  }
}

/**
 * Returns the bucket name from a path-style (`storage.googleapis.com/<bucket>/...`) or
 * virtual-hosted-style (`<bucket>.storage.googleapis.com`) Cloud Storage URL.
 */
function getGcsBucketNameFromUrl(rawUrl: string): string | undefined {
  let parsed: URL;
  try {
    parsed = new URL(rawUrl);
  } catch {
    return undefined;
  }

  const hostname = parsed.hostname.toLowerCase();
  let bucket: string | undefined;
  if (hostname === GCS_HOSTNAME) {
    bucket = parsed.pathname.split('/').find(segment => segment.length > 0);
    if (bucket) {
      try {
        bucket = decodeURIComponent(bucket);
      } catch {
        // Keep the raw path segment if it is not valid percent-encoding.
      }
    }
  } else if (hostname.endsWith(`.${GCS_HOSTNAME}`)) {
    bucket = hostname.slice(0, -(GCS_HOSTNAME.length + 1));
  }

  return bucket ? sanitizeDiagnosticField(bucket, 222) || undefined : undefined;
}

/**
 * Formats when a request failed as an ISO 8601 UTC timestamp. Uses the response `Date` header
 * (the server clock, which Google Cloud support uses) when it has the IMF-fixdate format, and
 * the local clock otherwise. `Date.parse` reads other formats, such as asctime, as local time.
 */
function formatFailureTimestamp(dateHeader: string | undefined): string {
  const serverTimeMs =
    dateHeader && IMF_FIXDATE_REGEX.test(dateHeader) ? Date.parse(dateHeader) : NaN;
  const date = Number.isFinite(serverTimeMs) ? new Date(serverTimeMs) : new Date();
  return date.toISOString().replace(/\.\d{3}Z$/, 'Z');
}

/**
 * Formats the identifiers that Google Cloud support needs to trace a failed upload request:
 * the `x-guploader-uploadid` response header, the time, and the bucket.
 */
function formatSupportDetails({
  uploadId,
  time,
  bucket,
}: {
  uploadId?: string;
  time: string;
  bucket?: string;
}): string {
  const parts = [
    ...(uploadId ? [`upload ID ${uploadId}`] : []),
    `time ${time}`,
    ...(bucket ? [`bucket ${bucket}`] : []),
  ];
  return `Details for support: ${parts.join(', ')}`;
}

function collectSafeResponseHeaders(response: Response): Record<string, string> {
  const headers: Record<string, string> = {};
  for (const headerName of SAFE_RESPONSE_HEADERS) {
    const value = response.headers?.get?.(headerName);
    if (value) {
      const sanitizedValue = sanitizeDiagnosticField(value, 200);
      if (sanitizedValue) {
        headers[headerName] = sanitizedValue;
      }
    }
  }
  return headers;
}

function getProxyDebugInfo(): { httpsProxyConfigured: boolean; uppercaseHttpsProxySet: boolean } {
  return {
    httpsProxyConfigured: Boolean(process.env.https_proxy),
    uppercaseHttpsProxySet: Boolean(process.env.HTTPS_PROXY),
  };
}

async function readStreamBoundedAsync(
  stream: NodeJS.ReadableStream & { destroy?: () => void; pause?: () => void },
  timeoutMs: number,
  maxBytes: number,
  onAbort?: () => void
): Promise<{ text: string | null; readError?: string }> {
  return await new Promise(resolve => {
    const chunks: Buffer[] = [];
    let totalBytes = 0;
    let settled = false;
    let timer: ReturnType<typeof setTimeout> | undefined;

    const cleanup = (): void => {
      stream.removeListener('data', onData);
      stream.removeListener('end', onEnd);
      stream.removeListener('close', onClose);
      stream.removeListener('error', onError);
      if (timer) {
        clearTimeout(timer);
      }
    };

    const destroyStream = (): void => {
      cleanup();
      // Ignore late stream teardown errors (including node-fetch AbortError) after bounding or timing out.
      stream.on('error', () => {});
      onAbort?.();
      if (typeof stream.destroy === 'function') {
        stream.destroy();
      } else if (typeof stream.pause === 'function') {
        stream.pause();
      }
    };

    const onData = (chunk: Buffer | string): void => {
      if (settled) {
        return;
      }
      const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk, 'utf8');
      const remaining = maxBytes - totalBytes;
      if (buf.length >= remaining) {
        if (remaining > 0) {
          chunks.push(buf.subarray(0, remaining));
        }
        settled = true;
        destroyStream();
        resolve({ text: Buffer.concat(chunks).toString('utf8') });
        return;
      }
      chunks.push(buf);
      totalBytes += buf.length;
    };

    const onEnd = (): void => {
      if (settled) {
        return;
      }
      settled = true;
      cleanup();
      resolve({ text: Buffer.concat(chunks).toString('utf8') });
    };

    const onClose = (): void => {
      if (settled) {
        return;
      }
      settled = true;
      cleanup();
      resolve({ text: Buffer.concat(chunks).toString('utf8') });
    };

    const onError = (err: unknown): void => {
      if (settled) {
        return;
      }
      settled = true;
      destroyStream();
      const message = err instanceof Error ? err.message : String(err);
      const partialText = chunks.length > 0 ? Buffer.concat(chunks).toString('utf8') : null;
      resolve({ text: partialText, readError: sanitizeDiagnosticField(message, 300) });
    };

    // Keep the timer referenced so Node does not exit early if node-fetch leaves the body stream open on socket drop.
    timer = setTimeout(() => {
      if (settled) {
        return;
      }
      settled = true;
      destroyStream();
      const partialText = chunks.length > 0 ? Buffer.concat(chunks).toString('utf8') : null;
      resolve({ text: partialText, readError: 'Timed out reading response body' });
    }, timeoutMs);

    stream.on('data', onData);
    stream.on('end', onEnd);
    stream.on('close', onClose);
    stream.on('error', onError);
  });
}

/**
 * Reads up to `maxBytes` of an HTTP error response body within `timeoutMs`,
 * destroying the underlying stream and invoking `onAbort` when the limit or deadline is reached.
 */
export async function readResponseTextSafelyAsync(
  response: Response,
  timeoutMs = RESPONSE_BODY_READ_TIMEOUT_MS,
  maxBytes = MAX_RESPONSE_BODY_BYTES,
  onAbort?: () => void
): Promise<{ text: string | null; readError?: string }> {
  if ((response as { bodyUsed?: boolean })?.bodyUsed) {
    return { text: null, readError: 'Response body already used' };
  }

  const body = (response as { body?: unknown })?.body;
  if (body === null) {
    return { text: '' };
  }
  if (Buffer.isBuffer(body)) {
    return { text: body.subarray(0, maxBytes).toString('utf8') };
  }
  if (typeof body === 'string') {
    return { text: Buffer.from(body, 'utf8').subarray(0, maxBytes).toString('utf8') };
  }
  if (body && typeof (body as NodeJS.ReadableStream).on === 'function') {
    return await readStreamBoundedAsync(
      body as NodeJS.ReadableStream & { destroy?: () => void; pause?: () => void },
      timeoutMs,
      maxBytes,
      onAbort
    );
  }

  return { text: null, readError: 'Response body stream unavailable' };
}

function createSanitizedErrorResponse(
  response: Response,
  fallbackUrl: string,
  sanitizedStatusText: string,
  safeHeadersMap: Record<string, string>
): Response {
  const safeHeaders = new Headers();
  for (const [key, value] of Object.entries(safeHeadersMap)) {
    try {
      safeHeaders.set(key, value);
    } catch {
      // Ignore values rejected by node-fetch Headers validation (e.g. non-ASCII characters).
    }
  }
  return new Response(undefined, {
    url: sanitizeUrlForDebug(response.url || fallbackUrl),
    status: response.status,
    statusText: sanitizedStatusText,
    headers: safeHeaders,
  });
}

async function enrichGcsUploadErrorAsync(
  error: unknown,
  context: {
    url: string;
    method: 'PUT' | 'POST';
    fileSize?: number;
    bytesReadFromFile?: number;
    onAbort?: () => void;
  }
): Promise<unknown> {
  if (error instanceof RequestError) {
    const { text, readError } = await readResponseTextSafelyAsync(
      error.response,
      RESPONSE_BODY_READ_TIMEOUT_MS,
      MAX_RESPONSE_BODY_BYTES,
      context.onAbort
    );
    const headers = collectSafeResponseHeaders(error.response);
    const contentType = headers['content-type']?.toLowerCase();

    let gcsError = text ? parseGcsXmlError(text) : null;
    if (!gcsError && text && contentType?.includes('application/json')) {
      gcsError = parseGcsJsonError(text);
    }

    const sanitizedStatusText = sanitizeDiagnosticField(error.response.statusText ?? '', 100);
    const baseMessage = `Request failed: ${error.response.status}${
      sanitizedStatusText ? ` (${sanitizedStatusText})` : ''
    }`;

    let enrichedMessage = baseMessage;
    if (gcsError) {
      enrichedMessage = `${baseMessage} - ${formatGcsErrorSummary(gcsError)}`;
    } else if (contentType?.includes('text/html')) {
      enrichedMessage = `${baseMessage} - Received an HTML response${
        headers.server ? ` (server: ${headers.server})` : ''
      } instead of a Google Cloud Storage response, which may indicate a proxy or firewall intercepted the upload.`;
    }
    const supportDetails = formatSupportDetails({
      uploadId: headers['x-guploader-uploadid'],
      time: formatFailureTimestamp(headers.date),
      bucket: getGcsBucketNameFromUrl(context.url),
    });

    Log.debug(
      `GCS upload failed:\n${JSON.stringify(
        {
          method: context.method,
          url: sanitizeUrlForDebug(context.url),
          ...(context.fileSize !== undefined ? { fileSize: context.fileSize } : {}),
          ...(context.bytesReadFromFile !== undefined
            ? { bytesReadFromFile: context.bytesReadFromFile }
            : {}),
          proxy: getProxyDebugInfo(),
          status: error.response.status,
          statusText: sanitizedStatusText,
          ...(Object.keys(headers).length > 0 ? { headers } : {}),
          ...(gcsError ? { gcsError } : {}),
          ...(readError ? { bodyReadError: readError } : {}),
        },
        null,
        2
      )}`
    );

    return new GcsUploadRequestError(
      `${enrichedMessage}\n${supportDetails}`,
      createSanitizedErrorResponse(error.response, context.url, sanitizedStatusText, headers),
      gcsError?.code,
      enrichedMessage
    );
  }

  const errorObj =
    error && typeof error === 'object' ? (error as Record<string, unknown>) : undefined;
  const safeError: Record<string, unknown> = {};
  for (const field of ['name', 'code', 'type', 'errno', 'syscall']) {
    if (errorObj?.[field] !== undefined) {
      safeError[field] = errorObj[field];
    }
  }
  if (typeof errorObj?.message === 'string') {
    safeError.message = sanitizeDiagnosticField(errorObj.message, 500);
  } else if (typeof error === 'string') {
    safeError.message = sanitizeDiagnosticField(error, 500);
  }

  Log.debug(
    `GCS upload failed:\n${JSON.stringify(
      {
        method: context.method,
        url: sanitizeUrlForDebug(context.url),
        ...(context.fileSize !== undefined ? { fileSize: context.fileSize } : {}),
        ...(context.bytesReadFromFile !== undefined
          ? { bytesReadFromFile: context.bytesReadFromFile }
          : {}),
        proxy: getProxyDebugInfo(),
        error: safeError,
      },
      null,
      2
    )}`
  );

  if (error instanceof Error && redactSensitiveUrlsAndParams(error.message) !== error.message) {
    const sanitizedError = new Error(sanitizeDiagnosticField(error.message, 500));
    sanitizedError.name = error.name;
    for (const field of ['code', 'type', 'errno', 'syscall'] as const) {
      const value = (error as unknown as Record<string, unknown>)[field];
      if (value !== undefined) {
        (sanitizedError as unknown as Record<string, unknown>)[field] = value;
      }
    }
    return sanitizedError;
  }

  return error;
}

/**
 * Computes the base64-encoded MD5 checksum of a file, the format GCS expects
 * in the `Content-MD5` request header.
 */
export async function computeFileMd5Base64Async(file: string): Promise<string> {
  const hash = crypto.createHash('md5');
  for await (const chunk of fs.createReadStream(file)) {
    hash.update(chunk as Buffer);
  }
  return hash.digest('base64');
}
