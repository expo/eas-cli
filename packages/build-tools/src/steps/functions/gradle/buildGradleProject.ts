import { UserError } from '@expo/eas-build-job';
import {
  BuildFunction,
  BuildStepInput,
  BuildStepInputValueTypeName,
  BuildStepOutput,
} from '@expo/steps';
import fg from 'fast-glob';
import path from 'node:path';

import { runGradleCommand } from '../../utils/android/gradle';
import { ensureGradleWrapperAsync } from '../../utils/android/gradleWrapper';
import { pathFromRepositoryRoot } from '../../utils/projectDirectory';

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
      const projectDirectory = stepsCtx.workingDirectory;
      const repositoryDirectory = stepsCtx.global.projectTargetDirectory;
      await ensureGradleWrapperAsync(stepsCtx);

      const command = inputs.command.value as string;
      const initScriptPath = inputs.init_script_path.value as string | undefined;
      try {
        await runGradleCommand({
          logger: stepsCtx.logger,
          gradleCommand: initScriptPath ? `--init-script "${initScriptPath}" ${command}` : command,
          androidDir: projectDirectory,
          env,
        });
      } catch (err) {
        throw new UserError(
          'GRADLE_BUILD_FAILED',
          `The Gradle build failed. The errors are in the "${STEP_NAME}" step: Gradle prints the cause after "What went wrong".`,
          { cause: err }
        );
      }

      const applicationArchivePath = inputs.application_archive_path.value as string | undefined;
      const isFromRepositoryRoot =
        applicationArchivePath !== undefined && path.isAbsolute(applicationArchivePath);
      const artifactPaths = (
        await fg(
          applicationArchivePath?.replace(/^\/+/, './') ?? '**/build/outputs/**/*.{apk,aab}',
          {
            cwd: isFromRepositoryRoot ? repositoryDirectory : projectDirectory,
            absolute: true,
          }
        )
      ).sort();
      if (artifactPaths.length === 0) {
        const searchedDirectory = `"${pathFromRepositoryRoot(repositoryDirectory, projectDirectory)}" (a path from the repository root)`;
        throw new UserError(
          'GRADLE_NO_BUILD_OUTPUT',
          applicationArchivePath
            ? `The Gradle build finished, but EAS found no file that matches "application_archive_path" ("${applicationArchivePath}"), read from ${
                isFromRepositoryRoot ? 'the repository root' : searchedDirectory
              }. "application_archive_path" is read from "project_directory", or from the repository root when it starts with "/". Set it to the path of the ".apk" or ".aab" file that the build writes, or to a glob pattern that matches it.`
            : `The Gradle build finished, but EAS found no ".apk" and no ".aab" file in a "build/outputs" directory under ${searchedDirectory}. Check that "gradle_command" runs a task that packages an application, such as "assembleRelease" or "bundleRelease". If the project changes the build directory of Gradle, set "application_archive_path" to the path of the artifact, relative to "project_directory", or from the repository root when it starts with "/".`
        );
      }
      stepsCtx.logger.info(
        `Found ${artifactPaths.length} build ${
          artifactPaths.length === 1 ? 'artifact' : 'artifacts'
        }:\n${artifactPaths
          .map(artifactPath => path.relative(repositoryDirectory, artifactPath))
          .join('\n')}`
      );
      outputs.artifact_paths.set(artifactPaths.join('\n'));
    },
  });
}
