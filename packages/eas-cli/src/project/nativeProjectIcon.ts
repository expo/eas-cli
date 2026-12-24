import fs from 'fs-extra';
import path from 'path';

/**
 * Finds the app icon of native projects by their files, not by the language or framework of the
 * app, so it works for Swift and Objective-C Xcode projects, Kotlin and Java Gradle projects, and
 * the `ios` and `android` directories of React Native apps.
 */

/** Directories that hold dependencies, build output, or editor state, never the app's icon. */
const SKIPPED_DIRECTORY_NAMES = new Set([
  'node_modules',
  'Pods',
  'Carthage',
  'DerivedData',
  'build',
  'intermediates',
  'generated',
  'xcuserdata',
  'vendor',
  'dist',
  'coverage',
  'web-build',
]);
const MAX_SEARCH_DEPTH = 6;
const MAX_SEARCHED_DIRECTORIES = 5000;

/** Android density qualifiers, largest first. */
const ANDROID_DENSITIES = ['xxxhdpi', 'xxhdpi', 'xhdpi', 'hdpi', 'mdpi', 'ldpi'];
const ANDROID_IMAGE_EXTENSIONS = ['.png', '.webp', '.jpg', '.jpeg'];

export interface NativeProjectIcon {
  /** The icon's path relative to the project directory. */
  field: string;
  path: string;
  /** Set when the icon is an Xcode `.icon` file. */
  iconComposer?: true;
}

interface NativeProjectFiles {
  /** Values of ASSETCATALOG_COMPILER_APPICON_NAME in Release build configurations. */
  releaseAppIconNames: string[];
  /** Values of ASSETCATALOG_COMPILER_APPICON_NAME in other build configurations. */
  otherAppIconNames: string[];
  /** Xcode `.icon` files. */
  iconComposerFiles: string[];
  /** `.appiconset` directories in asset catalogs. */
  appIconSets: string[];
  /** `src/main` directories of Gradle modules that have an AndroidManifest.xml. */
  androidMainSourceSets: string[];
}

/**
 * The app icons of all native projects in the project directory, wherever they are: Apple icons
 * first, because they are the largest (1024 px), then Android icons.
 */
export async function findNativeProjectIconsAsync(
  projectDir: string,
  { signal }: { signal?: AbortSignal } = {}
): Promise<NativeProjectIcon[]> {
  const files = await searchNativeProjectFilesAsync(projectDir, signal);
  return [
    ...(await findAppleIconsAsync(projectDir, files)),
    ...(await findAndroidIconsAsync(projectDir, files)),
  ];
}

/**
 * For each name that an Xcode project uses as its app icon (ASSETCATALOG_COMPILER_APPICON_NAME,
 * `AppIcon` by default), Release names first: the `.icon` files, then the largest image of the
 * icon sets with that name.
 */
async function findAppleIconsAsync(
  projectDir: string,
  files: NativeProjectFiles
): Promise<NativeProjectIcon[]> {
  const names = [...new Set([...files.releaseAppIconNames, ...files.otherAppIconNames])];
  const icons: NativeProjectIcon[] = [];
  for (const name of names.length > 0 ? names : ['AppIcon']) {
    for (const iconPath of files.iconComposerFiles) {
      if (path.basename(iconPath, path.extname(iconPath)) === name) {
        icons.push({
          field: path.relative(projectDir, iconPath),
          path: iconPath,
          iconComposer: true,
        });
      }
    }
    for (const iconSetDir of files.appIconSets) {
      if (path.basename(iconSetDir, '.appiconset') !== name) {
        continue;
      }
      const imagePath = await findLargestIconSetImageAsync(iconSetDir);
      if (imagePath) {
        icons.push({ field: path.relative(projectDir, imagePath), path: imagePath });
      }
    }
  }
  return icons;
}

/**
 * For each Gradle module with an AndroidManifest.xml (app modules first): the Play Store icon that
 * Android Studio's Image Asset tool writes next to the manifest, else the launcher icon that the
 * manifest's `android:icon` names, at the largest density.
 */
async function findAndroidIconsAsync(
  projectDir: string,
  files: NativeProjectFiles
): Promise<NativeProjectIcon[]> {
  const icons: NativeProjectIcon[] = [];
  for (const mainDir of await sortAppModulesFirstAsync(files.androidMainSourceSets)) {
    const icon = await readManifestIconAsync(mainDir);
    const imagePaths = [
      path.join(mainDir, `${icon.name}-playstore.png`),
      ...ANDROID_DENSITIES.flatMap(density =>
        ANDROID_IMAGE_EXTENSIONS.map(extension =>
          path.join(mainDir, 'res', `${icon.type}-${density}`, `${icon.name}${extension}`)
        )
      ),
    ];
    for (const imagePath of imagePaths) {
      if (await isFileAsync(imagePath)) {
        icons.push({ field: path.relative(projectDir, imagePath), path: imagePath });
        break;
      }
    }
  }
  return icons;
}

async function searchNativeProjectFilesAsync(
  projectDir: string,
  signal: AbortSignal | undefined
): Promise<NativeProjectFiles> {
  const files: NativeProjectFiles = {
    releaseAppIconNames: [],
    otherAppIconNames: [],
    iconComposerFiles: [],
    appIconSets: [],
    androidMainSourceSets: [],
  };
  let searchedDirectories = 0;
  const queue: { dir: string; depth: number }[] = [{ dir: projectDir, depth: 0 }];
  while (queue.length > 0 && searchedDirectories < MAX_SEARCHED_DIRECTORIES) {
    signal?.throwIfAborted();
    const { dir, depth } = queue.shift()!;
    searchedDirectories++;
    let entries: fs.Dirent[];
    try {
      entries = await fs.readdir(dir, { withFileTypes: true });
    } catch {
      continue;
    }
    // Sort by code unit, not by locale, so that every machine finds the icons in the same order.
    entries.sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0));
    for (const entry of entries) {
      const entryPath = path.join(dir, entry.name);
      if (entry.isFile()) {
        if (
          entry.name === 'AndroidManifest.xml' &&
          path.basename(dir) === 'main' &&
          path.basename(path.dirname(dir)) === 'src'
        ) {
          files.androidMainSourceSets.push(dir);
        }
        continue;
      }
      if (!entry.isDirectory() || entry.name.startsWith('.')) {
        continue;
      }
      const extension = path.extname(entry.name);
      if (extension === '.xcodeproj') {
        const { release, other } = await readAppIconNamesAsync(entryPath);
        files.releaseAppIconNames.push(...release);
        files.otherAppIconNames.push(...other);
      } else if (extension === '.icon') {
        files.iconComposerFiles.push(entryPath);
      } else if (extension === '.xcassets') {
        const children = await fs.readdir(entryPath).catch(() => [] as string[]);
        for (const child of children.sort()) {
          if (child.endsWith('.appiconset')) {
            files.appIconSets.push(path.join(entryPath, child));
          }
        }
      } else if (
        !SKIPPED_DIRECTORY_NAMES.has(entry.name) &&
        extension !== '.xcworkspace' &&
        depth < MAX_SEARCH_DEPTH
      ) {
        queue.push({ dir: entryPath, depth: depth + 1 });
      }
    }
  }
  return files;
}

/**
 * The app icon names of the build configurations of an Xcode project, Release first, so that a
 * debug icon such as `AppIcon-Dev` does not win.
 */
async function readAppIconNamesAsync(
  xcodeProjectPath: string
): Promise<{ release: string[]; other: string[] }> {
  const names = { release: [] as string[], other: [] as string[] };
  let pbxproj: string;
  try {
    pbxproj = await fs.readFile(path.join(xcodeProjectPath, 'project.pbxproj'), 'utf8');
  } catch {
    return names;
  }
  // Each object runs to the next `isa`. Values can contain `}`, for example `${PODS_ROOT}`.
  for (const block of pbxproj.split('isa = XCBuildConfiguration;').slice(1)) {
    const object = block.split(/\bisa = /)[0];
    const configurationNames = [...object.matchAll(/^\s*name = "?([^";]+)"?;/gm)];
    const configurationName = configurationNames[configurationNames.length - 1]?.[1];
    const name = object.match(/\bASSETCATALOG_COMPILER_APPICON_NAME = "?([^";]+)"?;/)?.[1];
    // A variable such as $(APP_ICON_NAME) or ${APP_ICON_NAME} names no icon set found here.
    if (name && !/\$[({]/.test(name)) {
      (configurationName === 'Release' ? names.release : names.other).push(name);
    }
  }
  return names;
}

/** Puts the modules whose Gradle build applies the Android application plugin first. */
async function sortAppModulesFirstAsync(mainDirs: string[]): Promise<string[]> {
  const isAppModule = await Promise.all(
    mainDirs.map(async mainDir => {
      const moduleDir = path.dirname(path.dirname(mainDir));
      for (const buildFile of ['build.gradle', 'build.gradle.kts']) {
        try {
          const contents = await fs.readFile(path.join(moduleDir, buildFile), 'utf8');
          if (/com\.android\.application|android[.-]application/.test(contents)) {
            return true;
          }
        } catch {}
      }
      return false;
    })
  );
  return [
    ...mainDirs.filter((_, i) => isAppModule[i]),
    ...mainDirs.filter((_, i) => !isAppModule[i]),
  ];
}

/** The default launcher icon of Android Studio and React Native projects. */
const DEFAULT_ANDROID_ICON = { type: 'mipmap', name: 'ic_launcher' };

/**
 * The resource that the manifest's `android:icon` names. The value can be a placeholder such as
 * `${appIcon}`, set by `manifestPlaceholders` in the module's Gradle build file.
 */
async function readManifestIconAsync(mainDir: string): Promise<{ type: string; name: string }> {
  let value: string | undefined;
  try {
    const manifest = await fs.readFile(path.join(mainDir, 'AndroidManifest.xml'), 'utf8');
    value = manifest.match(/<application\b[^>]*>/s)?.[0].match(/android:icon="([^"]+)"/)?.[1];
  } catch {}

  const placeholder = value?.match(/^\$\{(\w+)\}$/)?.[1];
  if (placeholder) {
    value = undefined;
    const moduleDir = path.dirname(path.dirname(mainDir));
    for (const buildFile of ['build.gradle', 'build.gradle.kts']) {
      try {
        const contents = await fs.readFile(path.join(moduleDir, buildFile), 'utf8');
        value ??= contents.match(
          new RegExp(`${placeholder}\\W+["'](@(?:mipmap|drawable)/[\\w.]+)["']`)
        )?.[1];
      } catch {}
    }
  }

  const resource = value?.match(/^@(mipmap|drawable)\/([\w.]+)$/);
  return resource ? { type: resource[1], name: resource[2] } : DEFAULT_ANDROID_ICON;
}

async function findLargestIconSetImageAsync(iconSetDir: string): Promise<string | null> {
  let contents: { images?: { filename?: unknown; size?: unknown; scale?: unknown }[] };
  try {
    contents = await fs.readJson(path.join(iconSetDir, 'Contents.json'));
  } catch {
    return null;
  }
  let largest: { imagePath: string; pixels: number } | null = null;
  for (const image of contents.images ?? []) {
    if (typeof image.filename !== 'string') {
      continue;
    }
    const imagePath = path.join(iconSetDir, image.filename);
    const points = typeof image.size === 'string' ? parseFloat(image.size) : NaN;
    const scale = typeof image.scale === 'string' ? parseFloat(image.scale) : 1;
    const pixels = (Number.isNaN(points) ? 0 : points) * (Number.isNaN(scale) ? 1 : scale);
    if ((!largest || pixels > largest.pixels) && (await isFileAsync(imagePath))) {
      largest = { imagePath, pixels };
    }
  }
  return largest?.imagePath ?? null;
}

async function isFileAsync(filePath: string): Promise<boolean> {
  try {
    return (await fs.stat(filePath)).isFile();
  } catch {
    return false;
  }
}
