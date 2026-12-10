import { ErrorCode, Ios, Step, SystemError, UserError } from '@expo/eas-build-job';
import {
  BuildStepGlobalContext,
  BuildWorkflow,
  StepsConfigParser,
  createLocalCompositeFunctionLoader,
  errors,
} from '@expo/steps';
import path from 'node:path';

import { prepareProjectForStepsAsync } from './prepareProjectForSteps';
import { Artifacts, BuildContext } from '../context';
import { CustomBuildContext } from '../customBuildContext';
import { findAndUploadXcodeBuildLogsAsync } from '../ios/xcodeBuildLogs';
import { getEasFunctions } from '../steps/easFunctions';
import { createIncrementRemoteBuildNumberBuildFunction } from '../steps/functions/incrementRemoteBuildNumber';
import { createPrepareIosCredentialsBuildFunction } from '../steps/functions/prepareIosCredentials';
import { createUpdateRemoteBuildMetadataBuildFunction } from '../steps/functions/updateRemoteBuildMetadata';
import { createVerifyIosAppBuildFunction } from '../steps/functions/verifyIosApp';
import { createBuildXcodeProjectBuildFunction } from '../steps/functions/xcode/buildXcodeProject';
import { createConfigureXcodeSigningBuildFunction } from '../steps/functions/xcode/configureXcodeSigning';
import { createDetectXcodeProjectBuildFunction } from '../steps/functions/xcode/detectXcodeProject';
import { createInstallXcodePodsBuildFunction } from '../steps/functions/xcode/installXcodePods';
import { createSetXcodeBuildNumberBuildFunction } from '../steps/functions/xcode/setXcodeBuildNumber';

export async function runXcodeBuildAsync(ctx: BuildContext<Ios.Job>): Promise<Artifacts> {
  validateXcodeJob(ctx.job);

  const customBuildCtx = new CustomBuildContext(ctx);
  await prepareProjectForStepsAsync(ctx, customBuildCtx.projectSourceDirectory);
  const globalContext = new BuildStepGlobalContext(customBuildCtx, /* skipCleanup */ false);
  let workflow: BuildWorkflow;
  try {
    workflow = await createXcodeWorkflowAsync(globalContext, customBuildCtx, ctx.job.hooks);
  } catch (parseError) {
    const reasons: unknown[] =
      parseError instanceof errors.BuildWorkflowError ? parseError.errors : [parseError];
    if (await isWorkflowValidWithoutHooksAsync(customBuildCtx)) {
      throw new UserError(
        ErrorCode.HOOKS_ERROR,
        `The job's hooks are invalid: ${reasons
          .map(reason => (reason instanceof Error ? reason.message : String(reason)))
          .join('; ')}. Hooks use the same syntax as workflow steps.`,
        { cause: parseError }
      );
    }
    if (parseError instanceof errors.BuildWorkflowError) {
      for (const err of parseError.errors) {
        ctx.logger.error({ err });
      }
    }
    throw parseError;
  }
  try {
    await workflow.executeAsync();
  } catch (err: any) {
    err.artifacts = ctx.artifacts;
    throw err;
  } finally {
    await findAndUploadXcodeBuildLogsAsync(ctx, { logger: ctx.logger });
    await customBuildCtx.drainPendingMetricUploads();
  }
  return ctx.artifacts;
}

export function validateXcodeJob(job: Ios.Job): void {
  const { error } = Ios.JobSchema.validate(job, {
    allowUnknown: true,
    convert: false,
    abortEarly: false,
  });
  if (error) {
    throw new SystemError(
      `EAS created an Xcode build job that is not valid: ${error.message}. Your project did not cause this. Run the build again, and contact Expo support if it keeps failing.`,
      { trackingCode: 'INVALID_BUILDER_JOB' }
    );
  }
}

async function isWorkflowValidWithoutHooksAsync(
  customBuildCtx: CustomBuildContext<Ios.Job>
): Promise<boolean> {
  try {
    await createXcodeWorkflowAsync(
      new BuildStepGlobalContext(customBuildCtx, /* skipCleanup */ false),
      customBuildCtx,
      /* hooks */ undefined
    );
    return true;
  } catch {
    return false;
  }
}

export async function createXcodeWorkflowAsync(
  globalContext: BuildStepGlobalContext,
  customBuildCtx: CustomBuildContext<Ios.Job>,
  hooks: Ios.Job['hooks']
): Promise<BuildWorkflow> {
  const { job } = customBuildCtx;
  const steps: Step[] = [
    { uses: 'eas/checkout' },
    { uses: 'eas/install_xcode_pods', working_directory: job.projectDirectory },
    {
      id: 'detect_xcode_project',
      uses: 'eas/detect_xcode_project',
      working_directory: job.projectDirectory,
      with: {
        project_file: job.projectFile,
        scheme: job.scheme,
        build_configuration: job.buildConfiguration,
        expected_identifier: job.appIdentifier,
        read_version: job.autoIncrement,
      },
    },
    ...(job.simulator
      ? []
      : [
          {
            id: 'prepare_ios_credentials',
            uses: 'eas/prepare_ios_credentials',
            with: {
              targets: '${{ steps.detect_xcode_project.outputs.targets }}',
              distribution: job.distribution,
              enterprise_provisioning: job.enterpriseProvisioning,
            },
          },
        ]),
    ...(job.autoIncrement
      ? [
          {
            id: 'increment_remote_build_number',
            uses: 'eas/increment_remote_build_number',
            with: {
              application_identifier:
                '${{ steps.detect_xcode_project.outputs.application_identifier }}',
              current_build_number: '${{ steps.detect_xcode_project.outputs.build_number }}',
              app_version: '${{ steps.detect_xcode_project.outputs.app_version }}',
            },
          },
          {
            uses: 'eas/set_xcode_build_number',
            with: {
              xcodeproj_path: '${{ steps.detect_xcode_project.outputs.xcodeproj_path }}',
              build_configuration: '${{ steps.detect_xcode_project.outputs.build_configuration }}',
              targets: '${{ steps.detect_xcode_project.outputs.targets }}',
              editable_info_plist_paths:
                '${{ steps.detect_xcode_project.outputs.editable_info_plist_paths }}',
              build_number: '${{ steps.increment_remote_build_number.outputs.build_number }}',
            },
          },
        ]
      : []),
    ...(job.simulator
      ? []
      : [
          {
            id: 'configure_xcode_signing',
            uses: 'eas/configure_xcode_signing',
            with: {
              xcodeproj_path: '${{ steps.detect_xcode_project.outputs.xcodeproj_path }}',
              build_configuration: '${{ steps.detect_xcode_project.outputs.build_configuration }}',
              sdk: '${{ steps.detect_xcode_project.outputs.sdk }}',
              targets: '${{ steps.detect_xcode_project.outputs.targets }}',
              installed_credentials:
                '${{ steps.prepare_ios_credentials.outputs.installed_credentials }}',
            },
          },
        ]),
    {
      id: 'build_xcode_project',
      uses: 'eas/build_xcode_project',
      working_directory: job.projectDirectory,
      with: {
        project_file: '${{ steps.detect_xcode_project.outputs.project_file }}',
        scheme: '${{ steps.detect_xcode_project.outputs.scheme }}',
        build_configuration: '${{ steps.detect_xcode_project.outputs.build_configuration }}',
        destination: '${{ steps.detect_xcode_project.outputs.destination }}',
        targets: '${{ steps.detect_xcode_project.outputs.targets }}',
        ...(job.simulator
          ? {}
          : {
              installed_credentials:
                '${{ steps.prepare_ios_credentials.outputs.installed_credentials }}',
              entitlements_path: '${{ steps.configure_xcode_signing.outputs.entitlements_path }}',
            }),
      },
    },
    {
      id: 'verify_ios_app',
      uses: 'eas/verify_ios_app',
      with: {
        archive_path: '${{ steps.build_xcode_project.outputs.archive_path }}',
        expected_sdk: '${{ steps.detect_xcode_project.outputs.sdk }}',
        expected_identifier: job.appIdentifier,
        expected_build_number: job.autoIncrement
          ? '${{ steps.increment_remote_build_number.outputs.build_number }}'
          : undefined,
      },
    },
    {
      uses: 'eas/update_remote_build_metadata',
      with: {
        app_name: '${{ steps.verify_ios_app.outputs.app_name }}',
        application_identifier: '${{ steps.verify_ios_app.outputs.application_identifier }}',
        app_version: '${{ steps.verify_ios_app.outputs.app_version }}',
        build_number: '${{ steps.verify_ios_app.outputs.build_number }}',
      },
    },
    {
      uses: 'eas/upload_artifact',
      with: {
        type: 'application-archive',
        path: '${{ steps.build_xcode_project.outputs.archive_path }}',
      },
    },
  ];

  return await new StepsConfigParser(globalContext, {
    steps,
    hooks,
    externalFunctions: [
      ...getEasFunctions(customBuildCtx),
      createInstallXcodePodsBuildFunction(),
      createDetectXcodeProjectBuildFunction(),
      createPrepareIosCredentialsBuildFunction(customBuildCtx),
      createIncrementRemoteBuildNumberBuildFunction(customBuildCtx),
      createSetXcodeBuildNumberBuildFunction(),
      createConfigureXcodeSigningBuildFunction(),
      createBuildXcodeProjectBuildFunction(),
      createVerifyIosAppBuildFunction(),
      createUpdateRemoteBuildMetadataBuildFunction(customBuildCtx),
    ],
    loadCompositeFunction: createLocalCompositeFunctionLoader(
      path.join(customBuildCtx.projectSourceDirectory, job.projectRootDirectory ?? '.'),
      { logger: customBuildCtx.logger }
    ),
  }).parseAsync();
}
