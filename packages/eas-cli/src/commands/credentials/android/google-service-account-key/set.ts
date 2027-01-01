import { Args, Flags } from '@oclif/core';

import EasCommand from '../../../../commandUtils/EasCommand';
import { EasCommandError } from '../../../../commandUtils/errors';
import {
  EasBuildProfileFlag,
  EasNonInteractiveAndJsonFlags,
  resolveNonInteractiveAndJsonFlags,
} from '../../../../commandUtils/flags';
import { AssignGoogleServiceAccountKeyForFcmV1 } from '../../../../credentials/android/actions/AssignGoogleServiceAccountKeyForFcmV1';
import { AssignGoogleServiceAccountKeyForSubmissions } from '../../../../credentials/android/actions/AssignGoogleServiceAccountKeyForSubmissions';
import {
  canCopyLegacyCredentialsAsync,
  promptUserAndCopyLegacyCredentialsAsync,
} from '../../../../credentials/android/actions/BuildCredentialsUtils';
import { SetUpGoogleServiceAccountKeyForFcmV1 } from '../../../../credentials/android/actions/SetUpGoogleServiceAccountKeyForFcmV1';
import { SetUpGoogleServiceAccountKeyForSubmissions } from '../../../../credentials/android/actions/SetUpGoogleServiceAccountKeyForSubmissions';
import { getGoogleServiceAccountKeysByPrivateKeyIdAsync } from '../../../../credentials/android/actions/UseExistingGoogleServiceAccountKey';
import { buildGoogleServiceAccountKeyJson } from '../../../../credentials/android/utils/formatCredentials';
import { createAndroidAppContextAsync } from '../../../../credentials/createContext';
import { enableJsonOutput, printJsonOnlyOutput } from '../../../../utils/json';

const actionsByPurpose = {
  submissions: {
    SetUpKey: SetUpGoogleServiceAccountKeyForSubmissions,
    AssignKey: AssignGoogleServiceAccountKeyForSubmissions,
  },
  'fcm-v1': {
    SetUpKey: SetUpGoogleServiceAccountKeyForFcmV1,
    AssignKey: AssignGoogleServiceAccountKeyForFcmV1,
  },
};

export default class CredentialsAndroidGoogleServiceAccountKeySet extends EasCommand {
  static override description = 'set the Google Service Account Key of the app';

  static override args = {
    'private-key-id': Args.string({
      description:
        'The "private_key_id" of a key that is already on EAS. Required in non-interactive mode. Without it, the command asks for a key if the app has none for this purpose.',
    }),
  };

  static override flags = {
    purpose: Flags.option({
      description:
        'What the app uses the key for: submissions to Google Play, or push notifications with FCM V1.',
      options: ['submissions', 'fcm-v1'] as const,
      required: true,
    })(),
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
    } = await this.parse(CredentialsAndroidGoogleServiceAccountKeySet);
    const { json, nonInteractive } = resolveNonInteractiveAndJsonFlags(flags);
    if (json) {
      enableJsonOutput();
    }
    if (nonInteractive && !privateKeyId) {
      throw new EasCommandError(
        'The private key ID argument is required in non-interactive mode. It is the "private_key_id" of the key.'
      );
    }

    const commandContext = await this.getContextAsync(
      CredentialsAndroidGoogleServiceAccountKeySet,
      { nonInteractive, withServerSideEnvironment: null }
    );
    const { ctx, app } = await createAndroidAppContextAsync(commandContext, {
      profileNameFromFlag: flags.profile,
      nonInteractive,
    });
    const key = privateKeyId
      ? (await getGoogleServiceAccountKeysByPrivateKeyIdAsync(ctx, app.account, privateKeyId))[0]
      : null;

    // Classic credentials can be copied only while the app has no credentials on EAS
    if (await canCopyLegacyCredentialsAsync(ctx, app)) {
      await promptUserAndCopyLegacyCredentialsAsync(ctx, app);
    }
    const { SetUpKey, AssignKey } = actionsByPurpose[flags.purpose];
    if (!key) {
      await new SetUpKey(app).runAsync(ctx);
      return;
    }
    await new AssignKey(app).runAsync(ctx, key);

    if (json) {
      printJsonOnlyOutput(buildGoogleServiceAccountKeyJson(key), { preserveNulls: true });
    }
  }
}
