import { Android, Step, SystemError } from '@expo/eas-build-job';
import {
  BuildStepGlobalContext,
  BuildWorkflow,
  StepsConfigParser,
  createLocalCompositeFunctionLoader,
} from '@expo/steps';
import path from 'node:path';

import { prepareBuilderWorkflowAsync } from './builderWorkflow';
import { Artifacts, BuildContext } from '../context';
import { CustomBuildContext } from '../customBuildContext';
import { getEasFunctions } from '../steps/easFunctions';
import { createBuildGradleProjectBuildFunction } from '../steps/functions/gradle/buildGradleProject';
import { createConfigureGradleSigningBuildFunction } from '../steps/functions/gradle/configureGradleSigning';
import { createUpdateRemoteBuildMetadataBuildFunction } from '../steps/functions/updateRemoteBuildMetadata';
import { createVerifyAndroidAppBuildFunction } from '../steps/functions/verifyAndroidApp';

export async function runGradleBuildAsync(ctx: BuildContext<Android.Job>): Promise<Artifacts> {
  validateGradleJob(ctx.job);

  const { customBuildCtx, workflow } = await prepareBuilderWorkflowAsync(
    ctx,
    createGradleWorkflowAsync
  );
  try {
    await workflow.executeAsync();
  } catch (err: any) {
    err.artifacts = ctx.artifacts;
    throw err;
  } finally {
    await customBuildCtx.drainPendingMetricUploads();
  }
  return ctx.artifacts;
}

export function validateGradleJob(job: Android.Job): void {
  const { error } = Android.JobSchema.validate(job, {
    allowUnknown: true,
    convert: false,
    abortEarly: false,
  });
  if (error) {
    throw new SystemError(
      `EAS created a Gradle build job that is not valid: ${error.message}. Your project did not cause this. Run the build again, and contact Expo support if it keeps failing.`,
      { trackingCode: 'INVALID_BUILDER_JOB' }
    );
  }
}

export async function createGradleWorkflowAsync(
  globalContext: BuildStepGlobalContext,
  customBuildCtx: CustomBuildContext<Android.Job>,
  hooks: Android.Job['hooks']
): Promise<BuildWorkflow> {
  const { job } = customBuildCtx;
  const signsWithStoredKeystore = job.credentials === 'remote';
  const gradleCommand = job.gradleCommand ?? resolveDefaultGradleTask(job);
  const steps: Step[] = [
    { uses: 'eas/checkout' },
    ...(signsWithStoredKeystore
      ? [
          {
            id: 'configure_gradle_signing',
            uses: 'eas/configure_gradle_signing',
            with: {
              application_identifier: job.appIdentifier,
              keystore_name: job.keystoreName,
            },
          },
        ]
      : []),
    {
      id: 'build_gradle_project',
      uses: 'eas/build_gradle_project',
      working_directory: job.projectDirectory,
      with: { command: gradleCommand, application_archive_path: job.applicationArchivePath },
    },
    {
      id: 'verify_android_app',
      uses: 'eas/verify_android_app',
      with: {
        artifact_paths: '${{ steps.build_gradle_project.outputs.artifact_paths }}',
        distribution: job.distribution,
        expected_identifier: job.appIdentifier,
        expected_certificate_sha256: signsWithStoredKeystore
          ? '${{ steps.configure_gradle_signing.outputs.certificate_sha256 }}'
          : undefined,
      },
    },
    {
      uses: 'eas/update_remote_build_metadata',
      with: {
        app_name: '${{ steps.verify_android_app.outputs.app_name }}',
        application_identifier: '${{ steps.verify_android_app.outputs.application_identifier }}',
        app_version: '${{ steps.verify_android_app.outputs.app_version }}',
        build_number: '${{ steps.verify_android_app.outputs.build_number }}',
      },
    },
    {
      uses: 'eas/upload_artifact',
      with: {
        type: 'application-archive',
        path: '${{ steps.build_gradle_project.outputs.artifact_paths }}',
      },
    },
  ];

  return await new StepsConfigParser(globalContext, {
    steps,
    hooks,
    externalFunctions: [
      ...getEasFunctions(customBuildCtx),
      createConfigureGradleSigningBuildFunction(customBuildCtx),
      createBuildGradleProjectBuildFunction(),
      createVerifyAndroidAppBuildFunction(),
      createUpdateRemoteBuildMetadataBuildFunction(customBuildCtx),
    ],
    loadCompositeFunction: createLocalCompositeFunctionLoader(
      path.join(customBuildCtx.projectSourceDirectory, job.projectRootDirectory ?? '.'),
      { logger: customBuildCtx.logger }
    ),
  }).parseAsync();
}

function resolveDefaultGradleTask({
  distribution,
  credentials,
}: Pick<Android.Job, 'distribution' | 'credentials'>): string {
  if (distribution === 'store') {
    return 'bundleRelease';
  }
  return credentials === 'remote' ? 'assembleRelease' : 'assembleDebug';
}
