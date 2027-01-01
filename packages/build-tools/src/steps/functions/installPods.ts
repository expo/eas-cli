import { BuildJob } from '@expo/eas-build-job';
import { BuildFunction, BuildStepContext, BuildStepEnv } from '@expo/steps';
import spawn from '@expo/turtle-spawn';
import fs from 'node:fs';
import path from 'path';

import { getSwiftPMMarkerPath } from '../../ios/swiftPM';
import { pathFromRepositoryRoot, resolveProjectDirectory } from '../utils/projectDirectory';

export function createInstallPodsBuildFunction(): BuildFunction {
  return new BuildFunction({
    namespace: 'eas',
    id: 'install_pods',
    name: 'Install Pods',
    __metricsId: 'eas/install_pods',
    fn: async (stepsCtx, { env }) => {
      const job = stepsCtx.global.staticContext.job as BuildJob;
      const projectDirectory =
        job.builder && job.steps && !stepsCtx.relativeWorkingDirectory
          ? resolveProjectDirectory(stepsCtx, job.projectDirectory)
          : undefined;
      const podsDirectory =
        projectDirectory && hasPodfile(projectDirectory)
          ? projectDirectory
          : stepsCtx.workingDirectory;

      const swiftPMMarkerPath = getSwiftPMMarkerPath(podsDirectory);
      if (swiftPMMarkerPath) {
        stepsCtx.logger.info(
          `The iOS project uses Swift Package Manager (${path.relative(stepsCtx.workingDirectory, swiftPMMarkerPath)} exists). Skipping "pod install".`
        );
        return;
      }
      if (projectDirectory && !hasPodfileInOrAbove(podsDirectory)) {
        stepsCtx.logger.info(
          `Found no Podfile in "${pathFromRepositoryRoot(stepsCtx.global.projectTargetDirectory, projectDirectory)}" (a path from the repository root). Skipping "pod install". If the app has a Podfile, set "working_directory" of this step to its directory.`
        );
        return;
      }
      await runPodInstallAsync(stepsCtx, env, podsDirectory);
    },
  });
}

// CocoaPods looks for these files in the current directory, then in each parent directory.
const PODFILE_NAMES = ['CocoaPods.podfile.yaml', 'CocoaPods.podfile', 'Podfile', 'Podfile.rb'];

function hasPodfile(directory: string): boolean {
  return PODFILE_NAMES.some(name => fs.existsSync(path.join(directory, name)));
}

function hasPodfileInOrAbove(directory: string): boolean {
  const parentDirectory = path.dirname(directory);
  return (
    hasPodfile(directory) || (parentDirectory !== directory && hasPodfileInOrAbove(parentDirectory))
  );
}

export async function runPodInstallAsync(
  stepsCtx: BuildStepContext,
  env: BuildStepEnv,
  podsDirectory = stepsCtx.workingDirectory
): Promise<void> {
  stepsCtx.logger.info('Installing pods');
  const verboseFlag = stepsCtx.global.env['EAS_VERBOSE'] === '1' ? ['--verbose'] : [];
  const cocoapodsDeploymentFlag =
    stepsCtx.global.env['POD_INSTALL_DEPLOYMENT'] === '1' ? ['--deployment'] : [];

  await spawn('pod', ['install', ...verboseFlag, ...cocoapodsDeploymentFlag], {
    logger: stepsCtx.logger,
    env: {
      ...env,
      LANG: 'en_US.UTF-8',
    },
    cwd: podsDirectory,
    lineTransformer: (line?: string) => {
      if (
        !line ||
        /\[!\] '[\w-]+' uses the unencrypted 'http' protocol to transfer the Pod\./.exec(line)
      ) {
        return null;
      } else {
        return line;
      }
    },
  });
}
