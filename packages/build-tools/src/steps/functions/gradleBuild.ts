import { UserError } from '@expo/eas-build-job';
import { BuildFunction, BuildStepOutput } from '@expo/steps';
import { partition } from 'lodash';
import fs from 'node:fs';
import path from 'node:path';

import {
  createNoBuildOutputError,
  findBuildOutputsAsync,
  runGradleBuildAsync,
} from './gradle/buildGradleProject';
import { resolveAppPathInProject, resolveAppPathOfJob } from '../utils/appBuild/appPath';
import { getSharedStepResults } from '../utils/appBuild/results';
import {
  GRADLE_SETTING_INPUT_IDS,
  createOptionalInputProviders,
  readInput,
  requireAndroidJob,
  resolveGradleSettings,
  resolveUpdatesEnv,
} from '../utils/appBuild/settings';

const STEP_ID = 'eas/gradle_build';

export function createGradleBuildBuildFunction(): BuildFunction {
  return new BuildFunction({
    namespace: 'eas',
    id: 'gradle_build',
    name: 'Build with Gradle',
    __metricsId: STEP_ID,
    rejectsUnknownInputs: true,
    inputProviders: createOptionalInputProviders([
      ...GRADLE_SETTING_INPUT_IDS,
      'application_archive_path',
      'resolved_eas_update_runtime_version',
    ]),
    outputProviders: [
      BuildStepOutput.createProvider({ id: 'application_archive_path', required: true }),
    ],
    fn: async (stepsCtx, { inputs, outputs, env }) => {
      const { global, logger } = stepsCtx;
      const job = requireAndroidJob(stepsCtx, STEP_ID);
      const { location, gradleCommand } = resolveGradleSettings(stepsCtx, job, inputs);
      const requestedPath = readInput(inputs, 'application_archive_path');
      const appPath = requestedPath
        ? resolveAppPathInProject(requestedPath, '"application_archive_path"', location)
        : resolveAppPathOfJob(job, location);

      const statesBefore = await readFileStatesAsync(
        await findBuildOutputsAsync(location, appPath)
      );
      await runGradleBuildAsync(location, {
        gradleCommand,
        stepName: STEP_ID,
        env,
        extraEnv: resolveUpdatesEnv(inputs),
        logger,
      });

      const files = await findBuildOutputsAsync(location, appPath);
      if (files.length === 0) {
        throw createNoBuildOutputError(location, appPath);
      }
      const statesAfter = await readFileStatesAsync(files);
      const [applicationArchivePaths, otherFiles] = requestedPath
        ? [files, []]
        : partition(files, file => statesAfter.get(file) !== statesBefore.get(file));
      const toRepositoryPaths = (paths: string[]): string[] =>
        paths.map(file => path.relative(location.repositoryDirectory, file));
      if (applicationArchivePaths.length === 0) {
        throw new UserError(
          'GRADLE_NO_NEW_BUILD_OUTPUT',
          `"${gradleCommand}" finished, but it wrote no new app. These files were there before: ${toRepositoryPaths(otherFiles).join(', ')}. Set "application_archive_path" in "with" to the app that you want.`
        );
      }

      logger.info(
        `App files in the output:\n${toRepositoryPaths(applicationArchivePaths).join('\n')}`
      );
      if (otherFiles.length > 0) {
        logger.info(
          `These files were there before "${gradleCommand}" ran, so they are not in the output:\n${toRepositoryPaths(otherFiles).join('\n')}`
        );
      }
      getSharedStepResults(global).compiledApps.push({ files: applicationArchivePaths });
      outputs.application_archive_path.set(applicationArchivePaths.join('\n'));
    },
  });
}

async function readFileStatesAsync(files: string[]): Promise<Map<string, string>> {
  return new Map(
    await Promise.all(
      files.map(async (file): Promise<[string, string]> => {
        const { mtimeMs, size, ino } = await fs.promises.stat(file);
        return [file, [mtimeMs, size, ino].join(':')];
      })
    )
  );
}
