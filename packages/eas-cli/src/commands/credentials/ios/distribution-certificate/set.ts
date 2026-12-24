import { Args } from '@oclif/core';

import EasCommand from '../../../../commandUtils/EasCommand';
import { EasCommandError } from '../../../../commandUtils/errors';
import {
  EasBuildProfileFlag,
  EasIosTargetFlag,
  EasNonInteractiveAndJsonFlags,
  resolveNonInteractiveAndJsonFlags,
} from '../../../../commandUtils/flags';
import {
  authenticateAppStoreAsync,
  createIosAppContextAsync,
} from '../../../../credentials/createContext';
import { assertAppleTeamOfLogin } from '../../../../credentials/ios/actions/AppleTeamUtils';
import { AssignDistributionCertificate } from '../../../../credentials/ios/actions/AssignDistributionCertificate';
import {
  getAppLookupParamsFromContextAsync,
  selectTargetAsync,
} from '../../../../credentials/ios/actions/BuildCredentialsUtils';
import {
  getDistributionCertificatesBySerialNumberAsync,
  selectValidDistributionCertificateAsync,
} from '../../../../credentials/ios/actions/DistributionCertificateUtils';
import { buildIosBuildCredentialsJson } from '../../../../credentials/ios/utils/formatCredentials';
import { SelectIosDistributionTypeGraphqlFromBuildProfile } from '../../../../credentials/manager/SelectIosDistributionTypeGraphqlFromBuildProfile';
import Log from '../../../../log';
import { enableJsonOutput, printJsonOnlyOutput } from '../../../../utils/json';

export default class CredentialsIosDistributionCertificateSet extends EasCommand {
  static override description =
    'set the distribution certificate of an iOS target and create a provisioning profile for it\n\n' +
    'In non-interactive mode, the command logs in to Apple with the App Store Connect API key from the EXPO_ASC_API_KEY_PATH, EXPO_ASC_KEY_ID, EXPO_ASC_ISSUER_ID and EXPO_APPLE_TEAM_ID environment variables.';

  static override args = {
    'serial-number': Args.string({
      description: 'Serial number of the certificate. Required in non-interactive mode.',
    }),
  };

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
    const {
      args: { 'serial-number': serialNumber },
      flags,
    } = await this.parse(CredentialsIosDistributionCertificateSet);
    const { json, nonInteractive } = resolveNonInteractiveAndJsonFlags(flags);
    if (json) {
      enableJsonOutput();
    }
    if (serialNumber === undefined && nonInteractive) {
      throw new EasCommandError(
        'The SERIAL-NUMBER argument is required in non-interactive mode. It selects the distribution certificate.'
      );
    }

    const commandContext = await this.getContextAsync(CredentialsIosDistributionCertificateSet, {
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
    await authenticateAppStoreAsync(ctx, buildProfile);
    const distCert =
      serialNumber !== undefined
        ? (await getDistributionCertificatesBySerialNumberAsync(ctx, app.account, serialNumber))[0]
        : await selectValidDistributionCertificateAsync(ctx, app);
    if (!distCert) {
      throw new EasCommandError('No distribution certificate was selected.');
    }
    assertAppleTeamOfLogin(ctx, distCert.appleTeam?.appleTeamIdentifier);
    const buildCredentials = await new AssignDistributionCertificate(
      app,
      target,
      distributionType
    ).runAsync(ctx, distCert);

    if (json) {
      printJsonOnlyOutput(buildIosBuildCredentialsJson(buildCredentials), { preserveNulls: true });
    } else {
      Log.succeed(
        `${target.targetName} (${target.bundleIdentifier}) now uses the distribution certificate ${distCert.serialNumber}`
      );
    }
  }
}
