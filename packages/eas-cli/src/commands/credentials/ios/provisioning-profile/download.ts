import { Flags } from '@oclif/core';
import nullthrows from 'nullthrows';

import EasCommand from '../../../../commandUtils/EasCommand';
import { EasCommandError } from '../../../../commandUtils/errors';
import {
  EasBuildProfileFlag,
  EasIosTargetFlag,
  EasNonInteractiveAndJsonFlags,
  resolveNonInteractiveAndJsonFlags,
} from '../../../../commandUtils/flags';
import { createIosAppContextAsync } from '../../../../credentials/createContext';
import {
  getAppLookupParamsFromContextAsync,
  getProvisioningProfileAsync,
  selectTargetAsync,
} from '../../../../credentials/ios/actions/BuildCredentialsUtils';
import { buildProvisioningProfileJson } from '../../../../credentials/ios/utils/formatCredentials';
import { SelectIosDistributionTypeGraphqlFromBuildProfile } from '../../../../credentials/manager/SelectIosDistributionTypeGraphqlFromBuildProfile';
import Log from '../../../../log';
import { saveCredentialsFileAsync } from '../../../../utils/files';
import { enableJsonOutput, printJsonOnlyOutput } from '../../../../utils/json';

export default class CredentialsIosProvisioningProfileDownload extends EasCommand {
  static override description =
    'download the provisioning profile that an iOS target uses for the build profile';

  static override flags = {
    output: Flags.string({
      char: 'o',
      description:
        'Path of the new file. Defaults to BUNDLE-IDENTIFIER_DISTRIBUTION-TYPE.mobileprovision in the current directory.',
      helpValue: 'PATH',
    }),
    ...EasBuildProfileFlag,
    ...EasIosTargetFlag,
    ...EasNonInteractiveAndJsonFlags,
  };

  static override contextDefinition = {
    ...this.ContextOptions.LoggedIn,
    ...this.ContextOptions.DynamicProjectConfig,
    ...this.ContextOptions.Analytics,
    ...this.ContextOptions.Vcs,
  };

  async runAsync(): Promise<void> {
    const { flags } = await this.parse(CredentialsIosProvisioningProfileDownload);
    const { json, nonInteractive } = resolveNonInteractiveAndJsonFlags(flags);
    if (json) {
      enableJsonOutput();
    }

    const commandContext = await this.getContextAsync(CredentialsIosProvisioningProfileDownload, {
      nonInteractive,
      withServerSideEnvironment: null,
    });
    const { ctx, buildProfile, targets } = await createIosAppContextAsync(commandContext, {
      profileNameFromFlag: flags.profile,
      nonInteractive,
    });
    const target = await selectTargetAsync(targets, {
      targetNameFromFlag: flags.target,
      nonInteractive,
    });
    const app = await getAppLookupParamsFromContextAsync(ctx, target);
    const distributionType = await new SelectIosDistributionTypeGraphqlFromBuildProfile(
      buildProfile
    ).runAsync(ctx);

    const provisioningProfile = await getProvisioningProfileAsync(ctx, app, distributionType);
    if (!provisioningProfile) {
      throw new EasCommandError(
        `No provisioning profile is associated with the ${distributionType} configuration of ${app.bundleIdentifier}.`
      );
    }
    const outputPath = await saveCredentialsFileAsync(
      flags.output ?? `${app.bundleIdentifier}_${distributionType}.mobileprovision`,
      nullthrows(
        provisioningProfile.provisioningProfile,
        'EAS has no file for this provisioning profile.'
      )
    );

    if (json) {
      printJsonOnlyOutput(
        { outputPath, provisioningProfile: buildProvisioningProfileJson(provisioningProfile) },
        { preserveNulls: true }
      );
    } else {
      Log.succeed(`Saved the provisioning profile of ${app.bundleIdentifier} to ${outputPath}`);
    }
  }
}
