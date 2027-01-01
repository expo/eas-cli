import { ExpoConfig } from '@expo/config';
import crypto from 'crypto';
import fs from 'fs-extra';
import path from 'path';

import { Client as VcsClient } from '../vcs/vcs';

const IMAGE_EXTENSIONS = new Set(['.png', '.jpg', '.jpeg', '.webp']);

/** Bump when the fingerprint changes, so that every project gets its icon again once. */
const FINGERPRINT_VERSION = 'v1';

/** The app's icon. */
export interface AppIcon {
  /** The app config field that the icon came from. */
  field: string;
  /** The image. */
  path: string;
}

/** Roles of AppIconSourceFileInput in `app.requestAppIconSync`. */
export type AppIconSourceFileRole = 'ICON';

export interface AppIconSource {
  /** Changes when the icon changes. expo.dev stores it with the project icon. */
  fingerprint: string;
  /** Lets expo.dev tell a template icon without an upload. */
  sourceFiles: { role: AppIconSourceFileRole; sha256: string }[];
}

/**
 * The app's icon, or null. The app config wins: `icon`, `ios.icon` (an image or its `light`
 * variant), then `android.icon`.
 *
 * Files that builds do not include (by `.gitignore` or `.easignore` in `vcsClient`) are skipped, so
 * that a laptop and a build server choose the same icon. Whether the icon is a template icon is for
 * expo.dev to decide.
 */
export async function findAppIconAsync(
  projectDir: string,
  exp: ExpoConfig,
  { vcsClient }: { vcsClient?: VcsClient } = {}
): Promise<AppIcon | null> {
  const isIgnored = vcsClient ? createVcsIgnoreFilter(vcsClient) : async () => false;
  const isUsableAsync = async (filePath: string | null): Promise<boolean> =>
    !!filePath &&
    IMAGE_EXTENSIONS.has(path.extname(filePath).toLowerCase()) &&
    (await isFileAsync(filePath)) &&
    !(await isIgnored(filePath).catch(() => false));

  const iosIcon = exp.ios?.icon;
  const appConfigIcons: [string, unknown][] = [
    ['icon', exp.icon],
    ['ios.icon', typeof iosIcon === 'object' && iosIcon ? iosIcon.light : iosIcon],
    ['android.icon', exp.android?.icon],
  ];
  for (const [field, value] of appConfigIcons) {
    const iconPath = resolveLocalPath(projectDir, value);
    if (await isUsableAsync(iconPath)) {
      return { field, path: iconPath! };
    }
  }
  return null;
}

/** The fingerprint and source file hashes of the icon. */
export async function getAppIconSourceAsync(icon: AppIcon): Promise<AppIconSource> {
  const sourceFiles: AppIconSource['sourceFiles'] = [
    { role: 'ICON', sha256: await hashFileAsync(icon.path) },
  ];
  const lines = sourceFiles.map(({ role, sha256 }) => `${role}:${sha256}`);
  return { fingerprint: `${FINGERPRINT_VERSION}:${sha256(lines.join('\n'))}`, sourceFiles };
}

/** Whether builds leave the file out, for example because of `.gitignore` or `.easignore`. */
function createVcsIgnoreFilter(vcsClient: VcsClient): (filePath: string) => Promise<boolean> {
  let rootPathPromise: Promise<string> | undefined;
  return async filePath => {
    rootPathPromise ??= vcsClient.getRootPathAsync();
    const relativePath = path.relative(await rootPathPromise, filePath);
    if (relativePath.startsWith('..') || path.isAbsolute(relativePath)) {
      return false;
    }
    return await vcsClient.isFileIgnoredAsync(relativePath.split(path.sep).join('/'));
  };
}

function resolveLocalPath(projectDir: string, value: unknown): string | null {
  // Remote URLs are not app icon files.
  if (typeof value !== 'string' || !value || /^[a-z][a-z0-9+.-]+:\/\//i.test(value)) {
    return null;
  }
  return path.resolve(projectDir, value);
}

async function hashFileAsync(filePath: string): Promise<string> {
  return sha256(await fs.readFile(filePath));
}

function sha256(contents: string | Buffer): string {
  return crypto.createHash('sha256').update(contents).digest('hex');
}

async function isFileAsync(filePath: string): Promise<boolean> {
  try {
    return (await fs.stat(filePath)).isFile();
  } catch {
    return false;
  }
}
