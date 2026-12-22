import { BuildJob, Workflow } from '@expo/eas-build-job';
import { BuildStep, BuildStepGlobalContext } from '@expo/steps';
import { vol } from 'memfs';
import os from 'node:os';
import path from 'node:path';

import { createGlobalContextMock } from '../../../__tests__/utils/context';
import { mockGradleReporting, reportRow } from '../../../__tests__/utils/gradleReport';
import {
  createTestAndroidJob,
  createTestGradleJob,
  createTestIosJob,
  createTestXcodeJob,
} from '../../../__tests__/utils/job';
import { createTestDetectedXcodeProject } from '../../../__tests__/utils/xcodeProject';
import { CustomBuildContext } from '../../../customBuildContext';
import { runGradleCommand } from '../../utils/android/gradle';
import { getSharedStepResults } from '../../utils/appBuild/results';
import { writeBuildNumberAsync } from '../../utils/ios/xcodeProject/buildNumber';
import { createSetBuildNumberBuildFunction } from '../setBuildNumber';
import { saveBuildNumberInBuildMetadataAsync } from '../updateRemoteBuildMetadata';
import { detectXcodeProjectAsync, readXcodeProjectVersionAsync } from '../xcode/detectXcodeProject';

jest.mock('../../utils/android/gradle', () => ({
  ...jest.requireActual('../../utils/android/gradle'),
  runGradleCommand: jest.fn(),
}));
jest.mock('../../utils/ios/xcodeProject/buildNumber');
jest.mock('../updateRemoteBuildMetadata');
jest.mock('../xcode/detectXcodeProject');

const REPOSITORY_DIRECTORY = '/repository';
const XCODE_PROJECT = createTestDetectedXcodeProject();
const INIT_SCRIPT_PATH = path.join(os.homedir(), '.gradle/init.d/eas-set-build-number.gradle');
const EXPO_JOB_WITH_NUMBER = { ...createTestAndroidJob(), version: { versionCode: '12' } };

function createGlobalContext(
  job: BuildJob,
  reservedBuildNumbers: string[] = [],
  { jobAppIdentifier = 'com.example.app' }: { jobAppIdentifier?: string } = {}
) {
  const global = createGlobalContextMock({
    projectTargetDirectory: REPOSITORY_DIRECTORY,
    staticContextContent: { job, metadata: { appIdentifier: jobAppIdentifier } },
  });
  getSharedStepResults(global).reservedBuildNumbers.push(
    ...reservedBuildNumbers.map(buildNumber => ({
      applicationIdentifier: 'com.example.app',
      buildNumber,
    }))
  );
  return global;
}

function createStep(
  global: BuildStepGlobalContext,
  callInputs?: Record<string, unknown>,
  env?: Record<string, string>
): BuildStep {
  const { job, metadata } = global.staticContext;
  const ctx = { job, metadata } as CustomBuildContext<BuildJob>;
  return createSetBuildNumberBuildFunction(ctx).createBuildStepFromFunctionCall(global, {
    callInputs,
    env,
  });
}

beforeEach(() => {
  jest.mocked(detectXcodeProjectAsync).mockResolvedValue(XCODE_PROJECT);
  jest.mocked(readXcodeProjectVersionAsync).mockResolvedValue({
    editableInfoPlistPaths: [`${REPOSITORY_DIRECTORY}/Widget/Info.plist`],
  });
  vol.fromJSON({
    [`${REPOSITORY_DIRECTORY}/gradlew`]: '',
    [`${REPOSITORY_DIRECTORY}/app/build.gradle`]: '',
    [`${REPOSITORY_DIRECTORY}/android/gradlew`]: '',
    [`${REPOSITORY_DIRECTORY}/ios/Podfile`]: '',
  });
  mockGradleReporting([reportRow()]);
});

describe(createSetBuildNumberBuildFunction, () => {
  it('writes the number of an earlier reserve step to the Xcode project', async () => {
    const global = createGlobalContext(createTestXcodeJob(), ['43']);
    const step = createStep(global);

    await step.executeAsync();

    expect(writeBuildNumberAsync).toHaveBeenCalledWith(
      expect.objectContaining({
        xcodeprojPath: XCODE_PROJECT.xcodeprojPath,
        buildConfiguration: 'Release',
        targets: XCODE_PROJECT.targets,
        editableInfoPlistPaths: [`${REPOSITORY_DIRECTORY}/Widget/Info.plist`],
        buildNumber: '43',
      })
    );
    expect(step.ctx.logger.info).toHaveBeenCalledWith(
      'Build number 43, from an earlier "eas/reserve_build_number" step.'
    );
    const appliedBuildNumber = {
      applicationIdentifiers: [XCODE_PROJECT.targets[0].bundleIdentifier],
      buildNumber: '43',
    };
    expect(getSharedStepResults(global).appliedBuildNumber).toEqual(appliedBuildNumber);
    expect(saveBuildNumberInBuildMetadataAsync).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining(appliedBuildNumber)
    );
  });

  it('fails when EAS does not save the number', async () => {
    const error = new Error('EAS could not save the build number');
    jest.mocked(saveBuildNumberInBuildMetadataAsync).mockRejectedValueOnce(error);
    const step = createStep(createGlobalContext(createTestXcodeJob(), ['43']));

    await expect(step.executeAsync()).rejects.toBe(error);
  });

  it('prefers the number in "with"', async () => {
    const global = createGlobalContext(createTestXcodeJob(), ['43', '44']);

    await createStep(global, { build_number: '50.1' }).executeAsync();

    expect(writeBuildNumberAsync).toHaveBeenCalledWith(
      expect.objectContaining({ buildNumber: '50.1' })
    );
    expect(saveBuildNumberInBuildMetadataAsync).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({ buildNumber: '50.1' })
    );
  });

  it('fails when earlier steps reserved different numbers', async () => {
    const step = createStep(createGlobalContext(createTestXcodeJob(), ['43', '44']));

    await expect(step.executeAsync()).rejects.toMatchObject({
      errorCode: 'EAS_STEP_DIFFERENT_RESULTS',
      message:
        'This job has several build numbers (43, 44), so "eas/set_build_number" cannot choose one. Set "build_number" in "with" to the value that you want, for example the output of a step that has an "id": "${{ steps.my_step.outputs.build_number }}".',
    });
  });

  it('fails in a job with a builder when there is no number', async () => {
    const step = createStep(createGlobalContext(createTestGradleJob()));

    await expect(step.executeAsync()).rejects.toMatchObject({
      errorCode: 'BUILD_NUMBER_NOT_FOUND',
      message:
        'There is no build number to set. Run "eas/reserve_build_number" before this step, or set "build_number" in "with".',
    });
  });

  it('takes the number that EAS CLI put in a job with a build profile', async () => {
    const job = { ...createTestIosJob(), version: { buildNumber: '12' } };

    await createStep(createGlobalContext(job)).executeAsync();

    expect(detectXcodeProjectAsync).toHaveBeenCalledWith(
      expect.objectContaining({
        location: expect.objectContaining({ projectDirectory: `${REPOSITORY_DIRECTORY}/ios` }),
        scheme: job.scheme,
        buildConfiguration: 'Release',
      }),
      expect.anything()
    );
    expect(writeBuildNumberAsync).toHaveBeenCalledWith(
      expect.objectContaining({ buildNumber: '12' })
    );
  });

  it('takes the reserved number, and not the one that EAS CLI put in the job for the same app', async () => {
    const job = { ...createTestIosJob(), version: { buildNumber: '12' } };

    await createStep(createGlobalContext(job, ['13'])).executeAsync();

    expect(writeBuildNumberAsync).toHaveBeenCalledWith(
      expect.objectContaining({ buildNumber: '13' })
    );
  });

  it('fails when EAS CLI put a number in the job and an earlier step reserved one for another app', async () => {
    const job = { ...createTestIosJob(), version: { buildNumber: '12' } };
    const step = createStep(
      createGlobalContext(job, ['7'], { jobAppIdentifier: 'com.example.other' })
    );

    await expect(step.executeAsync()).rejects.toMatchObject({
      errorCode: 'EAS_STEP_DIFFERENT_RESULTS',
      message: expect.stringContaining('This job has several build numbers (7, 12)'),
    });
  });

  it('changes nothing in a job with a build profile that has no number', async () => {
    const global = createGlobalContext(createTestAndroidJob());
    const step = createStep(global);

    await step.executeAsync();

    expect(runGradleCommand).not.toHaveBeenCalled();
    expect(step.ctx.logger.info).toHaveBeenCalledWith(
      'There is no build number to set, because "appVersionSource" in eas.json is not "remote". The app keeps the number of the project. To take a number from EAS, run "eas/reserve_build_number" before this step.'
    );
    expect(getSharedStepResults(global).appliedBuildNumber).toBeUndefined();
    expect(saveBuildNumberInBuildMetadataAsync).not.toHaveBeenCalled();
  });

  it('gives the number to every variant of "android/app" in a job with a build profile, without a Gradle run', async () => {
    const projectDir = `${REPOSITORY_DIRECTORY}/android/app`;
    vol.fromJSON({ [`${projectDir}/build.gradle`]: '' });
    const step = createStep(createGlobalContext(EXPO_JOB_WITH_NUMBER));

    await step.executeAsync();

    expect(runGradleCommand).not.toHaveBeenCalled();
    expect(vol.readFileSync(INIT_SCRIPT_PATH, 'utf8')).toContain(
      Buffer.from(projectDir).toString('base64')
    );
    expect(step.ctx.logger.info).toHaveBeenCalledWith(
      'The build sets the version code to 12 for every variant of "android/app".'
    );
    expect(saveBuildNumberInBuildMetadataAsync).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({
        applicationIdentifiers: ['com.example.app'],
        buildNumber: '12',
      })
    );
  });

  it.each([
    ['"with" has "gradle_command"', 'android/app', { gradle_command: ':app:assembleRelease' }],
    ['"with" has "project_directory"', 'android/app', { project_directory: 'android' }],
    ['there is no "android/app"', 'native-app', undefined],
  ])(
    'gives the number only to the variants that Gradle builds in a job with a build profile when %s',
    async (_description, appDirectory, callInputs) => {
      vol.fromJSON({ [`${REPOSITORY_DIRECTORY}/${appDirectory}/build.gradle`]: '' });
      const step = createStep(createGlobalContext(EXPO_JOB_WITH_NUMBER), callInputs);

      await step.executeAsync();

      expect(step.ctx.logger.info).toHaveBeenCalledWith(
        'The build sets the version code to 12 for the variant "release" of ":app".'
      );
    }
  );

  it('fails when the job has not read the build profile yet', async () => {
    const step = createStep(
      createGlobalContext({ ...createTestAndroidJob(), type: Workflow.UNKNOWN })
    );

    await expect(step.executeAsync()).rejects.toMatchObject({
      errorCode: 'EAS_STEP_BUILD_PROFILE_NOT_READ',
    });
  });

  it('installs a script in the Gradle user home, also when the project has no version code', async () => {
    mockGradleReporting([
      reportRow({ applicationId: null, versionName: null, versionCodes: [null] }),
    ]);
    const step = createStep(createGlobalContext(createTestGradleJob(), ['43']));

    await step.executeAsync();

    const script = vol.readFileSync(INIT_SCRIPT_PATH, 'utf8');
    expect(script).toContain('def versionCode = 43\n');
    expect(step.ctx.logger.info).toHaveBeenCalledWith(
      'The build sets the version code to 43 for the variant "release" of ":app".'
    );
  });

  it('remembers every application that gets the number', async () => {
    mockGradleReporting([
      reportRow({ applicationId: 'com.example.app' }),
      reportRow({ applicationId: 'com.example.app.wear' }),
    ]);
    const global = createGlobalContext(createTestGradleJob(), ['43']);

    await createStep(global).executeAsync();

    expect(getSharedStepResults(global).appliedBuildNumber).toEqual({
      applicationIdentifiers: ['com.example.app', 'com.example.app.wear'],
      buildNumber: '43',
    });
  });

  it('replaces the number of an earlier step for every Gradle command, and says so', async () => {
    const global = createGlobalContext(createTestGradleJob());
    const firstStep = createStep(global, { build_number: '43' });
    await firstStep.executeAsync();
    mockGradleReporting([reportRow({ projectPath: ':wear' })]);
    const secondStep = createStep(global, {
      build_number: '1043',
      gradle_command: ':wear:assembleRelease',
    });

    await secondStep.executeAsync();

    expect(vol.readFileSync(INIT_SCRIPT_PATH, 'utf8')).toContain('def versionCode = 1043\n');
    const text =
      'This step replaces the earlier "eas/set_build_number" step. From now on, Gradle sets a version code only for the variants above.';
    expect(firstStep.ctx.logger.info).not.toHaveBeenCalledWith(text);
    expect(secondStep.ctx.logger.info).toHaveBeenCalledWith(text);
  });

  it('installs the script in GRADLE_USER_HOME, read from the project directory when it is relative', async () => {
    const global = createGlobalContext(createTestGradleJob({ projectDirectory: 'android' }), [
      '43',
    ]);

    await createStep(global, undefined, { GRADLE_USER_HOME: '.gradle-home' }).executeAsync();

    expect(
      vol.existsSync(
        `${REPOSITORY_DIRECTORY}/android/.gradle-home/init.d/eas-set-build-number.gradle`
      )
    ).toBe(true);
  });

  it('runs Gradle again only when the directory, the command or the environment is another one', async () => {
    const global = createGlobalContext(createTestGradleJob(), ['43']);

    await createStep(global).executeAsync();
    await createStep(global, { build_number: '44' }).executeAsync();
    expect(runGradleCommand).toHaveBeenCalledTimes(1);

    await createStep(global, { gradle_command: 'assembleFreeRelease' }).executeAsync();
    expect(runGradleCommand).toHaveBeenCalledTimes(2);

    await createStep(global, undefined, { FLAVOR: 'free' }).executeAsync();
    expect(runGradleCommand).toHaveBeenCalledTimes(3);

    await createStep(global, { project_directory: 'android' }).executeAsync();
    expect(runGradleCommand).toHaveBeenCalledTimes(4);
  });

  it('names the option of "flutter build" when a Flutter project has no Gradle wrapper yet', async () => {
    const step = createStep(
      createGlobalContext(createTestGradleJob({ projectDirectory: 'flutter/android' }), ['43'])
    );

    await expect(step.executeAsync()).rejects.toMatchObject({
      errorCode: 'GRADLE_WRAPPER_NOT_FOUND',
      message: expect.stringContaining(
        'In a Flutter project, remove this step and give the number to "flutter build" with "--build-number", because "flutter build" creates the script.'
      ),
    });
  });

  it('names this step and the way to build without it when the dry run fails', async () => {
    jest.mocked(runGradleCommand).mockRejectedValue(new Error('gradlew exited with 1'));
    const step = createStep(createGlobalContext(createTestGradleJob(), ['43']));

    await expect(step.executeAsync()).rejects.toMatchObject({
      errorCode: 'GRADLE_VERSIONS_READ_FAILED',
      message: expect.stringContaining(
        'For "eas/set_build_number", EAS first runs the Gradle command with "--dry-run" to find the application that the build packages. The errors are in the "eas/set_build_number" step: Gradle prints the cause after "What went wrong". Fix that cause, or remove this step to build with the version code of the project.'
      ),
    });
  });
});
