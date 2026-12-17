import { ExpoConfig } from '@expo/config';
import crypto from 'crypto';
import fs from 'fs-extra';
import path from 'path';

import { renderAdaptiveIconAsync, resolveBackgroundColor } from './adaptiveIcon';
import {
  exportIconComposerImageAsync,
  getIconComposerAssetHashesAsync,
  getIconComposerFingerprintAsync,
  getIctoolPathAsync,
  isIconComposerFileAsync,
} from './iconComposer';
import { findNativeProjectIconsAsync } from './nativeProjectIcon';
import { Client as VcsClient } from '../vcs/vcs';

const IMAGE_EXTENSIONS = new Set(['.png', '.jpg', '.jpeg', '.webp']);

/** expo.dev accepts at most this many source files. */
const MAX_SOURCE_FILES = 50;

/** Bump when the fingerprint changes, so that every project gets its icon again once. */
const FINGERPRINT_VERSION = 'v1';

/** The app's icon: one image, an Android adaptive icon, or an Xcode `.icon` file. */
export interface AppIcon {
  /** Where the icon came from: an app config field, or a path in a native project. */
  field: string;
  /** The image, the foreground layer of an adaptive icon, or the `.icon` directory. */
  path: string;
  adaptiveIcon?: { backgroundImagePath: string | null; backgroundColor: string | null };
  iconComposer?: true;
}

/** Roles of AppIconSourceFileInput in `app.requestAppIconSync`. */
export type AppIconSourceFileRole = 'ICON' | 'FOREGROUND' | 'BACKGROUND' | 'ICON_COMPOSER_ASSET';

export interface AppIconSource {
  /** Changes when the icon changes. expo.dev stores it with the project icon. */
  fingerprint: string;
  /** Lets expo.dev tell a template icon without an upload. */
  sourceFiles: { role: AppIconSourceFileRole; sha256: string }[];
}

/**
 * The app's icon, or null. The app config wins: `icon`, `ios.icon` (an image, its `light` variant,
 * or a `.icon` file), `android.icon`, then `android.adaptiveIcon`. Only when the app config sets no
 * icon, the Xcode and Android projects are searched, so that fully native apps have an icon too.
 *
 * Files that builds do not include (by `.gitignore` or `.easignore` in `vcsClient`) are skipped, so that
 * a laptop and a build server choose the same icon. Whether the icon is a template icon is for
 * expo.dev to decide.
 */
export async function findAppIconAsync(
  projectDir: string,
  exp: ExpoConfig,
  {
    vcsClient,
    signal,
  }: {
    vcsClient?: VcsClient;
    /** Stops the search of native projects. */
    signal?: AbortSignal;
  } = {}
): Promise<AppIcon | null> {
  const isIgnored = vcsClient ? createVcsIgnoreFilter(vcsClient) : async () => false;
  const isUsableAsync = async (
    filePath: string | null,
    kind: 'image' | 'png' | 'icon'
  ): Promise<boolean> =>
    !!filePath &&
    (kind === 'icon'
      ? await isIconComposerFileAsync(filePath)
      : (kind === 'png'
          ? path.extname(filePath).toLowerCase() === '.png'
          : IMAGE_EXTENSIONS.has(path.extname(filePath).toLowerCase())) &&
        (await isFileAsync(filePath))) &&
    !(await isIgnored(kind === 'icon' ? path.join(filePath, 'icon.json') : filePath).catch(
      () => false
    ));

  const iosIcon = exp.ios?.icon;
  const appConfigIcons: [string, unknown][] = [
    ['icon', exp.icon],
    ['ios.icon', typeof iosIcon === 'object' && iosIcon ? iosIcon.light : iosIcon],
    ['android.icon', exp.android?.icon],
  ];
  for (const [field, value] of appConfigIcons) {
    const iconPath = resolveLocalPath(projectDir, value);
    if (await isUsableAsync(iconPath, 'icon')) {
      return { field, path: iconPath!, iconComposer: true };
    }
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

  // Any icon field, even one that EAS CLI cannot use, means that the app config sets the icon.
  const appConfigSetsAnIcon = [exp.icon, exp.ios?.icon, exp.android?.icon, adaptiveIcon].some(
    value => value !== undefined && value !== null
  );
  if (appConfigSetsAnIcon) {
    return null;
  }
  for (const icon of await findNativeProjectIconsAsync(projectDir, { signal })) {
    if (await isUsableAsync(icon.path, icon.iconComposer ? 'icon' : 'image')) {
      return icon;
    }
  }
  return null;
}

/**
 * The fingerprint and source file hashes of the icon, or null when expo.dev cannot accept them: a
 * `.icon` file without layer images, or with more than MAX_SOURCE_FILES of them.
 *
 * They come from the source files, not from the uploaded image, because EAS CLI or Icon Composer draws the image of an adaptive icon or a
 * `.icon` file, and that can change between versions. No Icon Composer is needed, so every machine
 * gets the same fingerprint.
 */
export async function getAppIconSourceAsync(icon: AppIcon): Promise<AppIconSource | null> {
  let sourceFiles: AppIconSource['sourceFiles'];
  // Details that are not files, for example the background color of an adaptive icon.
  let extra: string | null = null;
  if (icon.iconComposer) {
    sourceFiles = (await getIconComposerAssetHashesAsync(icon.path)).map(sha256 => ({
      role: 'ICON_COMPOSER_ASSET' as const,
      sha256,
    }));
    if (sourceFiles.length === 0 || sourceFiles.length > MAX_SOURCE_FILES) {
      return null;
    }
    // icon.json holds the colors and effects, which change the icon too.
    extra = `iconComposer:${await getIconComposerFingerprintAsync(icon.path)}`;
  } else if (icon.adaptiveIcon) {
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

/** Thrown when a `.icon` file needs Icon Composer, which is not installed. */
export class IconComposerUnavailableError extends Error {}

/**
 * Write the image to upload into `outputDir` and return its path. A plain image is used as it is.
 * An adaptive icon is drawn from its layers, and a `.icon` file is exported with Icon Composer
 * (macOS with Xcode 26 or later only).
 */
export async function prepareAppIconImageAsync(
  icon: AppIcon,
  { outputDir, signal }: { outputDir: string; signal?: AbortSignal }
): Promise<string> {
  if (!icon.adaptiveIcon && !icon.iconComposer) {
    return icon.path;
  }
  const imagePath = path.join(outputDir, `app-icon-${crypto.randomUUID()}.png`);
  await fs.ensureDir(outputDir);
  try {
    await writeAppIconImageAsync(icon, imagePath, signal);
  } catch (error) {
    await fs.remove(imagePath).catch(() => {});
    throw error;
  }
  return imagePath;
}

async function writeAppIconImageAsync(
  icon: AppIcon,
  imagePath: string,
  signal: AbortSignal | undefined
): Promise<void> {
  if (icon.adaptiveIcon) {
    await fs.writeFile(
      imagePath,
      await renderAdaptiveIconAsync({ foregroundImagePath: icon.path, ...icon.adaptiveIcon })
    );
  } else {
    const ictoolPath = await getIctoolPathAsync();
    if (!ictoolPath) {
      throw new IconComposerUnavailableError(
        'Exporting an Xcode .icon file needs Icon Composer, which comes with Xcode 26 and later on macOS.'
      );
    }
    await exportIconComposerImageAsync(ictoolPath, {
      iconPath: icon.path,
      outputPath: imagePath,
      signal,
    });
  }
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
