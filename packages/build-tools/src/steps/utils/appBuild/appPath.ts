import { BuildJob } from '@expo/eas-build-job';
import fg from 'fast-glob';
import fs from 'node:fs';
import path from 'node:path';

import { ProjectLocation, pathFromRepositoryRoot } from '../projectDirectory';

export interface AppPath {
  settingLabel: string;
  value: string;
  directory: string;
  rule: string;
}

export function resolveAppPathInProject(
  value: string,
  settingLabel: string,
  { projectDirectory, repositoryDirectory }: ProjectLocation
): AppPath {
  return {
    settingLabel,
    value,
    directory: path.isAbsolute(value) ? repositoryDirectory : projectDirectory,
    rule: '"application_archive_path" is read from "project_directory", or from the repository root when it starts with "/".',
  };
}

export function resolveAppPathInWorkingDirectory(
  value: string,
  settingLabel: string,
  { baseDirectory }: ProjectLocation
): AppPath {
  return {
    settingLabel,
    value,
    directory: path.isAbsolute(value) ? '/' : baseDirectory,
    rule: 'A relative path starts at the working directory of the step. A path that starts with "/" is a full path on the build machine.',
  };
}

export function resolveAppPathOfJob(
  { builder, applicationArchivePath }: BuildJob,
  location: ProjectLocation
): AppPath | undefined {
  if (!applicationArchivePath) {
    return undefined;
  }
  return builder
    ? resolveAppPathInProject(
        applicationArchivePath,
        '"application_archive_path" in "params"',
        location
      )
    : resolveAppPathInWorkingDirectory(
        applicationArchivePath,
        '"applicationArchivePath" in eas.json',
        location
      );
}

export async function findAppFilesAsync(
  { value, directory }: Pick<AppPath, 'value' | 'directory'>,
  { onlyFiles = true }: { onlyFiles?: boolean } = {}
): Promise<string[]> {
  const files = await fg(value.replace(/^\/+/, './'), {
    cwd: directory,
    absolute: true,
    onlyFiles,
  });
  return files.length > 0
    ? files.sort()
    : findPathWithGlobCharacters(path.join(directory, value), { onlyFiles });
}

function findPathWithGlobCharacters(
  appPath: string,
  { onlyFiles }: { onlyFiles: boolean }
): string[] {
  const stats = fs.statSync(appPath, { throwIfNoEntry: false });
  return stats && (stats.isFile() || !onlyFiles) ? [appPath] : [];
}

export function describeMissingApp(
  { settingLabel, value, directory, rule }: AppPath,
  { repositoryDirectory }: ProjectLocation
): string {
  const stats = fs.statSync(path.join(directory, value), { throwIfNoEntry: false });
  return stats?.isDirectory()
    ? `${settingLabel} ("${value}") is a directory.`
    : `EAS found no file that matches ${settingLabel} ("${value}")${describeStartOfPath(value, { directory, repositoryDirectory })}. ${rule}`;
}

function describeStartOfPath(
  value: string,
  { directory, repositoryDirectory }: { directory: string; repositoryDirectory: string }
): string {
  if (directory === '/') {
    return '';
  }
  return path.isAbsolute(value)
    ? ', read from the repository root'
    : `, read from "${pathFromRepositoryRoot(repositoryDirectory, directory)}" (a path from the repository root)`;
}
