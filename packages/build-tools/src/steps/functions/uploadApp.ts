import {
  Android,
  BuildJob,
  Ios,
  ManagedArtifactType,
  Platform,
  UserError,
} from '@expo/eas-build-job';
import { bunyan } from '@expo/logger';
import { BuildFunction, BuildStepContext, BuildStepEnv } from '@expo/steps';
import { isEqual, uniq, uniqWith } from 'lodash';
import fs from 'node:fs';
import path from 'node:path';

import { describeKeystoreSource, writeKeystoreFileAsync } from './gradle/configureGradleSigning';
import { AppMetadata, updateRemoteBuildMetadataAsync } from './updateRemoteBuildMetadata';
import { verifyAndroidAppAsync } from './verifyAndroidApp';
import { verifyIosAppAsync } from './verifyIosApp';
import { CustomBuildContext } from '../../customBuildContext';
import {
  describeCredentialsSetting,
  findKeystoreOfJobAsync,
} from '../utils/android/credentials/jobKeystore';
import {
  AppPath,
  describeMissingApp,
  findAppFilesAsync,
  resolveAppPathInWorkingDirectory,
  resolveAppPathOfJob,
} from '../utils/appBuild/appPath';
import { listBuildNumbersOfJob } from '../utils/appBuild/buildNumbers';
import { createDifferentResultsError, getSharedStepResults } from '../utils/appBuild/results';
import {
  COMPILE_STEP,
  assertBuildProfileIsRead,
  createOptionalInputProviders,
  locateNativeProject,
  readInput,
} from '../utils/appBuild/settings';

const STEP_ID = 'eas/upload_app';

export function createUploadAppBuildFunction(ctx: CustomBuildContext<BuildJob>): BuildFunction {
  return new BuildFunction({
    namespace: 'eas',
    id: 'upload_app',
    name: 'Upload the app',
    __metricsId: STEP_ID,
    rejectsUnknownInputs: true,
    inputProviders: createOptionalInputProviders(['application_archive_path']),
    fn: async (stepsCtx, { inputs, env }) => {
      const { global, logger } = stepsCtx;
      const { job } = ctx;
      assertBuildProfileIsRead(job, { stepId: STEP_ID });

      const files = await findAppAsync(stepsCtx, job, {
        requestedPaths: (readInput(inputs, 'application_archive_path') ?? '')
          .split('\n')
          .filter(Boolean),
      });
      const metadataOfFiles =
        job.platform === Platform.IOS
          ? [await verifyFilesOfIosJobAsync(stepsCtx, job, files)]
          : await verifyFilesOfAndroidJobAsync(ctx, stepsCtx, { job, files, env });
      for (const [index, file] of files.entries()) {
        warnIfBuildNumberDiffers(stepsCtx, job, {
          fileName: path.basename(file),
          buildNumber: metadataOfFiles[index].appBuildVersion,
        });
      }

      await updateRemoteBuildMetadataAsync(ctx, metadataOfFiles[0], {
        repositoryDirectory: global.projectTargetDirectory,
        logger,
      });
      logger.info(`Uploading the app of this build:\n${files.join('\n')}`);
      await ctx.runtimeApi.uploadArtifact({
        artifact: { type: ManagedArtifactType.APPLICATION_ARCHIVE, paths: files },
        logger,
      });
    },
  });
}

async function findAppAsync(
  stepsCtx: BuildStepContext,
  job: BuildJob,
  { requestedPaths }: { requestedPaths: string[] }
): Promise<string[]> {
  const location = locateNativeProject(stepsCtx, job);
  const findFilesAsync = async (appPath: AppPath): Promise<string[]> => {
    const files = await findAppFilesAsync(appPath, {
      onlyFiles: job.platform === Platform.ANDROID,
    });
    if (files.length === 0) {
      throw new UserError(
        'APP_TO_UPLOAD_NOT_FOUND',
        `${describeMissingApp(appPath, location)} Set ${appPath.settingLabel} to the path of the app, or to a glob pattern that matches it.`
      );
    }
    return files;
  };

  if (requestedPaths.length > 0) {
    const filesByPath = await Promise.all(
      requestedPaths.map(
        async value =>
          await findFilesAsync(
            resolveAppPathInWorkingDirectory(value, '"application_archive_path"', location)
          )
      )
    );
    return uniq(filesByPath.flat());
  }

  const compileStep = COMPILE_STEP[job.platform];
  const compiledFiles = findFilesOfCompileStep(stepsCtx, compileStep);
  if (compiledFiles) {
    return compiledFiles;
  }

  const appPath = resolveAppPathOfJob(job, location);
  if (!appPath) {
    throw new UserError(
      'NO_APP_TO_UPLOAD',
      `There is no app to upload. Run "${compileStep}" before this step, or set "application_archive_path" in "with" to the app that your own command builds.`
    );
  }
  const files = await findFilesAsync(appPath);
  stepsCtx.logger.info(
    `The app of this build is from ${appPath.settingLabel} ("${appPath.value}").`
  );
  return files;
}

function findFilesOfCompileStep(
  { global, logger }: BuildStepContext,
  compileStep: string
): string[] | undefined {
  const [files, ...otherFiles] = uniqWith(
    getSharedStepResults(global).compiledApps.map(app => app.files),
    isEqual
  );
  if (otherFiles.length > 0) {
    throw createDifferentResultsError('Earlier steps built different apps', {
      stepId: STEP_ID,
      inputId: 'application_archive_path',
    });
  }
  const missingFile = files?.find(file => !fs.existsSync(file));
  if (missingFile) {
    throw new UserError(
      'APP_TO_UPLOAD_NOT_FOUND',
      `The app "${missingFile}" of an earlier "${compileStep}" step does not exist anymore. If a later step moved it, set "application_archive_path" in "with" to its new path.`
    );
  }
  if (files) {
    logger.info(`The app of this build is from an earlier "${compileStep}" step.`);
  }
  return files;
}

async function verifyFilesOfIosJobAsync(
  { global, logger }: BuildStepContext,
  { builder, simulator, appIdentifier }: Ios.Job,
  files: string[]
): Promise<AppMetadata> {
  if (files.length > 1) {
    throw new UserError(
      'IOS_SEVERAL_APPS_TO_UPLOAD',
      `EAS found ${files.length} iOS apps: ${files.join(', ')}. An iOS build has one app. Set "application_archive_path" in "with" to one of them.`
    );
  }
  const [file] = files;
  const fileName = path.basename(file);
  if (!simulator && (await fs.promises.stat(file)).isDirectory()) {
    throw new UserError(
      'IOS_APP_NOT_EXPORTED',
      `"${fileName}" is not an ".ipa", and a build for a device needs one. Build the app with "eas/xcode_build", or export your archive with "xcodebuild -exportArchive" and set "application_archive_path" to the ".ipa".`
    );
  }
  if (simulator && !['.app', '.ipa'].includes(path.extname(fileName))) {
    throw new UserError(
      'APP_TO_UPLOAD_NOT_FOUND',
      `"${fileName}" is not an ".app", and a build for a simulator needs one. Set "application_archive_path" to the ".app". In an ".xcarchive", it is in "Products/Applications".`
    );
  }
  const app = await verifyIosAppAsync(file, {
    expectedSdk: getSharedStepResults(global).compiledApps.find(compiledApp =>
      compiledApp.files.includes(file)
    )?.sdk,
    expectedIdentifier: appIdentifier,
    logger,
  });
  if (app.sdk && app.sdk.endsWith('simulator') !== Boolean(simulator)) {
    throw new UserError(
      'IOS_ARTIFACT_PLATFORM_MISMATCH',
      `The app "${fileName}" was built for "${app.sdk}", but this job builds an app for ${simulator ? 'a simulator' : 'a device'}. Check the destination of the command that builds the app, and ${builder ? '"distribution" in "params"' : '"simulator" in the build profile'}.`
    );
  }
  return app;
}

async function verifyFilesOfAndroidJobAsync(
  ctx: CustomBuildContext<BuildJob>,
  { global, logger }: BuildStepContext,
  { job, files, env }: { job: Android.Job; files: string[]; env: BuildStepEnv }
): Promise<AppMetadata[]> {
  const { gradleCertificateSha256 } = getSharedStepResults(global);
  const credentialsSetting = describeCredentialsSetting(job);
  return await verifyAndroidAppAsync({
    artifactPaths: files,
    distribution: job.distribution,
    expectedIdentifier: job.appIdentifier,
    expectedCertificateSha256:
      gradleCertificateSha256 ?? (await readCertificateOfJobAsync(ctx, { job, env, logger })),
    texts: {
      ...credentialsSetting,
      howToSelectApplication:
        'Set "application_archive_path" in "with" to the files of one application.',
      keystore: describeKeystoreSource(ctx).name,
      howToSignWithKeystore: gradleCertificateSha256
        ? '"eas/gradle_configure_signing" ran, but Gradle did not use it for this app. Check that it runs before the step that builds the app, that the Gradle command has no "-g" and uses the same GRADLE_USER_HOME, that no later step changes the app, and that "application_archive_path" is the app of this job.'
        : `Run "eas/gradle_configure_signing" before the step that builds the app. If the project signs the app itself, set ${credentialsSetting.settingWithoutCredentials}.`,
    },
    repositoryDirectory: global.projectTargetDirectory,
    logger,
  });
}

async function readCertificateOfJobAsync(
  ctx: CustomBuildContext<BuildJob>,
  { job, env, logger }: { job: Android.Job; env: BuildStepEnv; logger: bunyan }
): Promise<string | undefined> {
  const keystore = await findKeystoreOfJobAsync(ctx.graphqlClient, job);
  return (
    keystore && (await writeKeystoreFileAsync(ctx, keystore, { env, logger })).certificateSha256
  );
}

function warnIfBuildNumberDiffers(
  { global, logger }: BuildStepContext,
  job: BuildJob,
  { fileName, buildNumber }: { fileName: string; buildNumber?: string }
): void {
  const appliedBuildNumber = getSharedStepResults(global).appliedBuildNumber?.buildNumber;
  const buildNumbersOfJob = listBuildNumbersOfJob(job, global);
  const foundBuildNumber = buildNumber ?? 'no build number';
  if ([appliedBuildNumber, ...buildNumbersOfJob].includes(foundBuildNumber)) {
    return;
  }

  if (appliedBuildNumber !== undefined) {
    const advice =
      job.platform === Platform.IOS
        ? 'Check that "eas/set_build_number" and the step that builds the app have the same project settings, such as "xcode_configuration". A build phase script or a preprocessed Info.plist file can cause this too.'
        : 'This can be correct for an app from another Gradle module, such as a watch app. If this app must have that number, write the project settings that build it, such as "gradle_command", in "with" of "eas/set_build_number", and check that the Gradle command has no "-g" and uses the same GRADLE_USER_HOME. Code in the Gradle build files that sets the version code of a build output, such as "versionCodeOverride", can cause this too.';
    logger.warn(
      `EAS set the build number to ${appliedBuildNumber}, but the app "${fileName}" has ${foundBuildNumber}. ${advice}`
    );
  } else if (buildNumbersOfJob.length === 1) {
    const [buildNumberOfJob] = buildNumbersOfJob;
    logger.warn(
      `The build number of this job is ${buildNumberOfJob}, but the app "${fileName}" has ${foundBuildNumber}. To build with ${buildNumberOfJob}, run "eas/set_build_number" before the step that builds the app, or give the number to your own build command.`
    );
  }
}
