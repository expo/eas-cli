import fs from 'fs-extra';
import path from 'path';

import { EasCommandError } from '../commandUtils/errors';
import Log from '../log';

function getRenamedFilename(filename: string, num: number): string {
  const ext = path.extname(filename);
  const basename = path.basename(filename, ext);
  return path.join(path.dirname(filename), `${basename}_OLD_${num}${ext}`);
}

export async function maybeRenameExistingFileAsync(
  projectDir: string,
  filename: string
): Promise<void> {
  const desiredFilePath = path.resolve(projectDir, filename);

  if (await fs.pathExists(desiredFilePath)) {
    let num = 1;
    while (await fs.pathExists(path.resolve(projectDir, getRenamedFilename(filename, num)))) {
      num++;
    }
    Log.log(
      `\nA file already exists at "${desiredFilePath}"\n  Renaming the existing file to ${getRenamedFilename(
        filename,
        num
      )}\n`
    );
    await fs.rename(desiredFilePath, path.resolve(projectDir, getRenamedFilename(filename, num)));
  }
}

/** Saves a file that only the current user can read. Returns the absolute path of the file. */
export async function saveCredentialsFileAsync(
  filePath: string,
  base64Content: string
): Promise<string> {
  const absolutePath = path.resolve(filePath);
  if ((await fs.pathExists(absolutePath)) && (await fs.stat(absolutePath)).isDirectory()) {
    throw new EasCommandError(`${absolutePath} is a directory. Use the path of a file.`);
  }
  await maybeRenameExistingFileAsync(path.dirname(absolutePath), path.basename(absolutePath));
  await fs.writeFile(absolutePath, base64Content, { encoding: 'base64', mode: 0o600 });
  return absolutePath;
}
