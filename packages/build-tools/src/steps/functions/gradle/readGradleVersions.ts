import { UserError } from '@expo/eas-build-job';
import { bunyan } from '@expo/logger';
import {
  BuildFunction,
  BuildStepEnv,
  BuildStepInput,
  BuildStepInputValueTypeName,
  BuildStepOutput,
} from '@expo/steps';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

import {
  GRADLE_VERSIONS_REPORT_DIRECTORY_ENV,
  GradleReadVersionsInitScript,
} from '../../../templates/GradleReadVersionsInitScript';
import { runGradleCommand } from '../../utils/android/gradle';
import {
  GradleVariant,
  PackagedVariant,
  PackagedVariantZ,
} from '../../utils/android/gradleVariants';
import { ensureGradleWrapperAsync } from '../../utils/android/gradleWrapper';
import { ProjectLocation, locateProjectInWorkingDirectory } from '../../utils/projectDirectory';

const STEP_NAME = 'Read the versions of the Gradle project';

export interface DryRunTexts {
  stepName: string;
  reason: string;
  alternative: string;
  flutterAdvice?: string;
}

const TEXTS: DryRunTexts = {
  stepName: STEP_NAME,
  reason: 'With "auto_increment"',
  alternative: 'set "auto_increment: false" to build with the version code of the project',
};

export function createReadGradleVersionsBuildFunction(): BuildFunction {
  return new BuildFunction({
    namespace: 'eas',
    id: 'read_gradle_versions',
    name: STEP_NAME,
    __metricsId: 'eas/read_gradle_versions',
    inputProviders: [
      BuildStepInput.createProvider({
        id: 'command',
        required: true,
        allowedValueTypeName: BuildStepInputValueTypeName.STRING,
      }),
      BuildStepInput.createProvider({
        id: 'expected_identifier',
        required: false,
        allowedValueTypeName: BuildStepInputValueTypeName.STRING,
      }),
    ],
    outputProviders: [
      BuildStepOutput.createProvider({ id: 'application_identifier', required: true }),
      BuildStepOutput.createProvider({ id: 'build_number', required: true }),
      BuildStepOutput.createProvider({ id: 'app_version', required: false }),
      BuildStepOutput.createProvider({ id: 'variants', required: true }),
    ],
    fn: async (stepsCtx, { inputs, outputs, env }) => {
      const { logger } = stepsCtx;
      const packagedVariants = await dryRunGradleAsync(locateProjectInWorkingDirectory(stepsCtx), {
        gradleCommand: inputs.command.value as string,
        texts: TEXTS,
        env,
        logger,
      });
      const { applicationIdentifier, buildNumber, appVersion } = resolveSingleApplication(
        packagedVariants,
        {
          expectedIdentifier: inputs.expected_identifier.value as string | undefined,
          alternative: TEXTS.alternative,
          logger,
        }
      );

      outputs.application_identifier.set(applicationIdentifier);
      outputs.build_number.set(buildNumber);
      outputs.app_version.set(appVersion);
      const variants: GradleVariant[] = packagedVariants.map(
        ({ projectDir, projectPath, variant }) => ({ projectDir, projectPath, variant })
      );
      outputs.variants.set(JSON.stringify(variants));
    },
  });
}

export async function dryRunGradleAsync(
  location: ProjectLocation,
  {
    gradleCommand,
    texts: { stepName, reason, alternative, flutterAdvice },
    env,
    logger,
  }: { gradleCommand: string; texts: DryRunTexts; env: BuildStepEnv; logger: bunyan }
): Promise<PackagedVariant[]> {
  await ensureGradleWrapperAsync(location, { flutterAdvice, logger });
  const directory = await fs.promises.mkdtemp(path.join(os.tmpdir(), 'gradle-versions-'));
  const initScriptPath = path.join(directory, 'read-versions.init.gradle');
  const reportDirectory = path.join(directory, 'report');
  await fs.promises.writeFile(initScriptPath, GradleReadVersionsInitScript);
  await fs.promises.mkdir(reportDirectory);

  try {
    await runGradleCommand({
      logger,
      gradleCommand: [
        `--init-script "${initScriptPath}"`,
        '--dry-run',
        gradleCommand,
        // Gradle reuses a configuration cache entry when the content of the init script is the same,
        // and then does not run the script.
        '--no-configuration-cache',
      ].join(' '),
      androidDir: location.projectDirectory,
      env,
      extraEnv: { [GRADLE_VERSIONS_REPORT_DIRECTORY_ENV]: reportDirectory },
    });
  } catch (err) {
    throw new UserError(
      'GRADLE_VERSIONS_READ_FAILED',
      `EAS could not read the application ID and the version code of the project, because the Gradle run that reads them failed. ${reason}, EAS first runs the Gradle command with "--dry-run" to find the application that the build packages. The errors are in the "${stepName}" step: Gradle prints the cause after "What went wrong". Fix that cause, or ${alternative}.`,
      { cause: err }
    );
  }

  const variants = await readPackagedVariantsAsync(reportDirectory);
  if (variants.length === 0) {
    throw new UserError(
      'GRADLE_NO_APPLICATION_VARIANT',
      `EAS found no application that the Gradle command packages. ${reason}, the command must run a task of the Android Gradle plugin that packages an application, such as "assembleRelease" or "bundleRelease". Check "gradle_command", or ${alternative}.`
    );
  }
  return variants;
}

export function resolveSingleApplication(
  variants: PackagedVariant[],
  {
    expectedIdentifier,
    alternative,
    logger,
  }: { expectedIdentifier?: string; alternative: string; logger: bunyan }
): { applicationIdentifier: string; buildNumber: string; appVersion?: string } {
  const readableVariants = variants.map(({ applicationId, versionCodes, ...variant }) => {
    const readableVersionCodes = versionCodes.filter(versionCode => versionCode !== null);
    if (applicationId === null || readableVersionCodes.length < versionCodes.length) {
      const [missingValue, gradleProperty] =
        applicationId === null
          ? ['application ID', 'applicationId']
          : ['version code', 'versionCode'];
      throw new UserError(
        'GRADLE_VERSIONS_NOT_AVAILABLE',
        `The variant "${variant.variant}" of the project "${variant.projectPath}" has no ${missingValue} before the build runs, so EAS cannot assign the next build number. Declare it in the Gradle build files, such as "${gradleProperty}" in "defaultConfig", or ${alternative}.`
      );
    }
    return { ...variant, applicationId, versionCodes: readableVersionCodes };
  });
  const applicationIdentifiers = new Set(
    readableVariants.map(({ applicationId }) => applicationId)
  );
  if (applicationIdentifiers.size > 1) {
    const exampleVariant =
      readableVariants.find(({ applicationId }) => applicationId === expectedIdentifier) ??
      readableVariants[0];
    const exampleModule = exampleVariant.projectPath === ':' ? '' : exampleVariant.projectPath;
    const exampleTaskSuffix = `${exampleVariant.variant[0].toUpperCase()}${exampleVariant.variant.slice(1)}`;
    throw new UserError(
      'GRADLE_SEVERAL_APPLICATIONS',
      `The Gradle command packages more than one application: ${readableVariants
        .map(
          ({ projectPath, variant, applicationId }) =>
            `"${applicationId}" (the variant "${variant}" of "${projectPath}")`
        )
        .join(
          ', '
        )}. A build job builds one application, so EAS did not assign a build number. Set "gradle_command" to a task that names one module and one variant, such as "${exampleModule}:assemble${exampleTaskSuffix}" or "${exampleModule}:bundle${exampleTaskSuffix}". To build another application, add a build job for it.`
    );
  }
  for (const { projectPath, variant, applicationId, versionCodes } of readableVariants) {
    logger.info(
      `The command packages the variant "${variant}" of "${projectPath}": ${applicationId}, version code ${versionCodes.join(', ')}.`
    );
  }

  const [applicationIdentifier] = applicationIdentifiers;
  if (expectedIdentifier && applicationIdentifier !== expectedIdentifier) {
    throw new UserError(
      'GRADLE_APP_IDENTIFIER_MISMATCH',
      `"app_identifier" is "${expectedIdentifier}", but the Gradle command builds the application "${applicationIdentifier}". Set "app_identifier" to "${applicationIdentifier}", or set "gradle_command" to the task that builds "${expectedIdentifier}".`
    );
  }

  return {
    applicationIdentifier,
    buildNumber: String(Math.max(...readableVariants.flatMap(({ versionCodes }) => versionCodes))),
    appVersion: readableVariants
      .map(({ versionName }) => versionName)
      .find(versionName => versionName !== null),
  };
}

async function readPackagedVariantsAsync(reportDirectory: string): Promise<PackagedVariant[]> {
  const rows = await Promise.all(
    (await fs.promises.readdir(reportDirectory)).map(async fileName =>
      PackagedVariantZ.parse(
        JSON.parse(await fs.promises.readFile(path.join(reportDirectory, fileName), 'utf8'))
      )
    )
  );
  return rows.sort(
    (left, right) =>
      left.projectDir.localeCompare(right.projectDir) || left.variant.localeCompare(right.variant)
  );
}
