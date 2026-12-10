import { bunyan } from '@expo/logger';
import { BuildStepEnv } from '@expo/steps';
import spawn, { SpawnResult } from '@expo/turtle-spawn';

import { COMMON_FASTLANE_ENV, DEFAULT_FASTLANE_GYM_ENV } from '../../../common/fastlane';
import { XcodeBuildLogger } from '../../../common/xcpretty';

export async function runFastlaneGym({
  workingDir,
  gymfileDirectory,
  gymArgs = [],
  logger,
  buildLogsDirectory,
  env,
  extraEnv,
}: {
  workingDir: string;
  gymfileDirectory: string;
  gymArgs?: string[];
  logger: bunyan;
  buildLogsDirectory: string;
  env: BuildStepEnv;
  extraEnv?: BuildStepEnv;
}): Promise<void> {
  const buildLogger = new XcodeBuildLogger(logger, workingDir);
  void buildLogger.watchLogFiles(buildLogsDirectory);
  try {
    await runFastlane(['gym', ...gymArgs], {
      cwd: gymfileDirectory,
      logger,
      env: { ...DEFAULT_FASTLANE_GYM_ENV, ...env },
      extraEnv,
    });
  } finally {
    await buildLogger.flush();
  }
}

export async function runFastlane(
  fastlaneArgs: string[],
  {
    logger,
    env,
    cwd,
    extraEnv,
  }: {
    logger?: bunyan;
    env?: BuildStepEnv;
    cwd?: string;
    extraEnv?: BuildStepEnv;
  } = {}
): Promise<SpawnResult> {
  return await spawn('fastlane', fastlaneArgs, {
    env: {
      ...COMMON_FASTLANE_ENV,
      ...(env ?? process.env),
      ...extraEnv,
    },
    logger,
    cwd,
  });
}
