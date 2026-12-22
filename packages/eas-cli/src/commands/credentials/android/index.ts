import { Platform } from '@expo/eas-build-job';

import {
  CredentialsBuildProfileFlag,
  EasNonInteractiveAndJsonFlags,
  resolveNonInteractiveAndJsonFlags,
} from '../../../commandUtils/flags';
import CredentialsCommand from '../../../credentials/CredentialsCommand';
import { displayAndroidAppCredentials } from '../../../credentials/android/utils/printCredentials';
import { serializeAndroidAppCredentials } from '../../../credentials/android/utils/serializeCredentials';
import { printJsonOnlyOutput } from '../../../utils/json';

export default class CredentialsAndroid extends CredentialsCommand {
  static override description = 'manage Android credentials, or show them in non-interactive mode';

  static override examples = [
    '$ eas credentials:android \t # Open the menu to manage Android credentials',
    '$ eas credentials:android --non-interactive \t # Show the Android credentials of the project',
    '$ eas credentials:android --json --profile production \t # Print the Android credentials as JSON',
  ];

  static override flags = {
    ...CredentialsBuildProfileFlag,
    ...EasNonInteractiveAndJsonFlags,
  };

  async runAsync(): Promise<void> {
    const { flags } = await this.parse(CredentialsAndroid);
    if (!resolveNonInteractiveAndJsonFlags(flags).nonInteractive) {
      await this.openMenuAsync(Platform.ANDROID, flags.profile);
      return;
    }

    const { ctx, app, json } = await this.getAndroidAppContextAsync(flags);
    const appCredentials = await ctx.android.getAndroidAppCredentialsWithCommonFieldsAsync(
      ctx.graphqlClient,
      app
    );
    if (json) {
      printJsonOnlyOutput(serializeAndroidAppCredentials(app, appCredentials), {
        preserveNulls: true,
      });
    } else {
      displayAndroidAppCredentials({ appLookupParams: app, appCredentials });
    }
  }
}
