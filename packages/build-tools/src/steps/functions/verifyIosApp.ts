import { UserError } from '@expo/eas-build-job';
import { BuildFunction, BuildStepInput, BuildStepInputValueTypeName } from '@expo/steps';
import fs from 'node:fs';
import path from 'node:path';

import { parseInfoPlistBuffer, readIpaInfoAsync } from './readIpaInfo';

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
    fn: async (stepsCtx, { inputs }) => {
      const archivePath = inputs.archive_path.value as string;
      const expectedIdentifier = inputs.expected_identifier.value as string | undefined;
      const expectedBuildNumber = inputs.expected_build_number.value as string | undefined;
      const expectedSdk = inputs.expected_sdk.value as string;

      const { bundleIdentifier, sdk, buildNumber } = await readArtifactInfoAsync(archivePath);
      if (sdk !== expectedSdk) {
        throw new UserError(
          'IOS_ARTIFACT_PLATFORM_MISMATCH',
          `The build artifact "${path.basename(archivePath)}" was built for "${sdk}", but this build is for "${expectedSdk}". Check in the Xcode logs which app the scheme built.`
        );
      }
      if (expectedIdentifier && bundleIdentifier !== expectedIdentifier) {
        throw new UserError(
          'IOS_ARTIFACT_IDENTIFIER_MISMATCH',
          `The build artifact "${path.basename(archivePath)}" has the bundle identifier "${bundleIdentifier}", but "app_identifier" is "${expectedIdentifier}". If the PRODUCT_BUNDLE_IDENTIFIER build setting of the application target is "${expectedIdentifier}", the Info.plist of the app, or a build phase, sets another CFBundleIdentifier: set CFBundleIdentifier to "$(PRODUCT_BUNDLE_IDENTIFIER)" in the Info.plist.`
        );
      }
      if (expectedBuildNumber && String(buildNumber) !== expectedBuildNumber) {
        stepsCtx.logger.warn(
          `EAS set the build number to ${expectedBuildNumber}, but the built app has ${
            buildNumber === undefined ? 'no build number' : String(buildNumber)
          }. The build of the project does not use the number that EAS set; a build phase script or a preprocessed Info.plist file can cause this. To build with the number of the project, set "auto_increment: false".`
        );
      }
      stepsCtx.logger.info(
        `Verified "${path.basename(archivePath)}": ${bundleIdentifier}, built for ${sdk}.`
      );
    },
  });
}

async function readArtifactInfoAsync(
  archivePath: string
): Promise<{ bundleIdentifier: unknown; sdk: unknown; buildNumber: unknown }> {
  if ((await fs.promises.stat(archivePath)).isDirectory()) {
    const infoPlist = parseInfoPlistBuffer(
      await fs.promises.readFile(path.join(archivePath, 'Info.plist'))
    );
    return {
      bundleIdentifier: infoPlist.CFBundleIdentifier,
      sdk: infoPlist.DTPlatformName,
      buildNumber: infoPlist.CFBundleVersion,
    };
  }
  const { bundleIdentifier, dtPlatformName, bundleVersion } = await readIpaInfoAsync(archivePath);
  return { bundleIdentifier, sdk: dtPlatformName, buildNumber: bundleVersion };
}
