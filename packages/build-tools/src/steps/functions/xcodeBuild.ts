import { UserError } from '@expo/eas-build-job';
import { bunyan } from '@expo/logger';
import { BuildFunction, BuildStepGlobalContext, BuildStepOutput } from '@expo/steps';
import fg from 'fast-glob';
import { findLast, isEqual } from 'lodash';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

import { ExportOptions, buildXcodeProjectAsync } from './xcode/buildXcodeProject';
import { DetectedXcodeProject, detectXcodeProjectAsync } from './xcode/detectXcodeProject';
import { removeLogsOfEarlierXcodeBuildAsync } from '../../ios/xcodeBuildLogs';
import { getSharedStepResults } from '../utils/appBuild/results';
import {
  XCODE_SETTING_INPUT_IDS,
  createOptionalInputProviders,
  requireIosJob,
  resolveUpdatesEnv,
  resolveXcodeSettings,
} from '../utils/appBuild/settings';

const STEP_ID = 'eas/xcode_build';

export function createXcodeBuildBuildFunction(): BuildFunction {
  return new BuildFunction({
    namespace: 'eas',
    id: 'xcode_build',
    name: 'Build with Xcode',
    __metricsId: STEP_ID,
    rejectsUnknownInputs: true,
    inputProviders: createOptionalInputProviders([
      ...XCODE_SETTING_INPUT_IDS,
      'resolved_eas_update_runtime_version',
    ]),
    outputProviders: [
      BuildStepOutput.createProvider({ id: 'application_archive_path', required: true }),
    ],
    fn: async (stepsCtx, { inputs, outputs, env }) => {
      const { global, logger, workingDirectory } = stepsCtx;
      const job = requireIosJob(stepsCtx, STEP_ID);
      const settings = resolveXcodeSettings(stepsCtx, job, inputs);
      const project = await detectXcodeProjectAsync(settings, { env, logger });
      const exportOptions = settings.simulator ? undefined : findExportOptions(global, project);
      const expoBuildDirectory = job.builder
        ? undefined
        : path.join(settings.location.projectDirectory, 'build');

      await removeLogsOfEarlierXcodeBuildAsync(global.buildLogsDirectory);
      if (expoBuildDirectory) {
        await removeProductsOfEarlierXcodeBuildAsync(expoBuildDirectory, logger);
      }
      const builtAppPath = await buildXcodeProjectAsync({
        workingDirectory,
        projectFilePath: project.projectFilePath,
        scheme: project.scheme,
        buildConfiguration: project.buildConfiguration,
        destination: project.destination,
        applicationTargetName: project.targets[0].name,
        exportOptions,
        expoBuildDirectory,
        buildLogsDirectory: global.buildLogsDirectory,
        stepName: STEP_ID,
        env,
        extraEnv: resolveUpdatesEnv(inputs),
        logger,
      });
      const archivePath = expoBuildDirectory
        ? await copyAppForLaterStepsAsync(builtAppPath)
        : builtAppPath;

      logger.info(`Built "${archivePath}".`);
      getSharedStepResults(global).compiledApps.push({ files: [archivePath], sdk: project.sdk });
      outputs.application_archive_path.set(archivePath);
    },
  });
}

async function removeProductsOfEarlierXcodeBuildAsync(
  expoBuildDirectory: string,
  logger: bunyan
): Promise<void> {
  // On top of an earlier build, Xcode skips a script phase with declared outputs when only its
  // environment changed, so the new app keeps old values.
  const filenames = await fg(['Build', '*.ipa', '*.app.dSYM.zip'], {
    cwd: expoBuildDirectory,
    onlyFiles: false,
  });
  if (filenames.length > 0) {
    logger.info(
      `Removing the files of an earlier build from "${expoBuildDirectory}": ${filenames.join(', ')}.`
    );
  }
  await Promise.all(
    filenames.map(filename =>
      fs.promises.rm(path.join(expoBuildDirectory, filename), { recursive: true, force: true })
    )
  );
}

async function copyAppForLaterStepsAsync(appPath: string): Promise<string> {
  const directory = await fs.promises.mkdtemp(path.join(os.tmpdir(), 'xcode-app-'));
  const copyPath = path.join(directory, path.basename(appPath));
  await fs.promises.cp(appPath, copyPath, { recursive: true, verbatimSymlinks: true });
  return copyPath;
}

function findExportOptions(
  global: BuildStepGlobalContext,
  { xcodeprojPath, buildConfiguration, targets, scheme }: DetectedXcodeProject
): ExportOptions {
  const signing = findLast(
    getSharedStepResults(global).xcodeSignings,
    candidate =>
      candidate.xcodeprojPath === xcodeprojPath &&
      candidate.buildConfiguration === buildConfiguration &&
      isEqual(candidate.targets, targets)
  );
  if (!signing) {
    throw new UserError(
      'XCODE_SIGNING_NOT_CONFIGURED',
      `EAS cannot export an app for a device, because no earlier "eas/xcode_configure_signing" step signed the scheme "${scheme}" with the configuration "${buildConfiguration}". Run it before this step with the same project, scheme and configuration. If the job has no signing credentials, build and export the app with your own command.`
    );
  }
  return signing.exportOptions;
}
