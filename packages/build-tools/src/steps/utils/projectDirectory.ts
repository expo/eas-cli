import path from 'node:path';

export function pathFromRepositoryRoot(repositoryDirectory: string, absolutePath: string): string {
  return `/${path.relative(repositoryDirectory, absolutePath)}`;
}

export function describeHowToSetProjectDirectory({
  baseDirectory,
  repositoryDirectory,
}: {
  baseDirectory: string;
  repositoryDirectory: string;
}): string {
  return `"project_directory" is read from the app's base directory, which is "${pathFromRepositoryRoot(repositoryDirectory, baseDirectory)}". Set "project_directory" to a path relative to the base directory, or to a path from the repository root that starts with "/".`;
}
