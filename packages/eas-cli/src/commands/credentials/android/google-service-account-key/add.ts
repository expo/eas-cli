import { Flags } from '@oclif/core';

import EasCommand from '../../../../commandUtils/EasCommand';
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
import { CreateGoogleServiceAccountKey } from '../../../../credentials/android/actions/CreateGoogleServiceAccountKey';
import { buildGoogleServiceAccountKeyJson } from '../../../../credentials/android/utils/formatCredentials';
import { createAndroidAppContextAsync } from '../../../../credentials/createContext';
import Log from '../../../../log';
import { enableJsonOutput, printJsonOnlyOutput } from '../../../../utils/json';

export default class CredentialsAndroidGoogleServiceAccountKeyAdd extends EasCommand {
  static override description = 'upload a Google Service Account Key to the account of the project';

  static override flags = {
    'json-key-path': Flags.string({
      description: 'Path to the JSON file of the key',
      required: true,
    }),
    set: Flags.boolean({
      description: 'Also set the key for the app. Requires --purpose.',
      dependsOn: ['purpose'],
    }),
    purpose: Flags.option({
      description:
        'What the app uses the key for: submissions to Google Play, or push notifications with FCM V1.',
      options: ['submissions', 'fcm-v1'] as const,
      dependsOn: ['set'],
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
    const { flags } = await this.parse(CredentialsAndroidGoogleServiceAccountKeyAdd);
    const { json, nonInteractive } = resolveNonInteractiveAndJsonFlags(flags);
    if (json) {
      enableJsonOutput();
    }

    const commandContext = await this.getContextAsync(
      CredentialsAndroidGoogleServiceAccountKeyAdd,
      { nonInteractive, withServerSideEnvironment: null }
    );
    const { ctx, app } = await createAndroidAppContextAsync(commandContext, {
      profileNameFromFlag: flags.profile,
      nonInteractive,
    });

    const key = await new CreateGoogleServiceAccountKey(app.account).runWithPathAsync(
      ctx,
      flags['json-key-path']
    );
    // Before the assignment, so that you also see the ID if the assignment fails
    Log.log(`Private key ID: ${key.privateKeyIdentifier}`);
    if (flags.set) {
      // Classic credentials can be copied only while the app has no credentials on EAS
      if (await canCopyLegacyCredentialsAsync(ctx, app)) {
        await promptUserAndCopyLegacyCredentialsAsync(ctx, app);
      }
      const AssignKey =
        flags.purpose === 'submissions'
          ? AssignGoogleServiceAccountKeyForSubmissions
          : AssignGoogleServiceAccountKeyForFcmV1;
      await new AssignKey(app).runAsync(ctx, key);
    }

    if (json) {
      printJsonOnlyOutput(buildGoogleServiceAccountKeyJson(key), { preserveNulls: true });
    }
  }
}
