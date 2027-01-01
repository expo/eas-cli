import { BuildJob, Platform, Workflow } from '@expo/eas-build-job';
import { BuildStep, BuildStepGlobalContext } from '@expo/steps';
import { Client } from '@urql/core';
import { vol } from 'memfs';

import { createGlobalContextMock } from '../../../__tests__/utils/context';
import { mockGradleReporting, reportRow } from '../../../__tests__/utils/gradleReport';
import {
  createTestAndroidJob,
  createTestGradleJob,
  createTestIosJob,
  createTestXcodeJob,
  createTestXcodeSimulatorJob,
} from '../../../__tests__/utils/job';
import { createTestDetectedXcodeProject } from '../../../__tests__/utils/xcodeProject';
import { readBuildProfileAsync } from '../../../common/easBuildInternal';
import { CustomBuildContext } from '../../../customBuildContext';
import { runGradleCommand } from '../../utils/android/gradle';
import { getSharedStepResults } from '../../utils/appBuild/results';
import {
  readStoredBuildNumberAsync,
  storeBuildNumberAsync,
} from '../../utils/buildNumber/storedBuildNumber';
import { createReserveBuildNumberBuildFunction } from '../reserveBuildNumber';
import { saveBuildNumberInBuildMetadataAsync } from '../updateRemoteBuildMetadata';
import { detectXcodeProjectAsync, readXcodeProjectVersionAsync } from '../xcode/detectXcodeProject';

jest.mock('../../../common/easBuildInternal');
jest.mock('../../utils/android/gradle', () => ({
  ...jest.requireActual('../../utils/android/gradle'),
  runGradleCommand: jest.fn(),
}));
jest.mock('../../utils/buildNumber/storedBuildNumber');
jest.mock('../updateRemoteBuildMetadata');
jest.mock('../xcode/detectXcodeProject');

const REPOSITORY_DIRECTORY = '/repository';
const APP_IDENTIFIER = 'com.example.app';
const METADATA = {
  appIdentifier: APP_IDENTIFIER,
  appBuildVersion: '11',
  appVersion: '1.2.0',
};
const graphqlClient = {} as Client;

function createStep(
  job: BuildJob,
  {
    callInputs,
    metadata,
    workingDirectory,
    global = createGlobalContextMock({
      projectTargetDirectory: REPOSITORY_DIRECTORY,
      staticContextContent: { job, metadata },
    }),
  }: {
    callInputs?: Record<string, unknown>;
    metadata?: Record<string, unknown>;
    workingDirectory?: string;
    global?: BuildStepGlobalContext;
  } = {}
): BuildStep {
  return createReserveBuildNumberBuildFunction({
    job,
    metadata,
    graphqlClient,
  } as CustomBuildContext<BuildJob>).createBuildStepFromFunctionCall(global, {
    callInputs,
    workingDirectory,
  });
}

function mockXcodeProject({
  bundleIdentifier = APP_IDENTIFIER,
  buildNumber,
}: { bundleIdentifier?: string; buildNumber?: string } = {}): void {
  vol.fromJSON({ [`${REPOSITORY_DIRECTORY}/ios/Podfile`]: '' });
  jest
    .mocked(detectXcodeProjectAsync)
    .mockResolvedValue(
      createTestDetectedXcodeProject({ targets: [{ id: 'APP', name: 'MyApp', bundleIdentifier }] })
    );
  jest.mocked(readXcodeProjectVersionAsync).mockResolvedValue({
    shortVersion: '1.2.0',
    buildNumber,
    editableInfoPlistPaths: [],
  });
}

function mockGradleProject(versionCode: number | null): void {
  vol.fromJSON({
    [`${REPOSITORY_DIRECTORY}/gradlew`]: '',
    [`${REPOSITORY_DIRECTORY}/android/gradlew`]: '',
  });
  mockGradleReporting([reportRow({ applicationId: APP_IDENTIFIER, versionCodes: [versionCode] })]);
}

beforeEach(() => {
  jest.mocked(readStoredBuildNumberAsync).mockResolvedValue('42');
  jest.mocked(readBuildProfileAsync).mockResolvedValue({});
});

describe(createReserveBuildNumberBuildFunction, () => {
  describe('in a job with a builder', () => {
    it('reads the Xcode project, stores the next number and remembers it for later steps', async () => {
      mockXcodeProject({ buildNumber: '7' });
      const job = createTestXcodeJob({ appIdentifier: APP_IDENTIFIER, scheme: 'MyApp' });
      const step = createStep(job, { callInputs: { xcode_scheme: 'MyApp Staging' } });

      await step.executeAsync();

      expect(detectXcodeProjectAsync).toHaveBeenCalledWith(
        expect.objectContaining({
          location: expect.objectContaining({ projectDirectory: REPOSITORY_DIRECTORY }),
          scheme: 'MyApp Staging',
          expectedIdentifier: APP_IDENTIFIER,
          simulator: false,
        }),
        expect.anything()
      );
      const key = {
        appId: job.appId,
        platform: Platform.IOS,
        applicationIdentifier: APP_IDENTIFIER,
      };
      const texts = { alternative: 'remove "eas/reserve_build_number" and "eas/set_build_number"' };
      expect(readStoredBuildNumberAsync).toHaveBeenCalledWith(graphqlClient, key, texts);
      expect(storeBuildNumberAsync).toHaveBeenCalledWith(
        graphqlClient,
        { ...key, buildNumber: '43', appVersion: '1.2.0' },
        texts
      );
      expect(step.outputById.build_number.value).toBe('43');
      expect(getSharedStepResults(step.ctx.global).reservedBuildNumbers).toEqual([
        { applicationIdentifier: APP_IDENTIFIER, buildNumber: '43' },
      ]);
      expect(saveBuildNumberInBuildMetadataAsync).toHaveBeenCalledWith(
        expect.objectContaining({ job, graphqlClient }),
        expect.objectContaining({ applicationIdentifiers: [APP_IDENTIFIER], buildNumber: '43' })
      );
      expect(step.ctx.logger.info).toHaveBeenCalledWith(
        'Reserved the build number 43 for "com.example.app". Build number that EAS stored before: 42. Build number of the project: 7.'
      );
    });

    it.each([
      ['keeps the number of the build when this app', [APP_IDENTIFIER], 0],
      ['saves its number to the build when only another app', ['com.example.other'], 1],
    ])(
      '%s already has a number from an earlier step',
      async (_description, applicationIdentifiers, savedNumbers) => {
        mockXcodeProject();
        const step = createStep(createTestXcodeJob());
        getSharedStepResults(step.ctx.global).appliedBuildNumber = {
          applicationIdentifiers,
          buildNumber: '42',
        };

        await step.executeAsync();

        expect(step.outputById.build_number.value).toBe('43');
        expect(saveBuildNumberInBuildMetadataAsync).toHaveBeenCalledTimes(savedNumbers);
      }
    );

    it('fails when EAS does not save the number', async () => {
      mockXcodeProject();
      const error = new Error('EAS could not save the build number');
      jest.mocked(saveBuildNumberInBuildMetadataAsync).mockRejectedValueOnce(error);
      const step = createStep(createTestXcodeJob());

      await expect(step.executeAsync()).rejects.toBe(error);
    });

    it('reads the Gradle project with a dry run of the command', async () => {
      mockGradleProject(50);
      const step = createStep(createTestGradleJob({ appIdentifier: undefined }));

      await step.executeAsync();

      expect(runGradleCommand).toHaveBeenCalledWith(
        expect.objectContaining({
          gradleCommand: expect.stringContaining('--dry-run bundleRelease'),
          androidDir: REPOSITORY_DIRECTORY,
        })
      );
      expect(step.outputById.build_number.value).toBe('51');
    });

    it('reads the Gradle project again in a second step, because a step in between can change it', async () => {
      mockGradleProject(50);
      const job = createTestGradleJob({ appIdentifier: undefined });
      const step = createStep(job);
      const secondStep = createStep(job, { global: step.ctx.global });

      await step.executeAsync();
      mockGradleReporting([reportRow({ applicationId: 'com.example.app.staging' })]);
      await secondStep.executeAsync();

      expect(getSharedStepResults(step.ctx.global).reservedBuildNumbers).toEqual([
        { applicationIdentifier: APP_IDENTIFIER, buildNumber: '51' },
        { applicationIdentifier: 'com.example.app.staging', buildNumber: '43' },
      ]);
    });

    it('names the way to reserve a number without the project when Gradle cannot read the version code', async () => {
      mockGradleProject(null);
      const step = createStep(createTestGradleJob());

      await expect(step.executeAsync()).rejects.toMatchObject({
        errorCode: 'GRADLE_VERSIONS_NOT_AVAILABLE',
        message:
          'The variant "release" of the project ":app" has no version code before the build runs, so EAS cannot assign the next build number. Declare it in the Gradle build files, such as "versionCode" in "defaultConfig", or set "current_build_number" and "app_identifier" in "with" to reserve a number without reading the project.',
      });
    });

    it('names this step, and the way to reserve a number without the project, when the dry run fails', async () => {
      mockGradleProject(1);
      jest.mocked(runGradleCommand).mockRejectedValue(new Error('gradlew exited with 1'));
      const step = createStep(createTestGradleJob());

      await expect(step.executeAsync()).rejects.toMatchObject({
        errorCode: 'GRADLE_VERSIONS_READ_FAILED',
        message:
          'EAS could not read the application ID and the version code of the project, because the Gradle run that reads them failed. For "eas/reserve_build_number", EAS first runs the Gradle command with "--dry-run" to find the application that the build packages. The errors are in the "eas/reserve_build_number" step: Gradle prints the cause after "What went wrong". Fix that cause, or set "current_build_number" and "app_identifier" in "with" to reserve a number without reading the project.',
      });
    });

    it('names the way to reserve a number without the project when a Flutter project has no Gradle wrapper yet', async () => {
      const step = createStep(createTestGradleJob({ projectDirectory: 'android' }));

      await expect(step.executeAsync()).rejects.toMatchObject({
        errorCode: 'GRADLE_WRAPPER_NOT_FOUND',
        message: expect.stringContaining(
          'In a Flutter project, "flutter build" creates the script. To reserve a number before "flutter build" runs, set "current_build_number" and "app_identifier" in "with".'
        ),
      });
    });

    it('reserves 2 when "current_build_number" is 1, because that number is used, and does not read the project', async () => {
      jest.mocked(readStoredBuildNumberAsync).mockResolvedValue(undefined);
      const step = createStep(createTestGradleJob({ appIdentifier: APP_IDENTIFIER }), {
        callInputs: { current_build_number: '1' },
      });

      await step.executeAsync();

      expect(runGradleCommand).not.toHaveBeenCalled();
      expect(storeBuildNumberAsync).toHaveBeenCalledWith(
        graphqlClient,
        expect.objectContaining({ applicationIdentifier: APP_IDENTIFIER, buildNumber: '2' }),
        expect.anything()
      );
      expect(step.ctx.logger.info).toHaveBeenCalledWith(
        'Reserved the build number 2 for "com.example.app". Build number that EAS stored before: none. "current_build_number": 1.'
      );
    });

    it('fails when it has "current_build_number" and no identifier of the app', async () => {
      const step = createStep(createTestXcodeSimulatorJob(), {
        callInputs: { current_build_number: '7' },
      });

      await expect(step.executeAsync()).rejects.toMatchObject({
        errorCode: 'BUILD_NUMBER_WITHOUT_APP_IDENTIFIER',
        message:
          '"current_build_number" is set, so EAS does not read the project and does not know the app. Set "app_identifier" to the bundle identifier or the application ID of the app.',
      });
    });

    it.each([
      [
        'Android',
        createTestGradleJob(),
        '0105',
        'a whole number from 1 to 2100000000 that does not start with a zero',
      ],
      ['iOS', createTestXcodeJob(), '1.2.3.4', 'one to three whole numbers separated by periods'],
    ])(
      'fails when "current_build_number" has the wrong format for %s',
      async (_platform, job, value, description) => {
        const step = createStep(job, { callInputs: { current_build_number: value } });

        await expect(step.executeAsync()).rejects.toMatchObject({
          errorCode: 'BUILD_NUMBER_INVALID',
          message: `"current_build_number" is "${value}", and the build number must be ${description}.`,
        });
      }
    );

    it('starts at 1 when neither EAS nor the Xcode project has a number', async () => {
      jest.mocked(readStoredBuildNumberAsync).mockResolvedValue(undefined);
      mockXcodeProject();
      const step = createStep(createTestXcodeJob());

      await step.executeAsync();

      expect(step.outputById.build_number.value).toBe('1');
    });

    it.each([
      ['"auto_increment" is false', { autoIncrement: false }],
      [
        'the job does not run "eas/build"',
        { autoIncrement: true, steps: [{ uses: 'eas/xcode_build' }] },
      ],
    ])('tells how to build with the number when %s', async (_description, overrides) => {
      mockXcodeProject();
      const step = createStep(createTestXcodeJob(overrides));

      await step.executeAsync();

      expect(step.ctx.logger.info).toHaveBeenCalledWith(
        'To build with 43, run "eas/set_build_number" before the step that builds the app, or give the number to your own build command. Only "eas/build" with "auto_increment: true" sets the number itself.'
      );
    });

    it.each([
      ['the default flow sets the number', { autoIncrement: true }],
      [
        '"eas/build" in "steps" sets the number',
        { autoIncrement: true, steps: [{ uses: 'eas/build' }] },
      ],
      [
        'the job has "eas/set_build_number"',
        { autoIncrement: false, steps: [{ uses: 'eas/set_build_number' }] },
      ],
      [
        'a hook has "eas/set_build_number"',
        { autoIncrement: false, hooks: { after_checkout: [{ uses: 'eas/set_build_number' }] } },
      ],
    ])('does not tell it when %s', async (_description, overrides) => {
      mockXcodeProject();
      const step = createStep(createTestXcodeJob(overrides));

      await step.executeAsync();

      expect(step.ctx.logger.info).not.toHaveBeenCalledWith(
        expect.stringContaining('To build with')
      );
    });
  });

  describe('in a job with a build profile', () => {
    const remoteJob = {
      ...createTestIosJob(),
      buildProfile: 'production',
      version: { buildNumber: '43' },
    };

    it.each<[string, BuildJob, string | undefined, string]>([
      ['of an iOS build', remoteJob, undefined, '43'],
      [
        'of an iOS build that is higher than "current_build_number" 1.9',
        { ...remoteJob, version: { buildNumber: '1.10' } },
        '1.9',
        '1.10',
      ],
      [
        'of an Android build that is higher than "current_build_number" 42',
        {
          ...createTestAndroidJob(),
          buildProfile: 'production',
          version: { versionCode: '43' },
        },
        '42',
        '43',
      ],
    ])(
      'returns the number %s when EAS CLI reserved it, and stores nothing',
      async (_description, job, currentBuildNumber, buildNumber) => {
        jest.mocked(readBuildProfileAsync).mockResolvedValue({ autoIncrement: true });
        const step = createStep(job, {
          callInputs: { current_build_number: currentBuildNumber },
          metadata: METADATA,
        });

        await step.executeAsync();

        expect(readBuildProfileAsync).toHaveBeenCalledWith(expect.objectContaining({ job }), {
          cwd: REPOSITORY_DIRECTORY,
        });
        expect(step.ctx.logger.info).toHaveBeenCalledWith(
          `EAS CLI reserved the build number ${buildNumber} for this build, because the build profile "production" has "autoIncrement". This step returns that number and reserves no second one.`
        );
        expect(storeBuildNumberAsync).not.toHaveBeenCalled();
        expect(step.outputById.build_number.value).toBe(buildNumber);
        expect(getSharedStepResults(step.ctx.global).reservedBuildNumbers).toEqual([
          { applicationIdentifier: APP_IDENTIFIER, buildNumber },
        ]);
        expect(saveBuildNumberInBuildMetadataAsync).toHaveBeenCalledWith(
          expect.anything(),
          expect.objectContaining({ applicationIdentifiers: [APP_IDENTIFIER], buildNumber })
        );
      }
    );

    it('reads the profile in the directory where EAS CLI read it', async () => {
      const step = createStep(
        { ...remoteJob, projectRootDirectory: 'apps/my-app' },
        { metadata: METADATA, workingDirectory: 'other-directory' }
      );

      await step.executeAsync();

      expect(readBuildProfileAsync).toHaveBeenCalledWith(expect.anything(), {
        cwd: `${REPOSITORY_DIRECTORY}/apps/my-app`,
      });
    });

    it('reserves the next number when the profile has no "autoIncrement"', async () => {
      jest.mocked(readStoredBuildNumberAsync).mockResolvedValue('43');
      const step = createStep(remoteJob, { metadata: METADATA });

      await step.executeAsync();

      expect(storeBuildNumberAsync).toHaveBeenCalledWith(
        graphqlClient,
        expect.objectContaining({ buildNumber: '44', appVersion: '1.2.0' }),
        expect.anything()
      );
      expect(step.outputById.build_number.value).toBe('44');
      expect(step.ctx.logger.info).toHaveBeenCalledWith(
        'Reserved the build number 44 for "com.example.app". Build number that EAS stored before: 43.'
      );
    });

    it.each([
      [
        '"app_identifier" names another app',
        { app_identifier: 'com.example.app.staging' },
        'com.example.app.staging',
      ],
      ['"xcode_scheme" builds another app', { xcode_scheme: 'Staging' }, 'com.example.app.staging'],
      [
        'the number of EAS CLI is not higher than "current_build_number"',
        { current_build_number: '43' },
        APP_IDENTIFIER,
      ],
    ])(
      'reserves the next number when %s',
      async (_description, callInputs, applicationIdentifier) => {
        mockXcodeProject({ bundleIdentifier: 'com.example.app.staging' });
        jest.mocked(readBuildProfileAsync).mockResolvedValue({ autoIncrement: true });
        jest.mocked(readStoredBuildNumberAsync).mockResolvedValue('43');
        const step = createStep(remoteJob, { callInputs, metadata: METADATA });

        await step.executeAsync();

        expect(readBuildProfileAsync).not.toHaveBeenCalled();
        expect(storeBuildNumberAsync).toHaveBeenCalledWith(
          graphqlClient,
          expect.objectContaining({ applicationIdentifier, buildNumber: '44' }),
          expect.anything()
        );
      }
    );

    it('does not count from the number in the metadata when EAS CLI put it there', async () => {
      jest.mocked(readStoredBuildNumberAsync).mockResolvedValue('43');
      const step = createStep(remoteJob, { metadata: { ...METADATA, appBuildVersion: '900' } });

      await step.executeAsync();

      expect(step.outputById.build_number.value).toBe('44');
    });

    it('does not count from the native project when EAS stores a number for the app that "with" names', async () => {
      mockXcodeProject({ bundleIdentifier: 'com.example.app.staging', buildNumber: '900' });
      jest.mocked(readStoredBuildNumberAsync).mockResolvedValue('43');
      const step = createStep(remoteJob, {
        callInputs: { xcode_scheme: 'Staging' },
        metadata: METADATA,
      });

      await step.executeAsync();

      expect(step.outputById.build_number.value).toBe('44');
    });

    it('counts from the native project when EAS stores no number for the app that "with" names', async () => {
      mockXcodeProject({ bundleIdentifier: 'com.example.app.staging', buildNumber: '41' });
      jest.mocked(readStoredBuildNumberAsync).mockResolvedValue(undefined);
      const step = createStep(remoteJob, {
        callInputs: { xcode_scheme: 'Staging' },
        metadata: METADATA,
      });

      await step.executeAsync();

      expect(step.outputById.build_number.value).toBe('42');
    });

    it('counts from the metadata, not from the native project, when the job has no number', async () => {
      jest.mocked(readStoredBuildNumberAsync).mockResolvedValue('5');
      const step = createStep(createTestAndroidJob(), { metadata: METADATA });

      await step.executeAsync();

      expect(runGradleCommand).not.toHaveBeenCalled();
      expect(readBuildProfileAsync).not.toHaveBeenCalled();
      expect(step.outputById.build_number.value).toBe('12');
      expect(step.ctx.logger.info).toHaveBeenCalledWith(
        'To build with 12, run "eas/set_build_number" before the step that builds the app, or give the number to your own build command.'
      );
    });

    it('reads the native project when "with" names one', async () => {
      mockGradleProject(20);
      const step = createStep(createTestAndroidJob(), {
        callInputs: { gradle_command: ':app:assembleFreeRelease' },
        metadata: METADATA,
      });

      await step.executeAsync();

      expect(runGradleCommand).toHaveBeenCalledWith(
        expect.objectContaining({
          gradleCommand: expect.stringContaining('--dry-run :app:assembleFreeRelease'),
          androidDir: `${REPOSITORY_DIRECTORY}/android`,
        })
      );
      expect(step.ctx.logger.info).toHaveBeenCalledWith(
        'Reserved the build number 43 for "com.example.app". Build number that EAS stored before: 42. Build number of the project: 20.'
      );
    });

    it('does not read the project for a setting of the other platform, and names that setting', async () => {
      const step = createStep(createTestAndroidJob(), {
        callInputs: { xcode_scheme: 'MyApp', xcode_configuration: 'Release' },
        metadata: METADATA,
      });

      await step.executeAsync();

      expect(runGradleCommand).not.toHaveBeenCalled();
      expect(step.ctx.logger.info).toHaveBeenCalledWith(
        'This job builds for Android, so this step does not use "xcode_scheme", "xcode_configuration".'
      );
    });

    it.each<
      [
        string,
        { job: BuildJob; storedBuildNumber?: string; appBuildVersion?: string; reason: string },
      ]
    >([
      [
        'EAS stores no number and the metadata has none',
        {
          job: createTestAndroidJob(),
          reason: 'this job does not know the build number of the project',
        },
      ],
      [
        'EAS stores no number and the one in the metadata has the wrong format',
        {
          job: createTestAndroidJob(),
          appBuildVersion: 'getVersionCodeFromGit()',
          reason:
            'the build number of the project, "getVersionCodeFromGit()", is not a whole number from 1 to 2100000000',
        },
      ],
      [
        'the stored number has the wrong format and the one in the metadata is from EAS CLI',
        {
          job: { ...createTestIosJob(), version: { buildNumber: '2024.12.22.1' } },
          storedBuildNumber: '2024.12.22.1',
          appBuildVersion: '2024.12.22.1',
          reason: 'this job does not know the build number of the project',
        },
      ],
    ])(
      'fails when %s',
      async (_description, { job, storedBuildNumber, appBuildVersion, reason }) => {
        jest.mocked(readStoredBuildNumberAsync).mockResolvedValue(storedBuildNumber);
        const step = createStep(job, { metadata: { ...METADATA, appBuildVersion } });

        await expect(step.executeAsync()).rejects.toMatchObject({
          errorCode: 'BUILD_NUMBER_INVALID',
          message: `EAS stores no build number for "com.example.app" that it can count from, and ${reason}. Set "current_build_number" in "with" to the highest build number of the app.`,
        });
        expect(storeBuildNumberAsync).not.toHaveBeenCalled();
      }
    );

    it('warns that "eas/build" can take another number', async () => {
      const step = createStep(
        { ...createTestAndroidJob(), steps: [{ uses: 'eas/build' }] },
        { metadata: METADATA }
      );

      await step.executeAsync();

      expect(step.ctx.logger.warn).toHaveBeenCalledWith(
        'This job runs "eas/build". In a job with a "profile", "eas/build" reads the profile again and can build with another number. To build with 43, replace "eas/build" with single steps such as "eas/gradle_build".'
      );
      expect(step.ctx.logger.info).not.toHaveBeenCalledWith(
        expect.stringContaining('run "eas/set_build_number"')
      );
    });

    it('fails when the job has not read the build profile yet', async () => {
      const step = createStep({
        ...createTestIosJob(),
        type: Workflow.UNKNOWN,
        steps: [{ uses: 'eas/reserve_build_number' }],
      });

      await expect(step.executeAsync()).rejects.toMatchObject({
        errorCode: 'EAS_STEP_BUILD_PROFILE_NOT_READ',
        message:
          '"eas/reserve_build_number" needs the build profile, and this job has not read it yet. Add "eas/resolve_build_config" before this step, after "eas/install_node_modules".',
      });
    });

    it('also says how to build with the number when the job runs "eas/build" before it has read the profile', async () => {
      const step = createStep({
        ...createTestIosJob(),
        type: Workflow.UNKNOWN,
        steps: [{ uses: 'eas/reserve_build_number' }, { uses: 'eas/build' }],
      });

      await expect(step.executeAsync()).rejects.toMatchObject({
        errorCode: 'EAS_STEP_BUILD_PROFILE_NOT_READ',
        message: expect.stringContaining(
          'This job also runs "eas/build", which reads the profile again and can build with another number. Replace "eas/build" with single steps such as "eas/xcode_build", or remove this step.'
        ),
      });
    });
  });

  it('fails and stores nothing when the next number is past the largest number of the platform', async () => {
    jest.mocked(readStoredBuildNumberAsync).mockResolvedValue('2100000000');
    const step = createStep(createTestAndroidJob(), { metadata: METADATA });

    await expect(step.executeAsync()).rejects.toMatchObject({
      errorCode: 'BUILD_NUMBER_INVALID',
      message:
        'EAS cannot reserve a build number, because the next one, 2100000001, is not a whole number from 1 to 2100000000. To build with the number of the project, remove "eas/reserve_build_number" and "eas/set_build_number".',
    });
    expect(storeBuildNumberAsync).not.toHaveBeenCalled();
  });
});
