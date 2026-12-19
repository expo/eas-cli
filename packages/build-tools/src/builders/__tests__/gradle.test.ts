import { Android, BuildMode, ErrorCode } from '@expo/eas-build-job';
import { BuildStepGlobalContext, BuildWorkflow } from '@expo/steps';
import { vol } from 'memfs';

import {
  createWorkflowAsync,
  mockEmptyProjectSources,
} from '../../__tests__/utils/builderWorkflow';
import { createTestBuildContext } from '../../__tests__/utils/context';
import { createTestAndroidJob, createTestGradleJob } from '../../__tests__/utils/job';
import { prepareProjectSourcesAsync } from '../../common/projectSources';
import androidBuilder from '../android';
import {
  createBuilderWorkflowAsync,
  runBuilderWorkflowAsync,
  validateBuilderJob,
} from '../builderWorkflow';
import { runBuilderWithHooksAsync } from '../common';
import { runCustomBuildAsync } from '../custom';
import { createGradleBuildSteps } from '../gradle';

jest.mock('../common', () => ({ runBuilderWithHooksAsync: jest.fn(async () => ({})) }));
jest.mock('../custom', () => ({ runCustomBuildAsync: jest.fn(async () => ({})) }));
jest.mock('../../common/projectSources');
jest.mock('../../utils/prepareBuildExecutable', () => ({ prepareExecutableAsync: jest.fn() }));

const PROJECT_SIGNED_JOB_OVERRIDES = { credentials: 'none', appIdentifier: undefined };

function rawInputsOf(workflow: BuildWorkflow, metricsId: string): Record<string, unknown> {
  return Object.fromEntries(
    (workflow.buildSteps.find(step => step.__metricsId === metricsId)!.inputs ?? []).map(input => [
      input.id,
      input.rawValue,
    ])
  );
}

afterEach(() => {
  vol.reset();
});

describe(validateBuilderJob, () => {
  it('accepts a job that EAS signs, and keys the schema does not know', () => {
    expect(() =>
      validateBuilderJob(createTestGradleJob({ keyFromANewerServer: true }))
    ).not.toThrow();
  });

  it('accepts a job that the project signs', () => {
    expect(() =>
      validateBuilderJob(createTestGradleJob(PROJECT_SIGNED_JOB_OVERRIDES))
    ).not.toThrow();
  });

  it.each([
    ['an unknown builder', { builder: 'unknown' }, '"builder" must be [gradle]'],
    ['mode custom without steps', { mode: BuildMode.CUSTOM }, '"steps" is required'],
    ['steps without mode custom', { steps: [{ run: 'echo Hello' }] }, '"steps" is not allowed'],
    ['a field forbidden on jobs with a builder', { buildProfile: 'production' }, '"buildProfile"'],
    ['no distribution', { distribution: undefined }, '"distribution" is required'],
    ['a build type', { buildType: 'app-bundle' }, '"buildType" is not allowed'],
    [
      'stored credentials and no app identifier',
      { appIdentifier: undefined },
      '"appIdentifier" is required',
    ],
    [
      'a keystore name and credentials none',
      { credentials: 'none', keystoreName: 'Upload' },
      '"keystoreName" is not allowed',
    ],
    [
      'build credentials',
      {
        secrets: {
          buildCredentials: {
            keystore: { dataBase64: 'a2V5c3RvcmU=', keystorePassword: 'password', keyAlias: 'key' },
          },
        },
      },
      '"secrets.buildCredentials" is not allowed',
    ],
  ])('rejects a job with %s', (_description, overrides, expectedMessage) => {
    expect(() => validateBuilderJob(createTestGradleJob(overrides))).toThrow(
      expect.objectContaining({
        trackingCode: 'INVALID_BUILDER_JOB',
        message: expect.stringContaining(expectedMessage),
      })
    );
  });
});

describe(createGradleBuildSteps, () => {
  it('builds a valid workflow from the public and the private functions', async () => {
    const workflow = await createWorkflowAsync(createTestGradleJob());

    expect(workflow.buildSteps.map(step => step.__metricsId)).toEqual([
      'eas/checkout',
      'eas/configure_gradle_signing',
      'eas/build_gradle_project',
      'eas/verify_android_app',
      'eas/update_remote_build_metadata',
      'eas/upload_artifact',
    ]);
  });

  it('reads the keystore of the app identifier and has verification compare the application and its certificate', async () => {
    const workflow = await createWorkflowAsync(createTestGradleJob({ keystoreName: 'Upload' }));

    expect(rawInputsOf(workflow, 'eas/configure_gradle_signing')).toEqual({
      application_identifier: 'dev.expo.nativeapp',
      keystore_name: 'Upload',
    });
    expect(rawInputsOf(workflow, 'eas/verify_android_app')).toEqual({
      artifact_paths: '${{ steps.build_gradle_project.outputs.artifact_paths }}',
      distribution: 'store',
      expected_identifier: 'dev.expo.nativeapp',
      expected_certificate_sha256:
        '${{ steps.configure_gradle_signing.outputs.certificate_sha256 }}',
    });
  });

  it('leaves the signing step, the identifier and the certificate out of a job that the project signs', async () => {
    const workflow = await createWorkflowAsync(createTestGradleJob(PROJECT_SIGNED_JOB_OVERRIDES));

    expect(workflow.buildSteps.map(step => step.__metricsId)).toEqual([
      'eas/checkout',
      'eas/build_gradle_project',
      'eas/verify_android_app',
      'eas/update_remote_build_metadata',
      'eas/upload_artifact',
    ]);
    expect(rawInputsOf(workflow, 'eas/verify_android_app')).toEqual({
      artifact_paths: '${{ steps.build_gradle_project.outputs.artifact_paths }}',
      distribution: 'store',
    });
  });

  it('has verification compare the application of a job that the project signs and that names it', async () => {
    const workflow = await createWorkflowAsync(createTestGradleJob({ credentials: 'none' }));

    expect(workflow.buildSteps.map(step => step.__metricsId)).not.toContain(
      'eas/configure_gradle_signing'
    );
    expect(rawInputsOf(workflow, 'eas/verify_android_app')).toEqual({
      artifact_paths: '${{ steps.build_gradle_project.outputs.artifact_paths }}',
      distribution: 'store',
      expected_identifier: 'dev.expo.nativeapp',
    });
  });

  it.each([
    ['an AAB that EAS signs', { distribution: 'store' }, 'bundleRelease'],
    [
      'an AAB that the project signs',
      { distribution: 'store', ...PROJECT_SIGNED_JOB_OVERRIDES },
      'bundleRelease',
    ],
    ['an APK that EAS signs', { distribution: 'internal' }, 'assembleRelease'],
    [
      'an APK that the project signs',
      { distribution: 'internal', ...PROJECT_SIGNED_JOB_OVERRIDES },
      'assembleDebug',
    ],
  ])(
    'selects the default task with no module prefix for %s',
    async (_name, overrides, expectedCommand) => {
      const workflow = await createWorkflowAsync(createTestGradleJob(overrides));

      expect(rawInputsOf(workflow, 'eas/build_gradle_project')).toEqual({
        command: expectedCommand,
      });
    }
  );

  it('runs the Gradle command of the job as it is', async () => {
    const workflow = await createWorkflowAsync(
      createTestGradleJob({ gradleCommand: ':mobile:bundlePaidRelease --stacktrace' })
    );

    expect(rawInputsOf(workflow, 'eas/build_gradle_project')).toEqual({
      command: ':mobile:bundlePaidRelease --stacktrace',
    });
  });

  it('has the build collect the artifacts from the application archive path of the job', async () => {
    const workflow = await createWorkflowAsync(
      createTestGradleJob({ applicationArchivePath: 'build/app/outputs/**/*.aab' })
    );

    expect(rawInputsOf(workflow, 'eas/build_gradle_project')).toEqual({
      command: 'bundleRelease',
      application_archive_path: 'build/app/outputs/**/*.aab',
    });
  });

  it('reads the versions, increments the build number and sets it on the build of a job with autoIncrement', async () => {
    const workflow = await createWorkflowAsync(
      createTestGradleJob({
        autoIncrement: true,
        projectDirectory: 'android',
        gradleCommand: ':mobile:bundlePaidRelease',
      })
    );
    workflow.buildSteps[0].ctx.global.markAsCheckedOut();

    expect(workflow.buildSteps.map(step => step.__metricsId)).toEqual([
      'eas/checkout',
      'eas/configure_gradle_signing',
      'eas/read_gradle_versions',
      'eas/increment_remote_build_number',
      'eas/set_gradle_build_number',
      'eas/build_gradle_project',
      'eas/verify_android_app',
      'eas/update_remote_build_metadata',
      'eas/upload_artifact',
    ]);
    const readStep = workflow.buildSteps[2];
    const buildStep = workflow.buildSteps[5];
    expect(readStep.ctx.workingDirectory).toBe(buildStep.ctx.workingDirectory);
    expect(rawInputsOf(workflow, 'eas/read_gradle_versions')).toEqual({
      command: ':mobile:bundlePaidRelease',
      expected_identifier: 'dev.expo.nativeapp',
    });
    expect(rawInputsOf(workflow, 'eas/increment_remote_build_number')).toEqual({
      application_identifier: '${{ steps.read_gradle_versions.outputs.application_identifier }}',
      current_build_number: '${{ steps.read_gradle_versions.outputs.build_number }}',
      app_version: '${{ steps.read_gradle_versions.outputs.app_version }}',
    });
    const buildNumber = '${{ steps.increment_remote_build_number.outputs.build_number }}';
    expect(rawInputsOf(workflow, 'eas/set_gradle_build_number')).toEqual({
      variants: '${{ steps.read_gradle_versions.outputs.variants }}',
      build_number: buildNumber,
    });
    expect(rawInputsOf(workflow, 'eas/build_gradle_project')).toEqual({
      command: ':mobile:bundlePaidRelease',
      init_script_path: '${{ steps.set_gradle_build_number.outputs.init_script_path }}',
    });
    expect(rawInputsOf(workflow, 'eas/verify_android_app')).toMatchObject({
      expected_build_number: buildNumber,
    });
  });

  it('gives the build and verification no build number when autoIncrement is false', async () => {
    const workflow = await createWorkflowAsync(createTestGradleJob({ autoIncrement: false }));

    const metricsIds = workflow.buildSteps.map(step => step.__metricsId);
    expect(metricsIds).not.toContain('eas/read_gradle_versions');
    expect(metricsIds).not.toContain('eas/increment_remote_build_number');
    expect(metricsIds).not.toContain('eas/set_gradle_build_number');
    expect(rawInputsOf(workflow, 'eas/build_gradle_project').init_script_path).toBeUndefined();
    expect(rawInputsOf(workflow, 'eas/verify_android_app').expected_build_number).toBeUndefined();
  });

  it('passes every artifact of the build to the upload, and what verification read to the metadata update', async () => {
    const workflow = await createWorkflowAsync(createTestGradleJob());

    expect(rawInputsOf(workflow, 'eas/upload_artifact')).toMatchObject({
      type: 'application-archive',
      path: '${{ steps.build_gradle_project.outputs.artifact_paths }}',
    });
    expect(rawInputsOf(workflow, 'eas/update_remote_build_metadata')).toEqual({
      app_name: '${{ steps.verify_android_app.outputs.app_name }}',
      application_identifier: '${{ steps.verify_android_app.outputs.application_identifier }}',
      app_version: '${{ steps.verify_android_app.outputs.app_version }}',
      build_number: '${{ steps.verify_android_app.outputs.build_number }}',
    });
  });

  it.each([
    ['a job that EAS signs', createTestGradleJob()],
    ['a job that the project signs', createTestGradleJob(PROJECT_SIGNED_JOB_OVERRIDES)],
    ['a job with autoIncrement', createTestGradleJob({ autoIncrement: true })],
  ])('gives each step only outputs that an earlier step declares, for %s', async (_name, job) => {
    const workflow = await createWorkflowAsync(job);

    const declaredOutputIdsByStepId: Record<string, string[]> = {};
    for (const step of workflow.buildSteps) {
      for (const input of step.inputs ?? []) {
        const references = String(input.rawValue).matchAll(/steps\.([\w-]+)\.outputs\.([\w-]+)/g);
        for (const [reference, stepId, outputId] of references) {
          expect({ reference, declared: declaredOutputIdsByStepId[stepId] }).toEqual({
            reference,
            declared: expect.arrayContaining([outputId]),
          });
        }
      }
      declaredOutputIdsByStepId[step.id] = Object.keys(step.outputById);
    }
  });

  it.each([
    {
      projectRootDirectory: '.',
      projectDirectory: undefined,
      projectRoot: '/workingdir/build',
      gradleDirectory: '/workingdir/build',
    },
    {
      projectRootDirectory: '/apps/mobile',
      projectDirectory: 'android',
      projectRoot: '/workingdir/build/apps/mobile',
      gradleDirectory: '/workingdir/build/apps/mobile/android',
    },
    {
      projectRootDirectory: '/apps/mobile',
      projectDirectory: '/projects/android',
      projectRoot: '/workingdir/build/apps/mobile',
      gradleDirectory: '/workingdir/build/projects/android',
    },
  ])(
    'runs signing and the build in $gradleDirectory, and the other steps and the hook steps in $projectRoot (projectRootDirectory: $projectRootDirectory, projectDirectory: $projectDirectory)',
    async ({ projectRootDirectory, projectDirectory, projectRoot, gradleDirectory }) => {
      const workflow = await createWorkflowAsync(
        createTestGradleJob({
          projectRootDirectory,
          projectDirectory,
          hooks: { after_checkout: [{ run: 'git submodule update --init' }] },
        })
      );
      const [checkoutStep] = workflow.buildSteps;
      checkoutStep.ctx.global.markAsCheckedOut();

      expect(
        Object.fromEntries(
          workflow.buildSteps.map(step => [step.__metricsId, step.ctx.workingDirectory])
        )
      ).toEqual({
        'eas/checkout': projectRoot,
        'eas/configure_gradle_signing': gradleDirectory,
        'eas/build_gradle_project': gradleDirectory,
        'eas/verify_android_app': projectRoot,
        'eas/update_remote_build_metadata': projectRoot,
        'eas/upload_artifact': projectRoot,
      });
      expect(workflow.hooksByAnchorStep.get(checkoutStep)).toMatchObject({
        anchor: 'checkout',
        before: [],
        after: [{ steps: [{ ctx: { workingDirectory: projectRoot } }] }],
      });
    }
  );
});

describe(androidBuilder, () => {
  it.each([
    ['an unknown builder', { builder: 'unknown' }, '"builder" must be [gradle]'],
    [
      'a builder and the custom mode without steps',
      { mode: BuildMode.CUSTOM },
      '"steps" is required',
    ],
    [
      'a builder and the repack mode',
      { mode: BuildMode.REPACK },
      '"mode" must be one of [build, custom]',
    ],
  ])(
    'fails a job with %s in the validation of the Gradle runner',
    async (_description, overrides, expectedMessage) => {
      await expect(
        androidBuilder(createTestBuildContext(createTestGradleJob(overrides)))
      ).rejects.toMatchObject({
        trackingCode: 'INVALID_BUILDER_JOB',
        message: expect.stringContaining(expectedMessage),
      });
      expect(runCustomBuildAsync).not.toHaveBeenCalled();
      expect(runBuilderWithHooksAsync).not.toHaveBeenCalled();
      expect(prepareProjectSourcesAsync).not.toHaveBeenCalled();
    }
  );

  it('runs a valid job with the Gradle builder through the Gradle steps', async () => {
    mockEmptyProjectSources();
    const ctx = createTestBuildContext(createTestGradleJob(PROJECT_SIGNED_JOB_OVERRIDES));

    await expect(androidBuilder(ctx)).rejects.toMatchObject({
      errorCode: 'GRADLE_WRAPPER_NOT_FOUND',
    });
    expect(runBuilderWithHooksAsync).not.toHaveBeenCalled();
  });

  it('runs a job with the Gradle builder and steps through the builder runner', async () => {
    mockEmptyProjectSources();
    const ctx = createTestBuildContext(
      createTestGradleJob({
        ...PROJECT_SIGNED_JOB_OVERRIDES,
        mode: BuildMode.CUSTOM,
        steps: [{ uses: 'eas/build' }],
      })
    );

    await expect(androidBuilder(ctx)).rejects.toMatchObject({
      errorCode: 'GRADLE_WRAPPER_NOT_FOUND',
    });
    expect(runCustomBuildAsync).not.toHaveBeenCalled();
  });

  it('routes a job without a builder by its mode', async () => {
    await androidBuilder(createTestBuildContext(createTestAndroidJob()));
    expect(runBuilderWithHooksAsync).toHaveBeenCalledTimes(1);

    await androidBuilder(
      createTestBuildContext({ ...createTestAndroidJob(), mode: BuildMode.CUSTOM })
    );
    expect(runCustomBuildAsync).toHaveBeenCalledTimes(1);

    await androidBuilder(
      createTestBuildContext({ ...createTestAndroidJob(), mode: BuildMode.REPACK })
    );
    expect(runCustomBuildAsync).toHaveBeenCalledTimes(2);
    expect(runBuilderWithHooksAsync).toHaveBeenCalledTimes(1);
  });
});

describe(runBuilderWorkflowAsync, () => {
  it('validates the job before it prepares the project', async () => {
    const ctx = createTestBuildContext(createTestGradleJob({ builder: 'unknown' }));

    await expect(runBuilderWorkflowAsync(ctx)).rejects.toMatchObject({
      trackingCode: 'INVALID_BUILDER_JOB',
    });
    expect(prepareProjectSourcesAsync).not.toHaveBeenCalled();
  });

  it('fails with a hooks error that holds each reason when the hooks of the job make the workflow invalid', async () => {
    vol.mkdirSync('/workingdir/env', { recursive: true });
    const ctx = createTestBuildContext(
      createTestGradleJob({
        hooks: {
          after_checkout: [
            { id: 'same', run: 'echo first' },
            { id: 'same', run: 'echo second' },
          ],
        },
      })
    );

    await expect(runBuilderWorkflowAsync(ctx)).rejects.toMatchObject({
      errorCode: ErrorCode.HOOKS_ERROR,
      message:
        'The job\'s hooks are invalid: Duplicated step IDs: "same". Hooks use the same syntax as workflow steps.',
    });
  });

  it('runs the steps and attaches the artifacts to a failure', async () => {
    mockEmptyProjectSources();
    const ctx = createTestBuildContext(createTestGradleJob(PROJECT_SIGNED_JOB_OVERRIDES));

    await expect(runBuilderWorkflowAsync(ctx)).rejects.toMatchObject({
      errorCode: 'GRADLE_WRAPPER_NOT_FOUND',
      artifacts: ctx.artifacts,
    });
    expect(vol.existsSync('/workingdir/build/README.md')).toBe(true);
  });
});
