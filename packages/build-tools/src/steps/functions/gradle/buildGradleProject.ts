import { UserError } from '@expo/eas-build-job';
import { bunyan } from '@expo/logger';
import {
  BuildFunction,
  BuildStepEnv,
  BuildStepInput,
  BuildStepInputValueTypeName,
  BuildStepOutput,
} from '@expo/steps';
import path from 'node:path';

import { runGradleCommand } from '../../utils/android/gradle';
import { ensureGradleWrapperAsync } from '../../utils/android/gradleWrapper';
import {
  AppPath,
  describeMissingApp,
  findAppFilesAsync,
  resolveAppPathInProject,
} from '../../utils/appBuild/appPath';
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
        stepName: STEP_NAME,
        env,
        logger: stepsCtx.logger,
      });

      const applicationArchivePath = inputs.application_archive_path.value as string | undefined;
      const appPath = applicationArchivePath
        ? resolveAppPathInProject(applicationArchivePath, '"application_archive_path"', location)
        : undefined;
      const artifactPaths = await findBuildOutputsAsync(location, appPath);
      if (artifactPaths.length === 0) {
        throw createNoBuildOutputError(location, appPath);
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
  {
    gradleCommand,
    stepName,
    env,
    extraEnv,
    logger,
  }: {
    gradleCommand: string;
    stepName: string;
    env: BuildStepEnv;
    extraEnv?: BuildStepEnv;
    logger: bunyan;
  }
): Promise<void> {
  await ensureGradleWrapperAsync(location, { logger });
  try {
    await runGradleCommand({
      logger,
      gradleCommand,
      androidDir: location.projectDirectory,
      env,
      extraEnv,
    });
  } catch (err) {
    throw new UserError(
      'GRADLE_BUILD_FAILED',
      `The Gradle build failed. The errors are in the "${stepName}" step: Gradle prints the cause after "What went wrong".`,
      { cause: err }
    );
  }
}

export async function findBuildOutputsAsync(
  { projectDirectory }: ProjectLocation,
  appPath: AppPath | undefined
): Promise<string[]> {
  return await findAppFilesAsync(
    appPath ?? { value: '**/build/outputs/**/*.{apk,aab}', directory: projectDirectory }
  );
}

export function createNoBuildOutputError(
  location: ProjectLocation,
  appPath: AppPath | undefined
): UserError {
  return new UserError(
    'GRADLE_NO_BUILD_OUTPUT',
    appPath
      ? `The Gradle build finished, but ${describeMissingApp(appPath, location)} Set ${appPath.settingLabel} to the path of the ".apk" or ".aab" file that the build writes, or to a glob pattern that matches it.`
      : `The Gradle build finished, but EAS found no ".apk" and no ".aab" file in a "build/outputs" directory under "${pathFromRepositoryRoot(location.repositoryDirectory, location.projectDirectory)}" (a path from the repository root). Check that "gradle_command" runs a task that packages an application, such as "assembleRelease" or "bundleRelease". If the project changes the build directory of Gradle, set "application_archive_path" to the path of the artifact, relative to "project_directory", or from the repository root when it starts with "/".`
  );
}
