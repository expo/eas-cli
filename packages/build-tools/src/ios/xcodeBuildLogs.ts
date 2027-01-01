import { Ios, ManagedArtifactType } from '@expo/eas-build-job';
import { bunyan } from '@expo/logger';
import fg from 'fast-glob';
import fs from 'node:fs';
import os from 'os';
import path from 'path';

import type { BuildContext } from '../context';

export async function findAndUploadXcodeBuildLogsAsync(
  ctx: BuildContext<Ios.Job>,
  { logger }: { logger: bunyan }
): Promise<void> {
  try {
    const xcodeBuildLogsPath = await findXcodeBuildLogsPathAsync(ctx.buildLogsDirectory);
    if (xcodeBuildLogsPath) {
      await ctx.uploadArtifact({
        artifact: {
          type: ManagedArtifactType.XCODE_BUILD_LOGS,
          paths: [xcodeBuildLogsPath],
        },
        logger,
      });
    }
  } catch (err: any) {
    logger.debug({ err }, 'Failed to upload Xcode build logs');
  }
}

export async function removeLogsOfEarlierXcodeBuildAsync(
  buildLogsDirectory: string
): Promise<void> {
  const logPaths = await fg('*.log', { cwd: buildLogsDirectory, absolute: true });
  await Promise.all(logPaths.map(logPath => fs.promises.rm(logPath, { force: true })));
}

export async function findXcodeBuildLogsPathAsync(
  buildLogsDirectory: string
): Promise<string | undefined> {
  const customLogPaths = (await fg('*.log', { cwd: buildLogsDirectory })).map(filename =>
    path.join(buildLogsDirectory, filename)
  );
  if (customLogPaths[0]) {
    return customLogPaths[0];
  }
  const fallbackLogPaths = (await fg('Library/Logs/gym/*.log', { cwd: os.homedir() })).map(
    relativePath => path.join(os.homedir(), relativePath)
  );

  return customLogPaths[0] ?? fallbackLogPaths[0] ?? undefined;
}
