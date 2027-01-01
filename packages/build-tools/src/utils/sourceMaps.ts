import { BuildJob, ManagedArtifactType, Platform, SystemError } from '@expo/eas-build-job';
import { SourceMapSegment, decode, encode } from '@jridgewell/sourcemap-codec';
import fg from 'fast-glob';
import fs from 'fs-extra';
import path from 'path';

import { BuildContext } from '../context';

const ANDROID_SOURCE_MAP_PATTERN = 'android/**/build/generated/sourcemaps/react/**/*.map';
const SOURCE_MAP_UPLOAD_DIRECTORY = 'observe-source-maps';

/** Fields that Observe does not read. */
const UNUSED_SOURCE_MAP_FIELDS = [
  'x_facebook_sources',
  'x_google_ignoreList',
  'x_hermes_function_offsets',
];

/**
 * Decoded mappings take many times more memory than the string, and running out of memory would stop
 * the worker. This is twice the upload limit, and longer mappings are unlikely to fit under it after
 * compaction.
 */
const MAX_MAPPINGS_LENGTH = 40 * 1024 * 1024;

export function isSourceMapUploadEnabled(ctx: BuildContext<BuildJob>): boolean {
  return !ctx.isLocal && ctx.job.experimental?.uploadSourceMaps === true;
}

export async function resolveIosSourceMapPathAsync(ctx: BuildContext<BuildJob>): Promise<string> {
  const configuredPath = ctx.env.SOURCEMAP_FILE;
  const sourceMapPath = configuredPath
    ? path.resolve(ctx.getReactNativeProjectDirectory(), 'ios', configuredPath)
    : path.join(ctx.workingdir, SOURCE_MAP_UPLOAD_DIRECTORY, 'main.jsbundle.map');

  await fs.ensureDir(path.dirname(sourceMapPath));
  return sourceMapPath;
}

export async function maybeUploadSourceMapAsync(ctx: BuildContext<BuildJob>): Promise<void> {
  if (!isSourceMapUploadEnabled(ctx)) {
    return;
  }

  try {
    const sourceMapPath = await resolveSourceMapPathAsync(ctx);
    const compactSourceMapPath = await writeCompactSourceMapAsync(ctx, sourceMapPath);

    ctx.logger.info(`Uploading source map: ${sourceMapPath}`);
    await ctx.uploadArtifact({
      artifact: {
        type: ManagedArtifactType.SOURCE_MAP,
        paths: [compactSourceMapPath],
      },
      logger: ctx.logger,
    });
  } catch (err: any) {
    ctx.logger.warn({ err }, 'Failed to upload source map.');
    ctx.markBuildPhaseHasWarnings();
  }
}

async function resolveSourceMapPathAsync(ctx: BuildContext<BuildJob>): Promise<string> {
  if (ctx.job.platform === Platform.IOS) {
    const sourceMapPath = await resolveIosSourceMapPathAsync(ctx);
    if (!(await fs.pathExists(sourceMapPath))) {
      throw new SystemError(`The iOS source map was not generated at ${sourceMapPath}.`);
    }
    return sourceMapPath;
  }

  if (ctx.job.platform === Platform.ANDROID) {
    const projectDir = ctx.getReactNativeProjectDirectory();
    const sourceMapPaths = (
      await fg(ANDROID_SOURCE_MAP_PATTERN, {
        absolute: true,
        cwd: projectDir,
        onlyFiles: true,
      })
    ).filter(sourceMapPath => !isIntermediateAndroidSourceMap(sourceMapPath));

    if (sourceMapPaths.length === 0) {
      throw new SystemError('The Android build did not generate a final composed source map.');
    }
    if (sourceMapPaths.length > 1) {
      throw new SystemError(
        `Found multiple final Android source maps: ${sourceMapPaths.join(', ')}. ` +
          'Refusing to upload a source map that may not match the application archive.'
      );
    }
    return sourceMapPaths[0];
  }

  throw new SystemError('Source-map upload is not supported for this build platform.');
}

function isIntermediateAndroidSourceMap(sourceMapPath: string): boolean {
  return sourceMapPath.endsWith('.packager.map') || sourceMapPath.endsWith('.compiler.map');
}

async function writeCompactSourceMapAsync(
  ctx: BuildContext<BuildJob>,
  sourceMapPath: string
): Promise<string> {
  const sourceMap = JSON.parse(await fs.readFile(sourceMapPath, 'utf8')) as unknown;
  if (!isRecord(sourceMap) || sourceMap.version !== 3) {
    throw new SystemError(`Invalid source map at ${sourceMapPath}.`);
  }

  removeSourcesContent(sourceMap);
  compactSourceMap(sourceMap);

  const uploadDirectory = path.join(ctx.workingdir, SOURCE_MAP_UPLOAD_DIRECTORY);
  const uploadPath = path.join(uploadDirectory, `${ctx.job.platform}.map`);
  await fs.ensureDir(uploadDirectory);
  await fs.writeFile(uploadPath, JSON.stringify(sourceMap), 'utf8');
  return uploadPath;
}

/**
 * Remove `sourcesContent` at every depth. It holds the application source text, which must never
 * reach EAS storage.
 */
function removeSourcesContent(value: unknown): void {
  if (Array.isArray(value)) {
    for (const child of value) {
      removeSourcesContent(child);
    }
    return;
  }
  if (!isRecord(value)) {
    return;
  }

  delete value.sourcesContent;
  for (const child of Object.values(value)) {
    removeSourcesContent(child);
  }
}

/**
 * Keep only what Observe needs to turn a bundle position into a source file, line and column, so that
 * the maps of larger apps fit under the upload limit. Function names come from the reported stack
 * trace, not from the map.
 */
function compactSourceMap(sourceMap: Record<string, unknown>): void {
  for (const field of UNUSED_SOURCE_MAP_FIELDS) {
    delete sourceMap[field];
  }
  if (typeof sourceMap.mappings === 'string') {
    sourceMap.names = [];
    sourceMap.mappings = compactMappings(sourceMap.mappings);
  }
  if (Array.isArray(sourceMap.sections)) {
    for (const section of sourceMap.sections) {
      if (isRecord(section) && isRecord(section.map)) {
        compactSourceMap(section.map);
      }
    }
  }
}

/**
 * Remove names, and segments that repeat the source position of the segment before them. A lookup
 * uses the closest segment at or before the position, so it gives the same result without them.
 * Hermes maps have many, because consecutive bytecode positions often share a source position.
 *
 * The result can differ only at a generated column that has several segments, when the first of them
 * is a repeated one. The Metro and Hermes maps that we tested have no such segments.
 */
function compactMappings(mappings: string): string {
  if (mappings.length > MAX_MAPPINGS_LENGTH) {
    throw new SystemError(
      `The source map is too large to upload: its mappings have ${mappings.length} characters, ` +
        `and the limit is ${MAX_MAPPINGS_LENGTH}.`
    );
  }

  const lines = decode(mappings).map(segments => {
    const compactSegments: SourceMapSegment[] = [];
    for (const segment of segments) {
      const previous = compactSegments.at(-1);
      if (!previous || !hasSameSourcePosition(previous, segment)) {
        compactSegments.push(
          segment.length === 1 ? segment : [segment[0], segment[1], segment[2], segment[3]]
        );
      }
    }
    return compactSegments;
  });
  return encode(lines);
}

function hasSameSourcePosition(a: SourceMapSegment, b: SourceMapSegment): boolean {
  if (a.length === 1 || b.length === 1) {
    return a.length === b.length;
  }
  return a[1] === b[1] && a[2] === b[2] && a[3] === b[3];
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}
