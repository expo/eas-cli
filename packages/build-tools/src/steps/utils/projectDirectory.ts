import { BuildStepContext } from '@expo/steps';
import path from 'node:path';

export interface ProjectLocation {
  projectDirectory: string;
  baseDirectory: string;
  isBaseDirectorySetByStep?: boolean;
  repositoryDirectory: string;
}

export function locateProjectInWorkingDirectory({
  workingDirectory,
  global,
}: BuildStepContext): ProjectLocation {
  return {
    projectDirectory: workingDirectory,
    baseDirectory: global.defaultWorkingDirectory,
    repositoryDirectory: global.projectTargetDirectory,
  };
}

export function resolveProjectDirectory(
  { workingDirectory, global }: BuildStepContext,
  projectDirectory: string | undefined
): string {
  if (!projectDirectory) {
    return workingDirectory;
  }
  return path.isAbsolute(projectDirectory)
    ? path.join(global.projectTargetDirectory, projectDirectory)
    : path.join(workingDirectory, projectDirectory);
}

export function pathFromRepositoryRoot(repositoryDirectory: string, absolutePath: string): string {
  return `/${path.relative(repositoryDirectory, absolutePath)}`;
}

export function describeHowToSetProjectDirectory({
  baseDirectory,
  isBaseDirectorySetByStep,
  repositoryDirectory,
}: ProjectLocation): string {
  const [base, shortBase] = isBaseDirectorySetByStep
    ? ['the "working_directory" of the step', 'that directory']
    : ["the app's base directory", 'the base directory'];
  return `"project_directory" is read from ${base}, which is "${pathFromRepositoryRoot(repositoryDirectory, baseDirectory)}". Set "project_directory" to a path relative to ${shortBase}, or to a path from the repository root that starts with "/".`;
}
