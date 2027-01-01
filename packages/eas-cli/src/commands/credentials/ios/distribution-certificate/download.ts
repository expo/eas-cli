import { Args, Flags } from '@oclif/core';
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
  getDistributionCertificateAsync,
  selectTargetAsync,
} from '../../../../credentials/ios/actions/BuildCredentialsUtils';
import { getDistributionCertificatesBySerialNumberAsync } from '../../../../credentials/ios/actions/DistributionCertificateUtils';
import { buildDistributionCertificateJson } from '../../../../credentials/ios/utils/formatCredentials';
import { SelectIosDistributionTypeGraphqlFromBuildProfile } from '../../../../credentials/manager/SelectIosDistributionTypeGraphqlFromBuildProfile';
import { AppleDistributionCertificateFragment } from '../../../../graphql/generated';
import Log from '../../../../log';
import { confirmAsync } from '../../../../prompts';
import { saveCredentialsFileAsync } from '../../../../utils/files';
import { enableJsonOutput, printJsonOnlyOutput } from '../../../../utils/json';

export default class CredentialsIosDistributionCertificateDownload extends EasCommand {
  static override description = 'download a distribution certificate as a .p12 file';

  static override args = {
    'serial-number': Args.string({
      description:
        'Serial number of the certificate. Without it, the command downloads the certificate that the target uses.',
    }),
  };

  static override flags = {
    output: Flags.string({
      char: 'o',
      description: 'Path of the new file. Defaults to SERIAL-NUMBER.p12 in the current directory.',
      helpValue: 'PATH',
    }),
    'show-secrets': Flags.boolean({
      description: 'Show the password of the certificate.',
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
    const {
      args: { 'serial-number': serialNumber },
      flags,
    } = await this.parse(CredentialsIosDistributionCertificateDownload);
    const { json, nonInteractive } = resolveNonInteractiveAndJsonFlags(flags);
    if (json) {
      enableJsonOutput();
    }

    const commandContext = await this.getContextAsync(
      CredentialsIosDistributionCertificateDownload,
      { nonInteractive, withServerSideEnvironment: null }
    );
    const iosAppContext = await createIosAppContextAsync(commandContext, {
      profileNameFromFlag: flags.profile,
      nonInteractive,
    });
    const { ctx, app } = iosAppContext;
    const distCert =
      serialNumber !== undefined
        ? (await getDistributionCertificatesBySerialNumberAsync(ctx, app.account, serialNumber))[0]
        : await this.getDistributionCertificateOfTargetAsync(iosAppContext, flags.target);

    const showSecrets =
      flags['show-secrets'] ||
      (!nonInteractive &&
        (await confirmAsync({
          message: 'Do you want to display the password of the distribution certificate?',
        })));
    const outputPath = await saveCredentialsFileAsync(
      flags.output ?? `${distCert.serialNumber}.p12`,
      nullthrows(distCert.certificateP12, 'EAS has no file for this distribution certificate.')
    );

    const { certificatePassword } = distCert;
    if (json) {
      printJsonOnlyOutput(
        {
          outputPath,
          distributionCertificate: buildDistributionCertificateJson(distCert),
          ...(showSecrets && { certificatePassword }),
        },
        { preserveNulls: true }
      );
    } else {
      Log.succeed(`Saved the distribution certificate ${distCert.serialNumber} to ${outputPath}`);
      if (showSecrets) {
        Log.log(`Certificate password: ${certificatePassword}`);
      }
    }
  }

  private async getDistributionCertificateOfTargetAsync(
    { ctx, buildProfile, targets }: Awaited<ReturnType<typeof createIosAppContextAsync>>,
    targetNameFromFlag: string | undefined
  ): Promise<AppleDistributionCertificateFragment> {
    const target = await selectTargetAsync(targets, {
      targetNameFromFlag,
      nonInteractive: ctx.nonInteractive,
    });
    const app = await getAppLookupParamsFromContextAsync(ctx, target);
    const distributionType = await new SelectIosDistributionTypeGraphqlFromBuildProfile(
      buildProfile
    ).runAsync(ctx);
    const distCert = await getDistributionCertificateAsync(ctx, app, distributionType);
    if (!distCert) {
      throw new EasCommandError(
        `No distribution certificate is associated with the ${distributionType} configuration of ${app.bundleIdentifier}.`
      );
    }
    return distCert;
  }
}
