import { BuildJob, ManagedArtifactType, Platform, SystemError } from '@expo/eas-build-job';
import fg from 'fast-glob';
import fs from 'fs-extra';

import { BuildContext } from '../context';

const IOS_DEBUG_SYMBOLS_PATTERN = 'ios/build/*.app.dSYM.zip';
const ANDROID_MAPPING_FILE_PATTERN = 'android/app/build/outputs/mapping/*/mapping.txt';

// The largest mapping file Expo Observe processes, MAX_R8_MAPPING_FILE_SIZE_BYTES on the server.
const MAX_ANDROID_MAPPING_FILE_SIZE_BYTES = 256 * 1024 * 1024;

export function isDebugSymbolsUploadEnabled(ctx: BuildContext<BuildJob>): boolean {
  return !ctx.isLocal && ctx.job.experimental?.uploadDebugSymbols === true;
}

export async function maybeUploadDebugSymbolsAsync(ctx: BuildContext<BuildJob>): Promise<void> {
  if (!isDebugSymbolsUploadEnabled(ctx)) {
    return;
  }
  if (ctx.job.platform === Platform.IOS && ctx.job.simulator) {
    ctx.logger.info('Skipping the debug symbols upload: simulator builds have no dSYM archive.');
    return;
  }
  if (ctx.job.platform === Platform.ANDROID && ctx.job.developmentClient) {
    ctx.logger.info(
      'Skipping the debug symbols upload: development builds are not minified, so they have no mapping file.'
    );
    return;
  }

  try {
    const debugSymbolsPath =
      ctx.job.platform === Platform.IOS
        ? await findIosDebugSymbolsArchiveAsync(ctx)
        : await findAndroidMappingFileAsync(ctx);

    ctx.logger.info(`Uploading debug symbols: ${debugSymbolsPath}`);
    await ctx.uploadArtifact({
      artifact: {
        type: ManagedArtifactType.DEBUG_SYMBOLS,
        paths: [debugSymbolsPath],
      },
      logger: ctx.logger,
    });
  } catch (err: any) {
    ctx.logger.warn(
      `Failed to upload debug symbols, so native crashes from this build will not be symbolicated. ${err.message}`
    );
    ctx.markBuildPhaseHasWarnings();
  }
}

async function findIosDebugSymbolsArchiveAsync(ctx: BuildContext<BuildJob>): Promise<string> {
  const archivePaths = await fg(IOS_DEBUG_SYMBOLS_PATTERN, {
    absolute: true,
    cwd: ctx.getReactNativeProjectDirectory(),
    onlyFiles: true,
  });

  if (archivePaths.length === 0) {
    throw new SystemError(
      `The build did not generate a dSYM archive matching ${IOS_DEBUG_SYMBOLS_PATTERN}.`
    );
  }
  if (archivePaths.length > 1) {
    throw new SystemError(
      `Found multiple dSYM archives: ${archivePaths.join(', ')}. ` +
        'Refusing to upload debug symbols that may not match the application archive.'
    );
  }
  return archivePaths[0];
}

async function findAndroidMappingFileAsync(ctx: BuildContext<BuildJob>): Promise<string> {
  const mappingFilePaths = await fg(ANDROID_MAPPING_FILE_PATTERN, {
    absolute: true,
    cwd: ctx.getReactNativeProjectDirectory(),
    onlyFiles: true,
  });

  if (mappingFilePaths.length === 0) {
    throw new SystemError(
      `The build did not generate an R8 mapping file matching ${ANDROID_MAPPING_FILE_PATTERN}. ` +
        'Set android.enableMinifyInReleaseBuilds to true to minify release builds with R8.'
    );
  }
  if (mappingFilePaths.length > 1) {
    throw new SystemError(
      `Found multiple R8 mapping files: ${mappingFilePaths.join(', ')}. ` +
        'Refusing to upload debug symbols that may not match the application archive.'
    );
  }

  const mappingFilePath = mappingFilePaths[0];
  const { size } = await fs.stat(mappingFilePath);
  if (size > MAX_ANDROID_MAPPING_FILE_SIZE_BYTES) {
    throw new SystemError(
      `The R8 mapping file ${mappingFilePath} is ${formatMebibytes(size)}, ` +
        `and Expo Observe accepts at most ${formatMebibytes(MAX_ANDROID_MAPPING_FILE_SIZE_BYTES)}.`
    );
  }
  return mappingFilePath;
}

function formatMebibytes(bytes: number): string {
  return `${Math.ceil(bytes / (1024 * 1024))} MiB`;
}
