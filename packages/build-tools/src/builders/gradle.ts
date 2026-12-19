import { Android, BuildJob, Platform } from '@expo/eas-build-job';
import { BuildStep, BuildStepGlobalContext } from '@expo/steps';
import assert from 'node:assert';

import { CustomBuildContext } from '../customBuildContext';
import { createCheckoutBuildFunction } from '../steps/functions/checkout';
import { createBuildGradleProjectBuildFunction } from '../steps/functions/gradle/buildGradleProject';
import { createConfigureGradleSigningBuildFunction } from '../steps/functions/gradle/configureGradleSigning';
import { createReadGradleVersionsBuildFunction } from '../steps/functions/gradle/readGradleVersions';
import { createSetGradleBuildNumberBuildFunction } from '../steps/functions/gradle/setGradleBuildNumber';
import { createIncrementRemoteBuildNumberBuildFunction } from '../steps/functions/incrementRemoteBuildNumber';
import { createUpdateRemoteBuildMetadataBuildFunction } from '../steps/functions/updateRemoteBuildMetadata';
import { createUploadArtifactBuildFunction } from '../steps/functions/uploadArtifact';
import { createVerifyAndroidAppBuildFunction } from '../steps/functions/verifyAndroidApp';

export function createGradleBuildSteps(
  globalCtx: BuildStepGlobalContext,
  ctx: CustomBuildContext<BuildJob>
): BuildStep[] {
  const { job } = ctx;
  assert(job.platform === Platform.ANDROID, 'The Gradle builder builds Android jobs only.');
  const signsWithStoredKeystore = job.credentials === 'remote';
  const gradleCommand = job.gradleCommand ?? resolveDefaultGradleTask(job);
  return [
    createCheckoutBuildFunction().createBuildStepFromFunctionCall(globalCtx),
    ...(signsWithStoredKeystore
      ? [
          createConfigureGradleSigningBuildFunction(ctx).createBuildStepFromFunctionCall(
            globalCtx,
            {
              id: 'configure_gradle_signing',
              workingDirectory: job.projectDirectory,
              callInputs: {
                application_identifier: job.appIdentifier,
                keystore_name: job.keystoreName,
              },
            }
          ),
        ]
      : []),
    ...(job.autoIncrement
      ? [
          createReadGradleVersionsBuildFunction().createBuildStepFromFunctionCall(globalCtx, {
            id: 'read_gradle_versions',
            workingDirectory: job.projectDirectory,
            callInputs: { command: gradleCommand, expected_identifier: job.appIdentifier },
          }),
          createIncrementRemoteBuildNumberBuildFunction(ctx).createBuildStepFromFunctionCall(
            globalCtx,
            {
              id: 'increment_remote_build_number',
              callInputs: {
                application_identifier:
                  '${{ steps.read_gradle_versions.outputs.application_identifier }}',
                current_build_number: '${{ steps.read_gradle_versions.outputs.build_number }}',
                app_version: '${{ steps.read_gradle_versions.outputs.app_version }}',
              },
            }
          ),
          createSetGradleBuildNumberBuildFunction().createBuildStepFromFunctionCall(globalCtx, {
            id: 'set_gradle_build_number',
            callInputs: {
              variants: '${{ steps.read_gradle_versions.outputs.variants }}',
              build_number: '${{ steps.increment_remote_build_number.outputs.build_number }}',
            },
          }),
        ]
      : []),
    createBuildGradleProjectBuildFunction().createBuildStepFromFunctionCall(globalCtx, {
      id: 'build_gradle_project',
      workingDirectory: job.projectDirectory,
      callInputs: {
        command: gradleCommand,
        application_archive_path: job.applicationArchivePath,
        init_script_path: job.autoIncrement
          ? '${{ steps.set_gradle_build_number.outputs.init_script_path }}'
          : undefined,
      },
    }),
    createVerifyAndroidAppBuildFunction().createBuildStepFromFunctionCall(globalCtx, {
      id: 'verify_android_app',
      callInputs: {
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
    }),
    createUpdateRemoteBuildMetadataBuildFunction(ctx).createBuildStepFromFunctionCall(globalCtx, {
      callInputs: {
        app_name: '${{ steps.verify_android_app.outputs.app_name }}',
        application_identifier: '${{ steps.verify_android_app.outputs.application_identifier }}',
        app_version: '${{ steps.verify_android_app.outputs.app_version }}',
        build_number: '${{ steps.verify_android_app.outputs.build_number }}',
      },
    }),
    createUploadArtifactBuildFunction(ctx).createBuildStepFromFunctionCall(globalCtx, {
      callInputs: {
        type: 'application-archive',
        path: '${{ steps.build_gradle_project.outputs.artifact_paths }}',
      },
    }),
  ];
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
