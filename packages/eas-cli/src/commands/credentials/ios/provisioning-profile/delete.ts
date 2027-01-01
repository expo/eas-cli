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
import { RemoveProvisioningProfiles } from '../../../../credentials/ios/actions/RemoveProvisioningProfile';
import { buildProvisioningProfileJson } from '../../../../credentials/ios/utils/formatCredentials';
import { SelectIosDistributionTypeGraphqlFromBuildProfile } from '../../../../credentials/manager/SelectIosDistributionTypeGraphqlFromBuildProfile';
import { confirmAsync } from '../../../../prompts';
import { enableJsonOutput, printJsonOnlyOutput } from '../../../../utils/json';

export default class CredentialsIosProvisioningProfileDelete extends EasCommand {
  static override description =
    'delete the provisioning profile that an iOS target uses for the build profile from EAS';

  static override flags = {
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
    const { flags } = await this.parse(CredentialsIosProvisioningProfileDelete);
    const { json, nonInteractive } = resolveNonInteractiveAndJsonFlags(flags);
    if (json) {
      enableJsonOutput();
    }

    const commandContext = await this.getContextAsync(CredentialsIosProvisioningProfileDelete, {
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

    const configuration = `the ${distributionType} configuration of ${app.bundleIdentifier}`;
    const provisioningProfile = await getProvisioningProfileAsync(ctx, app, distributionType);
    if (!provisioningProfile) {
      throw new EasCommandError(`No provisioning profile is associated with ${configuration}.`);
    }
    if (
      !nonInteractive &&
      !(await confirmAsync({
        message: `Delete the provisioning profile associated with ${configuration}?`,
      }))
    ) {
      throw new EasCommandError('Canceled deletion of the provisioning profile.');
    }
    await new RemoveProvisioningProfiles([app], [provisioningProfile]).runAsync(ctx);

    if (json) {
      printJsonOnlyOutput(
        { deletedProvisioningProfiles: [buildProvisioningProfileJson(provisioningProfile)] },
        { preserveNulls: true }
      );
    }
  }
}
