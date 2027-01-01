import { BuildJob } from '@expo/eas-build-job';
import { BuildStep } from '@expo/steps';
import { vol } from 'memfs';

import { createGlobalContextMock } from '../../../__tests__/utils/context';
import { createTestAndroidJob, createTestGradleJob } from '../../../__tests__/utils/job';
import { runGradleCommand } from '../../utils/android/gradle';
import { getSharedStepResults } from '../../utils/appBuild/results';
import { createGradleBuildBuildFunction } from '../gradleBuild';

jest.mock('../../utils/android/gradle', () => ({
  ...jest.requireActual('../../utils/android/gradle'),
  runGradleCommand: jest.fn(),
}));

const REPOSITORY_DIRECTORY = '/repository';
const DEBUG_APK = 'app/build/outputs/apk/debug/app-debug.apk';
const RELEASE_AAB = 'app/build/outputs/bundle/release/app-release.aab';

function createStep(
  job: BuildJob,
  {
    callInputs,
    workingDirectory,
  }: { callInputs?: Record<string, unknown>; workingDirectory?: string } = {}
): BuildStep {
  return createGradleBuildBuildFunction().createBuildStepFromFunctionCall(
    createGlobalContextMock({
      projectTargetDirectory: REPOSITORY_DIRECTORY,
      staticContextContent: { job },
    }),
    { callInputs, workingDirectory }
  );
}

function mockGradleWriting(paths: string[], directory: string = REPOSITORY_DIRECTORY): void {
  jest.mocked(runGradleCommand).mockImplementation(async () => {
    vol.fromJSON(Object.fromEntries(paths.map(file => [file, 'new content'])), directory);
  });
}

function readOutput(step: BuildStep): string[] {
  return (step.outputById.application_archive_path.value as string).split('\n');
}

beforeEach(() => {
  vol.fromJSON({ gradlew: '', 'android/gradlew': '' }, REPOSITORY_DIRECTORY);
  mockGradleWriting([]);
});

describe(createGradleBuildBuildFunction, () => {
  it('returns the app files that the command wrote, and names the ones that were there before', async () => {
    vol.fromJSON({ [DEBUG_APK]: '' }, REPOSITORY_DIRECTORY);
    mockGradleWriting([RELEASE_AAB, 'wear/build/outputs/bundle/release/wear-release.aab']);
    const step = createStep(createTestGradleJob());

    await step.executeAsync();

    expect(runGradleCommand).toHaveBeenCalledWith(
      expect.objectContaining({ gradleCommand: 'bundleRelease', androidDir: REPOSITORY_DIRECTORY })
    );
    expect(readOutput(step)).toEqual([
      `${REPOSITORY_DIRECTORY}/${RELEASE_AAB}`,
      `${REPOSITORY_DIRECTORY}/wear/build/outputs/bundle/release/wear-release.aab`,
    ]);
    expect(getSharedStepResults(step.ctx.global).compiledApps).toEqual([
      { files: readOutput(step) },
    ]);
    expect(step.ctx.logger.info).toHaveBeenCalledWith(
      `These files were there before "bundleRelease" ran, so they are not in the output:\n${DEBUG_APK}`
    );
  });

  it('gives the runtime version in "with" to the command', async () => {
    mockGradleWriting([RELEASE_AAB]);
    const step = createStep(createTestGradleJob(), {
      callInputs: { resolved_eas_update_runtime_version: '1.0.0' },
    });

    await step.executeAsync();

    expect(runGradleCommand).toHaveBeenCalledWith(
      expect.objectContaining({ extraEnv: { EXPO_UPDATES_FINGERPRINT_OVERRIDE: '1.0.0' } })
    );
  });

  it('returns a file that the command wrote again', async () => {
    vol.fromJSON({ [RELEASE_AAB]: 'old' }, REPOSITORY_DIRECTORY);
    mockGradleWriting([RELEASE_AAB]);
    const step = createStep(createTestGradleJob());

    await step.executeAsync();

    expect(readOutput(step)).toEqual([`${REPOSITORY_DIRECTORY}/${RELEASE_AAB}`]);
  });

  it.each([
    ['a job without an application archive path', createTestGradleJob()],
    [
      'a job with the path in "params"',
      createTestGradleJob({ applicationArchivePath: 'app/build/outputs/bundle/**' }),
    ],
    [
      'a job with the path in eas.json',
      { ...createTestAndroidJob(), applicationArchivePath: 'app/build/**/*.aab' },
    ],
  ])('fails in %s when only an earlier command wrote an app', async (_description, job) => {
    vol.fromJSON({ [RELEASE_AAB]: '' }, REPOSITORY_DIRECTORY);
    const step = createStep(job, { callInputs: { gradle_command: 'lint' } });

    await expect(step.executeAsync()).rejects.toMatchObject({
      errorCode: 'GRADLE_NO_NEW_BUILD_OUTPUT',
      message: `"lint" finished, but it wrote no new app. These files were there before: ${RELEASE_AAB}. Set "application_archive_path" in "with" to the app that you want.`,
    });
  });

  it.each([
    ['app/build/outputs/apk/**', ''],
    ['/mobile/app/build/outputs/apk/**/*.apk', 'mobile/'],
    [`/mobile (dev)/${DEBUG_APK}`, 'mobile (dev)/'],
  ])(
    'returns the files that "application_archive_path" in "with" names, also when the command did not write them: %s',
    async (applicationArchivePath, directory) => {
      vol.fromJSON({ [`${directory}${DEBUG_APK}`]: '' }, REPOSITORY_DIRECTORY);
      const step = createStep(
        createTestGradleJob({ applicationArchivePath: 'app/build/outputs/bundle/**/*.aab' }),
        { callInputs: { application_archive_path: applicationArchivePath } }
      );

      await step.executeAsync();

      expect(readOutput(step)).toEqual([`${REPOSITORY_DIRECTORY}/${directory}${DEBUG_APK}`]);
      expect(step.ctx.logger.info).toHaveBeenCalledWith(
        `App files in the output:\n${directory}${DEBUG_APK}`
      );
    }
  );

  it.each([
    [
      'from the working directory of the step',
      'android/app/build/outputs/**/*.aab',
      '/repository/apps/mobile/android',
    ],
    ['as a full path on the machine when it starts with "/"', '/elsewhere/**/*.aab', '/elsewhere'],
  ])(
    'reads "applicationArchivePath" of eas.json %s',
    async (_description, applicationArchivePath, directory) => {
      vol.fromJSON({ 'apps/mobile/android/gradlew': '' }, REPOSITORY_DIRECTORY);
      mockGradleWriting([RELEASE_AAB], directory);
      const step = createStep(
        { ...createTestAndroidJob(), applicationArchivePath },
        { workingDirectory: 'apps/mobile' }
      );

      await step.executeAsync();

      expect(readOutput(step)).toEqual([`${directory}/${RELEASE_AAB}`]);
    }
  );

  it.each([
    [
      'in the build directories',
      createTestGradleJob(),
      'EAS found no ".apk" and no ".aab" file in a "build/outputs" directory under "/" (a path from the repository root).',
    ],
    [
      'at the path in "params"',
      createTestGradleJob({ projectDirectory: 'android', applicationArchivePath: 'dist/*.aab' }),
      'EAS found no file that matches "application_archive_path" in "params" ("dist/*.aab"), read from "/android" (a path from the repository root). "application_archive_path" is read from "project_directory", or from the repository root when it starts with "/". Set "application_archive_path" in "params" to the path of the ".apk" or ".aab" file that the build writes, or to a glob pattern that matches it.',
    ],
    [
      'at the path in eas.json',
      { ...createTestAndroidJob(), applicationArchivePath: '/dist/*.aab' },
      'EAS found no file that matches "applicationArchivePath" in eas.json ("/dist/*.aab"). A relative path starts at the working directory of the step. A path that starts with "/" is a full path on the build machine. Set "applicationArchivePath" in eas.json to the path of the ".apk" or ".aab" file that the build writes, or to a glob pattern that matches it.',
    ],
  ])('fails when there is no app %s', async (_place, job, message) => {
    await expect(createStep(job).executeAsync()).rejects.toMatchObject({
      errorCode: 'GRADLE_NO_BUILD_OUTPUT',
      message: expect.stringContaining(`The Gradle build finished, but ${message}`),
    });
  });

  it('names this step when the Gradle build fails', async () => {
    jest.mocked(runGradleCommand).mockRejectedValue(new Error('gradlew exited with 1'));

    await expect(createStep(createTestGradleJob()).executeAsync()).rejects.toMatchObject({
      errorCode: 'GRADLE_BUILD_FAILED',
      message:
        'The Gradle build failed. The errors are in the "eas/gradle_build" step: Gradle prints the cause after "What went wrong".',
    });
  });
});
