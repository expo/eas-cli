import { UserError } from '@expo/eas-build-job';
import { bunyan } from '@expo/logger';
import {
  BuildFunction,
  BuildStepEnv,
  BuildStepInput,
  BuildStepInputValueTypeName,
  BuildStepOutput,
} from '@expo/steps';
import { templateString } from '@expo/template-file';
import fg from 'fast-glob';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

import { GymfileArchiveTemplate } from '../../../templates/GymfileArchive';
import { GymfileSimulatorTemplate } from '../../../templates/GymfileSimulator';
import {
  InstalledIosCredentials,
  InstalledIosCredentialsZ,
} from '../../utils/ios/credentials/installedCredentials';
import { DistributionType } from '../../utils/ios/credentials/provisioningProfile';
import { runFastlaneGym } from '../../utils/ios/fastlane';
import {
  SchemeBuildSettingsQuery,
  readSchemeBuildSettingsAsync,
} from '../../utils/ios/xcodeProject/buildSettings';
import { XcodeTargetsWithBundleIdentifierZ } from '../../utils/ios/xcodeProject/pbxproj';
import { isWorkspace } from '../../utils/ios/xcodeProject/projectFile';
import { parseInfoPlistBuffer } from '../readIpaInfo';

const STEP_NAME = 'Build with Xcode';

export interface ExportOptions {
  keychainPath: string;
  distributionType: DistributionType;
  provisioningProfileUuidByBundleIdentifier: Record<string, string>;
  iCloudContainerEnvironment?: string;
}

export function createBuildXcodeProjectBuildFunction(): BuildFunction {
  return new BuildFunction({
    namespace: 'eas',
    id: 'build_xcode_project',
    name: STEP_NAME,
    __metricsId: 'eas/build_xcode_project',
    inputProviders: [
      BuildStepInput.createProvider({
        id: 'project_file',
        required: true,
        allowedValueTypeName: BuildStepInputValueTypeName.STRING,
      }),
      BuildStepInput.createProvider({
        id: 'scheme',
        required: true,
        allowedValueTypeName: BuildStepInputValueTypeName.STRING,
      }),
      BuildStepInput.createProvider({
        id: 'build_configuration',
        required: true,
        allowedValueTypeName: BuildStepInputValueTypeName.STRING,
      }),
      BuildStepInput.createProvider({
        id: 'destination',
        required: true,
        allowedValueTypeName: BuildStepInputValueTypeName.STRING,
      }),
      BuildStepInput.createProvider({
        id: 'targets',
        required: true,
        allowedValueTypeName: BuildStepInputValueTypeName.JSON,
      }),
      BuildStepInput.createProvider({
        id: 'installed_credentials',
        required: false,
        allowedValueTypeName: BuildStepInputValueTypeName.JSON,
      }),
      BuildStepInput.createProvider({
        id: 'entitlements_path',
        required: false,
        allowedValueTypeName: BuildStepInputValueTypeName.STRING,
      }),
    ],
    outputProviders: [BuildStepOutput.createProvider({ id: 'archive_path', required: true })],
    fn: async (stepsCtx, { inputs, outputs, env }) => {
      const { logger, workingDirectory, global } = stepsCtx;
      const [applicationTarget] = XcodeTargetsWithBundleIdentifierZ.parse(inputs.targets.value);
      outputs.archive_path.set(
        await buildXcodeProjectAsync({
          workingDirectory,
          projectFilePath: inputs.project_file.value as string,
          scheme: inputs.scheme.value as string,
          buildConfiguration: inputs.build_configuration.value as string,
          destination: inputs.destination.value as string,
          applicationTargetName: applicationTarget.name,
          exportOptions:
            inputs.installed_credentials.value === undefined
              ? undefined
              : await resolveExportOptionsAsync({
                  installedCredentials: InstalledIosCredentialsZ.parse(
                    inputs.installed_credentials.value
                  ),
                  applicationTargetName: applicationTarget.name,
                  entitlementsPath: inputs.entitlements_path.value as string | undefined,
                  logger,
                }),
          buildLogsDirectory: global.buildLogsDirectory,
          stepName: STEP_NAME,
          env,
          logger,
        })
      );
    },
  });
}

export async function buildXcodeProjectAsync({
  workingDirectory,
  projectFilePath,
  scheme,
  buildConfiguration,
  destination,
  applicationTargetName,
  exportOptions,
  expoBuildDirectory,
  buildLogsDirectory,
  stepName,
  env,
  extraEnv,
  logger,
}: {
  workingDirectory: string;
  projectFilePath: string;
  scheme: string;
  buildConfiguration: string;
  destination: string;
  applicationTargetName: string;
  exportOptions?: ExportOptions;
  expoBuildDirectory?: string;
  buildLogsDirectory: string;
  stepName: string;
  env: BuildStepEnv;
  extraEnv?: BuildStepEnv;
  logger: bunyan;
}): Promise<string> {
  const buildDirectory = await fs.promises.mkdtemp(path.join(os.tmpdir(), 'xcode-build-'));
  const derivedDataPath = expoBuildDirectory ?? path.join(buildDirectory, 'derived-data');
  const outputDirectory = expoBuildDirectory ?? path.join(buildDirectory, 'output');
  await fs.promises.writeFile(
    path.join(buildDirectory, 'Gymfile'),
    createGymfile({
      scheme,
      buildConfiguration,
      destination,
      derivedDataPath,
      outputDirectory,
      resultBundlePath: path.join(buildDirectory, 'build.xcresult'),
      logsDirectory: buildLogsDirectory,
      exportOptions,
    })
  );
  await fs.promises.mkdir(buildLogsDirectory, { recursive: true });
  try {
    await runFastlaneGym({
      workingDir: workingDirectory,
      gymfileDirectory: buildDirectory,
      // fastlane takes an option from the command line before a GYM_* environment variable
      // and before the Gymfile.
      gymArgs: [
        isWorkspace(projectFilePath) ? '--workspace' : '--project',
        projectFilePath,
        '--scheme',
        scheme,
        '--configuration',
        buildConfiguration,
        '--destination',
        destination,
        ...(expoBuildDirectory
          ? ['--derived_data_path', derivedDataPath, '--output_directory', outputDirectory]
          : []),
      ],
      logger,
      buildLogsDirectory,
      env,
      extraEnv,
    });
  } catch (err) {
    throw new UserError(
      'XCODE_BUILD_FAILED',
      `The Xcode build failed. The errors are in the "${stepName}" step. Refer to "Xcode Logs" below for additional, more detailed logs.`,
      { cause: err }
    );
  }

  const archivePath = exportOptions
    ? (await fg('*.ipa', { cwd: outputDirectory, absolute: true }))[0]
    : await readSimulatorAppPathAsync(applicationTargetName, {
        projectFilePath,
        scheme,
        buildConfiguration,
        destination,
        derivedDataPath,
        env,
        logger,
      });
  if (!archivePath || !fs.existsSync(archivePath)) {
    throw new UserError(
      'XCODE_NO_BUILD_OUTPUT',
      exportOptions
        ? `The build finished, but EAS found no ".ipa" in "${outputDirectory}". Check the Xcode logs for an export error.`
        : `The build finished, but EAS found no app of the target "${applicationTargetName}" at the path Xcode names for it${archivePath ? ` ("${archivePath}")` : ''}. Check in the Xcode logs which products the scheme "${scheme}" built.`
    );
  }
  return archivePath;
}

export async function resolveExportOptionsAsync({
  installedCredentials: { keychainPath, distributionType, profileByTargetName },
  applicationTargetName,
  entitlementsPath,
  logger,
}: {
  installedCredentials: InstalledIosCredentials;
  applicationTargetName: string;
  entitlementsPath?: string;
  logger: bunyan;
}): Promise<ExportOptions> {
  return {
    keychainPath,
    distributionType,
    provisioningProfileUuidByBundleIdentifier: Object.fromEntries(
      Object.values(profileByTargetName).map(({ bundleIdentifier, profileUuid }) => [
        bundleIdentifier,
        profileUuid,
      ])
    ),
    iCloudContainerEnvironment: entitlementsPath
      ? await readICloudContainerEnvironmentAsync(logger, {
          targetName: applicationTargetName,
          entitlementsPath,
        })
      : undefined,
  };
}

async function readICloudContainerEnvironmentAsync(
  logger: bunyan,
  { targetName, entitlementsPath }: { targetName: string; entitlementsPath: string }
): Promise<string | undefined> {
  let environment: unknown;
  try {
    const entitlements = parseInfoPlistBuffer(await fs.promises.readFile(entitlementsPath));
    environment = entitlements['com.apple.developer.icloud-container-environment'];
  } catch (err) {
    logger.warn(
      { err },
      `EAS could not read the entitlements file "${entitlementsPath}" of the target "${targetName}", so the export does not set an iCloud container environment. If the app uses CloudKit, check that CODE_SIGN_ENTITLEMENTS points to a property list file in the repository.`
    );
    return undefined;
  }
  if (typeof environment !== 'string' || environment === '') {
    return undefined;
  }
  logger.info(
    `Exporting with the iCloud container environment "${environment}" from "${path.basename(entitlementsPath)}".`
  );
  return environment;
}

function createGymfile({
  scheme,
  buildConfiguration,
  destination,
  derivedDataPath,
  outputDirectory,
  resultBundlePath,
  logsDirectory,
  exportOptions,
}: {
  scheme: string;
  buildConfiguration: string;
  destination: string;
  derivedDataPath: string;
  outputDirectory: string;
  resultBundlePath: string;
  logsDirectory: string;
  exportOptions?: ExportOptions;
}): string {
  const sharedVars = {
    SCHEME: scheme,
    SCHEME_BUILD_CONFIGURATION: buildConfiguration,
    DERIVED_DATA_PATH: derivedDataPath,
    RESULT_BUNDLE_PATH: resultBundlePath,
    CLEAN: 'false',
    LOGS_DIRECTORY: logsDirectory,
  };
  return [
    // xcodebuild refuses Swift package plugins and macros until someone approves them in the Xcode UI.
    'xcargs("-skipPackagePluginValidation -skipMacroValidation")',
    exportOptions
      ? templateString({
          input: GymfileArchiveTemplate,
          vars: {
            ...sharedVars,
            OUTPUT_DIRECTORY: outputDirectory,
            KEYCHAIN_PATH: exportOptions.keychainPath,
            EXPORT_METHOD: exportOptions.distributionType,
            PROFILES: Object.entries(exportOptions.provisioningProfileUuidByBundleIdentifier).map(
              ([bundleIdentifier, uuid]) => ({ BUNDLE_ID: bundleIdentifier, UUID: uuid })
            ),
            ICLOUD_CONTAINER_ENVIRONMENT: exportOptions.iCloudContainerEnvironment,
          },
          mustache: false,
        })
      : templateString({
          input: GymfileSimulatorTemplate,
          vars: {
            ...sharedVars,
            SCHEME_SIMULATOR_DESTINATION: destination,
          },
          mustache: false,
        }),
  ].join('\n');
}

async function readSimulatorAppPathAsync(
  applicationTargetName: string,
  query: SchemeBuildSettingsQuery
): Promise<string | undefined> {
  const { TARGET_BUILD_DIR, FULL_PRODUCT_NAME } =
    (await readSchemeBuildSettingsAsync(query)).find(
      ({ target }) => target === applicationTargetName
    )?.buildSettings ?? {};
  return TARGET_BUILD_DIR && FULL_PRODUCT_NAME
    ? path.join(TARGET_BUILD_DIR, FULL_PRODUCT_NAME)
    : undefined;
}
