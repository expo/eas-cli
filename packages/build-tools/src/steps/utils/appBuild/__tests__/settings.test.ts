import { Android, BuildJob, Workflow } from '@expo/eas-build-job';
import { BuildStepContext } from '@expo/steps';
import { vol } from 'memfs';

import { createStepContextMock } from '../../../../__tests__/utils/context';
import {
  createTestAndroidJob,
  createTestGradleJob,
  createTestIosJob,
  createTestXcodeJob,
} from '../../../../__tests__/utils/job';
import { createMockLogger } from '../../../../__tests__/utils/logger';
import { ensureGradleWrapperAsync } from '../../android/gradleWrapper';
import {
  PROJECT_SETTING_INPUT_IDS,
  StepInputs,
  requireAndroidJob,
  requireIosJob,
  resolveGradleSettings,
  resolveXcodeSettings,
} from '../settings';

const REPOSITORY_DIRECTORY = '/repository';

function createStepContext({
  job,
  relativeWorkingDirectory,
}: { job?: BuildJob; relativeWorkingDirectory?: string } = {}): BuildStepContext {
  return createStepContextMock({
    projectTargetDirectory: REPOSITORY_DIRECTORY,
    staticContextContent: { job },
    relativeWorkingDirectory,
  });
}

function createInputs(values: Record<string, string> = {}): StepInputs {
  return Object.fromEntries(PROJECT_SETTING_INPUT_IDS.map(id => [id, { value: values[id] }]));
}

beforeEach(() => {
  vol.fromJSON({ 'ios/Podfile': '', 'android/gradlew': '' }, REPOSITORY_DIRECTORY);
});

describe(requireIosJob, () => {
  it('returns the job of an iOS build', () => {
    const job = createTestXcodeJob();

    expect(requireIosJob(createStepContext({ job }), 'eas/xcode_build')).toBe(job);
  });

  it('fails in an Android job and shows the line that skips the step there', () => {
    expect(() =>
      requireIosJob(createStepContext({ job: createTestGradleJob() }), 'eas/xcode_build')
    ).toThrow(
      `"eas/xcode_build" works only in iOS builds, and this job builds for Android. If iOS and Android jobs share this step, add this line to the step: if: \${{ success() && eas.job.platform == 'ios' }}`
    );
  });

  it.each([
    [
      'with "steps"',
      [{ uses: 'eas/xcode_build' }],
      '"eas/xcode_build" needs the build profile, and this job has not read it yet. Add "eas/resolve_build_config" before this step, after "eas/install_node_modules".',
    ],
    [
      'without "steps"',
      undefined,
      '"eas/xcode_build" needs the build profile. In a job without "steps", EAS reads the profile after the hook that has this step. Write the "steps" of the job, and put this step after "eas/resolve_build_config".',
    ],
  ])(
    'fails in a job %s that has not read the build profile yet',
    (_description, steps, message) => {
      const job = { ...createTestIosJob(), type: Workflow.UNKNOWN, steps };

      expect(() => requireIosJob(createStepContext({ job }), 'eas/xcode_build')).toThrow(message);
    }
  );
});

describe(requireAndroidJob, () => {
  it('fails in an iOS job', () => {
    expect(() =>
      requireAndroidJob(createStepContext({ job: createTestXcodeJob() }), 'eas/gradle_build')
    ).toThrow(
      `"eas/gradle_build" works only in Android builds, and this job builds for iOS. If iOS and Android jobs share this step, add this line to the step: if: \${{ success() && eas.job.platform == 'android' }}`
    );
  });
});

describe(resolveXcodeSettings, () => {
  const job = createTestXcodeJob({
    projectDirectory: 'native',
    projectFile: 'MyApp.xcworkspace',
    scheme: 'MyApp',
    buildConfiguration: 'Release',
    appIdentifier: 'com.example.app',
  });

  it('takes the settings of a job with a builder', () => {
    expect(resolveXcodeSettings(createStepContext(), job, createInputs())).toEqual({
      location: {
        projectDirectory: '/repository/native',
        baseDirectory: '/repository',
        isBaseDirectorySetByStep: false,
        repositoryDirectory: '/repository',
      },
      projectFile: 'MyApp.xcworkspace',
      scheme: 'MyApp',
      buildConfiguration: 'Release',
      expectedIdentifier: 'com.example.app',
      simulator: false,
    });
  });

  it('prefers the values in "with", and an empty value counts as not written', () => {
    expect(
      resolveXcodeSettings(
        createStepContext(),
        job,
        createInputs({
          project_directory: '/apps/other',
          xcode_project_file: 'Other.xcodeproj',
          xcode_scheme: 'Other',
          xcode_configuration: '',
        })
      )
    ).toMatchObject({
      location: { projectDirectory: '/repository/apps/other' },
      projectFile: 'Other.xcodeproj',
      scheme: 'Other',
      buildConfiguration: 'Release',
    });
  });

  it('leaves the scheme and the configuration of a job with a builder open when nothing names them', () => {
    expect(
      resolveXcodeSettings(createStepContext(), createTestXcodeJob(), createInputs())
    ).toMatchObject({ scheme: undefined, buildConfiguration: undefined });
  });

  it('takes the "ios" directory and the scheme of a job with a build profile, and expects no bundle identifier', () => {
    expect(
      resolveXcodeSettings(
        createStepContext(),
        { ...createTestIosJob(), scheme: 'MyApp' },
        createInputs()
      )
    ).toMatchObject({
      location: { projectDirectory: '/repository/ios' },
      scheme: 'MyApp',
      expectedIdentifier: undefined,
    });
  });

  it.each([
    ['the configuration of the profile', { buildConfiguration: 'Staging' }, 'Staging'],
    [
      'Debug for a development client',
      { buildConfiguration: undefined, developmentClient: true },
      'Debug',
    ],
    ['Release for any other profile', { buildConfiguration: undefined }, 'Release'],
  ])('takes %s in a job with a build profile', (_description, overrides, buildConfiguration) => {
    expect(
      resolveXcodeSettings(
        createStepContext(),
        { ...createTestIosJob(), ...overrides },
        createInputs()
      )
    ).toMatchObject({ buildConfiguration });
  });
});

describe(resolveGradleSettings, () => {
  it.each([
    [':mobile:bundlePaidRelease', { gradleCommand: ':mobile:bundlePaidRelease' }],
    ['bundleRelease', { distribution: 'store' }],
    ['assembleRelease', { distribution: 'internal' }],
    ['assembleDebug', { distribution: 'internal', credentials: 'none' }],
  ])('takes the command %s in a job with a builder and %j', (gradleCommand, overrides) => {
    expect(
      resolveGradleSettings(createStepContext(), createTestGradleJob(overrides), createInputs())
    ).toMatchObject({ location: { projectDirectory: '/repository' }, gradleCommand });
  });

  it.each([
    [':app:bundleRelease', {}],
    [':app:assembleRelease', { buildType: Android.BuildType.APK }],
    [':app:assembleDebug', { developmentClient: true }],
    [':app:assembleStaging', { gradleCommand: ':app:assembleStaging' }],
  ])('takes the command %s in a job with a build profile and %j', (gradleCommand, overrides) => {
    expect(
      resolveGradleSettings(
        createStepContext(),
        { ...createTestAndroidJob(), ...overrides },
        createInputs()
      )
    ).toMatchObject({ location: { projectDirectory: '/repository/android' }, gradleCommand });
  });

  it('starts at the working directory of the step', () => {
    vol.fromJSON({ 'apps/mobile/android/gradlew': '' }, REPOSITORY_DIRECTORY);

    expect(
      resolveGradleSettings(
        createStepContext({ relativeWorkingDirectory: 'apps/mobile' }),
        createTestAndroidJob(),
        createInputs()
      ).location
    ).toEqual({
      projectDirectory: '/repository/apps/mobile/android',
      baseDirectory: '/repository/apps/mobile',
      isBaseDirectorySetByStep: true,
      repositoryDirectory: '/repository',
    });
  });

  it('fails in a job with a build profile when the native directory does not exist', () => {
    expect(() =>
      resolveGradleSettings(
        createStepContext({ relativeWorkingDirectory: 'apps/mobile' }),
        createTestAndroidJob(),
        createInputs()
      )
    ).toThrow(
      'The directory "/apps/mobile/android" (a path from the repository root) does not exist. In a job with a "profile", "eas/prebuild" creates it. Run "eas/prebuild" before this step. If the native project is in another directory, set "project_directory" in "with".'
    );
  });

  it('lets a later error say that "project_directory" starts at the working directory of the step', async () => {
    const { location } = resolveGradleSettings(
      createStepContext({ relativeWorkingDirectory: 'apps/mobile' }),
      createTestGradleJob(),
      createInputs({ project_directory: 'android' })
    );

    await expect(
      ensureGradleWrapperAsync(location, { logger: createMockLogger() })
    ).rejects.toThrow(
      '"project_directory" is read from the "working_directory" of the step, which is "/apps/mobile". Set "project_directory" to a path relative to that directory, or to a path from the repository root that starts with "/".'
    );
  });
});
