import { BuildJob } from '@expo/eas-build-job';
import { BuildFunction } from '@expo/steps';

import { configureGradleSigningAsync } from './gradle/configureGradleSigning';
import { CustomBuildContext } from '../../customBuildContext';
import {
  describeCredentialsSetting,
  findKeystoreOfJobAsync,
} from '../utils/android/credentials/jobKeystore';
import { resolveGradleUserHome } from '../utils/android/gradleUserHome';
import { locateNativeProject, requireAndroidJob } from '../utils/appBuild/settings';

const STEP_ID = 'eas/gradle_configure_signing';

export function createGradleConfigureSigningBuildFunction(
  ctx: CustomBuildContext<BuildJob>
): BuildFunction {
  return new BuildFunction({
    namespace: 'eas',
    id: 'gradle_configure_signing',
    name: 'Configure Gradle signing',
    __metricsId: STEP_ID,
    rejectsUnknownInputs: true,
    fn: async (stepsCtx, { env }) => {
      const { logger } = stepsCtx;
      const job = requireAndroidJob(stepsCtx, STEP_ID);
      const keystore = await findKeystoreOfJobAsync(ctx.graphqlClient, job);
      if (!keystore) {
        const { settingWithoutCredentials, howToUseKeystore } = describeCredentialsSetting(job);
        logger.info(
          `This job has no signing credentials (${settingWithoutCredentials}), so this step signs nothing and the project signs the app. To change that, ${howToUseKeystore}.`
        );
        return;
      }
      const { projectDirectory } = locateNativeProject(stepsCtx, job);
      await configureGradleSigningAsync(ctx, keystore, {
        gradleUserHome: resolveGradleUserHome(projectDirectory, env),
        env,
        logger,
      });
    },
  });
}
