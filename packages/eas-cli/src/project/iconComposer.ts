import spawnAsync from '@expo/spawn-async';
import crypto from 'crypto';
import fs from 'fs-extra';
import path from 'path';

/** Text files, whose line endings Git can change on checkout (for example on Windows). */
const TEXT_FILE_EXTENSIONS = new Set(['.json', '.svg']);

/** A send of SIGTERM that ictool ignores is followed by SIGKILL after this time. */
const KILL_DELAY_MS = 2_000;

/**
 * Whether the file says nothing about the icon: hidden files that macOS or editors add, such as
 * `.DS_Store` and `._icon.json`, and editor backups. A build server's checkout has none of them.
 */
function isIgnoredFileName(name: string): boolean {
  return name.startsWith('.') || name.endsWith('~');
}

/** Whether the path is an Xcode `.icon` file, which is a directory. */
export async function isIconComposerFileAsync(filePath: string): Promise<boolean> {
  if (path.extname(filePath).toLowerCase() !== '.icon') {
    return false;
  }
  try {
    return (
      (await fs.stat(filePath)).isDirectory() &&
      (await fs.stat(path.join(filePath, 'icon.json'))).isFile()
    );
  } catch {
    return false;
  }
}

/** SHA-256 hashes of the layer images in `Assets/` of the `.icon` file, sorted by file path. */
export async function getIconComposerAssetHashesAsync(iconPath: string): Promise<string[]> {
  const fileHashes = await hashFilesAsync(path.join(iconPath, 'Assets'));
  return Object.keys(fileHashes)
    .sort()
    .map(relativePath => fileHashes[relativePath]);
}

/** A hash of all files of the `.icon` file, including its colors and effects in icon.json. */
export async function getIconComposerFingerprintAsync(iconPath: string): Promise<string> {
  const fileHashes = await hashFilesAsync(iconPath);
  const hash = crypto.createHash('sha256');
  for (const relativePath of Object.keys(fileHashes).sort()) {
    hash.update(`${relativePath}\0${fileHashes[relativePath]}\n`);
  }
  return hash.digest('hex');
}

let ictoolPathPromise: Promise<string | null> | null = null;

/** ictool in the standalone Icon Composer app, which can be installed without Xcode. */
const STANDALONE_ICTOOL_PATH = '/Applications/Icon Composer.app/Contents/Executables/ictool';

/**
 * The path of ictool, the command-line tool of Icon Composer: in the selected Xcode (26 and
 * later), else in the standalone Icon Composer app. It is only on macOS.
 */
export async function getIctoolPathAsync(): Promise<string | null> {
  if (!ictoolPathPromise) {
    ictoolPathPromise = findIctoolAsync();
  }
  return await ictoolPathPromise;
}

async function findIctoolAsync(): Promise<string | null> {
  if (process.platform !== 'darwin') {
    return null;
  }
  try {
    const { stdout } = await spawnAsync('xcode-select', ['-p']);
    const xcodeIctoolPath = path.join(
      stdout.trim(),
      '..',
      'Applications',
      'Icon Composer.app',
      'Contents',
      'Executables',
      'ictool'
    );
    if (await fs.pathExists(xcodeIctoolPath)) {
      return xcodeIctoolPath;
    }
  } catch {
    // No Xcode is selected.
  }
  return (await fs.pathExists(STANDALONE_ICTOOL_PATH)) ? STANDALONE_ICTOOL_PATH : null;
}

/**
 * Draw the default iOS appearance of the `.icon` file as a 1024 px PNG, as the home screen shows it
 * in light mode: already cut to the iOS squircle, with transparent corners (alpha 0) and the
 * Liquid Glass edge highlight. Use this, not `actool`, whose output is a full square.
 */
export async function exportIconComposerImageAsync(
  ictoolPath: string,
  { iconPath, outputPath, signal }: { iconPath: string; outputPath: string; signal?: AbortSignal }
): Promise<void> {
  signal?.throwIfAborted();
  const promise = spawnAsync(ictoolPath, [
    iconPath,
    '--export-image',
    '--output-file',
    outputPath,
    '--platform',
    'iOS',
    '--rendition',
    'Default',
    '--width',
    '1024',
    '--height',
    '1024',
    '--scale',
    '1',
  ]);
  let onAbort: (() => void) | undefined;
  const aborted = new Promise<never>((_, reject) => {
    onAbort = () => {
      promise.child.kill();
      // A child that ignores SIGTERM must not keep the process alive.
      setTimeout(() => promise.child.kill('SIGKILL'), KILL_DELAY_MS).unref();
      reject(signal?.reason);
    };
    signal?.addEventListener('abort', onAbort, { once: true });
  });
  // The process exits on abort, so its rejection is handled by the race below or not needed.
  aborted.catch(() => {});
  promise.catch(() => {});
  try {
    await Promise.race([promise, aborted]);
  } finally {
    if (onAbort) {
      signal?.removeEventListener('abort', onAbort);
    }
  }
  if (!(await fs.pathExists(outputPath))) {
    throw new Error(`ictool did not export an image from ${iconPath}`);
  }
}

/** SHA-256 hashes of all files in the directory, by path relative to it. */
async function hashFilesAsync(dir: string): Promise<Record<string, string>> {
  const hashes: Record<string, string> = {};
  async function visitAsync(relativeDir: string): Promise<void> {
    let entries: fs.Dirent[];
    try {
      entries = await fs.readdir(path.join(dir, relativeDir), { withFileTypes: true });
    } catch {
      return;
    }
    entries.sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0));
    for (const entry of entries) {
      const relativePath = path.join(relativeDir, entry.name);
      if (entry.isDirectory()) {
        if (!isIgnoredFileName(entry.name)) {
          await visitAsync(relativePath);
        }
      } else if (!isIgnoredFileName(entry.name)) {
        let contents = await fs.readFile(path.join(dir, relativePath));
        if (TEXT_FILE_EXTENSIONS.has(path.extname(entry.name).toLowerCase())) {
          contents = Buffer.from(contents.toString('utf8').replace(/\r\n/g, '\n'), 'utf8');
        }
        hashes[relativePath.split(path.sep).join('/')] = crypto
          .createHash('sha256')
          .update(contents)
          .digest('hex');
      }
    }
  }
  await visitAsync('');
  return hashes;
}
