import { UserError } from '@expo/eas-build-job';
import { bunyan } from '@expo/logger';
import {
  BuildFunction,
  BuildStepInput,
  BuildStepInputValueTypeName,
  BuildStepOutput,
} from '@expo/steps';
import fs from 'node:fs';
import path from 'node:path';

import { parseInfoPlistBuffer, readAppName, readIpaInfoAsync } from './readIpaInfo';
import { AppMetadata } from './updateRemoteBuildMetadata';

interface IosAppInfo extends AppMetadata {
  appName: string;
  sdk?: string;
}

export function createVerifyIosAppBuildFunction(): BuildFunction {
  return new BuildFunction({
    namespace: 'eas',
    id: 'verify_ios_app',
    name: 'Verify the build artifact',
    __metricsId: 'eas/verify_ios_app',
    inputProviders: [
      BuildStepInput.createProvider({
        id: 'archive_path',
        required: true,
        allowedValueTypeName: BuildStepInputValueTypeName.STRING,
      }),
      BuildStepInput.createProvider({
        id: 'expected_sdk',
        required: true,
        allowedValueTypeName: BuildStepInputValueTypeName.STRING,
      }),
      BuildStepInput.createProvider({
        id: 'expected_identifier',
        required: false,
        allowedValueTypeName: BuildStepInputValueTypeName.STRING,
      }),
      BuildStepInput.createProvider({
        id: 'expected_build_number',
        required: false,
        allowedValueTypeName: BuildStepInputValueTypeName.STRING,
      }),
    ],
    outputProviders: [
      BuildStepOutput.createProvider({ id: 'app_name', required: true }),
      BuildStepOutput.createProvider({ id: 'application_identifier', required: false }),
      BuildStepOutput.createProvider({ id: 'app_version', required: false }),
      BuildStepOutput.createProvider({ id: 'build_number', required: false }),
    ],
    fn: async ({ logger }, { inputs, outputs }) => {
      const { appName, appIdentifier, appVersion, appBuildVersion } = await verifyIosAppAsync(
        inputs.archive_path.value as string,
        {
          expectedSdk: inputs.expected_sdk.value as string,
          expectedIdentifier: inputs.expected_identifier.value as string | undefined,
          expectedBuildNumber: inputs.expected_build_number.value as string | undefined,
          logger,
        }
      );
      outputs.app_name.set(appName);
      outputs.application_identifier.set(appIdentifier);
      outputs.app_version.set(appVersion);
      outputs.build_number.set(appBuildVersion);
    },
  });
}

export async function verifyIosAppAsync(
  archivePath: string,
  {
    expectedSdk,
    expectedIdentifier,
    expectedBuildNumber,
    logger,
  }: {
    expectedSdk?: string;
    expectedIdentifier?: string;
    expectedBuildNumber?: string;
    logger: bunyan;
  }
): Promise<IosAppInfo> {
  const app = await readArtifactInfoAsync(archivePath);
  const { appIdentifier, sdk, appBuildVersion } = app;
  if (expectedSdk && sdk !== expectedSdk) {
    throw new UserError(
      'IOS_ARTIFACT_PLATFORM_MISMATCH',
      `The build artifact "${path.basename(archivePath)}" was built for "${sdk}", but this build is for "${expectedSdk}". Check in the Xcode logs which app the scheme built.`
    );
  }
  if (expectedIdentifier && appIdentifier !== expectedIdentifier) {
    throw new UserError(
      'IOS_ARTIFACT_IDENTIFIER_MISMATCH',
      `The build artifact "${path.basename(archivePath)}" has the bundle identifier "${appIdentifier}", but "app_identifier" is "${expectedIdentifier}". If the PRODUCT_BUNDLE_IDENTIFIER build setting of the application target is "${expectedIdentifier}", the Info.plist of the app, or a build phase, sets another CFBundleIdentifier: set CFBundleIdentifier to "$(PRODUCT_BUNDLE_IDENTIFIER)" in the Info.plist.`
    );
  }
  if (expectedBuildNumber && appBuildVersion !== expectedBuildNumber) {
    logger.warn(
      `EAS set the build number to ${expectedBuildNumber}, but the built app has ${
        appBuildVersion ?? 'no build number'
      }. The build of the project does not use the number that EAS set; a build phase script or a preprocessed Info.plist file can cause this. To build with the number of the project, set "auto_increment: false".`
    );
  }
  logger.info(
    `Verified "${path.basename(archivePath)}": ${appIdentifier}${sdk ? `, built for ${sdk}` : ''}.`
  );
  return app;
}

async function readArtifactInfoAsync(archivePath: string): Promise<IosAppInfo> {
  if ((await fs.promises.stat(archivePath)).isDirectory()) {
    const infoPlist = parseInfoPlistBuffer(
      await fs.promises.readFile(path.join(archivePath, 'Info.plist'))
    );
    return {
      appName: readAppName(infoPlist, archivePath),
      appIdentifier: stringOrUndefined(infoPlist.CFBundleIdentifier),
      sdk: stringOrUndefined(infoPlist.DTPlatformName),
      appVersion: stringOrUndefined(infoPlist.CFBundleShortVersionString),
      appBuildVersion: stringOrUndefined(infoPlist.CFBundleVersion),
    };
  }
  const { appName, bundleIdentifier, dtPlatformName, bundleShortVersion, bundleVersion } =
    await readIpaInfoAsync(archivePath);
  return {
    appName,
    appIdentifier: bundleIdentifier,
    sdk: dtPlatformName ?? undefined,
    appVersion: bundleShortVersion,
    appBuildVersion: bundleVersion,
  };
}

function stringOrUndefined(value: unknown): string | undefined {
  return typeof value === 'string' ? value : undefined;
}
