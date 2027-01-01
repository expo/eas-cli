import { UserError } from '@expo/eas-build-job';
import { bunyan } from '@expo/logger';
import {
  BuildFunction,
  BuildStepEnv,
  BuildStepInput,
  BuildStepInputValueTypeName,
  BuildStepOutput,
} from '@expo/steps';
import fg from 'fast-glob';
import path from 'node:path';

import { runGradleCommand } from '../../utils/android/gradle';
import { ensureGradleWrapperAsync } from '../../utils/android/gradleWrapper';
import {
  ProjectLocation,
  locateProjectInWorkingDirectory,
  pathFromRepositoryRoot,
} from '../../utils/projectDirectory';

const STEP_NAME = 'Build with Gradle';

export function createBuildGradleProjectBuildFunction(): BuildFunction {
  return new BuildFunction({
    namespace: 'eas',
    id: 'build_gradle_project',
    name: STEP_NAME,
    __metricsId: 'eas/build_gradle_project',
    inputProviders: [
      BuildStepInput.createProvider({
        id: 'command',
        required: true,
        allowedValueTypeName: BuildStepInputValueTypeName.STRING,
      }),
      BuildStepInput.createProvider({
        id: 'application_archive_path',
        required: false,
        allowedValueTypeName: BuildStepInputValueTypeName.STRING,
      }),
      BuildStepInput.createProvider({
        id: 'init_script_path',
        required: false,
        allowedValueTypeName: BuildStepInputValueTypeName.STRING,
      }),
    ],
    outputProviders: [BuildStepOutput.createProvider({ id: 'artifact_paths', required: true })],
    fn: async (stepsCtx, { inputs, outputs, env }) => {
      const location = locateProjectInWorkingDirectory(stepsCtx);
      const command = inputs.command.value as string;
      const initScriptPath = inputs.init_script_path.value as string | undefined;
      await runGradleBuildAsync(location, {
        gradleCommand: initScriptPath ? `--init-script "${initScriptPath}" ${command}` : command,
        env,
        logger: stepsCtx.logger,
      });

      const applicationArchivePath = inputs.application_archive_path.value as string | undefined;
      const artifactPaths = await findBuildOutputsAsync(location, applicationArchivePath);
      if (artifactPaths.length === 0) {
        throw createNoBuildOutputError(location, applicationArchivePath);
      }
      stepsCtx.logger.info(
        `Found ${artifactPaths.length} build ${
          artifactPaths.length === 1 ? 'artifact' : 'artifacts'
        }:\n${artifactPaths
          .map(artifactPath => path.relative(location.repositoryDirectory, artifactPath))
          .join('\n')}`
      );
      outputs.artifact_paths.set(artifactPaths.join('\n'));
    },
  });
}

export async function runGradleBuildAsync(
  location: ProjectLocation,
  { gradleCommand, env, logger }: { gradleCommand: string; env: BuildStepEnv; logger: bunyan }
): Promise<void> {
  await ensureGradleWrapperAsync(location, { logger });
  try {
    await runGradleCommand({
      logger,
      gradleCommand,
      androidDir: location.projectDirectory,
      env,
    });
  } catch (err) {
    throw new UserError(
      'GRADLE_BUILD_FAILED',
      `The Gradle build failed. The errors are in the "${STEP_NAME}" step: Gradle prints the cause after "What went wrong".`,
      { cause: err }
    );
  }
}

async function findBuildOutputsAsync(
  { projectDirectory, repositoryDirectory }: ProjectLocation,
  applicationArchivePath: string | undefined
): Promise<string[]> {
  return (
    await fg(applicationArchivePath?.replace(/^\/+/, './') ?? '**/build/outputs/**/*.{apk,aab}', {
      cwd: isFromRepositoryRoot(applicationArchivePath) ? repositoryDirectory : projectDirectory,
      absolute: true,
    })
  ).sort();
}

export function createNoBuildOutputError(
  { projectDirectory, repositoryDirectory }: ProjectLocation,
  applicationArchivePath: string | undefined
): UserError {
  const searchedDirectory = `"${pathFromRepositoryRoot(repositoryDirectory, projectDirectory)}" (a path from the repository root)`;
  return new UserError(
    'GRADLE_NO_BUILD_OUTPUT',
    applicationArchivePath
      ? `The Gradle build finished, but EAS found no file that matches "application_archive_path" ("${applicationArchivePath}"), read from ${
          isFromRepositoryRoot(applicationArchivePath) ? 'the repository root' : searchedDirectory
        }. "application_archive_path" is read from "project_directory", or from the repository root when it starts with "/". Set it to the path of the ".apk" or ".aab" file that the build writes, or to a glob pattern that matches it.`
      : `The Gradle build finished, but EAS found no ".apk" and no ".aab" file in a "build/outputs" directory under ${searchedDirectory}. Check that "gradle_command" runs a task that packages an application, such as "assembleRelease" or "bundleRelease". If the project changes the build directory of Gradle, set "application_archive_path" to the path of the artifact, relative to "project_directory", or from the repository root when it starts with "/".`
  );
}

function isFromRepositoryRoot(applicationArchivePath: string | undefined): boolean {
  return applicationArchivePath !== undefined && path.isAbsolute(applicationArchivePath);
}
