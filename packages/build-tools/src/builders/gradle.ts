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
import { createReadGradleVersionsBuildFunction } from '../steps/functions/gradle/readGradleVersions';
import { createSetGradleBuildNumberBuildFunction } from '../steps/functions/gradle/setGradleBuildNumber';
import { createIncrementRemoteBuildNumberBuildFunction } from '../steps/functions/incrementRemoteBuildNumber';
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
    ...(job.autoIncrement
      ? [
          {
            id: 'read_gradle_versions',
            uses: 'eas/read_gradle_versions',
            working_directory: job.projectDirectory,
            with: { command: gradleCommand, expected_identifier: job.appIdentifier },
          },
          {
            id: 'increment_remote_build_number',
            uses: 'eas/increment_remote_build_number',
            with: {
              application_identifier:
                '${{ steps.read_gradle_versions.outputs.application_identifier }}',
              current_build_number: '${{ steps.read_gradle_versions.outputs.build_number }}',
              app_version: '${{ steps.read_gradle_versions.outputs.app_version }}',
            },
          },
          {
            id: 'set_gradle_build_number',
            uses: 'eas/set_gradle_build_number',
            with: {
              variants: '${{ steps.read_gradle_versions.outputs.variants }}',
              build_number: '${{ steps.increment_remote_build_number.outputs.build_number }}',
            },
          },
        ]
      : []),
    {
      id: 'build_gradle_project',
      uses: 'eas/build_gradle_project',
      working_directory: job.projectDirectory,
      with: {
        command: gradleCommand,
        application_archive_path: job.applicationArchivePath,
        init_script_path: job.autoIncrement
          ? '${{ steps.set_gradle_build_number.outputs.init_script_path }}'
          : undefined,
      },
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
        expected_build_number: job.autoIncrement
          ? '${{ steps.increment_remote_build_number.outputs.build_number }}'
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
      createReadGradleVersionsBuildFunction(),
      createIncrementRemoteBuildNumberBuildFunction(customBuildCtx),
      createSetGradleBuildNumberBuildFunction(),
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
