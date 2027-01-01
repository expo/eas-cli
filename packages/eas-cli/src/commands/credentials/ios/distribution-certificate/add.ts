import { Flags } from '@oclif/core';
import fs from 'fs-extra';

import EasCommand from '../../../../commandUtils/EasCommand';
import { EasCommandError } from '../../../../commandUtils/errors';
import {
  EasBuildProfileFlag,
  EasIosTargetForSetFlag,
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
import { CreateDistributionCertificate } from '../../../../credentials/ios/actions/CreateDistributionCertificate';
import { DistributionCertificate } from '../../../../credentials/ios/appstore/Credentials.types';
import { buildDistributionCertificateJson } from '../../../../credentials/ios/utils/formatCredentials';
import { findP12CertSerialNumber } from '../../../../credentials/ios/utils/p12Certificate';
import { SelectIosDistributionTypeGraphqlFromBuildProfile } from '../../../../credentials/manager/SelectIosDistributionTypeGraphqlFromBuildProfile';
import Log from '../../../../log';
import { enableJsonOutput, printJsonOnlyOutput } from '../../../../utils/json';

export default class CredentialsIosDistributionCertificateAdd extends EasCommand {
  static override description =
    'add a distribution certificate to the account of the project, from a file or a new one\n\n' +
    'A new certificate and --set need a login to Apple. In non-interactive mode, the command logs in with the App Store Connect API key from the EXPO_ASC_API_KEY_PATH, EXPO_ASC_KEY_ID, EXPO_ASC_ISSUER_ID and EXPO_APPLE_TEAM_ID environment variables.';

  static override flags = {
    'p12-path': Flags.string({
      description: 'Path of the .p12 file. Without it, EAS CLI creates a certificate on Apple.',
      helpValue: 'PATH',
      dependsOn: ['apple-team-id'],
    }),
    'p12-password': Flags.string({
      description:
        'Password of the .p12 file. Set the environment variable instead of the flag, because the shell history keeps the value of a flag.',
      env: 'EXPO_APPLE_P12_PASSWORD',
    }),
    'apple-team-id': Flags.string({
      description: 'ID of the Apple team that owns the certificate in the .p12 file',
      dependsOn: ['p12-path'],
    }),
    set: Flags.boolean({
      description:
        'Also set it as the distribution certificate of the target, and create a provisioning profile for it',
    }),
    ...EasBuildProfileFlag,
    ...EasIosTargetForSetFlag,
    ...EasNonInteractiveAndJsonFlags,
  };

  static override contextDefinition = {
    ...this.ContextOptions.LoggedIn,
    ...this.ContextOptions.DynamicProjectConfig,
    ...this.ContextOptions.Analytics,
    ...this.ContextOptions.Vcs,
  };

  async runAsync(): Promise<void> {
    const { flags } = await this.parse(CredentialsIosDistributionCertificateAdd);
    const { 'p12-path': p12Path, 'p12-password': p12Password, 'apple-team-id': teamId } = flags;
    const { json, nonInteractive } = resolveNonInteractiveAndJsonFlags(flags);
    if (json) {
      enableJsonOutput();
    }
    const existingDistCert =
      p12Path !== undefined && teamId !== undefined
        ? await readDistributionCertificateAsync(p12Path, p12Password, teamId)
        : null;

    const commandContext = await this.getContextAsync(CredentialsIosDistributionCertificateAdd, {
      nonInteractive,
      withServerSideEnvironment: null,
    });
    const { ctx, app, buildProfile, targets } = await createIosAppContextAsync(commandContext, {
      profileNameFromFlag: flags.profile,
      nonInteractive,
    });
    // All checks of --set and the login come first, so that their errors come before the upload
    const target = flags.set
      ? await selectTargetAsync(targets, { targetNameFromFlag: flags.target, nonInteractive })
      : null;
    const assignAction =
      target &&
      new AssignDistributionCertificate(
        await getAppLookupParamsFromContextAsync(ctx, target),
        target,
        await new SelectIosDistributionTypeGraphqlFromBuildProfile(buildProfile).runAsync(ctx)
      );
    if (target || !existingDistCert) {
      await authenticateAppStoreAsync(ctx, buildProfile);
    }
    if (target) {
      assertAppleTeamOfLogin(ctx, existingDistCert?.teamId);
    }

    const createAction = new CreateDistributionCertificate(app.account);
    const distCert = existingDistCert
      ? await createAction.runWithDistributionCertificateAsync(ctx, existingDistCert)
      : await createAction.runAsync(ctx);
    Log.succeed(
      `Added the distribution certificate ${distCert.serialNumber} to the account ${app.account.name}`
    );
    await assignAction?.runAsync(ctx, distCert);

    if (json) {
      printJsonOnlyOutput(buildDistributionCertificateJson(distCert), { preserveNulls: true });
    } else if (target) {
      Log.succeed(
        `${target.targetName} (${target.bundleIdentifier}) now uses the distribution certificate ${distCert.serialNumber}`
      );
    }
  }
}

async function readDistributionCertificateAsync(
  p12Path: string,
  certPassword: string | undefined,
  teamId: string
): Promise<DistributionCertificate> {
  if (teamId === '') {
    throw new EasCommandError('--apple-team-id cannot be empty.');
  }
  if (!certPassword) {
    throw new EasCommandError(
      'The password of the .p12 file is required, and it cannot be empty. Set the environment variable EXPO_APPLE_P12_PASSWORD.'
    );
  }
  const certP12 = await fs.readFile(p12Path, 'base64');
  const distCertSerialNumber = findP12CertSerialNumber(certP12, certPassword);
  return { certP12, certPassword, distCertSerialNumber, teamId };
}
