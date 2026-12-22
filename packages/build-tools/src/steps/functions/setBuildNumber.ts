import { BuildJob, Platform, UserError } from '@expo/eas-build-job';
import { bunyan } from '@expo/logger';
import { BuildFunction, BuildStepContext } from '@expo/steps';
import { templateString } from '@expo/template-file';
import { compact } from 'lodash';
import fs from 'node:fs';
import path from 'node:path';

import { DryRunTexts } from './gradle/readGradleVersions';
import { writeBuildNumberInitScriptAsync } from './gradle/setGradleBuildNumber';
import { saveBuildNumberInBuildMetadataAsync } from './updateRemoteBuildMetadata';
import { detectXcodeProjectAsync, readXcodeProjectVersionAsync } from './xcode/detectXcodeProject';
import { CustomBuildContext } from '../../customBuildContext';
import { GradleSetAppModuleBuildNumberInitScriptTemplate } from '../../templates/GradleSetAppModuleBuildNumberInitScript';
import { resolveGradleUserHome } from '../utils/android/gradleUserHome';
import {
  assertBuildProfileIsReadForBuildNumber,
  listBuildNumbersOfJob,
  readBuildNumberInput,
} from '../utils/appBuild/buildNumbers';
import { findPackagedVariantsAsync } from '../utils/appBuild/packagedVariants';
import { createDifferentResultsError, getSharedStepResults } from '../utils/appBuild/results';
import {
  PROJECT_SETTING_INPUT_IDS,
  createOptionalInputProviders,
  logUnusedSettings,
  resolveGradleSettings,
  resolveXcodeSettings,
  usesSettingsOfBuildProfile,
} from '../utils/appBuild/settings';
import { writeBuildNumberAsync } from '../utils/ios/xcodeProject/buildNumber';

const STEP_ID = 'eas/set_build_number';
const DRY_RUN_TEXTS: DryRunTexts = {
  stepName: STEP_ID,
  reason: `For "${STEP_ID}"`,
  alternative: 'remove this step to build with the version code of the project',
  flutterAdvice:
    'In a Flutter project, remove this step and give the number to "flutter build" with "--build-number", because "flutter build" creates the script.',
};

export function createSetBuildNumberBuildFunction(
  ctx: CustomBuildContext<BuildJob>
): BuildFunction {
  return new BuildFunction({
    namespace: 'eas',
    id: 'set_build_number',
    name: 'Set the build number',
    __metricsId: STEP_ID,
    rejectsUnknownInputs: true,
    inputProviders: createOptionalInputProviders(['build_number', ...PROJECT_SETTING_INPUT_IDS]),
    fn: async (stepsCtx, { inputs, env }) => {
      const { global, logger } = stepsCtx;
      const { job, metadata } = ctx;
      assertBuildProfileIsReadForBuildNumber(job, STEP_ID);
      logUnusedSettings(inputs, job.platform, logger);
      const buildNumber =
        readBuildNumberInput(inputs, 'build_number', job.platform) ??
        findBuildNumberToSet(job, stepsCtx);
      if (buildNumber === undefined) {
        logger.info(
          'There is no build number to set, because "appVersionSource" in eas.json is not "remote". The app keeps the number of the project. To take a number from EAS, run "eas/reserve_build_number" before this step.'
        );
        return;
      }

      const applicationIdentifiers: string[] = [];
      const sharedResults = getSharedStepResults(global);
      if (job.platform === Platform.IOS) {
        const { xcodeprojPath, buildConfiguration, targets, buildSettingsOfTargets } =
          await detectXcodeProjectAsync(resolveXcodeSettings(stepsCtx, job, inputs), {
            env,
            logger,
          });
        const { editableInfoPlistPaths } = await readXcodeProjectVersionAsync(
          buildSettingsOfTargets,
          { env, logger }
        );
        await writeBuildNumberAsync({
          xcodeprojPath,
          buildConfiguration,
          targets,
          editableInfoPlistPaths,
          buildNumber,
          env,
          logger,
        });
        applicationIdentifiers.push(targets[0].bundleIdentifier);
      } else {
        const settings = resolveGradleSettings(stepsCtx, job, inputs);
        // Gradle runs every script in this directory, also for the user's own Gradle commands.
        const initScriptDirectory = path.join(
          resolveGradleUserHome(settings.location.projectDirectory, env),
          'init.d'
        );
        await fs.promises.mkdir(initScriptDirectory, { recursive: true });
        const initScriptPath = path.join(initScriptDirectory, 'eas-set-build-number.gradle');

        const appModuleDirectory = path.join(settings.location.projectDirectory, 'app');
        if (usesSettingsOfBuildProfile(job, inputs) && fs.existsSync(appModuleDirectory)) {
          await writeAppModuleBuildNumberInitScriptAsync(initScriptPath, {
            appModuleDirectory,
            buildNumber,
            logger,
          });
          applicationIdentifiers.push(...compact([metadata?.appIdentifier]));
        } else {
          const variants = await findPackagedVariantsAsync(global, settings, {
            texts: DRY_RUN_TEXTS,
            env,
            logger,
          });
          await writeBuildNumberInitScriptAsync(initScriptPath, { variants, buildNumber, logger });
          applicationIdentifiers.push(
            ...compact(variants.map(({ applicationId }) => applicationId))
          );
        }
        if (sharedResults.appliedBuildNumber) {
          logger.info(
            `This step replaces the earlier "${STEP_ID}" step. From now on, Gradle sets a version code only for the variants above.`
          );
        }
      }
      sharedResults.appliedBuildNumber = { applicationIdentifiers, buildNumber };
      await saveBuildNumberInBuildMetadataAsync(ctx, {
        applicationIdentifiers,
        buildNumber,
        logger,
      });
    },
  });
}

async function writeAppModuleBuildNumberInitScriptAsync(
  initScriptPath: string,
  {
    appModuleDirectory,
    buildNumber,
    logger,
  }: { appModuleDirectory: string; buildNumber: string; logger: bunyan }
): Promise<void> {
  const canonicalDirectory = await fs.promises.realpath(appModuleDirectory);
  await fs.promises.writeFile(
    initScriptPath,
    templateString({
      input: GradleSetAppModuleBuildNumberInitScriptTemplate,
      vars: {
        APP_MODULE_DIRECTORY_BASE64: Buffer.from(canonicalDirectory).toString('base64'),
        BUILD_NUMBER: buildNumber,
      },
      mustache: false,
    })
  );
  logger.info(
    `The build sets the version code to ${buildNumber} for every variant of "android/app".`
  );
}

function findBuildNumberToSet(
  job: BuildJob,
  { global, logger }: BuildStepContext
): string | undefined {
  const buildNumbers = listBuildNumbersOfJob(job, global);
  if (buildNumbers.length > 1) {
    throw createDifferentResultsError(
      `This job has several build numbers (${buildNumbers.join(', ')})`,
      { stepId: STEP_ID, inputId: 'build_number' }
    );
  }
  const [buildNumber] = buildNumbers;
  if (buildNumber === undefined && job.builder) {
    throw new UserError(
      'BUILD_NUMBER_NOT_FOUND',
      'There is no build number to set. Run "eas/reserve_build_number" before this step, or set "build_number" in "with".'
    );
  }
  if (buildNumber !== undefined) {
    const hasReservedNumber = getSharedStepResults(global).reservedBuildNumbers.length > 0;
    logger.info(
      `Build number ${buildNumber}, from ${
        hasReservedNumber
          ? 'an earlier "eas/reserve_build_number" step'
          : 'the build profile and EAS CLI'
      }.`
    );
  }
  return buildNumber;
}
