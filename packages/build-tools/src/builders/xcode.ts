import { BuildJob, Platform } from '@expo/eas-build-job';
import { BuildStep, BuildStepGlobalContext } from '@expo/steps';
import assert from 'node:assert';

import { CustomBuildContext } from '../customBuildContext';
import { createCheckoutBuildFunction } from '../steps/functions/checkout';
import { createIncrementRemoteBuildNumberBuildFunction } from '../steps/functions/incrementRemoteBuildNumber';
import { createPrepareIosCredentialsBuildFunction } from '../steps/functions/prepareIosCredentials';
import { createUpdateRemoteBuildMetadataBuildFunction } from '../steps/functions/updateRemoteBuildMetadata';
import { createUploadArtifactBuildFunction } from '../steps/functions/uploadArtifact';
import { createVerifyIosAppBuildFunction } from '../steps/functions/verifyIosApp';
import { createBuildXcodeProjectBuildFunction } from '../steps/functions/xcode/buildXcodeProject';
import { createConfigureXcodeSigningBuildFunction } from '../steps/functions/xcode/configureXcodeSigning';
import { createDetectXcodeProjectBuildFunction } from '../steps/functions/xcode/detectXcodeProject';
import { createInstallXcodePodsBuildFunction } from '../steps/functions/xcode/installXcodePods';
import { createSetXcodeBuildNumberBuildFunction } from '../steps/functions/xcode/setXcodeBuildNumber';

export function createXcodeBuildSteps(
  globalCtx: BuildStepGlobalContext,
  ctx: CustomBuildContext<BuildJob>
): BuildStep[] {
  const { job } = ctx;
  assert(job.platform === Platform.IOS, 'The Xcode builder builds iOS jobs only.');
  return [
    createCheckoutBuildFunction().createBuildStepFromFunctionCall(globalCtx),
    createInstallXcodePodsBuildFunction().createBuildStepFromFunctionCall(globalCtx, {
      workingDirectory: job.projectDirectory,
    }),
    createDetectXcodeProjectBuildFunction().createBuildStepFromFunctionCall(globalCtx, {
      id: 'detect_xcode_project',
      workingDirectory: job.projectDirectory,
      callInputs: {
        project_file: job.projectFile,
        scheme: job.scheme,
        build_configuration: job.buildConfiguration,
        expected_identifier: job.appIdentifier,
        read_version: job.autoIncrement,
      },
    }),
    ...(job.simulator
      ? []
      : [
          createPrepareIosCredentialsBuildFunction(ctx).createBuildStepFromFunctionCall(globalCtx, {
            id: 'prepare_ios_credentials',
            callInputs: {
              targets: '${{ steps.detect_xcode_project.outputs.targets }}',
              distribution: job.distribution,
              enterprise_provisioning: job.enterpriseProvisioning,
            },
          }),
        ]),
    ...(job.autoIncrement
      ? [
          createIncrementRemoteBuildNumberBuildFunction(ctx).createBuildStepFromFunctionCall(
            globalCtx,
            {
              id: 'increment_remote_build_number',
              callInputs: {
                application_identifier:
                  '${{ steps.detect_xcode_project.outputs.application_identifier }}',
                current_build_number: '${{ steps.detect_xcode_project.outputs.build_number }}',
                app_version: '${{ steps.detect_xcode_project.outputs.app_version }}',
              },
            }
          ),
          createSetXcodeBuildNumberBuildFunction().createBuildStepFromFunctionCall(globalCtx, {
            callInputs: {
              xcodeproj_path: '${{ steps.detect_xcode_project.outputs.xcodeproj_path }}',
              build_configuration: '${{ steps.detect_xcode_project.outputs.build_configuration }}',
              targets: '${{ steps.detect_xcode_project.outputs.targets }}',
              editable_info_plist_paths:
                '${{ steps.detect_xcode_project.outputs.editable_info_plist_paths }}',
              build_number: '${{ steps.increment_remote_build_number.outputs.build_number }}',
            },
          }),
        ]
      : []),
    ...(job.simulator
      ? []
      : [
          createConfigureXcodeSigningBuildFunction().createBuildStepFromFunctionCall(globalCtx, {
            id: 'configure_xcode_signing',
            callInputs: {
              xcodeproj_path: '${{ steps.detect_xcode_project.outputs.xcodeproj_path }}',
              build_configuration: '${{ steps.detect_xcode_project.outputs.build_configuration }}',
              sdk: '${{ steps.detect_xcode_project.outputs.sdk }}',
              targets: '${{ steps.detect_xcode_project.outputs.targets }}',
              installed_credentials:
                '${{ steps.prepare_ios_credentials.outputs.installed_credentials }}',
            },
          }),
        ]),
    createBuildXcodeProjectBuildFunction().createBuildStepFromFunctionCall(globalCtx, {
      id: 'build_xcode_project',
      workingDirectory: job.projectDirectory,
      callInputs: {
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
    }),
    createVerifyIosAppBuildFunction().createBuildStepFromFunctionCall(globalCtx, {
      id: 'verify_ios_app',
      callInputs: {
        archive_path: '${{ steps.build_xcode_project.outputs.archive_path }}',
        expected_sdk: '${{ steps.detect_xcode_project.outputs.sdk }}',
        expected_identifier: job.appIdentifier,
        expected_build_number: job.autoIncrement
          ? '${{ steps.increment_remote_build_number.outputs.build_number }}'
          : undefined,
      },
    }),
    createUpdateRemoteBuildMetadataBuildFunction(ctx).createBuildStepFromFunctionCall(globalCtx, {
      callInputs: {
        app_name: '${{ steps.verify_ios_app.outputs.app_name }}',
        application_identifier: '${{ steps.verify_ios_app.outputs.application_identifier }}',
        app_version: '${{ steps.verify_ios_app.outputs.app_version }}',
        build_number: '${{ steps.verify_ios_app.outputs.build_number }}',
      },
    }),
    createUploadArtifactBuildFunction(ctx).createBuildStepFromFunctionCall(globalCtx, {
      callInputs: {
        type: 'application-archive',
        path: '${{ steps.build_xcode_project.outputs.archive_path }}',
      },
    }),
  ];
}
