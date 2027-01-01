import { ExpoConfig } from '@expo/config';
import crypto from 'crypto';
import fs from 'fs-extra';
import path from 'path';

import { renderAdaptiveIconAsync, resolveBackgroundColor } from './adaptiveIcon';
import { Client as VcsClient } from '../vcs/vcs';

const IMAGE_EXTENSIONS = new Set(['.png', '.jpg', '.jpeg', '.webp']);

/** Bump when the fingerprint changes, so that every project gets its icon again once. */
const FINGERPRINT_VERSION = 'v1';

/** The app's icon: one image or an Android adaptive icon. */
export interface AppIcon {
  /** The app config field that the icon came from. */
  field: string;
  /** The image, or the foreground layer of an adaptive icon. */
  path: string;
  adaptiveIcon?: { backgroundImagePath: string | null; backgroundColor: string | null };
}

/** Roles of AppIconSourceFileInput in `app.requestAppIconSync`. */
export type AppIconSourceFileRole = 'ICON' | 'FOREGROUND' | 'BACKGROUND';

export interface AppIconSource {
  /** Changes when the icon changes. expo.dev stores it with the project icon. */
  fingerprint: string;
  /** Lets expo.dev tell a template icon without an upload. */
  sourceFiles: { role: AppIconSourceFileRole; sha256: string }[];
}

/**
 * The app's icon, or null. The app config wins: `icon`, `ios.icon` (an image or its `light`
 * variant), `android.icon`, then `android.adaptiveIcon`.
 *
 * Files that builds do not include (by `.gitignore` or `.easignore` in `vcsClient`) are skipped, so that
 * a laptop and a build server choose the same icon. Whether the icon is a template icon is for
 * expo.dev to decide.
 */
export async function findAppIconAsync(
  projectDir: string,
  exp: ExpoConfig,
  { vcsClient }: { vcsClient?: VcsClient } = {}
): Promise<AppIcon | null> {
  const isIgnored = vcsClient ? createVcsIgnoreFilter(vcsClient) : async () => false;
  const isUsableAsync = async (filePath: string | null, kind: 'image' | 'png'): Promise<boolean> =>
    !!filePath &&
    (kind === 'png'
      ? path.extname(filePath).toLowerCase() === '.png'
      : IMAGE_EXTENSIONS.has(path.extname(filePath).toLowerCase())) &&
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
    if (await isUsableAsync(iconPath, 'image')) {
      return { field, path: iconPath! };
    }
  }

  const adaptiveIcon = exp.android?.adaptiveIcon;
  const foregroundImagePath = resolveLocalPath(projectDir, adaptiveIcon?.foregroundImage);
  // EAS CLI draws adaptive icons from PNG layers only.
  if (await isUsableAsync(foregroundImagePath, 'png')) {
    const backgroundImagePath = resolveLocalPath(projectDir, adaptiveIcon?.backgroundImage);
    // A background image that cannot be drawn would give an icon that does not match the app.
    if (adaptiveIcon?.backgroundImage && !(await isUsableAsync(backgroundImagePath, 'png'))) {
      return null;
    }
    return {
      field: 'android.adaptiveIcon',
      path: foregroundImagePath!,
      adaptiveIcon: {
        backgroundImagePath,
        backgroundColor: adaptiveIcon?.backgroundColor ?? null,
      },
    };
  }

  return null;
}

/**
 * The fingerprint and source file hashes of the icon. They come from the source files, not from
 * the uploaded image, because EAS CLI draws the image of an adaptive icon, and that can change
 * between versions.
 */
export async function getAppIconSourceAsync(icon: AppIcon): Promise<AppIconSource> {
  let sourceFiles: AppIconSource['sourceFiles'];
  // Details that are not files, for example the background color of an adaptive icon.
  let extra: string | null = null;
  if (icon.adaptiveIcon) {
    const { backgroundImagePath, backgroundColor } = icon.adaptiveIcon;
    sourceFiles = [{ role: 'FOREGROUND', sha256: await hashFileAsync(icon.path) }];
    if (backgroundImagePath) {
      sourceFiles.push({ role: 'BACKGROUND', sha256: await hashFileAsync(backgroundImagePath) });
    }
    // The color as drawn, so that `#FFF`, `#ffffff`, and no color give the same fingerprint.
    extra = `backgroundColor:${resolveBackgroundColor(backgroundColor).join(',')}`;
  } else {
    sourceFiles = [{ role: 'ICON', sha256: await hashFileAsync(icon.path) }];
  }
  const lines = sourceFiles.map(({ role, sha256 }) => `${role}:${sha256}`);
  const fingerprint = sha256((extra === null ? lines : [...lines, extra]).join('\n'));
  return { fingerprint: `${FINGERPRINT_VERSION}:${fingerprint}`, sourceFiles };
}

/**
 * Write the image to upload into `outputDir` and return its path. A plain image is used as it is.
 * An adaptive icon is drawn from its layers.
 */
export async function prepareAppIconImageAsync(
  icon: AppIcon,
  { outputDir }: { outputDir: string }
): Promise<string> {
  if (!icon.adaptiveIcon) {
    return icon.path;
  }
  const imagePath = path.join(outputDir, `app-icon-${crypto.randomUUID()}.png`);
  await fs.ensureDir(outputDir);
  try {
    await fs.writeFile(
      imagePath,
      await renderAdaptiveIconAsync({ foregroundImagePath: icon.path, ...icon.adaptiveIcon })
    );
  } catch (error) {
    await fs.remove(imagePath).catch(() => {});
    throw error;
  }
  return imagePath;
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
