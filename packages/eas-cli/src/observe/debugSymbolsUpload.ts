import fs from 'fs-extra';

import { ExpoGraphqlClient } from '../commandUtils/context/contextUtils/createGraphqlClient';
import { EasCommandError } from '../commandUtils/errors';
import {
  AppDebugSymbolsUploadFragment,
  AppDebugSymbolsUploadStatus,
  AppUploadSessionType,
} from '../graphql/generated';
import { ObserveDebugSymbolsMutation } from '../graphql/mutations/ObserveDebugSymbolsMutation';
import { ObserveQuery } from '../graphql/queries/ObserveQuery';
import Log from '../log';
import { ora } from '../ora';
import { uploadAppScopedFileAtPathToGCSAsync } from '../uploads';
import { sleepAsync } from '../utils/promise';
import { createProgressTracker } from '../utils/progress';
import { sanitizeTerminalText } from '../utils/terminalText';
import {
  assertDebugSymbolsSizeWithinLimit,
  prepareDebugSymbolsSourceAsync,
} from './debugSymbolsSource';

export const DEFAULT_DEBUG_SYMBOLS_POLL_INTERVAL_MS = 3000;
export const DEFAULT_DEBUG_SYMBOLS_WAIT_TIMEOUT_MS = 10 * 60 * 1000;

const MAX_CONSECUTIVE_STATUS_FAILURES = 3;

export interface DebugSymbolsUploadResult {
  upload: AppDebugSymbolsUploadFragment;
}

export async function uploadObserveDebugSymbolsAsync(
  graphqlClient: ExpoGraphqlClient,
  {
    appId,
    path,
    wait,
    pollIntervalMs = DEFAULT_DEBUG_SYMBOLS_POLL_INTERVAL_MS,
    timeoutMs = DEFAULT_DEBUG_SYMBOLS_WAIT_TIMEOUT_MS,
    now = Date.now,
  }: {
    appId: string;
    path: string;
    wait: boolean;
    pollIntervalMs?: number;
    timeoutMs?: number;
    now?: () => number;
  }
): Promise<DebugSymbolsUploadResult> {
  const source = await prepareDebugSymbolsSourceAsync(path, {
    onZipping: name => {
      Log.log(`Zipping ${name}...`);
    },
  });

  let registered: AppDebugSymbolsUploadFragment;
  try {
    const { size } = await fs.stat(source.filePath);
    assertDebugSymbolsSizeWithinLimit(source.kind, size);

    const bucketKey = await uploadAppScopedFileAtPathToGCSAsync(graphqlClient, {
      type: AppUploadSessionType.ObserveDebugSymbols,
      appId,
      path: source.filePath,
      handleProgressEvent: createProgressTracker({
        total: size,
        message: ratio => `Uploading ${source.filename} (${Math.floor(ratio * 100)}%)`,
        completedMessage: 'Uploaded debug symbols',
      }),
    });

    registered = await ObserveDebugSymbolsMutation.registerUploadAsync(graphqlClient, {
      appId,
      input: { bucketKey, filename: source.filename },
    });
  } finally {
    await source.cleanupAsync();
  }

  if (!wait) {
    return { upload: registered };
  }
  return await waitForProcessingAsync(graphqlClient, {
    appId,
    uploadId: registered.id,
    initial: registered,
    pollIntervalMs,
    timeoutMs,
    now,
  });
}

async function waitForProcessingAsync(
  graphqlClient: ExpoGraphqlClient,
  {
    appId,
    uploadId,
    initial,
    pollIntervalMs,
    timeoutMs,
    now,
  }: {
    appId: string;
    uploadId: string;
    initial: AppDebugSymbolsUploadFragment;
    pollIntervalMs: number;
    timeoutMs: number;
    now: () => number;
  }
): Promise<DebugSymbolsUploadResult> {
  const spinner = ora('Waiting for the server to process the debug symbols').start();
  const deadline = now() + timeoutMs;
  let upload = initial;
  let consecutiveFailures = 0;
  try {
    while (!isFinished(upload)) {
      const remainingMs = deadline - now();
      if (remainingMs <= 0) {
        throw new EasCommandError(
          `Processing did not finish within ${formatMinutes(timeoutMs)}. The upload is registered (ID ${uploadId}) and processing continues on the server. Check it later with eas observe:debug-symbols, or pass --no-wait to skip waiting.`
        );
      }
      await sleepAsync(Math.min(pollIntervalMs, remainingMs));

      let polled: AppDebugSymbolsUploadFragment | null;
      try {
        polled = await ObserveQuery.debugSymbolsUploadAsync(graphqlClient, {
          appId,
          id: uploadId,
        });
        consecutiveFailures = 0;
      } catch (error: any) {
        consecutiveFailures += 1;
        if (consecutiveFailures >= MAX_CONSECUTIVE_STATUS_FAILURES) {
          throw new EasCommandError(
            `Checking the processing status failed ${consecutiveFailures} times in a row, likely because of a network or server problem. The upload is registered (ID ${uploadId}) and processing continues on the server. Check it later with eas observe:debug-symbols. Last error: ${error.message}`
          );
        }
        continue;
      }
      if (!polled) {
        throw new EasCommandError(
          `Debug symbols upload ${uploadId} was not found when the CLI checked its status, although the upload was registered. Check it with eas observe:debug-symbols.`
        );
      }
      upload = polled;
    }
  } catch (error) {
    spinner.fail();
    throw error;
  }

  if (upload.status === AppDebugSymbolsUploadStatus.Failed) {
    spinner.fail('Processing failed');
    throw new EasCommandError(
      `Processing the debug symbols failed: ${
        upload.errorMessage ? sanitizeTerminalText(upload.errorMessage) : 'no error message'
      }\nThe upload is registered (ID ${uploadId}). Fix the cause of the failure, then upload again.`
    );
  }
  spinner.succeed('Processed the debug symbols');
  return { upload };
}

function formatMinutes(ms: number): string {
  const minutes = Math.round((ms / 60_000) * 10) / 10;
  return `${minutes} ${minutes === 1 ? 'minute' : 'minutes'}`;
}

function isFinished(upload: AppDebugSymbolsUploadFragment): boolean {
  return (
    upload.status === AppDebugSymbolsUploadStatus.Processed ||
    upload.status === AppDebugSymbolsUploadStatus.Failed
  );
}
