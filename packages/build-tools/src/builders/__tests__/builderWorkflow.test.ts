import { BuildJob, BuildMode, BuildPhase } from '@expo/eas-build-job';
import { BuildStepGlobalContext } from '@expo/steps';
import { vol } from 'memfs';

import {
  createWorkflowAsync,
  mockEmptyProjectSources,
} from '../../__tests__/utils/builderWorkflow';
import { createTestBuildContext } from '../../__tests__/utils/context';
import { createTestXcodeSimulatorJob } from '../../__tests__/utils/job';
import { uploadJobOutputsToWwwAsync } from '../../utils/outputs';
import { createBuilderWorkflowAsync, runBuilderWorkflowAsync } from '../builderWorkflow';

jest.mock('../../common/projectSources');
jest.mock('../../ios/xcodeBuildLogs');
jest.mock('../../utils/outputs');

function createJobWithSteps(overrides: Record<string, unknown>): BuildJob {
  return createTestXcodeSimulatorJob({ mode: BuildMode.CUSTOM, ...overrides });
}

afterEach(() => {
  vol.reset();
});

describe(createBuilderWorkflowAsync, () => {
  it('runs the steps of the job in their order, with the steps of the builder in the place of eas/build', async () => {
    const workflow = await createWorkflowAsync(
      createJobWithSteps({
        steps: [
          { id: 'before', run: 'echo before' },
          { uses: 'eas/build' },
          { id: 'after', run: 'echo after' },
        ],
      })
    );

    expect(workflow.buildSteps.map(step => step.__metricsId ?? step.id)).toEqual([
      'before',
      'eas/checkout',
      'eas/install_xcode_pods',
      'eas/detect_xcode_project',
      'eas/build_xcode_project',
      'eas/verify_ios_app',
      'eas/update_remote_build_metadata',
      'eas/upload_artifact',
      'after',
    ]);
  });

  it('builds in the project directory of the job under the working_directory of eas/build', async () => {
    const workflow = await createWorkflowAsync(
      createJobWithSteps({
        projectDirectory: 'ios',
        steps: [{ uses: 'eas/build', with: { working_directory: 'apps/mobile' } }],
      })
    );

    const buildStep = workflow.buildSteps.find(
      step => step.__metricsId === 'eas/build_xcode_project'
    )!;
    expect(buildStep.ctx.relativeWorkingDirectory).toBe('apps/mobile/ios');
  });

  it('runs no step of the builder when the steps of the job do not use eas/build', async () => {
    const workflow = await createWorkflowAsync(
      createJobWithSteps({ steps: [{ uses: 'eas/checkout' }, { id: 'test', run: 'make test' }] })
    );

    expect(workflow.buildSteps.map(step => step.__metricsId ?? step.id)).toEqual([
      'eas/checkout',
      'test',
    ]);
  });

  it('runs the after_checkout hook after the checkout step that eas/build adds', async () => {
    const workflow = await createWorkflowAsync(
      createJobWithSteps({
        steps: [{ id: 'before', run: 'echo before' }, { uses: 'eas/build' }],
        hooks: { after_checkout: [{ run: 'git submodule update --init' }] },
      })
    );

    const checkoutStep = workflow.buildSteps.find(step => step.__metricsId === 'eas/checkout')!;
    expect(workflow.hooksByAnchorStep.get(checkoutStep)).toMatchObject({
      anchor: 'checkout',
      before: [],
      after: [expect.anything()],
    });
  });

  it('loads a local function that a step of the job uses from the project root', async () => {
    vol.fromJSON(
      {
        '.eas/functions/setup/function.yml': `
        name: Setup
        runs:
          steps:
            - id: setup
              run: ./setup.sh
        `,
      },
      '/workingdir/temporary-custom-build/apps/mobile'
    );

    const workflow = await createWorkflowAsync(
      createJobWithSteps({
        projectRootDirectory: '/apps/mobile',
        steps: [{ uses: 'eas/checkout' }, { uses: './.eas/functions/setup' }],
      })
    );

    expect(workflow.buildSteps.map(step => step.displayName)).toEqual(['Checkout', 'setup']);
  });
});

describe(runBuilderWorkflowAsync, () => {
  it('fails with the reason when the steps of the job use a function that does not exist', async () => {
    mockEmptyProjectSources();
    const ctx = createTestBuildContext(
      createJobWithSteps({ steps: [{ uses: 'eas/not_a_function' }] })
    );

    await expect(runBuilderWorkflowAsync(ctx)).rejects.toMatchObject({
      errorCode: 'EAS_BUILD_INVALID_STEPS',
      message: expect.stringContaining('eas/not_a_function'),
    });
  });

  it.each([
    { name: 'a job without steps', job: {} },
    {
      name: 'a job with steps',
      job: { mode: BuildMode.CUSTOM, steps: [{ uses: 'eas/checkout' }] },
    },
  ])('names the failed hook in the error of $name', async ({ job }) => {
    mockEmptyProjectSources();
    const ctx = createTestBuildContext(
      createTestXcodeSimulatorJob({
        ...job,
        hooks: {
          after_checkout: [{ uses: 'eas/send_slack_message', with: { message: 'Building' } }],
        },
      })
    );

    await expect(runBuilderWorkflowAsync(ctx)).rejects.toMatchObject({
      errorCode: 'EAS_BUILD_HOOKS_ERROR',
      message: expect.stringMatching(
        /^Hook "after_checkout" failed: Sending Slack message failed.*Check the failing hook step's logs above\.$/
      ),
      cause: expect.objectContaining({
        message: expect.stringContaining('Sending Slack message failed'),
      }),
      artifacts: ctx.artifacts,
    });
  });

  it('does not turn a system error of a hook into a hooks error', async () => {
    mockEmptyProjectSources();
    const ctx = createTestBuildContext(
      createTestXcodeSimulatorJob({
        hooks: {
          after_checkout: [{ uses: 'eas/maestro_tests', with: { flow_path: ['flow.yml'] } }],
        },
      })
    );

    await expect(runBuilderWorkflowAsync(ctx)).rejects.toMatchObject({
      errorCode: 'SERVER_ERROR',
      message: 'HOME env var is not set',
      artifacts: ctx.artifacts,
    });
  });

  it('fails with the error of the step when its hook fails too', async () => {
    mockEmptyProjectSources();
    const ctx = createTestBuildContext(
      createJobWithSteps({
        steps: [{ uses: 'eas/checkout', with: { fetch_depth: -1 } }],
        hooks: {
          after_checkout: [{ uses: 'eas/send_slack_message', with: { message: 'Building' } }],
        },
      })
    );

    await expect(runBuilderWorkflowAsync(ctx)).rejects.toMatchObject({
      errorCode: 'EAS_CHECKOUT_INVALID_FETCH_DEPTH',
    });
  });

  it('uploads the outputs of the job after its steps ran', async () => {
    mockEmptyProjectSources();
    const ctx = createTestBuildContext(
      createJobWithSteps({ steps: [{ uses: 'eas/checkout' }], outputs: { ref: 'main' } })
    );

    await expect(runBuilderWorkflowAsync(ctx)).resolves.toBe(ctx.artifacts);

    expect(uploadJobOutputsToWwwAsync).toHaveBeenCalledTimes(1);
    expect(uploadJobOutputsToWwwAsync).toHaveBeenCalledWith(expect.any(BuildStepGlobalContext), {
      logger: expect.anything(),
      expoApiV2BaseUrl: 'http://api.expo.test/v2/',
    });
  });

  it('uploads the outputs of the job when a step failed, and fails with the error of the step', async () => {
    mockEmptyProjectSources();
    const ctx = createTestBuildContext(
      createJobWithSteps({ steps: [{ uses: 'eas/build' }], outputs: { ref: 'main' } })
    );

    await expect(runBuilderWorkflowAsync(ctx)).rejects.toMatchObject({
      errorCode: 'XCODE_PROJECT_FILE_NOT_FOUND',
      artifacts: ctx.artifacts,
    });

    expect(uploadJobOutputsToWwwAsync).toHaveBeenCalledTimes(1);
  });

  it('fails with the error of the failed step when the outputs cannot be uploaded either', async () => {
    mockEmptyProjectSources();
    jest.mocked(uploadJobOutputsToWwwAsync).mockRejectedValueOnce(new Error('Upload failed.'));
    const ctx = createTestBuildContext(
      createJobWithSteps({ steps: [{ uses: 'eas/build' }], outputs: { ref: 'main' } })
    );

    await expect(runBuilderWorkflowAsync(ctx)).rejects.toMatchObject({
      errorCode: 'XCODE_PROJECT_FILE_NOT_FOUND',
    });
  });

  it('fails a job whose steps passed when its outputs cannot be uploaded', async () => {
    mockEmptyProjectSources();
    jest.mocked(uploadJobOutputsToWwwAsync).mockRejectedValueOnce(new Error('Upload failed.'));
    const ctx = createTestBuildContext(
      createJobWithSteps({ steps: [{ uses: 'eas/checkout' }], outputs: { ref: 'main' } })
    );

    await expect(runBuilderWorkflowAsync(ctx)).rejects.toMatchObject({
      buildPhase: BuildPhase.COMPLETE_JOB,
    });
  });

  it('does not upload outputs for a job that has none', async () => {
    mockEmptyProjectSources();
    const ctx = createTestBuildContext(createJobWithSteps({ steps: [{ uses: 'eas/checkout' }] }));

    await runBuilderWorkflowAsync(ctx);

    expect(uploadJobOutputsToWwwAsync).not.toHaveBeenCalled();
  });
});
