import downloadFile from '@expo/downloader';
import fs from 'fs/promises';
import path from 'path';

import { getErrorMessage } from '../utils/getErrorMessage';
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
  const tarballUrl = `${baseUrl}/eas-cli/eas-cli-${version}.tar.gz`;
  try {
    return await installAsync({ tarballUrl, easCliDir, version });
  } catch (error) {
    throw new Error(`Failed to install ${tarballUrl}: ${getErrorMessage(error)}`);
  }
}

async function installAsync({
  tarballUrl,
  easCliDir,
  version,
}: {
  tarballUrl: string;
  easCliDir: string;
  version: string;
}): Promise<string> {
  await fs.mkdir(easCliDir, { recursive: true });
  const tmpDir = await fs.mkdtemp(path.join(easCliDir, `${version}.`));
  try {
    const tarballPath = path.join(tmpDir, 'eas-cli.tar.gz');
    await downloadFile(tarballUrl, tarballPath, {
      retry: DOWNLOAD_RETRIES,
      timeout: DOWNLOAD_TIMEOUT_MS,
    });
    await extractTarballAsync({ tarballPath, destinationDir: tmpDir });
    await fs.rm(tarballPath);
    await fs.access(path.join(tmpDir, BIN_PATH_IN_TARBALL));

    const installDir = path.join(easCliDir, version);
    const binPath = path.join(installDir, BIN_PATH_IN_TARBALL);
    try {
      await fs.rename(tmpDir, installDir);
    } catch (error: any) {
      if (error.code !== 'ENOTEMPTY' && error.code !== 'EEXIST') {
        throw error;
      }
    }
    return binPath;
  } finally {
    await fs.rm(tmpDir, { recursive: true, force: true });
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
