import { Platform } from '@expo/eas-build-job';
import { Args, Flags } from '@oclif/core';

import EasCommand from '../../../../commandUtils/EasCommand';
import { EasCommandError } from '../../../../commandUtils/errors';
import {
  EasBuildProfileFlag,
  EasNonInteractiveAndJsonFlags,
  resolveNonInteractiveAndJsonFlags,
} from '../../../../commandUtils/flags';
import { createCredentialsContextAsync } from '../../../../credentials/createContext';
import { getAppFromContextAsync } from '../../../../credentials/ios/actions/BuildCredentialsUtils';
import { getAscApiKeysByKeyIdAsync } from '../../../../credentials/ios/actions/AscApiKeyUtils';
import { RemoveAscApiKey } from '../../../../credentials/ios/actions/RemoveAscApiKey';
import { buildAscApiKeyJson } from '../../../../credentials/ios/utils/formatCredentials';
import Log from '../../../../log';
import { enableJsonOutput, printJsonOnlyOutput } from '../../../../utils/json';

export default class CredentialsIosAscApiKeyDelete extends EasCommand {
  static override description =
    'delete an App Store Connect API Key from the account of the project\n\n' +
    'Other projects of the account can also use this key.';

  static override args = {
    'key-id': Args.string({
      description: 'ID of an App Store Connect API Key on EAS',
      required: true,
    }),
  };

  static override flags = {
    revoke: Flags.boolean({
      description:
        'Also revoke the key on Apple. This needs a login with an Apple ID, so it is not possible in non-interactive mode.',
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
      args: { 'key-id': keyId },
      flags,
    } = await this.parse(CredentialsIosAscApiKeyDelete);
    const { json, nonInteractive } = resolveNonInteractiveAndJsonFlags(flags);
    if (json) {
      enableJsonOutput();
    }
    if (nonInteractive && flags.revoke) {
      throw new EasCommandError(
        '--revoke needs a login with an Apple ID, which is not possible in non-interactive mode. Leave out --revoke, and revoke the key in App Store Connect.'
      );
    }

    const commandContext = await this.getContextAsync(CredentialsIosAscApiKeyDelete, {
      nonInteractive,
      withServerSideEnvironment: null,
    });
    const { ctx } = await createCredentialsContextAsync(commandContext, Platform.IOS, {
      profileNameFromFlag: flags.profile,
      nonInteractive,
    });
    const { account } = await getAppFromContextAsync(ctx);

    const ascApiKeys = await getAscApiKeysByKeyIdAsync(ctx, account, keyId);
    const isRemoved = await new RemoveAscApiKey(ascApiKeys).runAsync(ctx, { revoke: flags.revoke });
    if (!isRemoved) {
      throw new EasCommandError(`Canceled deletion of the App Store Connect API Key "${keyId}".`);
    }

    if (json) {
      printJsonOnlyOutput(
        { deletedAscApiKeys: ascApiKeys.map(buildAscApiKeyJson) },
        { preserveNulls: true }
      );
    } else {
      Log.succeed(
        `Deleted the App Store Connect API Key "${keyId}" from the account ${account.name}`
      );
    }
  }
}
