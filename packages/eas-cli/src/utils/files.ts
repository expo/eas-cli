import fs from 'fs-extra';
import path from 'path';

import Log from '../log';

function getRenamedFilename(filename: string, num: number): string {
  const ext = path.extname(filename);
  const basename = path.basename(filename, ext);
  return `${basename}_OLD_${num}${ext}`;
}

/**
 * Saves a file that contains secrets, so only the current user gets access to it. An existing file
 * at the path keeps its content and gets a new name. Returns the absolute path.
 */
export async function writePrivateFileAsync(filename: string, data: Buffer): Promise<string> {
  const filePath = path.resolve(filename);
  await maybeRenameExistingFileAsync(filePath);
  await fs.writeFile(filePath, data, { mode: 0o600 });
  return filePath;
}

async function maybeRenameExistingFileAsync(filePath: string): Promise<void> {
  // Do not rename a directory. The write to this path then fails and changes nothing.
  if (!(await fs.pathExists(filePath)) || !(await fs.stat(filePath)).isFile()) {
    return;
  }
  const directory = path.dirname(filePath);
  let num = 1;
  while (await fs.pathExists(path.join(directory, getRenamedFilename(filePath, num)))) {
    num++;
  }
  const newFilename = getRenamedFilename(filePath, num);
  Log.log(
    `\nA file already exists at "${filePath}"\n  Renaming the existing file to ${newFilename}\n`
  );
  await fs.rename(filePath, path.join(directory, newFilename));
}
