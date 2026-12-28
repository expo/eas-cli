import { UserError } from '@expo/eas-build-job';
import { vol } from 'memfs';

import { createGlobalContextMock } from '../../../../__tests__/utils/context';
import {
  GRADLE_VERSIONS_REPORT_DIRECTORY_ENV,
  GradleReadVersionsInitScript,
} from '../../../../templates/GradleReadVersionsInitScript';
import { runGradleCommand } from '../../../utils/android/gradle';
import { createReadGradleVersionsBuildFunction } from '../readGradleVersions';

jest.mock('../../../utils/android/gradle');

const REPOSITORY_DIRECTORY = '/repository';

interface ReportRow {
  projectDir: string;
  projectPath: string;
  variant: string;
  applicationId: string | null;
  versionName: string | null;
  versionCodes: (number | null)[];
}

function reportRow(overrides: Partial<ReportRow> = {}): ReportRow {
  return {
    projectDir: `${REPOSITORY_DIRECTORY}/app`,
    projectPath: ':app',
    variant: 'release',
    applicationId: 'dev.expo.nativeapp',
    versionName: '1.2',
    versionCodes: [7],
    ...overrides,
  };
}

function mockGradleReporting(rows: ReportRow[]): void {
  jest.mocked(runGradleCommand).mockImplementation(async ({ extraEnv }) => {
    vol.fromJSON(
      Object.fromEntries(rows.map((row, index) => [`row-${index}.json`, JSON.stringify(row)])),
      extraEnv![GRADLE_VERSIONS_REPORT_DIRECTORY_ENV]
    );
  });
}

function createReadStep({
  command = 'assembleRelease',
  expectedIdentifier,
  workingDirectory,
}: { command?: string; expectedIdentifier?: string; workingDirectory?: string } = {}): ReturnType<
  ReturnType<typeof createReadGradleVersionsBuildFunction>['createBuildStepFromFunctionCall']
> {
  return createReadGradleVersionsBuildFunction().createBuildStepFromFunctionCall(
    createGlobalContextMock({ projectTargetDirectory: REPOSITORY_DIRECTORY }),
    {
      callInputs: { command, expected_identifier: expectedIdentifier },
      workingDirectory,
      env: { STEP_ENV: 'value' },
    }
  );
}

async function expectUserErrorAsync(
  promise: Promise<void>,
  expected: { errorCode: string; message: string; cause?: Error }
): Promise<void> {
  await expect(promise).rejects.toBeInstanceOf(UserError);
  await expect(promise).rejects.toMatchObject(expected);
}

beforeEach(() => {
  vol.fromJSON({ [`${REPOSITORY_DIRECTORY}/gradlew`]: '#!/bin/sh\nexec java "$@"\n' });
});

describe(createReadGradleVersionsBuildFunction, () => {
  it('runs the command as a dry run with the init script that reports the packaged variants', async () => {
    vol.fromJSON({ [`${REPOSITORY_DIRECTORY}/android/gradlew`]: '#!/bin/sh\n' });
    let initScript: string | undefined;
    jest.mocked(runGradleCommand).mockImplementation(async ({ gradleCommand, extraEnv }) => {
      const [, initScriptPath, rest] = /^--init-script "(.+)" (.+)$/.exec(gradleCommand) ?? [];
      expect(rest).toBe('--dry-run :app:bundleRelease --stacktrace --no-configuration-cache');
      initScript = vol.readFileSync(initScriptPath, 'utf8') as string;
      vol.fromJSON(
        { 'row-1.json': JSON.stringify(reportRow()) },
        extraEnv![GRADLE_VERSIONS_REPORT_DIRECTORY_ENV]
      );
    });
    const step = createReadStep({
      command: ':app:bundleRelease --stacktrace',
      expectedIdentifier: 'dev.expo.nativeapp',
      workingDirectory: 'android',
    });

    await step.executeAsync();

    expect(initScript).toBe(GradleReadVersionsInitScript);
    expect(runGradleCommand).toHaveBeenCalledWith(
      expect.objectContaining({
        logger: step.ctx.logger,
        androidDir: `${REPOSITORY_DIRECTORY}/android`,
        env: expect.objectContaining({ STEP_ENV: 'value' }),
      })
    );
    expect(step.outputById.application_identifier.value).toBe('dev.expo.nativeapp');
    expect(step.outputById.build_number.value).toBe('7');
    expect(step.outputById.app_version.value).toBe('1.2');
    expect(JSON.parse(step.outputById.variants.value!)).toEqual([
      { projectDir: `${REPOSITORY_DIRECTORY}/app`, projectPath: ':app', variant: 'release' },
    ]);
  });

  it('outputs the largest version code and the variants of the application in a fixed order', async () => {
    const wear = { projectDir: `${REPOSITORY_DIRECTORY}/wear`, projectPath: ':wear' };
    mockGradleReporting([
      reportRow({ ...wear, variant: 'release', versionName: null, versionCodes: [41, 201, 101] }),
      reportRow(),
      reportRow({ ...wear, variant: 'debug', versionCodes: [9] }),
    ]);
    const step = createReadStep();

    await step.executeAsync();

    expect(step.outputById.application_identifier.value).toBe('dev.expo.nativeapp');
    expect(step.outputById.build_number.value).toBe('201');
    expect(step.outputById.app_version.value).toBe('1.2');
    expect(JSON.parse(step.outputById.variants.value!)).toEqual([
      { projectDir: `${REPOSITORY_DIRECTORY}/app`, projectPath: ':app', variant: 'release' },
      { ...wear, variant: 'debug' },
      { ...wear, variant: 'release' },
    ]);
    expect(step.ctx.logger.info).toHaveBeenCalledWith(
      'The command packages the variant "release" of ":wear": dev.expo.nativeapp, version code 41, 201, 101.'
    );
  });

  it.each([
    {
      name: 'the variant of the expected identifier',
      expectedIdentifier: 'dev.expo.nativeapp.paid',
      firstProjectPath: ':app',
      exampleTasks: '":second:assemblePaidRelease" or ":second:bundlePaidRelease"',
    },
    {
      name: 'the first variant when the job has no expected identifier',
      expectedIdentifier: undefined,
      firstProjectPath: ':app',
      exampleTasks: '":app:assembleRelease" or ":app:bundleRelease"',
    },
    {
      name: 'a variant of the root project',
      expectedIdentifier: undefined,
      firstProjectPath: ':',
      exampleTasks: '":assembleRelease" or ":bundleRelease"',
    },
  ])(
    'fails when the command packages more than one application, and names the tasks of $name',
    async ({ expectedIdentifier, firstProjectPath, exampleTasks }) => {
      const second = { projectDir: `${REPOSITORY_DIRECTORY}/second`, projectPath: ':second' };
      mockGradleReporting([
        reportRow({ ...second, variant: 'paidRelease', applicationId: 'dev.expo.nativeapp.paid' }),
        reportRow({ projectPath: firstProjectPath }),
      ]);

      await expectUserErrorAsync(createReadStep({ expectedIdentifier }).executeAsync(), {
        errorCode: 'GRADLE_SEVERAL_APPLICATIONS',
        message: `The Gradle command packages more than one application: "dev.expo.nativeapp" (the variant "release" of "${firstProjectPath}"), "dev.expo.nativeapp.paid" (the variant "paidRelease" of ":second"). A build job builds one application, so EAS did not assign a build number. Set "gradle_command" to a task that names one module and one variant, such as ${exampleTasks}. To build another application, add a build job for it.`,
      });
    }
  );

  it('fails when the command builds another application than the expected identifier', async () => {
    mockGradleReporting([reportRow()]);

    await expectUserErrorAsync(
      createReadStep({ expectedIdentifier: 'dev.expo.nativeapp.paid' }).executeAsync(),
      {
        errorCode: 'GRADLE_APP_IDENTIFIER_MISMATCH',
        message:
          '"app_identifier" is "dev.expo.nativeapp.paid", but the Gradle command builds the application "dev.expo.nativeapp". Set "app_identifier" to "dev.expo.nativeapp", or set "gradle_command" to the task that builds "dev.expo.nativeapp.paid".',
      }
    );
  });

  it('outputs no app version when no variant has a version name', async () => {
    mockGradleReporting([reportRow({ versionName: null })]);
    const step = createReadStep();

    await step.executeAsync();

    expect(step.outputById.app_version.value).toBeUndefined();
  });

  it('fails before it runs Gradle when the project directory has no Gradle wrapper', async () => {
    await expect(
      createReadStep({ workingDirectory: 'android' }).executeAsync()
    ).rejects.toMatchObject({ errorCode: 'GRADLE_WRAPPER_NOT_FOUND' });
    expect(runGradleCommand).not.toHaveBeenCalled();
  });

  it('fails with a user error that keeps the cause when the dry run fails', async () => {
    const gradleError = new Error('bash exited with non-zero code: 1');
    jest.mocked(runGradleCommand).mockRejectedValue(gradleError);

    await expectUserErrorAsync(createReadStep().executeAsync(), {
      errorCode: 'GRADLE_VERSIONS_READ_FAILED',
      message:
        'EAS could not read the version code of the project, because the Gradle run that reads it failed. With "auto_increment", EAS first runs the Gradle command with "--dry-run" to find the application that the build packages. The errors are in the "Read the versions of the Gradle project" step: Gradle prints the cause after "What went wrong". To build with the version code of the project, set "auto_increment: false".',
      cause: gradleError,
    });
  });

  it('fails when the command packages no application', async () => {
    mockGradleReporting([]);

    await expectUserErrorAsync(createReadStep({ command: 'help' }).executeAsync(), {
      errorCode: 'GRADLE_NO_APPLICATION_VARIANT',
      message:
        'EAS found no application that the Gradle command packages, so it cannot set the version code. With "auto_increment", the command must run a task of the Android Gradle plugin that packages an application, such as "assembleRelease" or "bundleRelease". Check "gradle_command", or set "auto_increment: false" to build with the version code of the project.',
    });
  });

  it.each([
    ['version code', 'versionCode', { versionCodes: [41, null] }],
    ['application ID', 'applicationId', { applicationId: null }],
  ])(
    'fails when a variant has no %s before the build runs',
    async (missingValue, gradleProperty, overrides) => {
      mockGradleReporting([reportRow(), reportRow({ variant: 'debug', ...overrides })]);

      await expectUserErrorAsync(createReadStep().executeAsync(), {
        errorCode: 'GRADLE_VERSIONS_NOT_AVAILABLE',
        message: `The variant "debug" of the project ":app" has no ${missingValue} before the build runs, so EAS cannot assign the next build number. Declare it in the Gradle build files, such as "${gradleProperty}" in "defaultConfig", or set "auto_increment: false" to build with the version code of the project.`,
      });
    }
  );
});
