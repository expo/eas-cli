import { formatBytes } from '@expo/eas-build-job';
import spawnAsync from '@expo/spawn-async';
import glob from 'fast-glob';
import fs from 'fs-extra';
import path from 'path';
import { Stream } from 'stream';
import { extract } from 'tar';
import { promisify } from 'util';
import { v4 as uuidv4 } from 'uuid';

import { getTmpDirectory } from './paths';
import { ProgressHandler, createProgressTracker } from './progress';
import fetch, { RequestInit, Response } from '../fetch';
import { AppPlatform } from '../graphql/generated';
import Log from '../log';
import { promptAsync } from '../prompts';

const pipeline = promisify(Stream.pipeline);

function wrapFetchWithProgress(): (
  url: string,
  init: RequestInit,
  progressHandler: ProgressHandler
) => Promise<Response> {
  let didProgressBarFinish = false;
  return async (url: string, init: RequestInit, progressHandler: ProgressHandler) => {
    const response = await fetch(url, init);

    if (response.ok) {
      const totalDownloadSize = response.headers.get('Content-Length');
      const total = Number(totalDownloadSize);

      if (!totalDownloadSize || isNaN(total) || total < 0) {
        Log.warn(
          'Progress callback not supported for network request because "Content-Length" header missing or invalid in response from URL:',
          formatUrlForLog(url)
        );
        return response;
      }

      let length = 0;
      const onProgress = (chunkLength?: number): void => {
        if (chunkLength) {
          length += chunkLength;
        }

        const progress = length / total;

        if (!didProgressBarFinish) {
          progressHandler({
            progress: { total, percent: progress, transferred: length },
            isComplete: total === length,
          });
          if (total === length) {
            didProgressBarFinish = true;
          }
        }
      };

      response.body.on('data', chunk => {
        onProgress(chunk.length);
      });

      response.body.on('end', () => {
        onProgress();
      });
    }

    return response;
  };
}

export async function downloadFileWithProgressTrackerAsync(
  url: string,
  outputPath: string,
  progressTrackerMessage: string | ((ratio: number, total: number) => string),
  progressTrackerCompletedMessage: string
): Promise<void> {
  Log.newLine();

  try {
    const response = await wrapFetchWithProgress()(
      url,
      {
        timeout: 1000 * 60 * 5, // 5 minutes
      },
      createProgressTracker({
        message: progressTrackerMessage,
        completedMessage: progressTrackerCompletedMessage,
      })
    );

    if (!response.ok) {
      throw new Error(`Failed to download file from ${formatUrlForLog(url)}`);
    }

    await pipeline(response.body, fs.createWriteStream(outputPath));
  } catch (error: any) {
    if (await fs.pathExists(outputPath)) {
      await fs.remove(outputPath);
    }
    throw error;
  }
}

/** Drops the query and fragment, which hold the credentials of a signed URL. */
function formatUrlForLog(url: string): string {
  try {
    const { origin, pathname } = new URL(url);
    return `${origin}${pathname}`;
  } catch {
    return url.split(/[?#]/)[0];
  }
}

const ZIP_FILE_SIGNATURE = Buffer.from([0x50, 0x4b, 0x03, 0x04]);

async function isZipFileAsync(filePath: string): Promise<boolean> {
  const file = await fs.promises.open(filePath, 'r');
  try {
    const header = Buffer.alloc(ZIP_FILE_SIGNATURE.length);
    const { bytesRead } = await file.read(header, 0, header.length, 0);
    return bytesRead === header.length && header.equals(ZIP_FILE_SIGNATURE);
  } finally {
    await file.close();
  }
}

async function maybeCacheAppAsync(appPath: string, cachedAppPath?: string): Promise<string> {
  if (cachedAppPath) {
    await fs.ensureDir(path.dirname(cachedAppPath));
    await fs.move(appPath, cachedAppPath);
    return cachedAppPath;
  }
  return appPath;
}

/**
 * Downloads an app: an APK, or a tarball that holds an `.app` or `.apk`. An APK is a zip file, so
 * the content decides the format, as a signed or redirecting URL need not end in `.apk`.
 */
export async function downloadAndMaybeExtractAppAsync(
  url: string,
  platform: AppPlatform,
  cachedAppPath?: string
): Promise<string> {
  const outputDir = path.join(getTmpDirectory(), uuidv4());
  await fs.promises.mkdir(outputDir, { recursive: true });
  const downloadDir = path.join(getTmpDirectory(), uuidv4());
  await fs.promises.mkdir(downloadDir, { recursive: true });
  const downloadPath = path.join(downloadDir, uuidv4());

  await downloadFileWithProgressTrackerAsync(
    url,
    downloadPath,
    (ratio, total) => `Downloading app (${formatBytes(total * ratio)} / ${formatBytes(total)})`,
    'Successfully downloaded app'
  );

  if (platform === AppPlatform.Android && (await isZipFileAsync(downloadPath))) {
    const apkFilePath = path.join(outputDir, `${uuidv4()}.apk`);
    await fs.move(downloadPath, apkFilePath);
    return await maybeCacheAppAsync(apkFilePath, cachedAppPath);
  }

  await tarExtractAsync(downloadPath, outputDir);
  const appPath = await getAppPathAsync(outputDir, platform === AppPlatform.Ios ? 'app' : 'apk');
  return await maybeCacheAppAsync(appPath, cachedAppPath);
}

export async function extractAppFromLocalArchiveAsync(
  appArchivePath: string,
  platform: AppPlatform
): Promise<string> {
  const outputDir = path.join(getTmpDirectory(), uuidv4());
  await fs.promises.mkdir(outputDir, { recursive: true });

  await tarExtractAsync(appArchivePath, outputDir);

  return await getAppPathAsync(outputDir, platform === AppPlatform.Android ? 'apk' : 'app');
}

async function getAppPathAsync(outputDir: string, applicationExtension: string): Promise<string> {
  const appFilePaths = await glob(`./**/*.${applicationExtension}`, {
    cwd: outputDir,
    onlyFiles: false,
  });

  if (appFilePaths.length === 0) {
    throw Error('Did not find any installable apps inside tarball.');
  }

  // App Clips are nested inside their containing iOS app and cannot be run independently.
  const installableAppPaths = appFilePaths.filter(
    filePath => !appFilePaths.some(parentPath => filePath.startsWith(`${parentPath}/`))
  );

  if (installableAppPaths.length === 1) {
    return path.join(outputDir, installableAppPaths[0]);
  }

  Log.newLine();
  Log.log('Detected multiple apps in the tarball:');
  Log.newLine();
  const { selectedFile } = await promptAsync({
    type: 'select',
    message: 'Select the app to run:',
    name: 'selectedFile',
    choices: [
      ...installableAppPaths.map(filePath => ({
        title: filePath,
        value: filePath,
      })),
    ],
  });

  return path.join(outputDir, selectedFile);
}

export async function tarExtractAsync(input: string, output: string): Promise<void> {
  try {
    if (process.platform !== 'win32') {
      await spawnAsync('tar', ['-xf', input, '-C', output], {
        stdio: 'inherit',
      });
      return;
    }
  } catch (error: any) {
    Log.warn(
      `Failed to extract tar using native tools, falling back on JS tar module. ${error.message}`
    );
  }
  Log.debug(`Extracting ${input} to ${output} using JS tar module`);
  // tar node module has previously had problems with big files, and seems to
  // be slower, so only use it as a backup.
  await extract({ file: input, cwd: output });
}
