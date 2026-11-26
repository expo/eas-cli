import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

jest.unmock('fs');
jest.unmock('node:fs');
jest.unmock('fs/promises');
jest.unmock('node:fs/promises');

import { createGlobalContextMock } from '../../../__tests__/utils/context';
import { createVerifyIosAppBuildFunction } from '../verifyIosApp';

const IPA_PATH = path.join(__dirname, 'fixtures/SmallestAppExample.ipa');
const IPA_BUNDLE_IDENTIFIER = 'dev.expo.SmallestAppExample';
const IPA_BUILD_NUMBER = '1';

async function writeAppAsync(
  bundleIdentifier: string,
  platformName: string,
  otherInfoPlistStrings: Record<string, string> = {}
): Promise<string> {
  const directory = await fs.promises.mkdtemp(path.join(os.tmpdir(), 'verify-ios-app-'));
  const appPath = path.join(directory, 'NativeApp.app');
  await fs.promises.mkdir(appPath);
  await fs.promises.writeFile(
    path.join(appPath, 'Info.plist'),
    `<?xml version="1.0" encoding="UTF-8"?>
<plist version="1.0"><dict>
<key>CFBundleIdentifier</key><string>${bundleIdentifier}</string>
<key>DTPlatformName</key><string>${platformName}</string>
${Object.entries(otherInfoPlistStrings)
  .map(([key, value]) => `<key>${key}</key><string>${value}</string>`)
  .join('\n')}
</dict></plist>`
  );
  return appPath;
}

interface VerifyOptions {
  expectedSdk: string;
  archivePath: string;
  expectedIdentifier?: string;
  expectedBuildNumber?: string;
}

function createVerifyStep({
  expectedSdk,
  archivePath,
  expectedIdentifier,
  expectedBuildNumber,
}: VerifyOptions): ReturnType<
  ReturnType<typeof createVerifyIosAppBuildFunction>['createBuildStepFromFunctionCall']
> {
  return createVerifyIosAppBuildFunction().createBuildStepFromFunctionCall(
    createGlobalContextMock(),
    {
      callInputs: {
        archive_path: archivePath,
        expected_sdk: expectedSdk,
        expected_identifier: expectedIdentifier,
        expected_build_number: expectedBuildNumber,
      },
    }
  );
}

async function verifyAsync(options: VerifyOptions): Promise<void> {
  await createVerifyStep(options).executeAsync();
}

async function verifyAndReadOutputsAsync(options: VerifyOptions): Promise<Record<string, unknown>> {
  const step = createVerifyStep(options);
  await step.executeAsync();
  return Object.fromEntries(step.outputs!.map(output => [output.id, output.value]));
}

async function verifyAndReadWarningsAsync(options: VerifyOptions): Promise<unknown[][]> {
  const step = createVerifyStep(options);
  await step.executeAsync();
  return jest.mocked(step.ctx.logger.warn).mock.calls;
}

describe(createVerifyIosAppBuildFunction, () => {
  it('accepts an IPA for devices with the expected identifier', async () => {
    await expect(
      verifyAsync({
        expectedSdk: 'iphoneos',
        archivePath: IPA_PATH,
        expectedIdentifier: IPA_BUNDLE_IDENTIFIER,
      })
    ).resolves.toBeUndefined();
  });

  it.each(['iphonesimulator', 'appletvos', 'appletvsimulator'])(
    'accepts an app built for "%s" when that is the expected SDK',
    async sdk => {
      await expect(
        verifyAsync({
          expectedSdk: sdk,
          archivePath: await writeAppAsync('dev.expo.nativeapp', sdk),
          expectedIdentifier: 'dev.expo.nativeapp',
        })
      ).resolves.toBeUndefined();
    }
  );

  it('accepts an artifact when no identifier is expected', async () => {
    await expect(
      verifyAsync({ expectedSdk: 'iphoneos', archivePath: IPA_PATH })
    ).resolves.toBeUndefined();
  });

  it('outputs the name, the identifier, the version and the build number of an IPA', async () => {
    await expect(
      verifyAndReadOutputsAsync({ expectedSdk: 'iphoneos', archivePath: IPA_PATH })
    ).resolves.toEqual({
      app_name: 'SmallestAppExample',
      application_identifier: IPA_BUNDLE_IDENTIFIER,
      app_version: '1.0',
      build_number: IPA_BUILD_NUMBER,
    });
  });

  it('outputs the name, the identifier, the version and the build number of a simulator app', async () => {
    await expect(
      verifyAndReadOutputsAsync({
        expectedSdk: 'iphonesimulator',
        archivePath: await writeAppAsync('dev.expo.nativeapp', 'iphonesimulator', {
          CFBundleDisplayName: 'Native App',
          CFBundleShortVersionString: '1.2.0',
          CFBundleVersion: '43',
        }),
      })
    ).resolves.toEqual({
      app_name: 'Native App',
      application_identifier: 'dev.expo.nativeapp',
      app_version: '1.2.0',
      build_number: '43',
    });
  });

  it('outputs no version and no build number for a simulator app without those keys', async () => {
    await expect(
      verifyAndReadOutputsAsync({
        expectedSdk: 'iphonesimulator',
        archivePath: await writeAppAsync('dev.expo.nativeapp', 'iphonesimulator'),
      })
    ).resolves.toEqual({
      app_name: 'NativeApp',
      application_identifier: 'dev.expo.nativeapp',
      app_version: undefined,
      build_number: undefined,
    });
  });

  it('says nothing about the build number when the artifact has the expected one, or when none is expected', async () => {
    await expect(
      verifyAndReadWarningsAsync({
        expectedSdk: 'iphoneos',
        archivePath: IPA_PATH,
        expectedBuildNumber: IPA_BUILD_NUMBER,
      })
    ).resolves.toEqual([]);
    await expect(
      verifyAndReadWarningsAsync({ expectedSdk: 'iphoneos', archivePath: IPA_PATH })
    ).resolves.toEqual([]);
  });

  it('warns with both numbers and the way out, and does not fail, when the artifact has another build number', async () => {
    await expect(
      verifyAndReadWarningsAsync({
        expectedSdk: 'iphoneos',
        archivePath: IPA_PATH,
        expectedBuildNumber: '43',
      })
    ).resolves.toEqual([
      [
        'EAS set the build number to 43, but the built app has 1. The build of the project does not use the number that EAS set; a build phase script or a preprocessed Info.plist file can cause this. To build with the number of the project, set "auto_increment: false".',
      ],
    ]);
  });

  it('warns when a build number is expected and the simulator app has none', async () => {
    await expect(
      verifyAndReadWarningsAsync({
        expectedSdk: 'iphonesimulator',
        archivePath: await writeAppAsync('dev.expo.nativeapp', 'iphonesimulator'),
        expectedBuildNumber: '43',
      })
    ).resolves.toEqual([
      [
        expect.stringContaining(
          'EAS set the build number to 43, but the built app has no build number.'
        ),
      ],
    ]);
  });

  it('fails when the identifier of the artifact differs', async () => {
    await expect(
      verifyAsync({
        expectedSdk: 'iphoneos',
        archivePath: IPA_PATH,
        expectedIdentifier: 'dev.expo.other',
      })
    ).rejects.toMatchObject({
      errorCode: 'IOS_ARTIFACT_IDENTIFIER_MISMATCH',
      message: expect.stringMatching(
        /"dev\.expo\.SmallestAppExample".*"app_identifier" is "dev\.expo\.other".*Info\.plist/
      ),
    });
  });

  it.each([
    ['a simulator build produced an artifact for devices', 'iphonesimulator'],
    ['the artifact is for another platform', 'appletvos'],
  ])('fails when %s', async (_description, expectedSdk) => {
    await expect(verifyAsync({ expectedSdk, archivePath: IPA_PATH })).rejects.toMatchObject({
      errorCode: 'IOS_ARTIFACT_PLATFORM_MISMATCH',
      message: expect.stringContaining(
        `built for "iphoneos", but this build is for "${expectedSdk}"`
      ),
    });
  });

  it('fails when a device build produced an artifact for the simulator', async () => {
    await expect(
      verifyAsync({
        expectedSdk: 'iphoneos',
        archivePath: await writeAppAsync('dev.expo.nativeapp', 'iphonesimulator'),
      })
    ).rejects.toMatchObject({
      errorCode: 'IOS_ARTIFACT_PLATFORM_MISMATCH',
      message: expect.stringContaining('"iphonesimulator"'),
    });
  });
});
