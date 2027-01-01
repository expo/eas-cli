import { UserRole } from '@expo/apple-utils';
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
import { createIosAppContextAsync } from '../../../../credentials/createContext';
import { AppStoreApiKeyPurpose } from '../../../../credentials/ios/actions/AscApiKeyUtils';
import { AssignAscApiKey } from '../../../../credentials/ios/actions/AssignAscApiKey';
import {
  getAppLookupParamsFromContextAsync,
  selectTargetAsync,
} from '../../../../credentials/ios/actions/BuildCredentialsUtils';
import { CreateAscApiKey } from '../../../../credentials/ios/actions/CreateAscApiKey';
import { buildAscApiKeyJson } from '../../../../credentials/ios/utils/formatCredentials';
import Log from '../../../../log';
import { enableJsonOutput, printJsonOnlyOutput } from '../../../../utils/json';

const userRoles = {
  admin: UserRole.ADMIN,
  'app-manager': UserRole.APP_MANAGER,
};

export default class CredentialsIosAscApiKeyAdd extends EasCommand {
  static override description =
    'add an App Store Connect API Key to the account of the project\n\n' +
    'Without --p8-path, the command can create the key on Apple. This needs a login with an Apple ID, so it is not possible in non-interactive mode.';

  static override flags = {
    'p8-path': Flags.string({
      description: 'Path to the .p8 file of an App Store Connect API Key from Apple',
      dependsOn: ['key-id'],
    }),
    'key-id': Flags.string({
      description: 'ID of the key in the .p8 file',
      dependsOn: ['p8-path'],
    }),
    'issuer-id': Flags.string({
      description: 'Issuer ID of the key in the .p8 file. Leave it out only for an individual key.',
      dependsOn: ['p8-path'],
    }),
    role: Flags.option({
      description: 'Role of the key that the command creates on Apple',
      options: ['admin', 'app-manager'] as const,
      exclusive: ['p8-path'],
    })(),
    set: Flags.boolean({
      description: 'Also set it as the key that EAS Submit uses for the app',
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
    const { flags } = await this.parse(CredentialsIosAscApiKeyAdd);
    const { 'p8-path': p8Path, 'key-id': keyId, 'issuer-id': issuerId, role } = flags;
    const { json, nonInteractive } = resolveNonInteractiveAndJsonFlags(flags);
    if (json) {
      enableJsonOutput();
    }
    if (nonInteractive && p8Path === undefined) {
      throw new EasCommandError(
        '--p8-path is required in non-interactive mode, because a new key needs a login with an Apple ID. Create the key in App Store Connect, and use --p8-path, --key-id and --issuer-id.'
      );
    }
    if (keyId === '' || issuerId === '') {
      throw new EasCommandError('--key-id and --issuer-id cannot be empty.');
    }
    const existingAscApiKey =
      p8Path !== undefined && keyId !== undefined
        ? { keyP8: await fs.readFile(p8Path, 'utf8'), keyId, issuerId }
        : null;
    if (existingAscApiKey && !issuerId) {
      Log.warn(
        '--issuer-id is missing, so EAS saves this key as an individual key. Individual keys can be used for submissions, TestFlight setup, and metadata only. A team key needs --issuer-id.'
      );
    }

    const commandContext = await this.getContextAsync(CredentialsIosAscApiKeyAdd, {
      nonInteractive,
      withServerSideEnvironment: null,
    });
    const { ctx, app, targets } = await createIosAppContextAsync(commandContext, {
      profileNameFromFlag: flags.profile,
      nonInteractive,
    });
    // Select the target first, so that a wrong --target fails before the upload
    const target = flags.set
      ? await selectTargetAsync(targets, { targetNameFromFlag: flags.target, nonInteractive })
      : null;

    // With --role, the command creates the key on Apple, which always logs in
    if (!existingAscApiKey && !role) {
      await ctx.bestEffortAppStoreAuthenticateAsync();
    }
    const purpose = AppStoreApiKeyPurpose.SUBMISSION_SERVICE;
    const createAscApiKeyAction = new CreateAscApiKey(app.account);
    const ascApiKey = existingAscApiKey
      ? await createAscApiKeyAction.runWithAscApiKeyAsync(ctx, existingAscApiKey)
      : await createAscApiKeyAction.runAsync(ctx, purpose, { role: role && userRoles[role] });
    Log.succeed(
      `Added the App Store Connect API Key "${ascApiKey.keyIdentifier}" to the account ${app.account.name}`
    );
    if (target) {
      const appLookupParams = await getAppLookupParamsFromContextAsync(ctx, target);
      await new AssignAscApiKey(appLookupParams).runAsync(ctx, ascApiKey, purpose);
    }

    if (json) {
      printJsonOnlyOutput(buildAscApiKeyJson(ascApiKey), { preserveNulls: true });
    }
  }
}
