import { bunyan } from '@expo/logger';
import { BuildStepEnv, BuildStepGlobalContext } from '@expo/steps';
import { createHash } from 'node:crypto';

import { getSharedStepResults } from './results';
import { GradleSettings } from './settings';
import { DryRunTexts, dryRunGradleAsync } from '../../functions/gradle/readGradleVersions';
import { PackagedVariant } from '../android/gradleVariants';

interface DryRunOptions {
  texts: DryRunTexts;
  env: BuildStepEnv;
  logger: bunyan;
}

export async function dryRunGradleAndKeepVariantsAsync(
  global: BuildStepGlobalContext,
  settings: GradleSettings,
  { texts, env, logger }: DryRunOptions
): Promise<PackagedVariant[]> {
  const { location, gradleCommand } = settings;
  const variants = await dryRunGradleAsync(location, { gradleCommand, texts, env, logger });
  getSharedStepResults(global).packagedVariantsByDryRun.set(hashDryRun(settings, env), variants);
  return variants;
}

export async function findPackagedVariantsAsync(
  global: BuildStepGlobalContext,
  settings: GradleSettings,
  options: DryRunOptions
): Promise<PackagedVariant[]> {
  const keptVariants = getSharedStepResults(global).packagedVariantsByDryRun.get(
    hashDryRun(settings, options.env)
  );
  if (keptVariants) {
    options.logger.info(
      `An earlier step already found the application of "${settings.gradleCommand}", so this step does not run Gradle again.`
    );
    return keptVariants;
  }
  return await dryRunGradleAndKeepVariantsAsync(global, settings, options);
}

function hashDryRun({ location, gradleCommand }: GradleSettings, env: BuildStepEnv): string {
  const envWithoutVariablesOfStep = Object.entries(env)
    .filter(([name]) => !name.startsWith('__EXPO_STEPS_'))
    .sort();
  return createHash('sha256')
    .update(JSON.stringify([location.projectDirectory, gradleCommand, envWithoutVariablesOfStep]))
    .digest('hex');
}
