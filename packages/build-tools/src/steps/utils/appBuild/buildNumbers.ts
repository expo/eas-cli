import { BuildJob, Platform, UserError } from '@expo/eas-build-job';
import { BuildStepGlobalContext } from '@expo/steps';
import { uniq } from 'lodash';

import { getSharedStepResults } from './results';
import { COMPILE_STEP, StepInputs, assertBuildProfileIsRead, hasStep, readInput } from './settings';
import { BUILD_NUMBER_FORMAT } from '../buildNumber/buildNumberRules';

export function assertBuildProfileIsReadForBuildNumber(job: BuildJob, stepId: string): void {
  assertBuildProfileIsRead(job, {
    stepId,
    advice: hasStep(job, 'eas/build')
      ? `This job also runs "eas/build", which reads the profile again and can build with another number. Replace "eas/build" with single steps such as "${COMPILE_STEP[job.platform]}", or remove this step.`
      : undefined,
  });
}

export function readBuildNumberInput(
  inputs: StepInputs,
  id: string,
  platform: Platform
): string | undefined {
  const buildNumber = readInput(inputs, id);
  if (buildNumber === undefined) {
    return undefined;
  }
  const { isValid, description } = BUILD_NUMBER_FORMAT[platform];
  const isReadAsOctalByGradle = platform === Platform.ANDROID && buildNumber.startsWith('0');
  if (!isValid(buildNumber) || isReadAsOctalByGradle) {
    throw new UserError(
      'BUILD_NUMBER_INVALID',
      `"${id}" is "${buildNumber}", and the build number must be ${description}${
        platform === Platform.ANDROID ? ' that does not start with a zero' : ''
      }.`
    );
  }
  return buildNumber;
}

export function getBuildNumberFromEasCli(job: BuildJob): string | undefined {
  return job.platform === Platform.IOS ? job.version?.buildNumber : job.version?.versionCode;
}

export function listBuildNumbersOfJob(job: BuildJob, global: BuildStepGlobalContext): string[] {
  const { reservedBuildNumbers } = getSharedStepResults(global);
  const buildNumberFromEasCli = getBuildNumberFromEasCli(job);
  const hasReservedNumberForAppOfJob = reservedBuildNumbers.some(
    ({ applicationIdentifier }) =>
      applicationIdentifier === global.staticContext.metadata?.appIdentifier
  );
  return uniq([
    ...reservedBuildNumbers.map(({ buildNumber }) => buildNumber),
    ...(buildNumberFromEasCli === undefined || hasReservedNumberForAppOfJob
      ? []
      : [buildNumberFromEasCli]),
  ]);
}
