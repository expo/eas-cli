import { UserError } from '@expo/eas-build-job';
import { vol } from 'memfs';

import { createGlobalContextMock } from '../../../../__tests__/utils/context';
import { runGradleCommand } from '../../../utils/android/gradle';
import { createBuildGradleProjectBuildFunction } from '../buildGradleProject';

jest.mock('../../../utils/android/gradle');

const REPOSITORY_DIRECTORY = '/repository';

function createBuildStep({
  command = 'assembleRelease',
  workingDirectory,
  applicationArchivePath,
  baseDirectory,
  initScriptPath,
}: {
  command?: string;
  workingDirectory?: string;
  applicationArchivePath?: string;
  baseDirectory?: string;
  initScriptPath?: string;
} = {}): ReturnType<
  ReturnType<typeof createBuildGradleProjectBuildFunction>['createBuildStepFromFunctionCall']
> {
  const globalContext = createGlobalContextMock({
    projectTargetDirectory: REPOSITORY_DIRECTORY,
    relativeWorkingDirectory: baseDirectory,
  });
  globalContext.markAsCheckedOut();
  return createBuildGradleProjectBuildFunction().createBuildStepFromFunctionCall(globalContext, {
    callInputs: {
      command,
      application_archive_path: applicationArchivePath,
      init_script_path: initScriptPath,
    },
    workingDirectory,
    env: { STEP_ENV: 'value' },
  });
}

function mockGradleProducing(relativePaths: string[]): void {
  jest.mocked(runGradleCommand).mockImplementation(async ({ androidDir }) => {
    vol.fromJSON(
      Object.fromEntries(relativePaths.map(relativePath => [relativePath, ''])),
      androidDir
    );
  });
}

beforeEach(() => {
  vol.fromJSON({ [`${REPOSITORY_DIRECTORY}/gradlew`]: '#!/bin/sh\nexec java "$@"\n' });
});

describe(createBuildGradleProjectBuildFunction, () => {
  it('runs the command with the Gradle wrapper of the project directory and the env of the step', async () => {
    vol.fromJSON({ [`${REPOSITORY_DIRECTORY}/android/gradlew`]: '#!/bin/sh\n' });
    mockGradleProducing(['app/build/outputs/apk/release/app-release.apk']);
    const step = createBuildStep({
      command: ':app:assembleRelease --stacktrace',
      workingDirectory: 'android',
    });

    await step.executeAsync();

    expect(runGradleCommand).toHaveBeenCalledWith({
      logger: step.ctx.logger,
      gradleCommand: ':app:assembleRelease --stacktrace',
      androidDir: `${REPOSITORY_DIRECTORY}/android`,
      env: expect.objectContaining({ STEP_ENV: 'value' }),
    });
    expect(step.outputById.artifact_paths.value).toBe(
      `${REPOSITORY_DIRECTORY}/android/app/build/outputs/apk/release/app-release.apk`
    );
  });

  it('passes the init script to Gradle before the command', async () => {
    mockGradleProducing(['app/build/outputs/bundle/release/app-release.aab']);
    const step = createBuildStep({
      command: ':app:bundleRelease --stacktrace',
      initScriptPath: '/tmp/gradle-build-number-a1/set-build-number.init.gradle',
    });

    await step.executeAsync();

    expect(runGradleCommand).toHaveBeenCalledWith(
      expect.objectContaining({
        gradleCommand:
          '--init-script "/tmp/gradle-build-number-a1/set-build-number.init.gradle" :app:bundleRelease --stacktrace',
      })
    );
  });

  it('outputs every APK and AAB of every module, one absolute path on each line, sorted by path', async () => {
    mockGradleProducing([
      'second/build/outputs/apk/paid/release/second-paid-release.apk',
      'second/build/outputs/apk/free/release/second-free-release.apk',
      'app/build/outputs/bundle/release/app-release.aab',
      'app/build/outputs/apk/release/output-metadata.json',
      'app/build/intermediates/apk/release/app-release.apk',
      'library/build/outputs/aar/library-release.aar',
    ]);
    const step = createBuildStep();

    await step.executeAsync();

    expect(step.outputById.artifact_paths.value).toBe(
      [
        `${REPOSITORY_DIRECTORY}/app/build/outputs/bundle/release/app-release.aab`,
        `${REPOSITORY_DIRECTORY}/second/build/outputs/apk/free/release/second-free-release.apk`,
        `${REPOSITORY_DIRECTORY}/second/build/outputs/apk/paid/release/second-paid-release.apk`,
      ].join('\n')
    );
  });

  it.each([
    ['the project directory', '../build/app/outputs/**/*.apk'],
    ['the repository root when it starts with "/"', '/apps/mobile/build/app/outputs/**/*.apk'],
  ])(
    'outputs only the files that match the application archive path, read from %s',
    async (_readFrom, applicationArchivePath) => {
      vol.fromJSON({ [`${REPOSITORY_DIRECTORY}/apps/mobile/android/gradlew`]: '#!/bin/sh\n' });
      mockGradleProducing([
        '../build/app/outputs/apk/release/app-release.apk',
        'app/build/outputs/apk/release/app-release.apk',
      ]);
      const step = createBuildStep({
        baseDirectory: 'apps/mobile',
        workingDirectory: 'android',
        applicationArchivePath,
      });

      await step.executeAsync();

      expect(step.outputById.artifact_paths.value).toBe(
        `${REPOSITORY_DIRECTORY}/apps/mobile/build/app/outputs/apk/release/app-release.apk`
      );
    }
  );

  it.each([
    [
      'the matches of "[1]" as a glob and the file with that name',
      'dist/MyApp [1].apk',
      ['dist/MyApp 1.apk', 'dist/MyApp [1].apk'],
    ],
    [
      'the file with "(1)" in its name, which matches nothing as a glob',
      'dist/MyApp (1).apk',
      ['dist/MyApp (1).apk'],
    ],
  ])('outputs %s', async (_description, applicationArchivePath, expectedFiles) => {
    mockGradleProducing(['dist/MyApp (1).apk', 'dist/MyApp 1.apk', 'dist/MyApp [1].apk']);
    const step = createBuildStep({ applicationArchivePath });

    await step.executeAsync();

    expect(step.outputById.artifact_paths.value).toBe(
      expectedFiles.map(file => `${REPOSITORY_DIRECTORY}/${file}`).join('\n')
    );
  });

  it('replaces the CRLF line endings of the Gradle wrapper before it runs it', async () => {
    vol.fromJSON({ [`${REPOSITORY_DIRECTORY}/gradlew`]: '#!/bin/sh\r\nexec java "$@"\r\n' });
    jest.mocked(runGradleCommand).mockImplementation(async ({ androidDir }) => {
      expect(vol.readFileSync(`${androidDir}/gradlew`, 'utf8')).toBe('#!/bin/sh\nexec java "$@"\n');
      vol.fromJSON({ 'app/build/outputs/apk/debug/app-debug.apk': '' }, androidDir);
    });

    await createBuildStep().executeAsync();

    expect(runGradleCommand).toHaveBeenCalledTimes(1);
  });

  it('fails and names "project_directory" when the project directory has no Gradle wrapper', async () => {
    const promise = createBuildStep({ workingDirectory: 'android' }).executeAsync();

    await expect(promise).rejects.toBeInstanceOf(UserError);
    await expect(promise).rejects.toMatchObject({
      errorCode: 'GRADLE_WRAPPER_NOT_FOUND',
      message:
        'Found no Gradle wrapper script ("gradlew") in "/android" (a path from the repository root). EAS builds the project with its Gradle wrapper. Check that "gradlew" is committed. "project_directory" is read from the app\'s base directory, which is "/". Set "project_directory" to a path relative to the base directory, or to a path from the repository root that starts with "/". In a Flutter project, run "flutter build" before the Gradle build, because it creates the script.',
    });
    expect(runGradleCommand).not.toHaveBeenCalled();
  });

  it('fails with a user error that keeps the cause when Gradle fails', async () => {
    const gradleError = new Error('bash exited with non-zero code: 1');
    jest.mocked(runGradleCommand).mockRejectedValue(gradleError);

    const promise = createBuildStep().executeAsync();

    await expect(promise).rejects.toBeInstanceOf(UserError);
    await expect(promise).rejects.toMatchObject({
      errorCode: 'GRADLE_BUILD_FAILED',
      message:
        'The Gradle build failed. The errors are in the "Build with Gradle" step: Gradle prints the cause after "What went wrong".',
      cause: gradleError,
    });
  });

  it('fails when the build leaves no APK and no AAB in a "build/outputs" directory', async () => {
    mockGradleProducing(['library/build/outputs/aar/library-release.aar']);

    const promise = createBuildStep({ command: 'assembleRelease' }).executeAsync();

    await expect(promise).rejects.toBeInstanceOf(UserError);
    await expect(promise).rejects.toMatchObject({
      errorCode: 'GRADLE_NO_BUILD_OUTPUT',
      message:
        'The Gradle build finished, but EAS found no ".apk" and no ".aab" file in a "build/outputs" directory under "/" (a path from the repository root). Check that "gradle_command" runs a task that packages an application, such as "assembleRelease" or "bundleRelease". If the project changes the build directory of Gradle, set "application_archive_path" to the path of the artifact, relative to "project_directory", or from the repository root when it starts with "/".',
    });
  });

  it.each([
    [
      'build/app/outputs/apk/release/app-release.apk',
      '"/apps/mobile/android" (a path from the repository root)',
    ],
    ['/build/app/outputs/apk/release/app-release.apk', 'the repository root'],
  ])(
    'fails and names where it searched when no file matches the application archive path %s',
    async (applicationArchivePath, searchedDirectory) => {
      vol.fromJSON({ [`${REPOSITORY_DIRECTORY}/apps/mobile/android/gradlew`]: '#!/bin/sh\n' });
      mockGradleProducing(['app/build/outputs/apk/release/app-release.apk']);

      const promise = createBuildStep({
        baseDirectory: 'apps/mobile',
        workingDirectory: 'android',
        applicationArchivePath,
      }).executeAsync();

      await expect(promise).rejects.toBeInstanceOf(UserError);
      await expect(promise).rejects.toMatchObject({
        errorCode: 'GRADLE_NO_BUILD_OUTPUT',
        message: `The Gradle build finished, but EAS found no file that matches "application_archive_path" ("${applicationArchivePath}"), read from ${searchedDirectory}. "application_archive_path" is read from "project_directory", or from the repository root when it starts with "/". Set "application_archive_path" to the path of the ".apk" or ".aab" file that the build writes, or to a glob pattern that matches it.`,
      });
    }
  );

  it.each(['app/build/outputs/apk/release', '/'])(
    'fails when the application archive path is the directory %s',
    async applicationArchivePath => {
      mockGradleProducing(['app/build/outputs/apk/release/app-release.apk']);

      await expect(
        createBuildStep({ applicationArchivePath }).executeAsync()
      ).rejects.toMatchObject({
        errorCode: 'GRADLE_NO_BUILD_OUTPUT',
        message: `The Gradle build finished, but "application_archive_path" ("${applicationArchivePath}") is a directory. Set "application_archive_path" to the path of the ".apk" or ".aab" file that the build writes, or to a glob pattern that matches it.`,
      });
    }
  );
});
