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
import { getPushKeysByKeyIdAsync } from '../../../../credentials/ios/actions/PushKeyUtils';
import { RemovePushKey } from '../../../../credentials/ios/actions/RemovePushKey';
import { buildPushKeyJson } from '../../../../credentials/ios/utils/formatCredentials';
import Log from '../../../../log';
import { enableJsonOutput, printJsonOnlyOutput } from '../../../../utils/json';

export default class CredentialsIosPushKeyDelete extends EasCommand {
  static override description =
    'delete a push key from the account of the project\n\n' +
    'Other projects of the account can also use this push key.';

  static override args = {
    'key-id': Args.string({
      description: 'ID of a push key on EAS',
      required: true,
    }),
  };

  static override flags = {
    revoke: Flags.boolean({
      description:
        'Also revoke the push key on Apple. This needs a login with an Apple ID, so it is not possible in non-interactive mode.',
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
    } = await this.parse(CredentialsIosPushKeyDelete);
    const { json, nonInteractive } = resolveNonInteractiveAndJsonFlags(flags);
    if (json) {
      enableJsonOutput();
    }
    if (nonInteractive && flags.revoke) {
      throw new EasCommandError(
        '--revoke needs a login with an Apple ID, which is not possible in non-interactive mode. Leave out --revoke, and revoke the push key on the Apple Developer Portal.'
      );
    }

    const commandContext = await this.getContextAsync(CredentialsIosPushKeyDelete, {
      nonInteractive,
      withServerSideEnvironment: null,
    });
    const { ctx } = await createCredentialsContextAsync(commandContext, Platform.IOS, {
      profileNameFromFlag: flags.profile,
      nonInteractive,
    });
    const { account } = await getAppFromContextAsync(ctx);

    const pushKeys = await getPushKeysByKeyIdAsync(ctx, account, keyId);
    const isRemoved = await new RemovePushKey(pushKeys).runAsync(ctx, {
      revoke: flags.revoke,
      confirmIfUnused: true,
    });
    if (!isRemoved) {
      throw new EasCommandError(`Canceled deletion of the push key "${keyId}".`);
    }

    if (json) {
      printJsonOnlyOutput(
        { deletedPushKeys: pushKeys.map(buildPushKeyJson) },
        { preserveNulls: true }
      );
    } else {
      Log.succeed(`Deleted the push key "${keyId}" from the account ${account.name}`);
    }
  }
}
