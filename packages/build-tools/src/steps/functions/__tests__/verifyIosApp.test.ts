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

async function writeAppAsync(bundleIdentifier: string, platformName: string): Promise<string> {
  const directory = await fs.promises.mkdtemp(path.join(os.tmpdir(), 'verify-ios-app-'));
  const appPath = path.join(directory, 'NativeApp.app');
  await fs.promises.mkdir(appPath);
  await fs.promises.writeFile(
    path.join(appPath, 'Info.plist'),
    `<?xml version="1.0" encoding="UTF-8"?>
<plist version="1.0"><dict>
<key>CFBundleIdentifier</key><string>${bundleIdentifier}</string>
<key>DTPlatformName</key><string>${platformName}</string>
</dict></plist>`
  );
  return appPath;
}

async function verifyAsync({
  expectedSdk,
  archivePath,
  expectedIdentifier,
}: {
  expectedSdk: string;
  archivePath: string;
  expectedIdentifier?: string;
}): Promise<void> {
  await createVerifyIosAppBuildFunction()
    .createBuildStepFromFunctionCall(createGlobalContextMock(), {
      callInputs: {
        archive_path: archivePath,
        expected_sdk: expectedSdk,
        expected_identifier: expectedIdentifier,
      },
    })
    .executeAsync();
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
