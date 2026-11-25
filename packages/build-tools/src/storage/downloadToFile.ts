import { asyncResult } from '@expo/results';
import fetch, { FetchError, type Response } from 'node-fetch';
import fs from 'node:fs';
import { pipeline } from 'node:stream/promises';
import { setTimeout as delayAsync } from 'node:timers/promises';

import { RETRYABLE_HTTP_STATUSES, findErrorCode, isTransferFailure } from '../utils/networkErrors';
import { retryOnNetworkFailureAsync } from '../utils/retryOnNetworkFailure';

const RETRY_AFTER_BUDGET_MS = 60_000;

export type DownloadToFileParams = {
  url: string;
  headers?: Record<string, string>;
  /** A function gets the response of the attempt, for a file name that comes from the response. */
  destinationPath: string | ((response: Response) => string);
};

export type DownloadToFileOptions = {
  /** Names the download in the network retry logs. */
  operation: string;
  /** Stops the request and the file write when aborted. */
  signal?: AbortSignal;
  retries?: number;
  /** The wait before the first retry. Each later wait is two times the wait before it. */
  minTimeoutMs?: number;
};

/** Downloads the URL to a file and returns the path of the file. */
export async function downloadToFileAsync(
  { url, headers, destinationPath }: DownloadToFileParams,
  { operation, signal, retries, minTimeoutMs }: DownloadToFileOptions
): Promise<string> {
  signal?.throwIfAborted();
  let filePath: string;
  let retryAt = 0;
  let retryAfterBudgetMs = RETRY_AFTER_BUDGET_MS;
  try {
    filePath = await retryOnNetworkFailureAsync(
      async () => {
        // The retry helper has already waited its usual backoff. Wait out any remaining cooldown.
        const cooldownMs = Math.ceil(retryAt - performance.now());
        if (cooldownMs > 0) {
          await delayAsync(cooldownMs, undefined, { signal });
          signal?.throwIfAborted();
        }
        retryAt = 0;
        const response = await fetch(url, { headers, signal });
        if (!response.ok) {
          if (response.status === 429 || response.status === 503) {
            retryAt = performance.now() + parseRetryAfterMs(response.headers.get('retry-after'));
          }
          const textResult = await asyncResult(response.text());
          throw new DownloadApiError({
            status: response.status,
            statusText: response.statusText,
            responseText: textResult.value,
          });
        }
        const attemptFilePath =
          typeof destinationPath === 'string' ? destinationPath : destinationPath(response);
        try {
          // On abort, node-fetch emits an error on the body stream, which fails the pipeline.
          await pipeline(response.body, fs.createWriteStream(attemptFilePath));
        } catch (error) {
          await fs.promises.rm(attemptFilePath, { force: true });
          throw error;
        }
        return attemptFilePath;
      },
      {
        operation,
        signal,
        retries,
        minTimeoutMs,
        isRetryable: error => {
          if (!isRetryableError(error)) {
            return false;
          }
          // Reserve the remaining server cooldown from one budget for the whole download.
          const cooldownMs = Math.max(0, Math.ceil(retryAt - performance.now()));
          if (cooldownMs > retryAfterBudgetMs) {
            return false;
          }
          retryAfterBudgetMs -= cooldownMs;
          return true;
        },
      }
    );
  } catch (error) {
    signal?.throwIfAborted();
    if (error instanceof FetchError || isTransferFailure(error)) {
      throw new DownloadNetworkError(error);
    }
    throw error;
  }
  signal?.throwIfAborted();
  return filePath;
}

function isRetryableError(error: unknown): boolean {
  if (error instanceof DownloadApiError) {
    return RETRYABLE_HTTP_STATUSES.includes(error.status);
  }
  return isTransferFailure(error);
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

// The URL can come from the user, so the caller decides whether a failure is a system error.
export class DownloadApiError extends Error {
  readonly code: string;
  readonly status: number;
  readonly statusText: string;
  readonly responseText: string | undefined;

  constructor({
    status,
    statusText,
    responseText,
  }: {
    status: number;
    statusText: string;
    responseText: string | undefined;
  }) {
    super(`Download failed: HTTP ${status} ${statusText}.`);
    this.code = `HTTP_${status}`;
    this.status = status;
    this.statusText = statusText;
    this.responseText = responseText;
  }
}

// node-fetch names the request URL in its message, which we want to avoid for signed urls.
export class DownloadNetworkError extends Error {
  readonly code: string | undefined;
  readonly reason: string;

  constructor(error: unknown) {
    const code = findErrorCode(error);
    const reason = code ?? 'network error';
    super(`Download failed: ${reason}.`);
    this.code = code;
    this.reason = reason;
  }
}
