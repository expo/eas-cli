import { LoggerLevel } from '@expo/logger';
import { randomUUID } from 'crypto';
import Joi from 'joi';

import * as Android from '../android';
import { ArchiveSourceType, BuildMode, BuildTrigger, Builder, Platform, Workflow } from '../common';

const joiOptions: Joi.ValidationOptions = {
  stripUnknown: true,
  convert: true,
  abortEarly: false,
};

const secrets = {
  buildCredentials: {
    keystore: {
      dataBase64: 'MjEzNwo=',
      keystorePassword: 'pass1',
      keyAlias: 'alias',
      keyPassword: 'pass2',
    },
  },
};

function createGradleJob(overrides: object = {}): Record<string, unknown> {
  return {
    mode: BuildMode.BUILD,
    builder: Builder.GRADLE,
    type: Workflow.GENERIC,
    triggeredBy: BuildTrigger.GIT_BASED_INTEGRATION,
    platform: Platform.ANDROID,
    projectArchive: {
      type: ArchiveSourceType.GIT,
      gitCommitHash: '0123456789abcdef0123456789abcdef01234567',
      gitRef: 'refs/heads/main',
    },
    projectRootDirectory: '.',
    distribution: 'internal',
    credentials: 'remote',
    appIdentifier: 'com.example.testapp',
    autoIncrement: false,
    secrets: { robotAccessToken: 'robot-access-token' },
    initiatingUserId: randomUUID(),
    appId: randomUUID(),
    ...overrides,
  };
}

const credentialsNoneOverrides = {
  credentials: 'none',
  appIdentifier: undefined,
};

describe('Android.JobSchema', () => {
  test('valid generic job', () => {
    const genericJob = {
      secrets,
      platform: Platform.ANDROID,
      type: Workflow.GENERIC,
      projectArchive: {
        type: ArchiveSourceType.URL,
        url: 'http://localhost:3000',
      },
      gradleCommand: ':app:bundleRelease',
      applicationArchivePath: 'android/app/build/outputs/bundle/release/app-release.aab',
      projectRootDirectory: '.',
      builderEnvironment: {
        image: 'default',
        node: '1.2.3',
        corepack: true,
        yarn: '2.3.4',
        ndk: '4.5.6',
        bun: '1.0.0',
        env: {
          SOME_ENV: '123',
        },
      },
      expoBuildUrl: 'https://expo.dev/fake/build/url',
      experimental: {
        uploadSourceMaps: true,
        uploadDebugSymbols: true,
      },
      initiatingUserId: randomUUID(),
      appId: randomUUID(),
    };

    const { value, error } = Android.JobSchema.validate(genericJob, joiOptions);
    expect(value).toMatchObject(genericJob);
    expect(error).toBeFalsy();
  });

  test('valid generic job with metadataLocation', () => {
    const genericJob = {
      secrets,
      platform: Platform.ANDROID,
      type: Workflow.GENERIC,
      projectArchive: {
        type: ArchiveSourceType.GCS,
        bucketKey: 'path/to/file',
        metadataLocation: 'path/to/metadata',
      },
      gradleCommand: ':app:bundleRelease',
      applicationArchivePath: 'android/app/build/outputs/bundle/release/app-release.aab',
      projectRootDirectory: '.',
      builderEnvironment: {
        image: 'default',
        node: '1.2.3',
        corepack: false,
        yarn: '2.3.4',
        ndk: '4.5.6',
        bun: '1.0.0',
        env: {
          SOME_ENV: '123',
        },
      },
      initiatingUserId: randomUUID(),
      appId: randomUUID(),
    };

    const { value, error } = Android.JobSchema.validate(genericJob, joiOptions);
    expect(value).toMatchObject(genericJob);
    expect(error).toBeFalsy();
  });

  test('invalid generic job', () => {
    const genericJob = {
      secrets,
      platform: Platform.ANDROID,
      type: Workflow.GENERIC,
      projectArchive: {
        type: ArchiveSourceType.URL,
        url: 'url',
      },
      gradleCommand: 1,
      uknownField: 'field',
      projectRootDirectory: '.',
      initiatingUserId: randomUUID(),
      appId: randomUUID(),
    };

    const { value, error } = Android.JobSchema.validate(genericJob, joiOptions);
    expect(error?.message).toBe(
      '"projectArchive.url" must be a valid uri. "gradleCommand" must be a string'
    );
    expect(value).not.toMatchObject(genericJob);
  });

  test('valid managed job', () => {
    const managedJob = {
      secrets,
      platform: Platform.ANDROID,
      type: Workflow.MANAGED,
      buildType: Android.BuildType.APP_BUNDLE,
      username: 'turtle-tutorial',
      projectArchive: {
        type: ArchiveSourceType.URL,
        url: 'http://localhost:3000',
      },
      projectRootDirectory: '.',
      builderEnvironment: {
        image: 'default',
        node: '1.2.3',
        yarn: '2.3.4',
        ndk: '4.5.6',
        bun: '1.0.0',
        env: {
          SOME_ENV: '123',
        },
      },
      initiatingUserId: randomUUID(),
      appId: randomUUID(),
    };

    const { value, error } = Android.JobSchema.validate(managedJob, joiOptions);
    expect(value).toMatchObject(managedJob);
    expect(error).toBeFalsy();
  });

  test('valid job with environment', () => {
    const environments = ['production', 'preview', 'development', 'staging', 'custom-env'];

    environments.forEach(env => {
      const jobWithEnvironment = {
        secrets,
        platform: Platform.ANDROID,
        type: Workflow.GENERIC,
        projectArchive: {
          type: ArchiveSourceType.URL,
          url: 'http://localhost:3000',
        },
        gradleCommand: ':app:bundleRelease',
        applicationArchivePath: 'android/app/build/outputs/bundle/release/app-release.aab',
        projectRootDirectory: '.',
        builderEnvironment: {
          image: 'default',
          node: '1.2.3',
          corepack: true,
          yarn: '2.3.4',
          ndk: '4.5.6',
          bun: '1.0.0',
          env: {
            SOME_ENV: '123',
          },
        },
        expoBuildUrl: 'https://expo.dev/fake/build/url',
        initiatingUserId: randomUUID(),
        appId: randomUUID(),
        environment: env,
      };

      const { value, error } = Android.JobSchema.validate(jobWithEnvironment, joiOptions);
      expect(error).toBeFalsy();
      expect(value.environment).toBe(env);
    });
  });

  test('invalid managed job', () => {
    const managedJob = {
      secrets,
      platform: Platform.ANDROID,
      type: Workflow.MANAGED,
      buildType: Android.BuildType.APP_BUNDLE,
      username: 3,
      projectArchive: {
        type: ArchiveSourceType.URL,
        url: 'url',
      },
      projectRootDirectory: '.',
      initiatingUserId: randomUUID(),
      appId: randomUUID(),
      uknownField: 'field',
    };

    const { value, error } = Android.JobSchema.validate(managedJob, joiOptions);
    expect(error?.message).toBe(
      '"projectArchive.url" must be a valid uri. "username" must be a string'
    );
    expect(value).not.toMatchObject(managedJob);
  });

  test('validates channel', () => {
    const managedJob = {
      secrets,
      type: Workflow.MANAGED,
      platform: Platform.ANDROID,
      updates: {
        channel: 'main',
      },
      projectArchive: {
        type: ArchiveSourceType.URL,
        url: 'http://localhost:3000',
      },
      projectRootDirectory: '.',
      initiatingUserId: randomUUID(),
      appId: randomUUID(),
    };

    const { value, error } = Android.JobSchema.validate(managedJob, joiOptions);
    expect(value).toMatchObject(managedJob);
    expect(error).toBeFalsy();
  });

  test('build from git without buildProfile defined', () => {
    const managedJob = {
      secrets,
      triggeredBy: BuildTrigger.GIT_BASED_INTEGRATION,
      platform: Platform.ANDROID,
      type: Workflow.MANAGED,
      buildType: Android.BuildType.APP_BUNDLE,
      username: 'turtle-tutorial',
      projectArchive: {
        type: ArchiveSourceType.GIT,
        gitRef: 'master',
        gitCommitHash: '1b57db5b1cd12638aba0d12da71a2d691416700d',
      },
      projectRootDirectory: '.',
      builderEnvironment: {
        image: 'default',
      },
      initiatingUserId: randomUUID(),
      appId: randomUUID(),
    };

    const { error } = Android.JobSchema.validate(managedJob, joiOptions);
    expect(error?.message).toBe('"buildProfile" is required');
  });

  test('valid custom build job with path', () => {
    const customBuildJob = {
      mode: BuildMode.CUSTOM,
      type: Workflow.UNKNOWN,
      platform: Platform.ANDROID,
      projectArchive: {
        type: ArchiveSourceType.URL,
        url: 'https://expo.dev/builds/123',
      },
      projectRootDirectory: '.',
      customBuildConfig: {
        path: 'production.android.yml',
      },
      outputs: {
        android_build_type: 'apk',
      },
      initiatingUserId: randomUUID(),
      appId: randomUUID(),
    };

    const { value, error } = Android.JobSchema.validate(customBuildJob, joiOptions);
    expect(value).toMatchObject(customBuildJob);
    expect(error).toBeFalsy();
  });

  test('valid custom build job with steps', () => {
    const customBuildJob = {
      mode: BuildMode.CUSTOM,
      type: Workflow.UNKNOWN,
      platform: Platform.ANDROID,
      projectArchive: {
        type: ArchiveSourceType.URL,
        url: 'https://expo.dev/builds/123',
      },
      projectRootDirectory: '.',
      steps: [
        {
          id: 'step1',
          name: 'Step 1',
          run: 'echo Hello, world!',
          shell: 'sh',
        },
      ],
      outputs: {},
      initiatingUserId: randomUUID(),
      appId: randomUUID(),
      workflowInterpolationContext: {
        after: {
          setup: {
            status: 'success',
            outputs: {},
          },
        },
        needs: {
          setup: {
            status: 'success',
            outputs: {},
          },
        },
        github: {
          event_name: 'push',
          sha: '123',
          ref: 'master',
          ref_name: 'master',
          ref_type: 'branch',
          commit_message: 'commit message',
          triggering_actor: 'johnny',
        },
        workflow: {
          id: randomUUID(),
          name: 'Build app',
          filename: 'build.yml',
          url: `https://expo.dev/workflows/${randomUUID()}`,
        },
        app: {
          id: randomUUID(),
          slug: 'example-app',
        },
        account: {
          id: randomUUID(),
          name: 'example-account',
        },
      },
    };

    const { value, error } = Android.JobSchema.validate(customBuildJob, joiOptions);
    expect(value).toMatchObject(customBuildJob);
    expect(error).toBeFalsy();
  });

  test('preserves outputs for build jobs', () => {
    const job = {
      mode: BuildMode.BUILD,
      type: Workflow.GENERIC,
      platform: Platform.ANDROID,
      projectArchive: {
        type: ArchiveSourceType.URL,
        url: 'https://expo.dev/builds/123',
      },
      projectRootDirectory: '.',
      outputs: {
        android_build_type: 'apk',
      },
      secrets,
      initiatingUserId: randomUUID(),
      appId: randomUUID(),
    };
    const { value, error } = Android.JobSchema.validate(job, joiOptions);
    expect(value).toMatchObject(job);
    expect(error).toBeFalsy();
  });

  test('can set hooks with arbitrary names', () => {
    const job = {
      mode: BuildMode.BUILD,
      type: Workflow.GENERIC,
      platform: Platform.ANDROID,
      projectArchive: {
        type: ArchiveSourceType.URL,
        url: 'https://expo.dev/builds/123',
      },
      projectRootDirectory: '.',
      hooks: {
        before_install_node_modules: [
          {
            id: 'before-install',
            run: 'echo before install',
            shell: 'sh',
          },
        ],
        my_custom_hook: [],
      },
      secrets,
      initiatingUserId: randomUUID(),
      appId: randomUUID(),
    };
    const { value, error } = Android.JobSchema.validate(job, joiOptions);
    expect(value).toMatchObject(job);
    expect(error).toBeFalsy();
  });

  test('can set hooks in custom mode', () => {
    const customBuildJob = {
      mode: BuildMode.CUSTOM,
      type: Workflow.UNKNOWN,
      platform: Platform.ANDROID,
      projectArchive: {
        type: ArchiveSourceType.URL,
        url: 'https://expo.dev/builds/123',
      },
      projectRootDirectory: '.',
      customBuildConfig: {
        path: 'production.android.yml',
      },
      hooks: {
        before_install_node_modules: [],
      },
      initiatingUserId: randomUUID(),
      appId: randomUUID(),
    };

    const { value, error } = Android.JobSchema.validate(customBuildJob, joiOptions);
    expect(value).toMatchObject(customBuildJob);
    expect(error).toBeFalsy();
  });

  test('can set github trigger options', () => {
    const job = {
      mode: BuildMode.BUILD,
      type: Workflow.UNKNOWN,
      platform: Platform.ANDROID,
      projectArchive: {
        type: ArchiveSourceType.URL,
        url: 'https://expo.dev/builds/123',
      },
      projectRootDirectory: '.',
      githubTriggerOptions: {
        autoSubmit: true,
        submitProfile: 'default',
      },
      secrets,
      initiatingUserId: randomUUID(),
      appId: randomUUID(),
    };
    const { value, error } = Android.JobSchema.validate(job, joiOptions);
    expect(value).toMatchObject(job);
    expect(error).toBeFalsy();
  });

  test('can set github trigger options', () => {
    const job = {
      mode: BuildMode.BUILD,
      type: Workflow.UNKNOWN,
      platform: Platform.ANDROID,
      projectArchive: {
        type: ArchiveSourceType.URL,
        url: 'https://expo.dev/builds/123',
      },
      projectRootDirectory: '.',
      secrets,
      loggerLevel: LoggerLevel.DEBUG,
      initiatingUserId: randomUUID(),
      appId: randomUUID(),
    };
    const { value, error } = Android.JobSchema.validate(job, joiOptions);
    expect(value).toMatchObject(job);
    expect(error).toBeFalsy();
  });

  test('can set build mode === repack with steps', () => {
    const job = {
      mode: BuildMode.REPACK,
      type: Workflow.UNKNOWN,
      platform: Platform.ANDROID,
      steps: [
        {
          id: 'step1',
          name: 'Step 1',
          run: 'echo Hello, world!',
          shell: 'sh',
        },
      ],
      outputs: {},
      projectArchive: {
        type: ArchiveSourceType.URL,
        url: 'https://expo.dev/builds/123',
      },
      projectRootDirectory: '.',
      secrets,
      initiatingUserId: randomUUID(),
      appId: randomUUID(),
    };
    const { value, error } = Android.JobSchema.validate(job, joiOptions);
    expect(value).toMatchObject(job);
    expect(error).toBeFalsy();
  });

  test('returns a valid Gradle job unchanged', () => {
    const job = createGradleJob({
      projectDirectory: 'android',
      gradleCommand: ':app:assembleRelease',
      applicationArchivePath: 'build/app/outputs/apk/release/app-release.apk',
      autoIncrement: true,
      hooks: { after_checkout: [{ run: 'echo Hello, world!' }] },
    });

    const { value, error } = Android.JobSchema.validate(job, joiOptions);
    expect(error).toBeFalsy();
    expect(value).toEqual(job);
  });

  test.each([undefined, 'release'])(
    'returns a valid Gradle job with stored credentials unchanged (keystoreName: %s)',
    keystoreName => {
      const job = createGradleJob({ keystoreName });

      const { value, error } = Android.JobSchema.validate(job, joiOptions);
      expect(error).toBeFalsy();
      expect(value).toEqual(job);
    }
  );

  test.each([undefined, 'com.example.testapp'])(
    'returns a valid Gradle job with credentials none unchanged (appIdentifier: %s)',
    appIdentifier => {
      const job = createGradleJob({ ...credentialsNoneOverrides, appIdentifier });

      const { value, error } = Android.JobSchema.validate(job, joiOptions);
      expect(error).toBeFalsy();
      expect(value).toEqual(job);
    }
  );

  test('returns a valid Gradle job with an empty env value unchanged', () => {
    const job = createGradleJob({
      builderEnvironment: { env: { OPTIONAL_FLAG: '', NAME: 'value' } },
    });

    const { value, error } = Android.JobSchema.validate(job, joiOptions);
    expect(error).toBeFalsy();
    expect(value).toEqual(job);
  });

  test('Gradle job with credentials remote requires appIdentifier', () => {
    const job = createGradleJob({ appIdentifier: undefined });

    const { error } = Android.JobSchema.validate(job, joiOptions);
    expect(error?.message).toBe('"appIdentifier" is required');
  });

  test('Gradle job with credentials none rejects keystoreName', () => {
    const job = createGradleJob({ ...credentialsNoneOverrides, keystoreName: 'release' });

    const { error } = Android.JobSchema.validate(job, joiOptions);
    expect(error?.message).toBe('"keystoreName" is not allowed');
  });

  test('Gradle job rejects secrets.buildCredentials', () => {
    const job = createGradleJob({ secrets });

    const { error } = Android.JobSchema.validate(job, joiOptions);
    expect(error?.message).toBe('"secrets.buildCredentials" is not allowed');
  });

  test.each(['distribution', 'credentials', 'autoIncrement'])('Gradle job requires %s', field => {
    const job = createGradleJob({ [field]: undefined });

    const { error } = Android.JobSchema.validate(job, joiOptions);
    expect(error?.message).toBe(`"${field}" is required`);
  });

  test.each([
    ['distribution', 'simulator', 'store, internal'],
    ['credentials', 'local', 'remote, none'],
  ])('Gradle job rejects %s %s', (field, fieldValue, allowedValues) => {
    const job = createGradleJob({ [field]: fieldValue });

    const { error } = Android.JobSchema.validate(job, joiOptions);
    expect(error?.message).toBe(`"${field}" must be one of [${allowedValues}]`);
  });

  test('Gradle job defaults mode to build', () => {
    const job = createGradleJob({ mode: undefined });

    const { value, error } = Android.JobSchema.validate(job, joiOptions);
    expect(error).toBeFalsy();
    expect(value.mode).toBe(BuildMode.BUILD);
  });

  test.each([BuildMode.RESIGN, BuildMode.REPACK])('Gradle job rejects mode %s', mode => {
    const job = createGradleJob({ mode });

    const { error } = Android.JobSchema.validate(job, joiOptions);
    expect(error?.message).toBe('"mode" must be one of [build, custom]');
  });

  test('returns a valid Gradle job with steps and outputs unchanged', () => {
    const job = createGradleJob({
      mode: BuildMode.CUSTOM,
      steps: [
        { id: 'notes', run: 'set-output notes "$(git log -1 --format=%s)"' },
        { uses: 'eas/build' },
      ],
      outputs: { notes: '${{ steps.notes.outputs.notes }}' },
    });

    const { value, error } = Android.JobSchema.validate(job, joiOptions);
    expect(error).toBeFalsy();
    expect(value).toEqual(job);
  });

  test.each([
    ['no steps', { mode: BuildMode.CUSTOM }, '"steps" is required'],
    ['empty steps', { mode: BuildMode.CUSTOM, steps: [] }, '"steps" failed custom validation'],
    [
      'a step that is not valid',
      { mode: BuildMode.CUSTOM, steps: [{ id: 'step1' }] },
      '"steps" failed custom validation',
    ],
    [
      'outputs that are not strings',
      { mode: BuildMode.CUSTOM, steps: [{ uses: 'eas/build' }], outputs: { notes: 1 } },
      '"outputs.notes" must be a string',
    ],
  ])('Gradle job with mode custom rejects %s', (_description, overrides, expectedMessage) => {
    const job = createGradleJob(overrides);

    const { error } = Android.JobSchema.validate(job, joiOptions);
    expect(error?.message).toContain(expectedMessage);
  });

  test('accepts buildProfile and drops the Gradle job fields when builder is omitted', () => {
    const job = createGradleJob({
      builder: undefined,
      buildProfile: 'production',
      projectDirectory: 'android',
      appIdentifier: 'com.example.testapp',
    });

    const { value, error } = Android.JobSchema.validate(job, joiOptions);
    expect(error).toBeFalsy();
    expect(value.buildProfile).toBe('production');
    expect(value).not.toHaveProperty('projectDirectory');
    expect(value).not.toHaveProperty('appIdentifier');
  });

  test('Gradle job requires type', () => {
    const job = createGradleJob({ type: undefined });

    const { error } = Android.JobSchema.validate(job, joiOptions);
    expect(error?.message).toBe('"type" is required');
  });

  test('Gradle job rejects a type other than generic', () => {
    const job = createGradleJob({ type: Workflow.MANAGED });

    const { error } = Android.JobSchema.validate(job, joiOptions);
    expect(error?.message).toBe('"type" must be [generic]');
  });

  test.each([Builder.XCODE, 'unknown'])('Gradle job rejects builder %s', builder => {
    const job = createGradleJob({ builder });

    const { error } = Android.JobSchema.validate(job, joiOptions);
    expect(error?.message).toBe('"builder" must be [gradle]');
  });

  test.each([
    ['buildType', Android.BuildType.APK],
    ['buildProfile', 'production'],
    ['updates', { channel: 'main' }],
    ['cache', { disabled: false }],
    ['developmentClient', true],
    ['version', { versionCode: '1' }],
    ['buildArtifactPaths', ['android/app/build/outputs/logs/*.txt']],
    ['username', 'testuser'],
    ['customBuildConfig', { path: 'production.yml' }],
    ['steps', [{ id: 'step1', run: 'echo Hello, world!', shell: 'sh' }]],
    ['outputs', { version_code: '1' }],
    ['experimental', { prebuildCommand: 'echo Hello, world!' }],
    ['githubTriggerOptions', { autoSubmit: true }],
  ])('Gradle job rejects %s', (field, fieldValue) => {
    const job = createGradleJob({ [field]: fieldValue });

    const { error } = Android.JobSchema.validate(job, joiOptions);
    expect(error?.message).toBe(`"${field}" is not allowed`);
  });

  test('Gradle job accepts only the job fields listed here', () => {
    const { keys } = Android.JobSchema.describe().whens[0].then;
    const acceptedFields = Object.keys(keys).filter(
      field => keys[field].flags?.presence !== 'forbidden'
    );

    expect(new Set(acceptedFields)).toEqual(
      new Set([
        'mode',
        'steps',
        'outputs',
        'type',
        'triggeredBy',
        'projectArchive',
        'platform',
        'projectRootDirectory',
        'secrets',
        'builderEnvironment',
        'gradleCommand',
        'applicationArchivePath',
        'hooks',
        'ssh',
        'expoBuildUrl',
        'loggerLevel',
        'initiatingUserId',
        'appId',
        'environment',
        'workflowInterpolationContext',
        'builder',
        'projectDirectory',
        'distribution',
        'credentials',
        'appIdentifier',
        'keystoreName',
        'autoIncrement',
      ])
    );
  });
});
