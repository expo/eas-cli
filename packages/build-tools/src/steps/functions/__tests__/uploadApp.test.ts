import { Android, BuildJob, ManagedArtifactType, Metadata, Workflow } from '@expo/eas-build-job';
import spawn from '@expo/spawn-async';
import { BuildStep } from '@expo/steps';
import { Client } from '@urql/core';
import { vol } from 'memfs';
import { createHash } from 'node:crypto';
import path from 'node:path';

import { createGlobalContextMock } from '../../../__tests__/utils/context';
import {
  createTestAndroidJob,
  createTestGradleJob,
  createTestIosJob,
  createTestXcodeJob,
  createTestXcodeSimulatorJob,
} from '../../../__tests__/utils/job';
import { CustomBuildContext } from '../../../customBuildContext';
import { detectAndroidArtifactTypeAsync } from '../../utils/android/appArtifact';
import { resolveStoredAndroidKeystoreAsync } from '../../utils/android/credentials/storedKeystore';
import { getSharedStepResults } from '../../utils/appBuild/results';
import { readIpaInfoAsync } from '../readIpaInfo';
import { updateRemoteBuildMetadataAsync } from '../updateRemoteBuildMetadata';
import { createUploadAppBuildFunction } from '../uploadApp';

jest.mock('@expo/spawn-async');
jest.mock('../../utils/android/appArtifact');
jest.mock('../../utils/android/credentials/storedKeystore');
jest.mock('../readIpaInfo', () => ({
  ...jest.requireActual('../readIpaInfo'),
  readIpaInfoAsync: jest.fn(),
}));
jest.mock('../updateRemoteBuildMetadata');

const REPOSITORY_DIRECTORY = '/repository';
const IPA_PATH = '/builds/MyApp (Dev).ipa';
const APK_PATH = `${REPOSITORY_DIRECTORY}/app/build/outputs/apk/release/app-release.apk`;
const APP_IDENTIFIER = 'dev.expo.nativeapp';
const CERTIFICATE_SHA256 = createHash('sha256').update('certificate').digest('hex');
const DEBUG_CERTIFICATE_SHA256 = createHash('sha256').update('debug certificate').digest('hex');
const KEYSTORE: Android.Keystore = {
  dataBase64: 'a2V5c3RvcmU=',
  keystorePassword: 'store-password',
  keyAlias: 'upload',
};

const graphqlClient = {} as Client;
const uploadArtifact = jest.fn();

function createStep(
  job: BuildJob,
  {
    applicationArchivePath,
    workingDirectory,
    metadata,
  }: {
    applicationArchivePath?: string;
    workingDirectory?: string;
    metadata?: Partial<Metadata>;
  } = {}
): BuildStep {
  return createUploadAppBuildFunction({
    job,
    metadata,
    graphqlClient,
    runtimeApi: { uploadArtifact },
  } as unknown as CustomBuildContext<BuildJob>).createBuildStepFromFunctionCall(
    createGlobalContextMock({
      projectTargetDirectory: REPOSITORY_DIRECTORY,
      staticContextContent: { job, metadata },
    }),
    { callInputs: { application_archive_path: applicationArchivePath }, workingDirectory }
  );
}

function createExpoJob(keystore?: Android.Keystore): Android.Job {
  return {
    ...createTestAndroidJob(),
    applicationArchivePath: undefined,
    secrets: keystore ? { buildCredentials: { keystore } } : {},
  };
}

function reserveBuildNumbers(
  step: BuildStep,
  buildNumbers: string[],
  applicationIdentifier = APP_IDENTIFIER
): void {
  getSharedStepResults(step.ctx.global).reservedBuildNumbers.push(
    ...buildNumbers.map(buildNumber => ({ applicationIdentifier, buildNumber }))
  );
}

function expectUploadOf(...paths: string[]): void {
  expect(uploadArtifact).toHaveBeenCalledWith(
    expect.objectContaining({
      artifact: { type: ManagedArtifactType.APPLICATION_ARCHIVE, paths },
    })
  );
}

async function expectNoUploadAsync(
  step: BuildStep,
  expected: { errorCode: string; message?: unknown }
): Promise<void> {
  await expect(step.executeAsync()).rejects.toMatchObject(expected);
  expect(updateRemoteBuildMetadataAsync).not.toHaveBeenCalled();
  expect(uploadArtifact).not.toHaveBeenCalled();
}

function mockIpa({
  dtPlatformName = 'iphoneos',
  bundleVersion = '43',
}: { dtPlatformName?: string; bundleVersion?: string } = {}): void {
  jest.mocked(readIpaInfoAsync).mockResolvedValue({
    appName: 'MyApp',
    bundleIdentifier: APP_IDENTIFIER,
    dtPlatformName,
    bundleShortVersion: '1.2.0',
    bundleVersion,
  } as Awaited<ReturnType<typeof readIpaInfoAsync>>);
}

interface TestApk {
  certificateSha256?: string | null;
  versionCode?: string;
}

function mockApk(apk: TestApk = {}, apkByFileName: Record<string, TestApk> = {}): void {
  jest.mocked(spawn).mockImplementation((async (tool: string, args: string[]) => {
    const { certificateSha256 = CERTIFICATE_SHA256, versionCode = '43' } =
      apkByFileName[path.basename(args[args.length - 1])] ?? apk;
    switch (tool) {
      case 'keytool':
        vol.writeFileSync(args[args.indexOf('-file') + 1], 'certificate');
        return {};
      case 'aapt2':
        return {
          stdout: `package: name='${APP_IDENTIFIER}' versionCode='${versionCode}' versionName='1.2.0'\napplication-label:'MyApp'\n`,
        };
      case 'apksigner':
        if (certificateSha256 === null) {
          throw Object.assign(new Error(), { status: 1, stdout: '', stderr: 'DOES NOT VERIFY' });
        }
        return { stdout: `Signer #1 certificate SHA-256 digest: ${certificateSha256}\n` };
    }
    throw new Error(`Unexpected tool: ${tool}`);
  }) as any);
}

beforeEach(() => {
  vol.fromJSON({ [IPA_PATH]: '', [APK_PATH]: '' });
  jest
    .mocked(detectAndroidArtifactTypeAsync)
    .mockImplementation(async file => (file.endsWith('.aab') ? 'aab' : 'apk'));
  jest.mocked(resolveStoredAndroidKeystoreAsync).mockResolvedValue(KEYSTORE);
  mockIpa();
  mockApk();
});

describe(createUploadAppBuildFunction, () => {
  describe('the app that it uploads', () => {
    it('is the one that an earlier step compiled', async () => {
      const step = createStep(createTestXcodeJob());
      getSharedStepResults(step.ctx.global).compiledApps.push({
        files: [IPA_PATH],
        sdk: 'iphoneos',
      });

      await step.executeAsync();

      expect(updateRemoteBuildMetadataAsync).toHaveBeenCalledWith(
        expect.objectContaining({ graphqlClient }),
        expect.objectContaining({
          appName: 'MyApp',
          appIdentifier: APP_IDENTIFIER,
          appVersion: '1.2.0',
          appBuildVersion: '43',
        }),
        expect.objectContaining({ repositoryDirectory: REPOSITORY_DIRECTORY })
      );
      expect(step.ctx.logger.info).toHaveBeenCalledWith(
        'The app of this build is from an earlier "eas/xcode_build" step.'
      );
      expectUploadOf(IPA_PATH);
    });

    it.each([
      ['"application_archive_path" has only an empty line', '\n', [IPA_PATH]],
      ['two earlier steps compiled the same file', undefined, [IPA_PATH, IPA_PATH]],
    ])(
      'is the one that an earlier step compiled, also when %s',
      async (_description, applicationArchivePath, compiledFiles) => {
        const step = createStep(createTestXcodeJob(), { applicationArchivePath });
        getSharedStepResults(step.ctx.global).compiledApps.push(
          ...compiledFiles.map(file => ({ files: [file], sdk: 'iphoneos' }))
        );

        await step.executeAsync();

        expectUploadOf(IPA_PATH);
      }
    );

    it('must still be where the earlier step wrote it', async () => {
      const step = createStep(createTestGradleJob());
      getSharedStepResults(step.ctx.global).compiledApps.push({ files: [APK_PATH, '/moved.apk'] });

      await expectNoUploadAsync(step, {
        errorCode: 'APP_TO_UPLOAD_NOT_FOUND',
        message:
          'The app "/moved.apk" of an earlier "eas/gradle_build" step does not exist anymore. If a later step moved it, set "application_archive_path" in "with" to its new path.',
      });
    });

    it('must be named when earlier steps compiled two apps', async () => {
      const step = createStep(createTestGradleJob());
      getSharedStepResults(step.ctx.global).compiledApps.push(
        { files: [APK_PATH] },
        { files: ['/repository/wear/build/outputs/apk/release/wear-release.apk'] }
      );

      await expectNoUploadAsync(step, {
        errorCode: 'EAS_STEP_DIFFERENT_RESULTS',
        message: expect.stringContaining(
          'Earlier steps built different apps, so "eas/upload_app" cannot choose one. Set "application_archive_path" in "with"'
        ),
      });
    });

    it('is the one in "with", also when an earlier step compiled another one', async () => {
      const step = createStep(createTestXcodeJob(), { applicationArchivePath: IPA_PATH });
      getSharedStepResults(step.ctx.global).compiledApps.push({ files: ['/builds/Other.ipa'] });

      await step.executeAsync();

      expectUploadOf(IPA_PATH);
    });

    it('can be several files, with paths from the working directory of the step', async () => {
      vol.fromJSON(
        { 'dist/arm64.apk': '', 'dist/x86.apk': '', 'other.apk': '' },
        `${REPOSITORY_DIRECTORY}/apps/mobile`
      );
      const step = createStep(createTestGradleJob(), {
        applicationArchivePath: `dist/*.apk\n./other.apk\n${APK_PATH}\n`,
        workingDirectory: 'apps/mobile',
      });

      await step.executeAsync();

      expectUploadOf(
        `${REPOSITORY_DIRECTORY}/apps/mobile/dist/arm64.apk`,
        `${REPOSITORY_DIRECTORY}/apps/mobile/dist/x86.apk`,
        `${REPOSITORY_DIRECTORY}/apps/mobile/other.apk`,
        APK_PATH
      );
    });

    it.each([
      [
        'a path from the project directory in "params"',
        createTestGradleJob({ projectDirectory: 'apps', applicationArchivePath: 'dist/*.apk' }),
        'apps/dist/app.apk',
        '"application_archive_path" in "params" ("dist/*.apk")',
      ],
      [
        'a path from the repository root in "params"',
        createTestGradleJob({ projectDirectory: 'apps', applicationArchivePath: '/dist/**' }),
        'dist/apk/app.apk',
        '"application_archive_path" in "params" ("/dist/**")',
      ],
      [
        'a path in eas.json',
        { ...createExpoJob(KEYSTORE), applicationArchivePath: 'dist/*.apk' },
        'dist/app.apk',
        '"applicationArchivePath" in eas.json ("dist/*.apk")',
      ],
    ])(
      'is the one that the job names with %s, when no step compiled one',
      async (_description, job, file, source) => {
        vol.fromJSON({ [file]: '' }, REPOSITORY_DIRECTORY);
        const step = createStep(job);

        await step.executeAsync();

        expect(step.ctx.logger.info).toHaveBeenCalledWith(
          `The app of this build is from ${source}.`
        );
        expectUploadOf(`${REPOSITORY_DIRECTORY}/${file}`);
      }
    );

    it.each([
      [
        'the path in "params"',
        createTestGradleJob({ applicationArchivePath: 'dist/*.apk' }),
        undefined,
        'EAS found no file that matches "application_archive_path" in "params" ("dist/*.apk"), read from "/" (a path from the repository root). "application_archive_path" is read from "project_directory", or from the repository root when it starts with "/". Set "application_archive_path" in "params" to the path of the app, or to a glob pattern that matches it.',
      ],
      [
        'the path in eas.json',
        { ...createExpoJob(), applicationArchivePath: 'dist/*.apk' },
        undefined,
        'EAS found no file that matches "applicationArchivePath" in eas.json ("dist/*.apk"), read from "/" (a path from the repository root). A relative path starts at the working directory of the step. A path that starts with "/" is a full path on the build machine. Set "applicationArchivePath" in eas.json to the path of the app, or to a glob pattern that matches it.',
      ],
      [
        'one of the paths in "with"',
        createTestGradleJob(),
        `${APK_PATH}\n/dist/app.apk`,
        'EAS found no file that matches "application_archive_path" ("/dist/app.apk"). A relative path starts at the working directory of the step. A path that starts with "/" is a full path on the build machine. Set "application_archive_path" to the path of the app, or to a glob pattern that matches it.',
      ],
    ])('must exist when it is %s', async (_description, job, applicationArchivePath, message) => {
      await expectNoUploadAsync(createStep(job, { applicationArchivePath }), {
        errorCode: 'APP_TO_UPLOAD_NOT_FOUND',
        message,
      });
    });

    it('cannot be a directory in an Android job', async () => {
      const directory = path.dirname(APK_PATH);
      const step = createStep(createTestGradleJob(), { applicationArchivePath: directory });

      await expectNoUploadAsync(step, {
        errorCode: 'APP_TO_UPLOAD_NOT_FOUND',
        message: `"application_archive_path" ("${directory}") is a directory. Set "application_archive_path" to the path of the app, or to a glob pattern that matches it.`,
      });
    });

    it.each([
      ['an iOS job', createTestXcodeJob(), 'eas/xcode_build'],
      ['an Android job', createExpoJob(), 'eas/gradle_build'],
    ])('must come from a step or a setting in %s', async (_description, job, compileStep) => {
      await expectNoUploadAsync(createStep(job), {
        errorCode: 'NO_APP_TO_UPLOAD',
        message: `There is no app to upload. Run "${compileStep}" before this step, or set "application_archive_path" in "with" to the app that your own command builds.`,
      });
    });
  });

  it('needs the build profile', async () => {
    await expectNoUploadAsync(
      createStep({ ...createTestIosJob(), type: Workflow.UNKNOWN, steps: [] }),
      { errorCode: 'EAS_STEP_BUILD_PROFILE_NOT_READ' }
    );
  });

  describe('in an iOS job', () => {
    it('fails for another app identifier', async () => {
      const step = createStep(createTestXcodeJob({ appIdentifier: 'com.example.other' }), {
        applicationArchivePath: IPA_PATH,
      });

      await expectNoUploadAsync(step, { errorCode: 'IOS_ARTIFACT_IDENTIFIER_MISMATCH' });
    });

    it('fails for another SDK than the one that "eas/xcode_build" built for', async () => {
      const step = createStep(createTestXcodeJob());
      getSharedStepResults(step.ctx.global).compiledApps.push({
        files: [IPA_PATH],
        sdk: 'appletvos',
      });

      await expectNoUploadAsync(step, { errorCode: 'IOS_ARTIFACT_PLATFORM_MISMATCH' });
    });

    it.each([
      ['a device', createTestXcodeJob(), 'iphonesimulator', '"distribution" in "params"'],
      ['a simulator', createTestXcodeSimulatorJob(), 'iphoneos', '"distribution" in "params"'],
      ['a device', createTestIosJob(), 'iphonesimulator', '"simulator" in the build profile'],
    ])(
      'fails in a job for %s when a command of the user built the app for the other destination',
      async (expectedDestination, job, dtPlatformName, setting) => {
        mockIpa({ dtPlatformName });

        await expectNoUploadAsync(createStep(job, { applicationArchivePath: IPA_PATH }), {
          errorCode: 'IOS_ARTIFACT_PLATFORM_MISMATCH',
          message: `The app "MyApp (Dev).ipa" was built for "${dtPlatformName}", but this job builds an app for ${expectedDestination}. Check the destination of the command that builds the app, and ${setting}.`,
        });
      }
    );

    it('uploads an app that a command of the user built for another device platform', async () => {
      mockIpa({ dtPlatformName: 'appletvos' });

      await createStep(createTestXcodeJob(), { applicationArchivePath: IPA_PATH }).executeAsync();

      expectUploadOf(IPA_PATH);
    });

    it('uploads the folder of a simulator app', async () => {
      const appPath = '/builds/Products/MyApp.app';
      vol.fromJSON({
        [`${appPath}/Info.plist`]:
          '<plist version="1.0"><dict><key>CFBundleIdentifier</key><string>dev.expo.nativeapp</string><key>DTPlatformName</key><string>iphonesimulator</string></dict></plist>',
      });

      await createStep(createTestXcodeSimulatorJob(), {
        applicationArchivePath: '/builds/Products/*.app',
      }).executeAsync();

      expectUploadOf(appPath);
    });

    it('fails for the folder of an app in a job for a device', async () => {
      vol.fromJSON({ '/builds/Products/MyApp.app/Info.plist': '' });
      const step = createStep(createTestXcodeJob(), {
        applicationArchivePath: '/builds/Products/MyApp.app',
      });

      await expectNoUploadAsync(step, {
        errorCode: 'IOS_APP_NOT_EXPORTED',
        message:
          '"MyApp.app" is not an ".ipa", and a build for a device needs one. Build the app with "eas/xcode_build", or export your archive with "xcodebuild -exportArchive" and set "application_archive_path" to the ".ipa".',
      });
    });

    it.each([
      ['MyApp.xcarchive', { '/builds/MyApp.xcarchive/Info.plist': '' }],
      ['MyApp.zip', { '/builds/MyApp.zip': '' }],
    ])('fails for %s in a job that builds for a simulator', async (fileName, files) => {
      vol.fromJSON(files);
      const step = createStep(createTestXcodeSimulatorJob(), {
        applicationArchivePath: `/builds/${fileName}`,
      });

      await expectNoUploadAsync(step, {
        errorCode: 'APP_TO_UPLOAD_NOT_FOUND',
        message: `"${fileName}" is not an ".app", and a build for a simulator needs one. Set "application_archive_path" to the ".app". In an ".xcarchive", it is in "Products/Applications".`,
      });
    });

    it('does not name an SDK for an app whose Info.plist has none', async () => {
      const appPath = '/builds/Products/MyApp.app';
      vol.fromJSON({
        [`${appPath}/Info.plist`]:
          '<plist version="1.0"><dict><key>CFBundleIdentifier</key><string>dev.expo.nativeapp</string></dict></plist>',
      });
      const step = createStep(createTestXcodeSimulatorJob(), { applicationArchivePath: appPath });

      await step.executeAsync();

      expect(step.ctx.logger.info).toHaveBeenCalledWith(
        'Verified "MyApp.app": dev.expo.nativeapp.'
      );
    });

    it('fails for more than one app', async () => {
      vol.fromJSON({ '/builds/Other.ipa': '' });
      const step = createStep(createTestXcodeJob(), { applicationArchivePath: '/builds/*.ipa' });

      await expectNoUploadAsync(step, {
        errorCode: 'IOS_SEVERAL_APPS_TO_UPLOAD',
        message: `EAS found 2 iOS apps: ${IPA_PATH}, /builds/Other.ipa. An iOS build has one app. Set "application_archive_path" in "with" to one of them.`,
      });
    });
  });

  describe('in an Android job', () => {
    it.each([
      ['the stored keystore in a job with a builder', createTestGradleJob(), 1],
      ['the keystore of a job with a build profile', createExpoJob(KEYSTORE), 0],
    ])(
      'uploads an app with the certificate of %s when no step signed',
      async (_description, job, readsOfStoredKeystore) => {
        const step = createStep(job, { applicationArchivePath: APK_PATH });

        await step.executeAsync();

        expect(resolveStoredAndroidKeystoreAsync).toHaveBeenCalledTimes(readsOfStoredKeystore);
        expectUploadOf(APK_PATH);
      }
    );

    it.each([
      ['the stored keystore', createTestGradleJob(), undefined, '"credentials: none"'],
      [
        'the keystore of "credentials.json"',
        createExpoJob(KEYSTORE),
        'local' as const,
        '"withoutCredentials": true in the build profile',
      ],
    ])(
      'fails for an app with another certificate than %s, and names the signing step',
      async (keystore, job, credentialsSource, setting) => {
        mockApk({ certificateSha256: DEBUG_CERTIFICATE_SHA256 });
        const step = createStep(job, {
          applicationArchivePath: APK_PATH,
          metadata: { credentialsSource },
        });

        await expectNoUploadAsync(step, {
          errorCode: 'ANDROID_ARTIFACT_CERTIFICATE_MISMATCH',
          message: `The build artifact "app/build/outputs/apk/release/app-release.apk" is signed with the certificate ${DEBUG_CERTIFICATE_SHA256} (SHA-256), and the certificate of ${keystore} is ${CERTIFICATE_SHA256}. Run "eas/gradle_configure_signing" before the step that builds the app. If the project signs the app itself, set ${setting}.`,
        });
      }
    );

    it.each([
      ['another certificate', DEBUG_CERTIFICATE_SHA256, 'ANDROID_ARTIFACT_CERTIFICATE_MISMATCH'],
      ['no signature', null, 'ANDROID_ARTIFACT_SIGNATURE_NOT_VERIFIED'],
    ])(
      'fails when one of several files has %s',
      async (_description, certificateSha256, errorCode) => {
        vol.fromJSON({ 'arm64.apk': '', 'x86.apk': '' }, '/dist');
        mockApk({}, { 'x86.apk': { certificateSha256 } });

        await expectNoUploadAsync(
          createStep(createTestGradleJob(), { applicationArchivePath: '/dist/*.apk' }),
          { errorCode, message: expect.stringContaining('x86.apk') }
        );
      }
    );

    it('fails for another app identifier', async () => {
      const step = createStep(createTestGradleJob({ appIdentifier: 'com.example.other' }), {
        applicationArchivePath: APK_PATH,
      });

      await expectNoUploadAsync(step, { errorCode: 'ANDROID_ARTIFACT_IDENTIFIER_MISMATCH' });
    });

    it.each([
      [
        'another certificate',
        DEBUG_CERTIFICATE_SHA256,
        'ANDROID_ARTIFACT_CERTIFICATE_MISMATCH',
        `The build artifact "app/build/outputs/apk/release/app-release.apk" is signed with the certificate ${DEBUG_CERTIFICATE_SHA256} (SHA-256), and the certificate of the stored keystore is ${CERTIFICATE_SHA256}.`,
      ],
      [
        'no signature',
        null,
        'ANDROID_ARTIFACT_SIGNATURE_NOT_VERIFIED',
        'EAS could not verify a signature in the build artifact "app/build/outputs/apk/release/app-release.apk".',
      ],
    ])(
      'says that Gradle did not use the certificate of the signing step for an app with %s',
      async (_description, certificateSha256, errorCode, reason) => {
        const step = createStep(createTestGradleJob(), { applicationArchivePath: APK_PATH });
        getSharedStepResults(step.ctx.global).gradleCertificateSha256 = CERTIFICATE_SHA256;
        mockApk({ certificateSha256 });

        await expectNoUploadAsync(step, {
          errorCode,
          message: `${reason} "eas/gradle_configure_signing" ran, but Gradle did not use it for this app. Check that it runs before the step that builds the app, that the Gradle command has no "-g" and uses the same GRADLE_USER_HOME, that no later step changes the app, and that "application_archive_path" is the app of this job.`,
        });
        expect(resolveStoredAndroidKeystoreAsync).not.toHaveBeenCalled();
      }
    );

    it.each([
      [
        '"credentials: none"',
        createTestGradleJob({ credentials: 'none' }),
        'With "credentials: none" the project signs the build: add a signing configuration to the build type, set "gradle_command" to a debug task such as "assembleDebug", or set "credentials: remote" to sign with the keystore stored on EAS.',
      ],
      [
        '"withoutCredentials"',
        createExpoJob(),
        'With "withoutCredentials": true in the build profile the project signs the build: add a signing configuration to the build type, set "gradle_command" to a debug task such as "assembleDebug", or remove "withoutCredentials" from the build profile to sign with the credentials of the app.',
      ],
    ])('warns about an app without a signature in a job with %s', async (_setting, job, advice) => {
      mockApk({ certificateSha256: null });
      const step = createStep(job, { applicationArchivePath: APK_PATH });

      await step.executeAsync();

      expect(step.ctx.logger.warn).toHaveBeenCalledWith(expect.stringContaining(advice));
      expectUploadOf(APK_PATH);
    });

    it('checks the artifact type against "distribution" only in a job with a builder', async () => {
      const builderStep = createStep(createTestGradleJob({ distribution: 'store' }), {
        applicationArchivePath: APK_PATH,
      });
      const expoStep = createStep(createExpoJob(KEYSTORE), { applicationArchivePath: APK_PATH });

      await builderStep.executeAsync();
      await expoStep.executeAsync();

      expect(builderStep.ctx.logger.warn).toHaveBeenCalledWith(
        expect.stringContaining('"distribution: store"')
      );
      expect(expoStep.ctx.logger.warn).not.toHaveBeenCalled();
    });
  });

  describe('the build number', () => {
    it.each([
      [
        'iOS',
        createTestXcodeJob(),
        IPA_PATH,
        'MyApp (Dev).ipa',
        'Check that "eas/set_build_number" and the step that builds the app have the same project settings, such as "xcode_configuration".',
      ],
      [
        'Android',
        createTestGradleJob(),
        APK_PATH,
        'app-release.apk',
        'This can be correct for an app from another Gradle module, such as a watch app. If this app must have that number, write the project settings that build it, such as "gradle_command", in "with" of "eas/set_build_number", and check that the Gradle command has no "-g" and uses the same GRADLE_USER_HOME.',
      ],
    ])(
      'is compared with the last number that "eas/set_build_number" set for %s',
      async (_platform, job, file, fileName, advice) => {
        const step = createStep(job, { applicationArchivePath: file });
        getSharedStepResults(step.ctx.global).appliedBuildNumber = {
          applicationIdentifiers: [APP_IDENTIFIER],
          buildNumber: '44',
        };
        reserveBuildNumbers(step, ['42']);

        await step.executeAsync();

        expect(step.ctx.logger.warn).toHaveBeenCalledWith(
          expect.stringContaining(
            `EAS set the build number to 44, but the app "${fileName}" has 43. ${advice}`
          )
        );
        expectUploadOf(file);
      }
    );

    it.each([
      ['an earlier step reserved', createTestGradleJob(), ['44']],
      [
        'EAS CLI put in the job',
        { ...createExpoJob(KEYSTORE), version: { versionCode: '44' } },
        [],
      ],
    ])('is compared with the number that %s', async (_description, job, reservedBuildNumbers) => {
      const step = createStep(job, { applicationArchivePath: APK_PATH });
      reserveBuildNumbers(step, reservedBuildNumbers);

      await step.executeAsync();

      expect(step.ctx.logger.warn).toHaveBeenCalledWith(
        'The build number of this job is 44, but the app "app-release.apk" has 43. To build with 44, run "eas/set_build_number" before the step that builds the app, or give the number to your own build command.'
      );
      expectUploadOf(APK_PATH);
    });

    it('gives no warning for the reserved number when "eas/set_build_number" gave another number to another app', async () => {
      const step = createStep(createTestGradleJob({ distribution: 'internal' }), {
        applicationArchivePath: APK_PATH,
      });
      getSharedStepResults(step.ctx.global).appliedBuildNumber = {
        applicationIdentifiers: [`${APP_IDENTIFIER}.debug`],
        buildNumber: '7',
      };
      reserveBuildNumbers(step, ['43']);

      await step.executeAsync();

      expect(step.ctx.logger.warn).not.toHaveBeenCalled();
    });

    it('is compared for each file', async () => {
      vol.fromJSON({ 'arm64.apk': '', 'x86.apk': '' }, '/dist');
      mockApk({}, { 'x86.apk': { versionCode: '1043' } });
      const step = createStep(createTestGradleJob({ distribution: 'internal' }), {
        applicationArchivePath: '/dist/*.apk',
      });
      getSharedStepResults(step.ctx.global).appliedBuildNumber = {
        applicationIdentifiers: [APP_IDENTIFIER],
        buildNumber: '43',
      };

      await step.executeAsync();

      expect(jest.mocked(step.ctx.logger.warn).mock.calls).toEqual([
        [
          expect.stringContaining(
            'EAS set the build number to 43, but the app "x86.apk" has 1043.'
          ),
        ],
      ]);
    });

    it.each([
      ['the app has the number of the job', ['43']],
      ['the job has no number', []],
      ['EAS cannot know which of two reserved numbers the app needs', ['44', '45']],
    ])('gives no warning when %s', async (_description, reservedBuildNumbers) => {
      const step = createStep(createTestGradleJob({ distribution: 'internal' }), {
        applicationArchivePath: APK_PATH,
      });
      reserveBuildNumbers(step, reservedBuildNumbers);

      await step.executeAsync();

      expect(step.ctx.logger.warn).not.toHaveBeenCalled();
    });

    it('gives no warning when the app has the number of EAS CLI, and an earlier step reserved one for another app', async () => {
      const step = createStep(
        { ...createExpoJob(KEYSTORE), version: { versionCode: '43' } },
        { applicationArchivePath: APK_PATH, metadata: { appIdentifier: APP_IDENTIFIER } }
      );
      reserveBuildNumbers(step, ['8'], `${APP_IDENTIFIER}.debug`);

      await step.executeAsync();

      expect(step.ctx.logger.warn).not.toHaveBeenCalled();
    });
  });
});
