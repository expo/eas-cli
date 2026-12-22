import { BuildJob, Platform, UserError } from '@expo/eas-build-job';
import { BuildFunction, BuildStepContext, BuildStepEnv, BuildStepOutput } from '@expo/steps';
import { compact } from 'lodash';
import path from 'node:path';
import nullthrows from 'nullthrows';

import { DryRunTexts, resolveSingleApplication } from './gradle/readGradleVersions';
import { saveBuildNumberInBuildMetadataAsync } from './updateRemoteBuildMetadata';
import { detectXcodeProjectAsync, readXcodeProjectVersionAsync } from './xcode/detectXcodeProject';
import { readBuildProfileAsync } from '../../common/easBuildInternal';
import { CustomBuildContext } from '../../customBuildContext';
import {
  assertBuildProfileIsReadForBuildNumber,
  getBuildNumberFromEasCli,
  readBuildNumberInput,
} from '../utils/appBuild/buildNumbers';
import { dryRunGradleAndKeepVariantsAsync } from '../utils/appBuild/packagedVariants';
import { getSharedStepResults } from '../utils/appBuild/results';
import {
  COMPILE_STEP,
  PROJECT_SETTING_INPUT_IDS,
  StepInputs,
  createOptionalInputProviders,
  hasStep,
  logUnusedSettings,
  readInput,
  resolveGradleSettings,
  resolveXcodeSettings,
  runsDefaultFlow,
  usesSettingsOfBuildProfile,
} from '../utils/appBuild/settings';
import {
  BUILD_NUMBER_FORMAT,
  compareBuildNumbers,
  dropUnusableBuildNumber,
  resolveNextBuildNumber,
} from '../utils/buildNumber/buildNumberRules';
import {
  readStoredBuildNumberAsync,
  storeBuildNumberAsync,
} from '../utils/buildNumber/storedBuildNumber';

const STEP_ID = 'eas/reserve_build_number';
const DRY_RUN_TEXTS: DryRunTexts = {
  stepName: STEP_ID,
  reason: `For "${STEP_ID}"`,
  alternative:
    'set "current_build_number" and "app_identifier" in "with" to reserve a number without reading the project',
  flutterAdvice:
    'In a Flutter project, "flutter build" creates the script. To reserve a number before "flutter build" runs, set "current_build_number" and "app_identifier" in "with".',
};

interface Application {
  applicationIdentifier: string;
  appVersion?: string;
  buildNumber?: string;
}

export function createReserveBuildNumberBuildFunction(
  ctx: CustomBuildContext<BuildJob>
): BuildFunction {
  return new BuildFunction({
    namespace: 'eas',
    id: 'reserve_build_number',
    name: 'Reserve a build number',
    __metricsId: STEP_ID,
    rejectsUnknownInputs: true,
    inputProviders: createOptionalInputProviders([
      'current_build_number',
      'app_identifier',
      ...PROJECT_SETTING_INPUT_IDS,
    ]),
    outputProviders: [BuildStepOutput.createProvider({ id: 'build_number', required: true })],
    fn: async (stepsCtx, { inputs, outputs, env }) => {
      const { global, logger } = stepsCtx;
      const { platform } = ctx.job;
      assertBuildProfileIsReadForBuildNumber(ctx.job, STEP_ID);
      logUnusedSettings(inputs, platform, logger);
      const currentBuildNumber = readBuildNumberInput(inputs, 'current_build_number', platform);
      const application = await readApplicationAsync(ctx, stepsCtx, {
        inputs,
        currentBuildNumber,
        env,
      });

      const buildNumber =
        (await findBuildNumberReservedByEasCliAsync(ctx, stepsCtx, {
          application,
          currentBuildNumber,
          env,
        })) ??
        (await reserveNextBuildNumberAsync(ctx, stepsCtx, { application, currentBuildNumber }));

      const { applicationIdentifier } = application;
      const { appliedBuildNumber, reservedBuildNumbers } = getSharedStepResults(global);
      reservedBuildNumbers.push({ applicationIdentifier, buildNumber });
      outputs.build_number.set(buildNumber);
      const isAppNumberSet =
        appliedBuildNumber?.applicationIdentifiers.includes(applicationIdentifier);
      if (!isAppNumberSet) {
        await saveBuildNumberInBuildMetadataAsync(ctx, {
          applicationIdentifiers: [applicationIdentifier],
          buildNumber,
          logger,
        });
      }
      logHowToBuildWithNumber(ctx.job, buildNumber, stepsCtx);
    },
  });
}

async function readApplicationAsync(
  { job, metadata }: CustomBuildContext<BuildJob>,
  stepsCtx: BuildStepContext,
  {
    inputs,
    currentBuildNumber,
    env,
  }: { inputs: StepInputs; currentBuildNumber?: string; env: BuildStepEnv }
): Promise<Application> {
  const requestedIdentifier = readInput(inputs, 'app_identifier');
  if (usesSettingsOfBuildProfile(job, inputs)) {
    const isMetadataNumberFromEasCli = usesRemoteVersions(job);
    return {
      applicationIdentifier:
        requestedIdentifier ??
        nullthrows(
          metadata?.appIdentifier,
          'The metadata of the build has no app identifier. Set "app_identifier" in "with".'
        ),
      appVersion: metadata?.appVersion,
      buildNumber: isMetadataNumberFromEasCli ? undefined : metadata?.appBuildVersion,
    };
  }

  const expectedIdentifier = requestedIdentifier ?? job.appIdentifier;
  if (currentBuildNumber !== undefined) {
    if (!expectedIdentifier) {
      throw new UserError(
        'BUILD_NUMBER_WITHOUT_APP_IDENTIFIER',
        '"current_build_number" is set, so EAS does not read the project and does not know the app. Set "app_identifier" to the bundle identifier or the application ID of the app.'
      );
    }
    return { applicationIdentifier: expectedIdentifier };
  }

  const { global, logger } = stepsCtx;
  if (job.platform === Platform.IOS) {
    const { targets, buildSettingsOfTargets } = await detectXcodeProjectAsync(
      { ...resolveXcodeSettings(stepsCtx, job, inputs), expectedIdentifier },
      { env, logger }
    );
    const { shortVersion, buildNumber } = await readXcodeProjectVersionAsync(
      buildSettingsOfTargets,
      { env, logger }
    );
    return {
      applicationIdentifier: targets[0].bundleIdentifier,
      appVersion: shortVersion,
      buildNumber,
    };
  }

  const variants = await dryRunGradleAndKeepVariantsAsync(
    global,
    resolveGradleSettings(stepsCtx, job, inputs),
    { texts: DRY_RUN_TEXTS, env, logger }
  );
  return resolveSingleApplication(variants, {
    expectedIdentifier,
    alternative: DRY_RUN_TEXTS.alternative,
    logger,
  });
}

async function findBuildNumberReservedByEasCliAsync(
  { job, metadata }: CustomBuildContext<BuildJob>,
  { global, logger }: BuildStepContext,
  {
    application,
    currentBuildNumber,
    env,
  }: { application: Application; currentBuildNumber?: string; env: BuildStepEnv }
): Promise<string | undefined> {
  const buildNumber = getBuildNumberFromEasCli(job);
  const isForAppOfJob = application.applicationIdentifier === metadata?.appIdentifier;
  if (buildNumber === undefined || !isForAppOfJob) {
    return undefined;
  }
  const isUsedAlready =
    currentBuildNumber !== undefined && !isHigher(buildNumber, currentBuildNumber, job.platform);
  if (isUsedAlready) {
    return undefined;
  }
  const { autoIncrement } = await readBuildProfileAsync(
    { job, env, logger },
    { cwd: path.join(global.projectTargetDirectory, job.projectRootDirectory ?? '.') }
  );
  if (!autoIncrement) {
    return undefined;
  }
  logger.info(
    `EAS CLI reserved the build number ${buildNumber} for this build, because the build profile "${job.buildProfile}" has "autoIncrement". This step returns that number and reserves no second one.`
  );
  return buildNumber;
}

function usesRemoteVersions(job: BuildJob): boolean {
  return getBuildNumberFromEasCli(job) !== undefined;
}

function isHigher(buildNumber: string, otherBuildNumber: string, platform: Platform): boolean {
  return (
    BUILD_NUMBER_FORMAT[platform].isValid(buildNumber) &&
    compareBuildNumbers(buildNumber, otherBuildNumber) > 0
  );
}

async function reserveNextBuildNumberAsync(
  { job, graphqlClient }: CustomBuildContext<BuildJob>,
  { logger }: BuildStepContext,
  { application, currentBuildNumber }: { application: Application; currentBuildNumber?: string }
): Promise<string> {
  const { appId, platform } = job;
  const { applicationIdentifier, appVersion } = application;
  const { isValid, description } = BUILD_NUMBER_FORMAT[platform];
  const key = { appId, platform, applicationIdentifier };
  const texts = { alternative: `remove "${STEP_ID}" and "eas/set_build_number"` };

  const storedBuildNumber = await readStoredBuildNumberAsync(graphqlClient, key, texts);
  const usableStoredBuildNumber = dropUnusableBuildNumber(storedBuildNumber, {
    source: `the build number that EAS stores for "${applicationIdentifier}"`,
    platform,
    logger,
  });
  const usedBuildNumbers = compact([usableStoredBuildNumber, currentBuildNumber]);

  const ignoresProjectBuildNumber =
    currentBuildNumber !== undefined ||
    (usesRemoteVersions(job) && usableStoredBuildNumber !== undefined);
  const projectBuildNumber = ignoresProjectBuildNumber ? undefined : application.buildNumber;
  const usableProjectBuildNumber = dropUnusableBuildNumber(projectBuildNumber, {
    source: 'the build number of the project',
    platform,
    logger,
  });

  const isFirstIosBuild =
    platform === Platform.IOS &&
    storedBuildNumber === undefined &&
    projectBuildNumber === undefined;
  if (usedBuildNumbers.length === 0 && usableProjectBuildNumber === undefined && !isFirstIosBuild) {
    throw new UserError(
      'BUILD_NUMBER_INVALID',
      `EAS stores no build number for "${applicationIdentifier}" that it can count from, and ${
        projectBuildNumber === undefined
          ? 'this job does not know the build number of the project'
          : `the build number of the project, "${projectBuildNumber}", is not ${description}`
      }. Set "current_build_number" in "with" to the highest build number of the app.`
    );
  }
  const buildNumber = resolveNextBuildNumber({
    usedBuildNumbers,
    projectBuildNumber: usableProjectBuildNumber,
  });
  if (!isValid(buildNumber)) {
    throw new UserError(
      'BUILD_NUMBER_INVALID',
      `EAS cannot reserve a build number, because the next one, ${buildNumber}, is not ${description}. To build with the number of the project, ${texts.alternative}.`
    );
  }
  await storeBuildNumberAsync(graphqlClient, { ...key, buildNumber, appVersion }, texts);

  logger.info(
    [
      `Reserved the build number ${buildNumber} for "${applicationIdentifier}".`,
      `Build number that EAS stored before: ${storedBuildNumber ?? 'none'}.`,
      ...(currentBuildNumber ? [`"current_build_number": ${currentBuildNumber}.`] : []),
      ...(projectBuildNumber ? [`Build number of the project: ${projectBuildNumber}.`] : []),
    ].join(' ')
  );
  return buildNumber;
}

function logHowToBuildWithNumber(
  job: BuildJob,
  buildNumber: string,
  { logger }: BuildStepContext
): void {
  if (!job.builder && hasStep(job, 'eas/build')) {
    logger.warn(
      `This job runs "eas/build". In a job with a "profile", "eas/build" reads the profile again and can build with another number. To build with ${buildNumber}, replace "eas/build" with single steps such as "${COMPILE_STEP[job.platform]}".`
    );
    return;
  }
  const isSetByEasBuild = job.autoIncrement && runsDefaultFlow(job);
  if (!isSetByEasBuild && !hasStep(job, 'eas/set_build_number')) {
    logger.info(
      `To build with ${buildNumber}, run "eas/set_build_number" before the step that builds the app, or give the number to your own build command.${
        job.builder ? ' Only "eas/build" with "auto_increment: true" sets the number itself.' : ''
      }`
    );
  }
}
