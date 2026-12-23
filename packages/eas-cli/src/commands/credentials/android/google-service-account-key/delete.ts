import { Args } from '@oclif/core';

import EasCommand from '../../../../commandUtils/EasCommand';
import { EasCommandError } from '../../../../commandUtils/errors';
import {
  EasBuildProfileFlag,
  EasNonInteractiveAndJsonFlags,
  resolveNonInteractiveAndJsonFlags,
} from '../../../../commandUtils/flags';
import { RemoveGoogleServiceAccountKey } from '../../../../credentials/android/actions/RemoveGoogleServiceAccountKey';
import { getGoogleServiceAccountKeysByPrivateKeyIdAsync } from '../../../../credentials/android/actions/UseExistingGoogleServiceAccountKey';
import { buildGoogleServiceAccountKeyJson } from '../../../../credentials/android/utils/formatCredentials';
import { createAndroidAppContextAsync } from '../../../../credentials/createContext';
import Log from '../../../../log';
import { enableJsonOutput, printJsonOnlyOutput } from '../../../../utils/json';

export default class CredentialsAndroidGoogleServiceAccountKeyDelete extends EasCommand {
  static override description =
    'delete a Google Service Account Key from the account of the project\n\n' +
    'Other projects of the account can also use this key.';

  static override args = {
    'private-key-id': Args.string({
      description: 'The "private_key_id" of the key',
      required: true,
    }),
  };

  static override flags = {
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
      args: { 'private-key-id': privateKeyId },
      flags,
    } = await this.parse(CredentialsAndroidGoogleServiceAccountKeyDelete);
    const { json, nonInteractive } = resolveNonInteractiveAndJsonFlags(flags);
    if (json) {
      enableJsonOutput();
    }

    const commandContext = await this.getContextAsync(
      CredentialsAndroidGoogleServiceAccountKeyDelete,
      { nonInteractive, withServerSideEnvironment: null }
    );
    const { ctx, app } = await createAndroidAppContextAsync(commandContext, {
      profileNameFromFlag: flags.profile,
      nonInteractive,
    });

    const keys = await getGoogleServiceAccountKeysByPrivateKeyIdAsync(
      ctx,
      app.account,
      privateKeyId
    );
    const isRemoved = await new RemoveGoogleServiceAccountKey(keys).runAsync(ctx);
    if (!isRemoved) {
      throw new EasCommandError(
        `Canceled deletion of the Google Service Account Key "${privateKeyId}".`
      );
    }

    if (json) {
      printJsonOnlyOutput(
        { deletedGoogleServiceAccountKeys: keys.map(buildGoogleServiceAccountKeyJson) },
        { preserveNulls: true }
      );
    } else {
      Log.succeed(`Deleted the Google Service Account Key "${privateKeyId}"`);
    }
  }
}
