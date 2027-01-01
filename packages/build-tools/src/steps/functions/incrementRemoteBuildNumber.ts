import { BuildJob, UserError } from '@expo/eas-build-job';
import {
  BuildFunction,
  BuildStepContext,
  BuildStepInput,
  BuildStepInputValueTypeName,
  BuildStepOutput,
} from '@expo/steps';
import { compact, uniq } from 'lodash';

import { CustomBuildContext } from '../../customBuildContext';
import { getSharedStepResults } from '../utils/appBuild/results';
import {
  BUILD_NUMBER_FORMAT,
  dropUnusableBuildNumber,
  resolveNextBuildNumber,
} from '../utils/buildNumber/buildNumberRules';
import {
  readStoredBuildNumberAsync,
  storeBuildNumberAsync,
} from '../utils/buildNumber/storedBuildNumber';

const DISABLE_AUTO_INCREMENT = 'set "auto_increment: false"';

export function createIncrementRemoteBuildNumberBuildFunction(
  ctx: CustomBuildContext<BuildJob>
): BuildFunction {
  return new BuildFunction({
    namespace: 'eas',
    id: 'increment_remote_build_number',
    name: 'Increment the build number',
    __metricsId: 'eas/increment_remote_build_number',
    inputProviders: [
      BuildStepInput.createProvider({
        id: 'application_identifier',
        required: true,
        allowedValueTypeName: BuildStepInputValueTypeName.STRING,
      }),
      BuildStepInput.createProvider({
        id: 'current_build_number',
        required: false,
        allowedValueTypeName: BuildStepInputValueTypeName.STRING,
      }),
      BuildStepInput.createProvider({
        id: 'app_version',
        required: false,
        allowedValueTypeName: BuildStepInputValueTypeName.STRING,
      }),
    ],
    outputProviders: [BuildStepOutput.createProvider({ id: 'build_number', required: true })],
    fn: async ({ logger, global }, { inputs, outputs }) => {
      const { appId, platform } = global.staticContext.job as BuildJob;
      const applicationIdentifier = inputs.application_identifier.value as string;
      const currentBuildNumber = inputs.current_build_number.value as string | undefined;
      const key = { appId, platform, applicationIdentifier };

      const buildNumberFromEarlierStep = findBuildNumberFromEarlierStep(applicationIdentifier, {
        logger,
        global,
      });
      if (buildNumberFromEarlierStep !== undefined) {
        outputs.build_number.set(buildNumberFromEarlierStep);
        return;
      }

      const { isValid, description } = BUILD_NUMBER_FORMAT[platform];

      const latestStoredBuildNumber = await readStoredBuildNumberAsync(ctx.graphqlClient, key, {
        alternative: DISABLE_AUTO_INCREMENT,
      });
      const storedBuildNumber = dropUnusableBuildNumber(latestStoredBuildNumber, {
        source: `the build number that EAS stores for "${applicationIdentifier}"`,
        platform,
        logger,
      });
      if (
        storedBuildNumber === undefined &&
        currentBuildNumber !== undefined &&
        !isValid(currentBuildNumber)
      ) {
        throw new UserError(
          'BUILD_NUMBER_INVALID',
          `EAS cannot assign the next build number. The build number of the project, "${currentBuildNumber}", is not ${description}, and EAS stores no build number for "${applicationIdentifier}" that it can count from. Set the build number of the project to ${description}, for example the number of your latest uploaded build, or set "auto_increment: false" to build with the number of the project.`
        );
      }
      const buildNumber = resolveNextBuildNumber({
        usedBuildNumbers: compact([storedBuildNumber]),
        projectBuildNumber: dropUnusableBuildNumber(currentBuildNumber, {
          source: 'the build number of the project',
          platform,
          logger,
        }),
      });
      if (!isValid(buildNumber)) {
        throw new UserError(
          'BUILD_NUMBER_INVALID',
          `EAS cannot assign the next build number: ${buildNumber} is not ${description}. Set "auto_increment: false" to build with the number of the project.`
        );
      }
      await storeBuildNumberAsync(
        ctx.graphqlClient,
        {
          ...key,
          buildNumber,
          appVersion: inputs.app_version.value as string | undefined,
        },
        { alternative: DISABLE_AUTO_INCREMENT }
      );

      logger.info(
        `The next build number is ${buildNumber}. Build number of the project: ${
          currentBuildNumber ?? 'none'
        }. Build number that EAS stored for "${applicationIdentifier}" before this build: ${
          latestStoredBuildNumber ?? 'none'
        }. To build with the number of the project, set "auto_increment: false".`
      );
      outputs.build_number.set(buildNumber);
    },
  });
}

function findBuildNumberFromEarlierStep(
  applicationIdentifier: string,
  { global, logger }: Pick<BuildStepContext, 'global' | 'logger'>
): string | undefined {
  const { appliedBuildNumber, reservedBuildNumbers } = getSharedStepResults(global);
  if (appliedBuildNumber?.applicationIdentifiers.includes(applicationIdentifier)) {
    logger.info(
      `Build number ${appliedBuildNumber.buildNumber}, from an earlier "eas/set_build_number" step.`
    );
    return appliedBuildNumber.buildNumber;
  }
  const [buildNumber, ...otherBuildNumbers] = uniq(
    reservedBuildNumbers
      .filter(reserved => reserved.applicationIdentifier === applicationIdentifier)
      .map(reserved => reserved.buildNumber)
  );
  if (otherBuildNumbers.length > 0) {
    throw new UserError(
      'EAS_STEP_DIFFERENT_RESULTS',
      `Earlier steps reserved different build numbers (${[buildNumber, ...otherBuildNumbers].join(', ')}), so "eas/build" cannot choose one. Run "eas/set_build_number" with "build_number" in "with" before "eas/build".`
    );
  }
  if (buildNumber !== undefined) {
    logger.info(`Build number ${buildNumber}, from an earlier "eas/reserve_build_number" step.`);
  }
  return buildNumber;
}
