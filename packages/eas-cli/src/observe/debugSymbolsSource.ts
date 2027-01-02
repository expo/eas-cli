import spawnAsync from '@expo/spawn-async';
import fs from 'fs-extra';
import os from 'node:os';
import path from 'node:path';

import { EasCommandError } from '../commandUtils/errors';

export const MAX_DEBUG_SYMBOLS_ZIP_BYTES = 1024 * 1024 * 1024;
export const MAX_DEBUG_SYMBOLS_MAPPING_BYTES = 256 * 1024 * 1024;

export type DebugSymbolsSourceKind = 'zip' | 'mapping';

export interface DebugSymbolsSource {
  kind: DebugSymbolsSourceKind;
  /** The file to upload. */
  filePath: string;
  /** The file name to register with the upload. */
  filename: string;
  cleanupAsync: () => Promise<void>;
}

export async function prepareDebugSymbolsSourceAsync(
  sourcePath: string,
  {
    onZipping,
  }: {
    onZipping?: (directoryName: string) => void;
  } = {}
): Promise<DebugSymbolsSource> {
  const absolutePath = path.resolve(sourcePath);
  if (!(await fs.pathExists(absolutePath))) {
    throw new EasCommandError(`The path ${sourcePath} does not exist.`);
  }
  const stat = await fs.stat(absolutePath);

  if (stat.isFile()) {
    const isZip = path.extname(absolutePath).toLowerCase() === '.zip';
    return {
      kind: isZip ? 'zip' : 'mapping',
      filePath: absolutePath,
      filename: path.basename(absolutePath),
      cleanupAsync: async () => {},
    };
  }

  if (!stat.isDirectory()) {
    throw new EasCommandError(`The path ${sourcePath} is not a file or a directory.`);
  }

  const { bundles, zipName, displayName } = await resolveDirectoryAsync(absolutePath);
  if (process.platform !== 'darwin') {
    throw new EasCommandError(
      `Zipping a directory needs macOS. Create a .zip of the .dSYM bundles and pass its path with --path.`
    );
  }

  onZipping?.(displayName);
  const temporaryDirectory = await fs.mkdtemp(path.join(os.tmpdir(), 'eas-debug-symbols-'));
  const cleanupAsync = async (): Promise<void> => {
    await fs.remove(temporaryDirectory);
  };
  const zipPath = path.join(temporaryDirectory, zipName);
  try {
    await zipBundlesAsync(bundles, {
      zipPath,
      stagingDirectory: path.join(temporaryDirectory, 'staging'),
    });
  } catch (error: any) {
    await cleanupAsync();
    throw new EasCommandError(
      `Failed to zip the .dSYM bundles from ${sourcePath}: ${error.stderr || error.message}\nCheck that the bundles are readable and that the disk has free space, or create a .zip yourself and pass its path with --path.`
    );
  }
  return { kind: 'zip', filePath: zipPath, filename: zipName, cleanupAsync };
}

async function zipBundlesAsync(
  bundles: string[],
  { zipPath, stagingDirectory }: { zipPath: string; stagingDirectory: string }
): Promise<void> {
  // Without the --no flags, ditto adds AppleDouble "._" files next to the DWARF binaries.
  const dittoFlags = ['-c', '-k', '--norsrc', '--noextattr', '--noqtn', '--noacl'];
  if (bundles.length === 1) {
    await spawnAsync('ditto', [...dittoFlags, '--keepParent', bundles[0], zipPath]);
    return;
  }
  for (const bundle of bundles) {
    await fs.copy(bundle, path.join(stagingDirectory, path.basename(bundle)));
  }
  await spawnAsync('ditto', [...dittoFlags, stagingDirectory, zipPath]);
}

interface DirectoryToZip {
  bundles: string[];
  zipName: string;
  displayName: string;
}

async function resolveDirectoryAsync(directory: string): Promise<DirectoryToZip> {
  const name = path.basename(directory);
  const lowerName = name.toLowerCase();

  if (isDsymName(name)) {
    return { bundles: [directory], zipName: `${name}.zip`, displayName: name };
  }

  if (lowerName.endsWith('.xcarchive')) {
    const dSymsDirectory = path.join(directory, 'dSYMs');
    if (!(await fs.pathExists(dSymsDirectory))) {
      throw new EasCommandError(
        `${name} has no dSYMs folder. Archive the app with debug symbols enabled, or pass the .dSYM bundles or a .zip of them.`
      );
    }
    const bundles = await findDsymBundlesAsync(dSymsDirectory);
    if (bundles.length === 0) {
      throw new EasCommandError(
        `${name} has no .dSYM bundle in its dSYMs folder. Archive the app with debug symbols enabled, or pass the .dSYM bundles or a .zip of them.`
      );
    }
    assertUniqueBundleNames(bundles);
    const archiveName = name.slice(0, -'.xcarchive'.length);
    return { bundles, zipName: `${archiveName}.dSYMs.zip`, displayName: name };
  }

  const bundles = await findDsymBundlesAsync(directory);
  if (bundles.length === 0) {
    throw new EasCommandError(
      `${name} is not a debug symbols source. Pass a .zip of .dSYM bundles, a .dSYM or .xcarchive directory, a directory that contains .dSYM bundles, or an Android R8 mapping file.`
    );
  }
  assertUniqueBundleNames(bundles);
  return { bundles, zipName: `${name}.dSYMs.zip`, displayName: name };
}

function isDsymName(name: string): boolean {
  return name.toLowerCase().endsWith('.dsym');
}

async function findDsymBundlesAsync(directory: string): Promise<string[]> {
  const entries = await fs.readdir(directory, { withFileTypes: true });
  const bundles: string[] = [];
  for (const entry of entries.sort((a, b) => a.name.localeCompare(b.name))) {
    if (!entry.isDirectory()) {
      continue;
    }
    const entryPath = path.join(directory, entry.name);
    if (isDsymName(entry.name)) {
      bundles.push(entryPath);
    } else {
      bundles.push(...(await findDsymBundlesAsync(entryPath)));
    }
  }
  return bundles;
}

function assertUniqueBundleNames(bundles: string[]): void {
  const pathsByName = new Map<string, string>();
  for (const bundle of bundles) {
    const key = path.basename(bundle).toLowerCase();
    const first = pathsByName.get(key);
    if (first) {
      throw new EasCommandError(
        `Found two .dSYM bundles named ${path.basename(bundle)}: ${first} and ${bundle}. They would overwrite each other in the zip. Pass a narrower --path that contains only one of them.`
      );
    }
    pathsByName.set(key, bundle);
  }
}

export function assertDebugSymbolsSizeWithinLimit(
  kind: DebugSymbolsSourceKind,
  sizeBytes: number
): void {
  const limit = kind === 'zip' ? MAX_DEBUG_SYMBOLS_ZIP_BYTES : MAX_DEBUG_SYMBOLS_MAPPING_BYTES;
  if (sizeBytes > limit) {
    throw new EasCommandError(
      `The ${kind === 'zip' ? 'zip' : 'mapping'} file is ${formatMegabytes(sizeBytes)}, which is over the limit of ${formatMegabytes(limit)}.`
    );
  }
}

function formatMegabytes(bytes: number): string {
  return `${(bytes / (1024 * 1024)).toFixed(1)} MiB (${bytes} bytes)`;
}
