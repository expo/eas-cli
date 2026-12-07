import downloadFile from '@expo/downloader';
import fs from 'fs/promises';
import path from 'path';

import { spawnAsync } from '../utils/shell/spawn';

const DOWNLOAD_TIMEOUT_MS = 60_000;
const DOWNLOAD_RETRIES = 1;
const BIN_PATH_IN_TARBALL = path.join('node_modules', 'eas-cli', 'bin', 'run');

export async function installEasCliTarballAsync({
  baseUrl,
  easCliDir,
  version,
}: {
  baseUrl: string;
  easCliDir: string;
  version: string;
}): Promise<string> {
  await fs.mkdir(easCliDir, { recursive: true });
  const partialDir = await fs.mkdtemp(path.join(easCliDir, `${version}.partial-`));
  try {
    const tarballPath = path.join(partialDir, 'eas-cli.tar.gz');
    await downloadFile(`${baseUrl}eas-cli/eas-cli-${version}.tar.gz`, tarballPath, {
      retry: DOWNLOAD_RETRIES,
      timeout: DOWNLOAD_TIMEOUT_MS,
    });
    await extractTarballAsync({ tarballPath, destinationDir: partialDir });
    await fs.rm(tarballPath);
    await fs.access(path.join(partialDir, BIN_PATH_IN_TARBALL));

    const installDir = path.join(easCliDir, version);
    await fs.rename(partialDir, installDir);
    return path.join(installDir, BIN_PATH_IN_TARBALL);
  } finally {
    await fs.rm(partialDir, { recursive: true, force: true });
  }
}

async function extractTarballAsync({
  tarballPath,
  destinationDir,
}: {
  tarballPath: string;
  destinationDir: string;
}): Promise<void> {
  await spawnAsync('tar', ['-xzf', tarballPath, '-C', destinationDir], { stdio: 'pipe' });
}
