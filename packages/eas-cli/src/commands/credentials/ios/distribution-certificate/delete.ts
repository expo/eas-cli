import { Args, Flags } from '@oclif/core';

import EasCommand from '../../../../commandUtils/EasCommand';
import { EasCommandError } from '../../../../commandUtils/errors';
import {
  EasBuildProfileFlag,
  EasNonInteractiveAndJsonFlags,
  resolveNonInteractiveAndJsonFlags,
} from '../../../../commandUtils/flags';
import {
  authenticateAppStoreAsync,
  createIosAppContextAsync,
} from '../../../../credentials/createContext';
import { getDistributionCertificatesBySerialNumberAsync } from '../../../../credentials/ios/actions/DistributionCertificateUtils';
import { RemoveDistributionCertificate } from '../../../../credentials/ios/actions/RemoveDistributionCertificate';
import { buildDistributionCertificateJson } from '../../../../credentials/ios/utils/formatCredentials';
import Log from '../../../../log';
import { enableJsonOutput, printJsonOnlyOutput } from '../../../../utils/json';

export default class CredentialsIosDistributionCertificateDelete extends EasCommand {
  static override description =
    'delete a distribution certificate of the account and its provisioning profiles from EAS\n\n' +
    'Other apps can use the same certificate. The command also deletes their provisioning profiles for it.';

  static override args = {
    'serial-number': Args.string({
      description: 'Serial number of the certificate',
      required: true,
    }),
  };

  static override flags = {
    revoke: Flags.boolean({
      description:
        'Also revoke the certificate on the Apple Developer Portal. In non-interactive mode, this needs an App Store Connect API key in the EXPO_ASC_API_KEY_PATH, EXPO_ASC_KEY_ID, EXPO_ASC_ISSUER_ID and EXPO_APPLE_TEAM_ID environment variables.',
    }),
    ...EasBuildProfileFlag,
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
    } = await this.parse(CredentialsIosDistributionCertificateDelete);
    const { json, nonInteractive } = resolveNonInteractiveAndJsonFlags(flags);
    if (json) {
      enableJsonOutput();
    }

    const commandContext = await this.getContextAsync(CredentialsIosDistributionCertificateDelete, {
      nonInteractive,
      withServerSideEnvironment: null,
    });
    const { ctx, app, buildProfile } = await createIosAppContextAsync(commandContext, {
      profileNameFromFlag: flags.profile,
      nonInteractive,
    });
    const distCerts = await getDistributionCertificatesBySerialNumberAsync(
      ctx,
      app.account,
      serialNumber
    );
    if (flags.revoke) {
      await authenticateAppStoreAsync(ctx, buildProfile);
    }
    const isRemoved = await new RemoveDistributionCertificate(app.account, distCerts, {
      revoke: flags.revoke,
      confirmIfUnused: true,
    }).runAsync(ctx);
    if (!isRemoved) {
      throw new EasCommandError(
        `Canceled deletion of the distribution certificate ${serialNumber}.`
      );
    }

    if (json) {
      printJsonOnlyOutput(
        { deletedDistributionCertificates: distCerts.map(buildDistributionCertificateJson) },
        { preserveNulls: true }
      );
    } else {
      Log.succeed(`Deleted the distribution certificate ${serialNumber}`);
    }
  }
}
