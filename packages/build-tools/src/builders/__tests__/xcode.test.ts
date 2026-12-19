import { BuildMode, ErrorCode, Ios } from '@expo/eas-build-job';
import { BuildStepGlobalContext, BuildWorkflow, StepsConfigParser } from '@expo/steps';
import { vol } from 'memfs';

import { createTestBuildContext } from '../../__tests__/utils/context';
import { createTestXcodeJob, createTestXcodeSimulatorJob } from '../../__tests__/utils/job';
import { prepareProjectSourcesAsync } from '../../common/projectSources';
import { CustomBuildContext } from '../../customBuildContext';
import { findAndUploadXcodeBuildLogsAsync } from '../../ios/xcodeBuildLogs';
import {
  createBuilderWorkflowAsync,
  runBuilderWorkflowAsync,
  validateBuilderJob,
} from '../builderWorkflow';
import { createXcodeBuildSteps } from '../xcode';

jest.mock('../../common/projectSources');
jest.mock('../../ios/xcodeBuildLogs');

async function createWorkflowAsync(job: Ios.Job): Promise<BuildWorkflow> {
  const customBuildCtx = new CustomBuildContext(createTestBuildContext(job));
  return await createBuilderWorkflowAsync(
    new BuildStepGlobalContext(customBuildCtx, false),
    customBuildCtx,
    job.hooks
  );
}

afterEach(() => {
  vol.reset();
});

describe(validateBuilderJob, () => {
  it('accepts a device job, and keys the schema does not know', () => {
    expect(() =>
      validateBuilderJob(createTestXcodeJob({ keyFromANewerServer: true }))
    ).not.toThrow();
  });

  it('accepts a simulator job without an app identifier', () => {
    expect(() => validateBuilderJob(createTestXcodeSimulatorJob())).not.toThrow();
  });

  it.each([
    ['an unknown builder', { builder: 'unknown' }, '"builder" must be [xcode]'],
    ['a mode other than build', { mode: BuildMode.CUSTOM }, '"mode" must be [build]'],
    ['a field forbidden on jobs with a builder', { buildProfile: 'production' }, '"buildProfile"'],
    ['a value of another type', { simulator: 'false' }, '"simulator" must be a boolean'],
    [
      'no app identifier for a device build',
      { appIdentifier: undefined },
      '"appIdentifier" is required',
    ],
    [
      'no distribution for a device build',
      { distribution: undefined },
      '"distribution" is required',
    ],
  ])('rejects a job with %s', (_description, overrides, expectedMessage) => {
    expect(() => validateBuilderJob(createTestXcodeJob(overrides))).toThrow(
      expect.objectContaining({
        trackingCode: 'INVALID_BUILDER_JOB',
        message: expect.stringContaining(expectedMessage),
      })
    );
  });
});

describe(createXcodeBuildSteps, () => {
  it('builds a valid workflow from the public and the private functions', async () => {
    const workflow = await createWorkflowAsync(createTestXcodeJob());

    expect(workflow.buildSteps.map(step => step.__metricsId)).toEqual([
      'eas/checkout',
      'eas/install_xcode_pods',
      'eas/detect_xcode_project',
      'eas/prepare_ios_credentials',
      'eas/configure_xcode_signing',
      'eas/build_xcode_project',
      'eas/verify_ios_app',
      'eas/update_remote_build_metadata',
      'eas/upload_artifact',
    ]);
  });

  it('leaves the credentials and the signing steps out of a simulator build', async () => {
    const workflow = await createWorkflowAsync(createTestXcodeSimulatorJob());

    expect(workflow.buildSteps.map(step => step.__metricsId)).toEqual([
      'eas/checkout',
      'eas/install_xcode_pods',
      'eas/detect_xcode_project',
      'eas/build_xcode_project',
      'eas/verify_ios_app',
      'eas/update_remote_build_metadata',
      'eas/upload_artifact',
    ]);
    const buildStep = workflow.buildSteps.find(
      step => step.__metricsId === 'eas/build_xcode_project'
    )!;
    for (const inputId of ['installed_credentials', 'entitlements_path']) {
      expect(buildStep.inputs!.find(input => input.id === inputId)!.rawValue).toBeUndefined();
    }
  });

  it('passes the distribution of the job to the credentials step, and what that step installed to signing and the build', async () => {
    const workflow = await createWorkflowAsync(
      createTestXcodeJob({ distribution: 'internal', enterpriseProvisioning: 'universal' })
    );

    const rawInputsOf = (metricsId: string): Record<string, unknown> =>
      Object.fromEntries(
        (workflow.buildSteps.find(step => step.__metricsId === metricsId)!.inputs ?? []).map(
          input => [input.id, input.rawValue]
        )
      );
    expect(rawInputsOf('eas/prepare_ios_credentials')).toEqual({
      targets: '${{ steps.detect_xcode_project.outputs.targets }}',
      distribution: 'internal',
      enterprise_provisioning: 'universal',
    });
    const installedCredentials =
      '${{ steps.prepare_ios_credentials.outputs.installed_credentials }}';
    expect(rawInputsOf('eas/configure_xcode_signing')).toMatchObject({
      sdk: '${{ steps.detect_xcode_project.outputs.sdk }}',
      installed_credentials: installedCredentials,
    });
    expect(rawInputsOf('eas/build_xcode_project')).toMatchObject({
      destination: '${{ steps.detect_xcode_project.outputs.destination }}',
      installed_credentials: installedCredentials,
      entitlements_path: '${{ steps.configure_xcode_signing.outputs.entitlements_path }}',
    });
  });

  it('increments and sets the build number after the credentials are installed and before signing is configured, and has verification compare it, when the job asks for it', async () => {
    const workflow = await createWorkflowAsync(createTestXcodeJob({ autoIncrement: true }));

    expect(workflow.buildSteps.map(step => step.__metricsId)).toEqual([
      'eas/checkout',
      'eas/install_xcode_pods',
      'eas/detect_xcode_project',
      'eas/prepare_ios_credentials',
      'eas/increment_remote_build_number',
      'eas/set_xcode_build_number',
      'eas/configure_xcode_signing',
      'eas/build_xcode_project',
      'eas/verify_ios_app',
      'eas/update_remote_build_metadata',
      'eas/upload_artifact',
    ]);
    const rawInputsOf = (metricsId: string): Record<string, unknown> =>
      Object.fromEntries(
        (workflow.buildSteps.find(step => step.__metricsId === metricsId)!.inputs ?? []).map(
          input => [input.id, input.rawValue]
        )
      );
    expect(rawInputsOf('eas/detect_xcode_project')).toMatchObject({ read_version: true });
    expect(rawInputsOf('eas/increment_remote_build_number')).toEqual({
      application_identifier: '${{ steps.detect_xcode_project.outputs.application_identifier }}',
      current_build_number: '${{ steps.detect_xcode_project.outputs.build_number }}',
      app_version: '${{ steps.detect_xcode_project.outputs.app_version }}',
    });
    const buildNumber = '${{ steps.increment_remote_build_number.outputs.build_number }}';
    expect(rawInputsOf('eas/set_xcode_build_number')).toEqual({
      xcodeproj_path: '${{ steps.detect_xcode_project.outputs.xcodeproj_path }}',
      build_configuration: '${{ steps.detect_xcode_project.outputs.build_configuration }}',
      targets: '${{ steps.detect_xcode_project.outputs.targets }}',
      editable_info_plist_paths:
        '${{ steps.detect_xcode_project.outputs.editable_info_plist_paths }}',
      build_number: buildNumber,
    });
    expect(rawInputsOf('eas/verify_ios_app')).toMatchObject({
      expected_build_number: buildNumber,
    });
  });

  it('passes what verification read from the built app to the metadata update', async () => {
    const workflow = await createWorkflowAsync(createTestXcodeSimulatorJob());

    const updateStep = workflow.buildSteps.find(
      step => step.__metricsId === 'eas/update_remote_build_metadata'
    )!;
    expect(Object.fromEntries(updateStep.inputs!.map(input => [input.id, input.rawValue]))).toEqual(
      {
        app_name: '${{ steps.verify_ios_app.outputs.app_name }}',
        application_identifier: '${{ steps.verify_ios_app.outputs.application_identifier }}',
        app_version: '${{ steps.verify_ios_app.outputs.app_version }}',
        build_number: '${{ steps.verify_ios_app.outputs.build_number }}',
      }
    );
  });

  it.each([false, undefined])(
    'gives verification no build number to compare when autoIncrement is %s',
    async autoIncrement => {
      const workflow = await createWorkflowAsync(createTestXcodeJob({ autoIncrement }));

      const verifyStep = workflow.buildSteps.find(
        step => step.__metricsId === 'eas/verify_ios_app'
      )!;
      expect(
        verifyStep.inputs!.find(input => input.id === 'expected_build_number')!.rawValue
      ).toBeUndefined();
      const metricsIds = workflow.buildSteps.map(step => step.__metricsId);
      expect(metricsIds).not.toContain('eas/increment_remote_build_number');
      expect(metricsIds).not.toContain('eas/set_xcode_build_number');
    }
  );

  it('passes the values known from the job to detection and verification', async () => {
    const workflow = await createWorkflowAsync(
      createTestXcodeJob({
        projectFile: 'App.xcworkspace',
        scheme: 'App',
        buildConfiguration: 'Staging',
      })
    );

    const rawInputsByMetricsId = Object.fromEntries(
      workflow.buildSteps.map(step => [
        step.__metricsId,
        Object.fromEntries((step.inputs ?? []).map(input => [input.id, input.rawValue])),
      ])
    );
    expect(rawInputsByMetricsId['eas/detect_xcode_project']).toEqual({
      project_file: 'App.xcworkspace',
      scheme: 'App',
      build_configuration: 'Staging',
      expected_identifier: 'dev.expo.nativeapp',
      read_version: undefined,
    });
    expect(rawInputsByMetricsId['eas/verify_ios_app']).toMatchObject({
      expected_sdk: '${{ steps.detect_xcode_project.outputs.sdk }}',
      expected_identifier: 'dev.expo.nativeapp',
    });
  });

  it.each([
    ['a device job', createTestXcodeJob()],
    ['a simulator job', createTestXcodeSimulatorJob()],
    ['a device job with autoIncrement', createTestXcodeJob({ autoIncrement: true })],
    ['a simulator job with autoIncrement', createTestXcodeSimulatorJob({ autoIncrement: true })],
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
      xcodeDirectory: '/workingdir/build',
    },
    {
      projectRootDirectory: '.',
      projectDirectory: 'ios',
      projectRoot: '/workingdir/build',
      xcodeDirectory: '/workingdir/build/ios',
    },
    {
      projectRootDirectory: '/',
      projectDirectory: 'ios',
      projectRoot: '/workingdir/build/',
      xcodeDirectory: '/workingdir/build/ios',
    },
    {
      projectRootDirectory: '/apps/mobile',
      projectDirectory: undefined,
      projectRoot: '/workingdir/build/apps/mobile',
      xcodeDirectory: '/workingdir/build/apps/mobile',
    },
    {
      projectRootDirectory: '/apps/mobile',
      projectDirectory: './ios',
      projectRoot: '/workingdir/build/apps/mobile',
      xcodeDirectory: '/workingdir/build/apps/mobile/ios',
    },
    {
      projectRootDirectory: '/apps/mobile',
      projectDirectory: '/projects/ios',
      projectRoot: '/workingdir/build/apps/mobile',
      xcodeDirectory: '/workingdir/build/projects/ios',
    },
    {
      projectRootDirectory: '/apps/mobile',
      projectDirectory: 'apps/mobile/ios',
      projectRoot: '/workingdir/build/apps/mobile',
      xcodeDirectory: '/workingdir/build/apps/mobile/apps/mobile/ios',
    },
  ])(
    'runs pod install, detection and the build in $xcodeDirectory, and the other steps and the hook steps in $projectRoot (projectRootDirectory: $projectRootDirectory, projectDirectory: $projectDirectory)',
    async ({ projectRootDirectory, projectDirectory, projectRoot, xcodeDirectory }) => {
      const workflow = await createWorkflowAsync(
        createTestXcodeJob({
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
        'eas/install_xcode_pods': xcodeDirectory,
        'eas/detect_xcode_project': xcodeDirectory,
        'eas/prepare_ios_credentials': projectRoot,
        'eas/configure_xcode_signing': projectRoot,
        'eas/build_xcode_project': xcodeDirectory,
        'eas/verify_ios_app': projectRoot,
        'eas/update_remote_build_metadata': projectRoot,
        'eas/upload_artifact': projectRoot,
      });
      expect(
        workflow.hooksByAnchorStep
          .get(checkoutStep)!
          .after.flatMap(({ steps }) => steps.map(step => step.ctx.workingDirectory))
      ).toEqual([projectRoot]);
    }
  );

  it('loads a local function that a hook step uses from the project root', async () => {
    vol.fromJSON(
      {
        '.eas/functions/setup/function.yml': `
        name: Setup
        runs:
          steps:
            - run: ./setup.sh
        `,
      },
      '/workingdir/temporary-custom-build/apps/mobile'
    );

    const workflow = await createWorkflowAsync(
      createTestXcodeJob({
        projectRootDirectory: '/apps/mobile',
        projectDirectory: 'ios',
        hooks: { after_checkout: [{ uses: './.eas/functions/setup' }] },
      })
    );

    const [checkoutStep] = workflow.buildSteps;
    expect(workflow.hooksByAnchorStep.get(checkoutStep)!.after).toHaveLength(1);
  });

  it('runs the after_checkout hook of the job after the checkout step', async () => {
    const workflow = await createWorkflowAsync(
      createTestXcodeJob({ hooks: { after_checkout: [{ run: 'git submodule update --init' }] } })
    );

    const checkoutStep = workflow.buildSteps.find(step => step.__metricsId === 'eas/checkout')!;
    expect(workflow.hooksByAnchorStep.get(checkoutStep)).toMatchObject({
      anchor: 'checkout',
      before: [],
      after: [expect.anything()],
    });
  });
});

describe(runBuilderWorkflowAsync, () => {
  it('validates the job before it prepares the project', async () => {
    const ctx = createTestBuildContext(createTestXcodeJob({ builder: 'unknown' }));

    await expect(runBuilderWorkflowAsync(ctx)).rejects.toMatchObject({
      trackingCode: 'INVALID_BUILDER_JOB',
    });
    expect(prepareProjectSourcesAsync).not.toHaveBeenCalled();
  });

  it('does not report the hooks when the workflow is invalid without them too', async () => {
    vol.mkdirSync('/workingdir/env', { recursive: true });
    const parseError = new Error('The steps of the builder are invalid.');
    const parseSpy = jest.spyOn(StepsConfigParser.prototype, 'parseAsync');
    parseSpy.mockRejectedValue(parseError);
    const ctx = createTestBuildContext(
      createTestXcodeSimulatorJob({ hooks: { after_checkout: [{ run: 'echo Hello' }] } })
    );

    await expect(runBuilderWorkflowAsync(ctx)).rejects.toBe(parseError);
    parseSpy.mockRestore();
  });

  it('fails with a hooks error that holds each reason when the hooks of the job make the workflow invalid', async () => {
    vol.mkdirSync('/workingdir/env', { recursive: true });
    const ctx = createTestBuildContext(
      createTestXcodeSimulatorJob({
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

  it('runs the steps, uploads the Xcode logs once and attaches the artifacts to a failure', async () => {
    jest.mocked(prepareProjectSourcesAsync).mockImplementation(async () => {
      vol.mkdirSync('/workingdir/env', { recursive: true });
      vol.fromJSON({ 'README.md': '' }, '/workingdir/temporary-custom-build');
      return { handled: true };
    });
    const ctx = createTestBuildContext(createTestXcodeSimulatorJob());

    await expect(runBuilderWorkflowAsync(ctx)).rejects.toMatchObject({
      errorCode: 'XCODE_PROJECT_FILE_NOT_FOUND',
      artifacts: ctx.artifacts,
    });
    expect(vol.existsSync('/workingdir/build/README.md')).toBe(true);
    expect(findAndUploadXcodeBuildLogsAsync).toHaveBeenCalledTimes(1);
  });
});
