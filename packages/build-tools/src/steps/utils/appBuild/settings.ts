import { Android, BuildJob, Ios, Platform, UserError, Workflow } from '@expo/eas-build-job';
import { bunyan } from '@expo/logger';
import {
  BuildStepContext,
  BuildStepEnv,
  BuildStepInput,
  BuildStepInputValueTypeName,
} from '@expo/steps';
import fs from 'node:fs';

import { PlatformToProperNounMap } from '../../../utils/strings';
import { XcodeSettings } from '../../functions/xcode/detectXcodeProject';
import { resolveBuilderGradleCommand, resolveGradleCommand } from '../android/gradle';
import { resolveBuildConfiguration } from '../ios/resolve';
import {
  ProjectLocation,
  pathFromRepositoryRoot,
  resolveProjectDirectory,
} from '../projectDirectory';

export type StepInputs = Record<string, { value: unknown }>;

const SETTING_INPUT_IDS_OF_PLATFORM: Record<Platform, string[]> = {
  [Platform.IOS]: ['xcode_project_file', 'xcode_scheme', 'xcode_configuration'],
  [Platform.ANDROID]: ['gradle_command'],
};
export const XCODE_SETTING_INPUT_IDS = [
  'project_directory',
  ...SETTING_INPUT_IDS_OF_PLATFORM[Platform.IOS],
];
export const GRADLE_SETTING_INPUT_IDS = [
  'project_directory',
  ...SETTING_INPUT_IDS_OF_PLATFORM[Platform.ANDROID],
];
export const PROJECT_SETTING_INPUT_IDS = [
  ...XCODE_SETTING_INPUT_IDS,
  ...SETTING_INPUT_IDS_OF_PLATFORM[Platform.ANDROID],
];

const NATIVE_DIRECTORY: Record<Platform, string> = {
  [Platform.IOS]: 'ios',
  [Platform.ANDROID]: 'android',
};

export const COMPILE_STEP: Record<Platform, string> = {
  [Platform.IOS]: 'eas/xcode_build',
  [Platform.ANDROID]: 'eas/gradle_build',
};

export interface GradleSettings {
  location: ProjectLocation;
  gradleCommand: string;
}

export function createOptionalInputProviders(
  ids: string[]
): ReturnType<typeof BuildStepInput.createProvider>[] {
  return ids.map(id =>
    BuildStepInput.createProvider({
      id,
      required: false,
      allowedValueTypeName: BuildStepInputValueTypeName.STRING,
    })
  );
}

export function readInput(inputs: StepInputs, id: string): string | undefined {
  return (inputs[id].value as string | undefined) || undefined;
}

export function usesSettingsOfBuildProfile(job: BuildJob, inputs: StepInputs): boolean {
  const settingInputIds = ['project_directory', ...SETTING_INPUT_IDS_OF_PLATFORM[job.platform]];
  return !job.builder && !settingInputIds.some(id => readInput(inputs, id));
}

export function logUnusedSettings(inputs: StepInputs, platform: Platform, logger: bunyan): void {
  const otherPlatform = platform === Platform.IOS ? Platform.ANDROID : Platform.IOS;
  const unusedSettings = SETTING_INPUT_IDS_OF_PLATFORM[otherPlatform].filter(id =>
    readInput(inputs, id)
  );
  if (unusedSettings.length > 0) {
    logger.info(
      `This job builds for ${PlatformToProperNounMap[platform]}, so this step does not use ${unusedSettings
        .map(id => `"${id}"`)
        .join(', ')}.`
    );
  }
}

export function hasStep({ steps = [], hooks = {} }: BuildJob, id: string): boolean {
  return [...steps, ...Object.values(hooks).flat()].some(step => step.uses === id);
}

export function runsDefaultFlow(job: BuildJob): boolean {
  return !job.steps || hasStep(job, 'eas/build');
}

export function assertBuildProfileIsRead(
  { type, steps }: BuildJob,
  { stepId, advice }: { stepId: string; advice?: string }
): void {
  const isBuildProfileRead = type !== Workflow.UNKNOWN;
  if (isBuildProfileRead) {
    return;
  }
  throw new UserError(
    'EAS_STEP_BUILD_PROFILE_NOT_READ',
    steps
      ? `"${stepId}" needs the build profile, and this job has not read it yet. Add "eas/resolve_build_config" before this step, after "eas/install_node_modules".${advice ? ` ${advice}` : ''}`
      : `"${stepId}" needs the build profile. In a job without "steps", EAS reads the profile after the hook that has this step. Write the "steps" of the job, and put this step after "eas/resolve_build_config".`
  );
}

export function resolveXcodeSettings(
  stepsCtx: BuildStepContext,
  job: Ios.Job,
  inputs: StepInputs
): XcodeSettings {
  return {
    location: locateExistingNativeProject(stepsCtx, job, inputs),
    projectFile: readInput(inputs, 'xcode_project_file') ?? job.projectFile,
    scheme: readInput(inputs, 'xcode_scheme') ?? job.scheme,
    buildConfiguration:
      readInput(inputs, 'xcode_configuration') ??
      (job.builder ? job.buildConfiguration : resolveBuildConfiguration(job)),
    expectedIdentifier: job.appIdentifier,
    simulator: Boolean(job.simulator),
  };
}

export function resolveGradleSettings(
  stepsCtx: BuildStepContext,
  job: Android.Job,
  inputs: StepInputs
): GradleSettings {
  return {
    location: locateExistingNativeProject(stepsCtx, job, inputs),
    gradleCommand:
      readInput(inputs, 'gradle_command') ??
      (job.builder ? resolveBuilderGradleCommand(job) : resolveGradleCommand(job)),
  };
}

export function requireIosJob({ global }: BuildStepContext, stepId: string): Ios.Job {
  const job = global.staticContext.job as BuildJob;
  if (job.platform !== Platform.IOS) {
    throw createWrongPlatformError(stepId, job.platform, Platform.IOS);
  }
  assertBuildProfileIsRead(job, { stepId });
  return job;
}

export function requireAndroidJob({ global }: BuildStepContext, stepId: string): Android.Job {
  const job = global.staticContext.job as BuildJob;
  if (job.platform !== Platform.ANDROID) {
    throw createWrongPlatformError(stepId, job.platform, Platform.ANDROID);
  }
  assertBuildProfileIsRead(job, { stepId });
  return job;
}

export function locateNativeProject(
  stepsCtx: BuildStepContext,
  job: BuildJob,
  requestedDirectory?: string
): ProjectLocation {
  return {
    projectDirectory: resolveProjectDirectory(
      stepsCtx,
      requestedDirectory ??
        job.projectDirectory ??
        (job.builder ? undefined : NATIVE_DIRECTORY[job.platform])
    ),
    baseDirectory: stepsCtx.workingDirectory,
    isBaseDirectorySetByStep: Boolean(stepsCtx.relativeWorkingDirectory),
    repositoryDirectory: stepsCtx.global.projectTargetDirectory,
  };
}

export function resolveUpdatesEnv(inputs: StepInputs): BuildStepEnv | undefined {
  const runtimeVersion = readInput(inputs, 'resolved_eas_update_runtime_version');
  return runtimeVersion ? { EXPO_UPDATES_FINGERPRINT_OVERRIDE: runtimeVersion } : undefined;
}

function locateExistingNativeProject(
  stepsCtx: BuildStepContext,
  job: BuildJob,
  inputs: StepInputs
): ProjectLocation {
  const location = locateNativeProject(stepsCtx, job, readInput(inputs, 'project_directory'));
  if (!job.builder && !fs.existsSync(location.projectDirectory)) {
    throw new UserError(
      'NATIVE_DIRECTORY_NOT_FOUND',
      `The directory "${pathFromRepositoryRoot(location.repositoryDirectory, location.projectDirectory)}" (a path from the repository root) does not exist. In a job with a "profile", "eas/prebuild" creates it. Run "eas/prebuild" before this step. If the native project is in another directory, set "project_directory" in "with".`
    );
  }
  return location;
}

function createWrongPlatformError(
  stepId: string,
  platform: Platform,
  platformOfStep: Platform
): UserError {
  return new UserError(
    'EAS_STEP_WRONG_PLATFORM',
    `"${stepId}" works only in ${PlatformToProperNounMap[platformOfStep]} builds, and this job builds for ${PlatformToProperNounMap[platform]}. If iOS and Android jobs share this step, add this line to the step: if: \${{ success() && eas.job.platform == '${platformOfStep}' }}`
  );
}
