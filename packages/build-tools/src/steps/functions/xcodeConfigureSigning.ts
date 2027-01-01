import { BuildJob, Ios, UserError, Workflow } from '@expo/eas-build-job';
import plist from '@expo/plist';
import { BuildFunction, BuildStepOutput } from '@expo/steps';
import { isEmpty, pick } from 'lodash';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import nullthrows from 'nullthrows';

import { installIosCredentialsAsync } from './prepareIosCredentials';
import { ExportOptions, resolveExportOptionsAsync } from './xcode/buildXcodeProject';
import { configureXcodeSigningAsync } from './xcode/configureXcodeSigning';
import { detectXcodeProjectAsync } from './xcode/detectXcodeProject';
import { CustomBuildContext } from '../../customBuildContext';
import { getSharedStepResults } from '../utils/appBuild/results';
import {
  XCODE_SETTING_INPUT_IDS,
  createOptionalInputProviders,
  requireIosJob,
  resolveXcodeSettings,
} from '../utils/appBuild/settings';
import { resolveStoredIosBuildCredentialsAsync } from '../utils/ios/credentials/storedCredentials';
import { XcodeTargetWithBundleIdentifier } from '../utils/ios/xcodeProject/pbxproj';

const STEP_ID = 'eas/xcode_configure_signing';

export function createXcodeConfigureSigningBuildFunction(
  ctx: CustomBuildContext<BuildJob>
): BuildFunction {
  return new BuildFunction({
    namespace: 'eas',
    id: 'xcode_configure_signing',
    name: 'Configure Xcode signing',
    __metricsId: STEP_ID,
    rejectsUnknownInputs: true,
    inputProviders: createOptionalInputProviders(XCODE_SETTING_INPUT_IDS),
    outputProviders: [
      BuildStepOutput.createProvider({ id: 'export_options_plist_path', required: false }),
    ],
    fn: async (stepsCtx, { inputs, outputs, env }) => {
      const { global, logger } = stepsCtx;
      const job = requireIosJob(stepsCtx, STEP_ID);
      if (job.simulator) {
        logger.info('This job builds an app for the simulator, so there is nothing to sign.');
        return;
      }
      const credentialsOfJob = job.secrets?.buildCredentials ?? {};
      if (!job.builder && isEmpty(credentialsOfJob)) {
        logger.info(
          'This job has no signing credentials ("withoutCredentials": true in the build profile), so this step signs nothing. To sign the app, remove "withoutCredentials" from the build profile.'
        );
        return;
      }

      const { xcodeprojPath, buildConfiguration, sdk, targets } = await detectXcodeProjectAsync(
        resolveXcodeSettings(stepsCtx, job, inputs),
        { env, logger }
      );
      const installedCredentials = await installIosCredentialsAsync(
        job.builder
          ? await resolveStoredIosBuildCredentialsAsync(ctx.graphqlClient, {
              appId: job.appId,
              targets,
              distribution: nullthrows(
                job.distribution,
                'The job signs the app, but it has no "distribution".'
              ),
              enterpriseProvisioning: job.enterpriseProvisioning,
            })
          : selectCredentialsOfTargets(credentialsOfJob, targets, { workflow: job.type }),
        { targets, logger }
      );
      const { entitlementsPath } = await configureXcodeSigningAsync({
        xcodeprojPath,
        buildConfiguration,
        sdk,
        targets,
        installedCredentials,
        env,
        logger,
      });

      const [applicationTarget] = targets;
      const exportOptions = await resolveExportOptionsAsync({
        installedCredentials,
        applicationTargetName: applicationTarget.name,
        entitlementsPath,
        logger,
      });
      getSharedStepResults(global).xcodeSignings.push({
        xcodeprojPath,
        buildConfiguration,
        targets,
        exportOptions,
      });
      outputs.export_options_plist_path.set(
        await writeExportOptionsPlistForUserCommandAsync(exportOptions, {
          teamId: installedCredentials.profileByTargetName[applicationTarget.name].teamId,
        })
      );
    },
  });
}

function selectCredentialsOfTargets(
  buildCredentials: Ios.BuildCredentials,
  targets: XcodeTargetWithBundleIdentifier[],
  { workflow }: { workflow: Workflow }
): Ios.BuildCredentials {
  const targetWithoutCredentials = targets.find(({ name }) => !buildCredentials[name]);
  if (targetWithoutCredentials) {
    const { name, bundleIdentifier } = targetWithoutCredentials;
    throw new UserError(
      'IOS_TARGET_WITHOUT_CREDENTIALS',
      [
        `The credentials of this build have no entry for the target "${name}" ("${bundleIdentifier}").`,
        `They have entries for these targets: ${Object.keys(buildCredentials).join(', ')}.`,
        workflow === Workflow.MANAGED
          ? 'EAS CLI reads the extensions of the app from the app config. Add this target to "extra.eas.build.experimental.ios.appExtensions" in the app config.'
          : 'EAS CLI collects credentials for the application target of the scheme in the build profile, and for its target dependencies. Set "scheme" in eas.json to the scheme that this step uses, or add this target to "Target Dependencies" of the application target in Xcode.',
        'Then start a new build.',
      ].join(' ')
    );
  }
  return pick(
    buildCredentials,
    targets.map(({ name }) => name)
  );
}

async function writeExportOptionsPlistForUserCommandAsync(
  {
    distributionType,
    provisioningProfileUuidByBundleIdentifier,
    iCloudContainerEnvironment,
  }: ExportOptions,
  { teamId }: { teamId: string }
): Promise<string> {
  const plistPath = path.join(
    await fs.promises.mkdtemp(path.join(os.tmpdir(), 'xcode-export-options-')),
    'ExportOptions.plist'
  );
  await fs.promises.writeFile(
    plistPath,
    plist.build({
      method: distributionType,
      signingStyle: 'manual',
      teamID: teamId,
      provisioningProfiles: provisioningProfileUuidByBundleIdentifier,
      ...(iCloudContainerEnvironment ? { iCloudContainerEnvironment } : null),
    })
  );
  return plistPath;
}
