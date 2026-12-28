import { SystemError, UserError } from '@expo/eas-build-job';
import spawn from '@expo/spawn-async';
import fs from 'node:fs';
import os from 'node:os';

import { createGlobalContextMock } from '../../../__tests__/utils/context';
import { detectAndroidArtifactTypeAsync } from '../../utils/android/appArtifact';
import { createVerifyAndroidAppBuildFunction } from '../verifyAndroidApp';

jest.mock('@expo/spawn-async');
jest.mock('../../utils/android/appArtifact');

const REPOSITORY_DIRECTORY = '/repository';
const APK_PATH = `${REPOSITORY_DIRECTORY}/app/build/outputs/apk/release/app-release.apk`;
const AAB_PATH = `${REPOSITORY_DIRECTORY}/app/build/outputs/bundle/release/app-release.aab`;
const X86_64_APK_PATH = `${REPOSITORY_DIRECTORY}/app/build/outputs/apk/release/app-x86_64-release.apk`;
const TEST_APK_PATH = `${REPOSITORY_DIRECTORY}/tests/build/outputs/apk/debug/tests-debug.apk`;
const WEAR_AAB_PATH = `${REPOSITORY_DIRECTORY}/wear/build/outputs/bundle/release/wear-release.aab`;

const KEYSTORE_CERTIFICATE_SHA256 =
  'a76d4d1ee2735d1788f6368f9c2123d77294bca534b45a9f47d06ff69d8b2f53';
const DEBUG_CERTIFICATE_SHA256 = '8c9338fe722a2befebcf84868fdc217505a84a58ef6c169ce2ed0b6946d468b2';

function apkBadging({ debuggable = false }: { debuggable?: boolean } = {}): string {
  return `package: name='dev.expo.nativeapp' versionCode='7' versionName='1.2' platformBuildVersionName='14' platformBuildVersionCode='34' compileSdkVersion='34' compileSdkVersionCodename='14'
sdkVersion:'24'
targetSdkVersion:'34'
application-label:'Native App'
application-label-af:'Native App'
application: label='Native App' icon=''
${debuggable ? 'application-debuggable\n' : ''}launchable-activity: name='dev.expo.nativeapp.MainActivity'  label='' icon=''
`;
}

function apksignerCertificates(certificateSha256: string): string {
  return `Signer #1 certificate DN: CN=Example
Signer #1 certificate SHA-256 digest: ${certificateSha256}
Signer #1 certificate SHA-1 digest: 601c347a23823dd3af5674a3456f6b53bb11e2d9
Signer #1 certificate MD5 digest: 83397c273cba58a86721fbcbe78bd6ad
`;
}

function aabManifest({
  label = '@string/app_name',
  debuggable = false,
}: { label?: string; debuggable?: boolean } = {}): string {
  return `<manifest xmlns:android="http://schemas.android.com/apk/res/android" android:compileSdkVersion="34" android:versionCode="7" android:versionName="1.2" package="dev.expo.nativeapp" platformBuildVersionCode="34">
  <uses-sdk android:minSdkVersion="24" android:targetSdkVersion="34"/>
  <application android:allowBackup="true" ${
    debuggable ? 'android:debuggable="true" ' : ''
  }android:label="${label}" android:theme="@style/Theme.NativeApp">
    <activity android:exported="true" android:name="dev.expo.nativeapp.MainActivity"/>
  </application>
</manifest>
`;
}

const AAB_LABEL_RESOURCE = `Package 'dev.expo.nativeapp':
0x7f080001 - string/app_name
\t(default) - [STR] "Native App"
`;

const KEYTOOL_SIGNED_AAB = `Signer #1:

Signature:

Owner: CN=Example
Issuer: CN=Example
Serial number: 76870ea02741929c
Certificate fingerprints:
\t SHA1: 60:1C:34:7A:23:82:3D:D3:AF:56:74:A3:45:6F:6B:53:BB:11:E2:D9
\t SHA256: A7:6D:4D:1E:E2:73:5D:17:88:F6:36:8F:9C:21:23:D7:72:94:BC:A5:34:B4:5A:9F:47:D0:6F:F6:9D:8B:2F:53
Signature algorithm name: SHA256withRSA
`;
const KEYTOOL_UNSIGNED_AAB = 'Not a signed jar file\n';
const AAB_WITH_UNSIGNED_ENTRIES_MESSAGE =
  'The build artifact "app/build/outputs/bundle/release/app-release.aab" has files that its signature does not cover. Most likely a task of the Gradle build changed the AAB after the Android Gradle plugin signed it. Remove that task, or run it before the signing task, such as "signReleaseBundle". To find the files, run "jarsigner -verify -verbose" on the AAB.';

type ToolResult = string | Error;

function mockTools(resultByCommand: Record<string, ToolResult>): void {
  const resultByCommandWithJarsigner: Record<string, ToolResult> = {
    'jarsigner -verify -strict': JARSIGNER_FULLY_SIGNED_AAB,
    ...resultByCommand,
  };
  jest.mocked(spawn).mockImplementation((async (tool: string, args: string[]) => {
    const command = [tool, ...args].join(' ');
    const key = Object.keys(resultByCommandWithJarsigner).find(prefix =>
      command.startsWith(prefix)
    );
    if (!key) {
      throw new Error(`Unexpected command: ${command}`);
    }
    const result = resultByCommandWithJarsigner[key];
    if (result instanceof Error) {
      throw result;
    }
    return { stdout: result };
  }) as any);
}

function failedTool({
  status = 1,
  ...output
}: {
  status?: number;
  stdout?: string;
  stderr?: string;
}): Error {
  return Object.assign(new Error(`The tool exited with non-zero code: ${status}`), {
    status,
    stdout: '',
    stderr: '',
    ...output,
  });
}

const JARSIGNER_FULLY_SIGNED_AAB = failedTool({ status: 4 });
const JARSIGNER_AAB_WITH_UNSIGNED_ENTRIES = failedTool({ status: 20 });
const JARSIGNER_SECURITY_PROPERTIES_OPTION = /^-J-Djava\.security\.properties=(.+)$/;

const UNSIGNED_APK = failedTool({
  stderr: 'DOES NOT VERIFY\nERROR: Missing META-INF/MANIFEST.MF\n',
});

function createVerifyStep({
  artifactPaths = [APK_PATH],
  distribution = 'internal',
  expectedIdentifier,
  expectedCertificateSha256,
  expectedBuildNumber,
}: {
  artifactPaths?: string[];
  distribution?: 'store' | 'internal';
  expectedIdentifier?: string;
  expectedCertificateSha256?: string;
  expectedBuildNumber?: string;
} = {}): ReturnType<
  ReturnType<typeof createVerifyAndroidAppBuildFunction>['createBuildStepFromFunctionCall']
> {
  return createVerifyAndroidAppBuildFunction().createBuildStepFromFunctionCall(
    createGlobalContextMock({ projectTargetDirectory: REPOSITORY_DIRECTORY }),
    {
      callInputs: {
        artifact_paths: artifactPaths.join('\n'),
        distribution,
        expected_identifier: expectedIdentifier,
        expected_certificate_sha256: expectedCertificateSha256,
        expected_build_number: expectedBuildNumber,
      },
    }
  );
}

async function expectUserErrorAsync(
  promise: Promise<void>,
  expected: { errorCode: string; message: string }
): Promise<void> {
  await expect(promise).rejects.toBeInstanceOf(UserError);
  await expect(promise).rejects.toMatchObject(expected);
}

beforeEach(() => {
  jest
    .mocked(detectAndroidArtifactTypeAsync)
    .mockImplementation(async artifactPath => (artifactPath.endsWith('.aab') ? 'aab' : 'apk'));
});

describe(createVerifyAndroidAppBuildFunction, () => {
  it('accepts an APK that the stored keystore signed and outputs the values of its manifest', async () => {
    mockTools({
      'aapt2 dump badging': apkBadging(),
      'apksigner verify --print-certs': apksignerCertificates(KEYSTORE_CERTIFICATE_SHA256),
    });
    const step = createVerifyStep({
      expectedIdentifier: 'dev.expo.nativeapp',
      expectedCertificateSha256: KEYSTORE_CERTIFICATE_SHA256,
    });

    await step.executeAsync();

    expect(spawn).toHaveBeenCalledWith('aapt2', ['dump', 'badging', APK_PATH], { stdio: 'pipe' });
    expect(spawn).toHaveBeenCalledWith('apksigner', ['verify', '--print-certs', APK_PATH], {
      stdio: 'pipe',
    });
    expect(step.outputById.app_name.value).toBe('Native App');
    expect(step.outputById.application_identifier.value).toBe('dev.expo.nativeapp');
    expect(step.outputById.app_version.value).toBe('1.2');
    expect(step.outputById.build_number.value).toBe('7');
  });

  it('accepts an AAB that the stored keystore signed and outputs the values of its manifest', async () => {
    mockTools({
      'bundletool dump manifest': aabManifest(),
      'bundletool dump resources': AAB_LABEL_RESOURCE,
      'keytool -printcert -jarfile': KEYTOOL_SIGNED_AAB,
    });
    const step = createVerifyStep({
      artifactPaths: [AAB_PATH],
      distribution: 'store',
      expectedCertificateSha256: KEYSTORE_CERTIFICATE_SHA256,
    });

    await step.executeAsync();

    expect(spawn).toHaveBeenCalledWith(
      'bundletool',
      ['dump', 'resources', '--bundle', AAB_PATH, '--resource', 'string/app_name', '--values'],
      { stdio: 'pipe' }
    );
    expect(spawn).toHaveBeenCalledWith('keytool', ['-printcert', '-jarfile', AAB_PATH], {
      stdio: 'pipe',
    });
    expect(spawn).toHaveBeenCalledWith(
      'jarsigner',
      ['-verify', '-strict', expect.stringMatching(JARSIGNER_SECURITY_PROPERTIES_OPTION), AAB_PATH],
      { stdio: 'pipe' }
    );
    expect(step.outputById.app_name.value).toBe('Native App');
    expect(step.outputById.application_identifier.value).toBe('dev.expo.nativeapp');
    expect(step.outputById.app_version.value).toBe('1.2');
    expect(step.outputById.build_number.value).toBe('7');
  });

  it.each([
    ['is the text of the manifest', 'Native & App', 'Native & App'],
    ['refers to a resource that is not a string', '@mipmap/label', undefined],
  ])('outputs the label of an AAB when it %s', async (_name, label, expectedAppName) => {
    mockTools({
      'bundletool dump manifest': aabManifest({ label: label.replace('&', '&amp;') }),
      'keytool -printcert -jarfile': KEYTOOL_SIGNED_AAB,
    });
    const step = createVerifyStep({
      artifactPaths: [AAB_PATH],
      distribution: 'store',
    });

    await step.executeAsync();

    expect(step.outputById.app_name.value).toBe(expectedAppName);
  });

  it('verifies every artifact of the application and outputs the values of the first one', async () => {
    mockTools({
      [`aapt2 dump badging ${X86_64_APK_PATH}`]: apkBadging().replace(
        "versionName='1.2'",
        "versionName='1.2-x86_64'"
      ),
      'aapt2 dump badging': apkBadging(),
      'apksigner verify --print-certs': apksignerCertificates(KEYSTORE_CERTIFICATE_SHA256),
    });
    const step = createVerifyStep({
      artifactPaths: [APK_PATH, X86_64_APK_PATH],
      expectedCertificateSha256: KEYSTORE_CERTIFICATE_SHA256,
    });

    await step.executeAsync();

    for (const artifactPath of [APK_PATH, X86_64_APK_PATH]) {
      expect(spawn).toHaveBeenCalledWith('apksigner', ['verify', '--print-certs', artifactPath], {
        stdio: 'pipe',
      });
    }
    expect(step.outputById.application_identifier.value).toBe('dev.expo.nativeapp');
    expect(step.outputById.app_version.value).toBe('1.2');
  });

  it('warns for each artifact that does not carry the build number that EAS set', async () => {
    mockTools({
      [`aapt2 dump badging ${APK_PATH}`]: apkBadging().replace(
        "versionCode='7'",
        "versionCode='58'"
      ),
      'aapt2 dump badging': apkBadging(),
      'apksigner verify --print-certs': apksignerCertificates(KEYSTORE_CERTIFICATE_SHA256),
    });
    const step = createVerifyStep({
      artifactPaths: [APK_PATH, X86_64_APK_PATH],
      expectedBuildNumber: '58',
    });

    await step.executeAsync();

    expect(jest.mocked(step.ctx.logger.warn).mock.calls).toEqual([
      [
        'EAS set the version code to 58, but the build artifact "app/build/outputs/apk/release/app-x86_64-release.apk" has 7. The build of the project does not use the number that EAS set. To use the version code that EAS set, remove the code in the Gradle build files that sets the version code of a build output, such as "versionCodeOverride". To build with the version code of the project, set "auto_increment: false".',
      ],
    ]);
  });

  it('accepts a debuggable APK that the project signed with any certificate', async () => {
    mockTools({
      'aapt2 dump badging': apkBadging({ debuggable: true }),
      'apksigner verify --print-certs': apksignerCertificates(DEBUG_CERTIFICATE_SHA256),
    });

    await expect(createVerifyStep().executeAsync()).resolves.toBeUndefined();
  });

  it('accepts an APK that is signed with a key rotation and reads the certificate of each signer', async () => {
    const rotatedCertificateSha256 =
      'c95569ad3886759c6b95ecf18feae9e307089311cfbc7e9ea0097d93be8f9ba1';
    mockTools({
      'aapt2 dump badging': apkBadging(),
      'apksigner verify --print-certs': `Signer (minSdkVersion=33, maxSdkVersion=2147483647) certificate DN: CN=Rotated
Signer (minSdkVersion=33, maxSdkVersion=2147483647) certificate SHA-256 digest: ${rotatedCertificateSha256}
Signer (minSdkVersion=33, maxSdkVersion=2147483647) certificate SHA-1 digest: 736fa24f36a9d739765b165dbed0dbe553a02e6b
Signer (minSdkVersion=24, maxSdkVersion=32) certificate DN: CN=Example
Signer (minSdkVersion=24, maxSdkVersion=32) certificate SHA-256 digest: ${KEYSTORE_CERTIFICATE_SHA256}
Signer (minSdkVersion=24, maxSdkVersion=32) certificate SHA-1 digest: 601c347a23823dd3af5674a3456f6b53bb11e2d9
`,
    });
    const step = createVerifyStep();

    await step.executeAsync();

    expect(step.ctx.logger.info).toHaveBeenCalledWith(
      `Checked "app/build/outputs/apk/release/app-release.apk": dev.expo.nativeapp, signed with the certificate ${rotatedCertificateSha256}, ${KEYSTORE_CERTIFICATE_SHA256} (SHA-256).`
    );
  });

  it('rejects artifacts of more than one application before it checks a signature', async () => {
    mockTools({
      [`aapt2 dump badging ${TEST_APK_PATH}`]: apkBadging().replaceAll('nativeapp', 'tests'),
      'aapt2 dump badging': apkBadging(),
    });

    await expectUserErrorAsync(
      createVerifyStep({
        artifactPaths: [APK_PATH, TEST_APK_PATH],
        expectedIdentifier: 'dev.expo.tests',
      }).executeAsync(),
      {
        errorCode: 'ANDROID_ARTIFACTS_OF_SEVERAL_APPLICATIONS',
        message:
          'The build produced artifacts of more than one application: "app/build/outputs/apk/release/app-release.apk" (dev.expo.nativeapp), "tests/build/outputs/apk/debug/tests-debug.apk" (dev.expo.tests). A build job builds one application. Set "gradle_command" to a task that names one module and one variant, such as ":app:assemblePaidRelease". To build another application, add a build job for it.',
      }
    );
    expect(spawn).not.toHaveBeenCalledWith('apksigner', expect.anything(), expect.anything());
  });

  it('names a bundle task when a store build produced AABs of more than one application', async () => {
    mockTools({
      [`bundletool dump manifest --bundle ${WEAR_AAB_PATH}`]: aabManifest({
        label: 'Native App',
      }).replace('package="dev.expo.nativeapp"', 'package="dev.expo.nativeapp.wear"'),
      'bundletool dump manifest': aabManifest({ label: 'Native App' }),
    });

    await expectUserErrorAsync(
      createVerifyStep({
        artifactPaths: [AAB_PATH, WEAR_AAB_PATH],
        distribution: 'store',
      }).executeAsync(),
      {
        errorCode: 'ANDROID_ARTIFACTS_OF_SEVERAL_APPLICATIONS',
        message:
          'The build produced artifacts of more than one application: "app/build/outputs/bundle/release/app-release.aab" (dev.expo.nativeapp), "wear/build/outputs/bundle/release/wear-release.aab" (dev.expo.nativeapp.wear). A build job builds one application. Set "gradle_command" to a task that names one module and one variant, such as ":app:bundlePaidRelease". To build another application, add a build job for it.',
      }
    );
  });

  it('rejects an application that is not the one of the expected identifier', async () => {
    mockTools({
      'bundletool dump manifest': aabManifest({ label: 'Native App' }),
    });

    await expectUserErrorAsync(
      createVerifyStep({
        artifactPaths: [AAB_PATH],
        distribution: 'store',
        expectedIdentifier: 'dev.expo.nativeapp.paid',
      }).executeAsync(),
      {
        errorCode: 'ANDROID_ARTIFACT_IDENTIFIER_MISMATCH',
        message:
          'The build produced the application "dev.expo.nativeapp", but "app_identifier" is "dev.expo.nativeapp.paid". Set "app_identifier" to "dev.expo.nativeapp", or set "gradle_command" to the task that builds "dev.expo.nativeapp.paid".',
      }
    );
  });

  it('warns about an APK of a store build and verifies the artifacts of both types', async () => {
    mockTools({
      'bundletool dump manifest': aabManifest({ label: 'Native App' }),
      'keytool -printcert -jarfile': KEYTOOL_SIGNED_AAB,
      'aapt2 dump badging': apkBadging(),
      'apksigner verify --print-certs': apksignerCertificates(KEYSTORE_CERTIFICATE_SHA256),
    });
    const step = createVerifyStep({
      artifactPaths: [AAB_PATH, APK_PATH],
      distribution: 'store',
      expectedCertificateSha256: KEYSTORE_CERTIFICATE_SHA256,
    });

    await step.executeAsync();

    expect(jest.mocked(step.ctx.logger.warn).mock.calls).toEqual([
      [
        'The build artifact "app/build/outputs/apk/release/app-release.apk" is an APK, and a build with "distribution: store" is expected to produce AABs. To build AABs only, set "gradle_command" to a bundle task, such as "bundleRelease". To build APKs, set "distribution: internal".',
      ],
    ]);
    expect(spawn).toHaveBeenCalledWith('keytool', ['-printcert', '-jarfile', AAB_PATH], {
      stdio: 'pipe',
    });
    expect(spawn).toHaveBeenCalledWith('apksigner', ['verify', '--print-certs', APK_PATH], {
      stdio: 'pipe',
    });
    expect(step.outputById.application_identifier.value).toBe('dev.expo.nativeapp');
  });

  it('warns only about the type of a debuggable AAB of an internal build', async () => {
    mockTools({
      'bundletool dump manifest': aabManifest({ label: 'Native App', debuggable: true }),
      'keytool -printcert -jarfile': KEYTOOL_SIGNED_AAB,
    });
    const step = createVerifyStep({ artifactPaths: [AAB_PATH] });

    await step.executeAsync();

    expect(jest.mocked(step.ctx.logger.warn).mock.calls).toEqual([
      [
        'The build artifact "app/build/outputs/bundle/release/app-release.aab" is an AAB, and a build with "distribution: internal" is expected to produce APKs, because a device cannot install an AAB. To build APKs only, set "gradle_command" to an assemble task, such as "assembleRelease". To build AABs, set "distribution: store".',
      ],
    ]);
  });

  it('warns about a debuggable AAB of a store build', async () => {
    mockTools({
      'bundletool dump manifest': aabManifest({ label: 'Native App', debuggable: true }),
      'keytool -printcert -jarfile': KEYTOOL_SIGNED_AAB,
    });
    const step = createVerifyStep({
      artifactPaths: [AAB_PATH],
      distribution: 'store',
    });

    await step.executeAsync();

    expect(jest.mocked(step.ctx.logger.warn).mock.calls).toEqual([
      [
        'The build artifact "app/build/outputs/bundle/release/app-release.aab" is debuggable, and Google Play does not accept a debuggable AAB. Set "gradle_command" to the bundle task of a variant that is not debuggable, such as "bundleRelease".',
      ],
    ]);
  });

  it('warns about an APK without a signature that apksigner verifies when the project signs, and logs what apksigner reports', async () => {
    mockTools({
      'aapt2 dump badging': apkBadging(),
      'apksigner verify --print-certs': UNSIGNED_APK,
    });
    const step = createVerifyStep();

    await step.executeAsync();

    expect(jest.mocked(step.ctx.logger.warn).mock.calls).toEqual([
      [
        'EAS could not verify a signature in the build artifact "app/build/outputs/apk/release/app-release.apk", and a device installs only an APK with a valid signature. With "credentials: none" the project signs the build: add a signing configuration to the build type, set "gradle_command" to a debug task such as "assembleDebug", or set "credentials: remote" to sign with the keystore stored on EAS.',
      ],
    ]);
    expect(step.ctx.logger.info).toHaveBeenCalledWith(
      'apksigner did not verify a signature in "app-release.apk":\nDOES NOT VERIFY\nERROR: Missing META-INF/MANIFEST.MF'
    );
    expect(step.ctx.logger.info).toHaveBeenCalledWith(
      'Checked "app/build/outputs/apk/release/app-release.apk": dev.expo.nativeapp, signature not verified.'
    );
  });

  it('warns about an AAB without a signature when the project signs', async () => {
    mockTools({
      'bundletool dump manifest': aabManifest({ label: 'Native App' }),
      'keytool -printcert -jarfile': KEYTOOL_UNSIGNED_AAB,
    });
    const step = createVerifyStep({
      artifactPaths: [AAB_PATH],
      distribution: 'store',
    });

    await step.executeAsync();

    expect(jest.mocked(step.ctx.logger.warn).mock.calls).toEqual([
      [
        'EAS could not verify a signature in the build artifact "app/build/outputs/bundle/release/app-release.aab", and an AAB must be signed before it is uploaded to Google Play. With "credentials: none" the project signs the build: add a signing configuration to the build type, or set "credentials: remote" to sign with the keystore stored on EAS.',
      ],
    ]);
  });

  it('rejects an artifact without a verified signature that the stored keystore had to sign', async () => {
    mockTools({
      'aapt2 dump badging': apkBadging(),
      'apksigner verify --print-certs': UNSIGNED_APK,
    });

    await expectUserErrorAsync(
      createVerifyStep({ expectedCertificateSha256: KEYSTORE_CERTIFICATE_SHA256 }).executeAsync(),
      {
        errorCode: 'ANDROID_ARTIFACT_SIGNATURE_NOT_VERIFIED',
        message:
          'EAS could not verify a signature in the build artifact "app/build/outputs/apk/release/app-release.apk". EAS wrote the signing properties of the stored keystore to "gradle.properties" in the Gradle user home. If "gradle_command" sets another Gradle user home ("-g" or "--gradle-user-home"), remove that option. If the project must sign the build itself, set "credentials: none".',
      }
    );
  });

  it('rejects an artifact that another certificate than the one of the stored keystore signed', async () => {
    mockTools({
      'aapt2 dump badging': apkBadging(),
      'apksigner verify --print-certs': apksignerCertificates(DEBUG_CERTIFICATE_SHA256),
    });

    await expectUserErrorAsync(
      createVerifyStep({ expectedCertificateSha256: KEYSTORE_CERTIFICATE_SHA256 }).executeAsync(),
      {
        errorCode: 'ANDROID_ARTIFACT_CERTIFICATE_MISMATCH',
        message: `The build artifact "app/build/outputs/apk/release/app-release.apk" is signed with the certificate ${DEBUG_CERTIFICATE_SHA256} (SHA-256), and the certificate of the keystore stored on EAS is ${KEYSTORE_CERTIFICATE_SHA256}. EAS wrote the signing properties of the stored keystore to "gradle.properties" in the Gradle user home. If "gradle_command" sets another Gradle user home ("-g" or "--gradle-user-home"), remove that option. If the project must sign the build itself, set "credentials: none".`,
      }
    );
  });

  it('has jarsigner read the signatures of the algorithms that the JDK disabled for JARs', async () => {
    mockTools({
      'bundletool dump manifest': aabManifest({ label: 'Native App' }),
      'keytool -printcert -jarfile': KEYTOOL_SIGNED_AAB,
    });

    const runTool = jest.mocked(spawn).getMockImplementation()!;
    let securityProperties: string | undefined;
    jest.mocked(spawn).mockImplementation(((tool: string, args: string[]) => {
      if (tool === 'jarsigner') {
        const [, securityPropertiesPath] = args[2].match(JARSIGNER_SECURITY_PROPERTIES_OPTION)!;
        securityProperties = fs.readFileSync(securityPropertiesPath, 'utf8');
      }
      return runTool(tool, args);
    }) as any);

    await createVerifyStep({ artifactPaths: [AAB_PATH], distribution: 'store' }).executeAsync();

    expect(securityProperties).toBe('jdk.jar.disabledAlgorithms=\n');
  });

  it.each([
    ['verifies the AAB', JARSIGNER_FULLY_SIGNED_AAB],
    ['cannot read the AAB', failedTool({ status: 1 })],
  ])(
    'removes the temporary directory of jarsigner when jarsigner %s',
    async (_outcome, jarsignerResult) => {
      mockTools({
        'bundletool dump manifest': aabManifest({ label: 'Native App' }),
        'keytool -printcert -jarfile': KEYTOOL_SIGNED_AAB,
        'jarsigner -verify -strict': jarsignerResult,
      });

      await Promise.allSettled([
        createVerifyStep({ artifactPaths: [AAB_PATH], distribution: 'store' }).executeAsync(),
      ]);

      expect(fs.readdirSync(os.tmpdir())).not.toContainEqual(expect.stringMatching(/^jarsigner-/));
    }
  );

  it('rejects an AAB with files that the signature of the stored keystore does not cover', async () => {
    mockTools({
      'bundletool dump manifest': aabManifest({ label: 'Native App' }),
      'keytool -printcert -jarfile': KEYTOOL_SIGNED_AAB,
      'jarsigner -verify -strict': JARSIGNER_AAB_WITH_UNSIGNED_ENTRIES,
    });

    await expectUserErrorAsync(
      createVerifyStep({
        artifactPaths: [AAB_PATH],
        distribution: 'store',
        expectedCertificateSha256: KEYSTORE_CERTIFICATE_SHA256,
      }).executeAsync(),
      {
        errorCode: 'ANDROID_ARTIFACT_PARTIALLY_SIGNED',
        message: AAB_WITH_UNSIGNED_ENTRIES_MESSAGE,
      }
    );
  });

  it('warns about an AAB with files that its signature does not cover when the project signs', async () => {
    mockTools({
      'bundletool dump manifest': aabManifest({ label: 'Native App' }),
      'keytool -printcert -jarfile': KEYTOOL_SIGNED_AAB,
      'jarsigner -verify -strict': JARSIGNER_AAB_WITH_UNSIGNED_ENTRIES,
    });
    const step = createVerifyStep({
      artifactPaths: [AAB_PATH],
      distribution: 'store',
    });

    await step.executeAsync();

    expect(jest.mocked(step.ctx.logger.warn).mock.calls).toEqual([
      [AAB_WITH_UNSIGNED_ENTRIES_MESSAGE],
    ]);
    expect(step.outputById.application_identifier.value).toBe('dev.expo.nativeapp');
  });

  it.each([
    ['the stored keystore', KEYSTORE_CERTIFICATE_SHA256],
    ['the project', undefined],
  ])(
    'fails with a user error when jarsigner cannot read an AAB that %s signs',
    async (_name, expectedCertificateSha256) => {
      mockTools({
        'bundletool dump manifest': aabManifest({ label: 'Native App' }),
        'keytool -printcert -jarfile': KEYTOOL_SIGNED_AAB,
        'jarsigner -verify -strict': failedTool({
          status: 1,
          stdout:
            '\njarsigner error: java.util.zip.ZipException: invalid entry CRC (expected 0x34c10eff but got 0x34c10e00)\n',
        }),
      });

      await expectUserErrorAsync(
        createVerifyStep({
          artifactPaths: [AAB_PATH],
          distribution: 'store',
          expectedCertificateSha256,
        }).executeAsync(),
        {
          errorCode: 'ANDROID_ARTIFACT_NOT_READABLE',
          message:
            'EAS cannot read the build artifact "app-release.aab" with jarsigner. Check that the build produces a valid application archive. jarsigner output:\njarsigner error: java.util.zip.ZipException: invalid entry CRC (expected 0x34c10eff but got 0x34c10e00)',
        }
      );
    }
  );

  it('fails with a user error when a tool cannot read the artifact', async () => {
    mockTools({
      'aapt2 dump badging': failedTool({ stderr: 'error: failed opening zip: Invalid file.' }),
    });

    await expectUserErrorAsync(createVerifyStep().executeAsync(), {
      errorCode: 'ANDROID_ARTIFACT_NOT_READABLE',
      message:
        'EAS cannot read the build artifact "app-release.apk" with aapt2. Check that the build produces a valid application archive.',
    });
  });

  it.each([
    ['aapt2', 'aapt2 dump badging', APK_PATH],
    ['apksigner', 'apksigner verify --print-certs', APK_PATH],
    ['jarsigner', 'jarsigner -verify -strict', AAB_PATH],
  ])('fails with a system error when a signal stops %s', async (tool, command, artifactPath) => {
    mockTools({
      'aapt2 dump badging': apkBadging(),
      'bundletool dump manifest': aabManifest({ label: 'Native App' }),
      'keytool -printcert -jarfile': KEYTOOL_SIGNED_AAB,
      [command]: Object.assign(new Error(`${tool} exited with signal: SIGKILL`), {
        status: null,
        signal: 'SIGKILL',
        stdout: '',
        stderr: '',
      }),
    });
    const promise = createVerifyStep({ artifactPaths: [artifactPath] }).executeAsync();

    await expect(promise).rejects.toBeInstanceOf(SystemError);
    await expect(promise).rejects.toThrow(
      `The worker got no exit code from ${tool}, so the result of the tool is not known. Run the build again, and contact Expo support if it keeps failing.`
    );
  });

  it('fails with a system error when a tool is not on the PATH', async () => {
    mockTools({
      'aapt2 dump badging': apkBadging(),
      'apksigner verify --print-certs': Object.assign(new Error('spawn apksigner ENOENT'), {
        code: 'ENOENT',
      }),
    });

    const promise = createVerifyStep().executeAsync();

    await expect(promise).rejects.toBeInstanceOf(SystemError);
    await expect(promise).rejects.toThrow(
      'apksigner is not installed or is not available on the worker PATH.'
    );
  });
});
