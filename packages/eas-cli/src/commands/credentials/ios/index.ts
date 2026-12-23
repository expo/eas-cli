import { Platform } from '@expo/eas-build-job';

import {
  CredentialsBuildProfileFlag,
  EasNonInteractiveAndJsonFlags,
  resolveNonInteractiveAndJsonFlags,
} from '../../../commandUtils/flags';
import CredentialsCommand from '../../../credentials/CredentialsCommand';
import { getIosCredentialsViewAsync } from '../../../credentials/credentialsView';
import { printJsonOnlyOutput } from '../../../utils/json';

export default class CredentialsIos extends CredentialsCommand {
  static override description = 'manage iOS credentials, or show them in non-interactive mode';

  static override examples = [
    '$ eas credentials:ios \t # Open the menu to manage iOS credentials',
    '$ eas credentials:ios --non-interactive \t # Show the iOS credentials of the project',
    '$ eas credentials:ios --json --profile production \t # Print the iOS credentials as JSON',
  ];

  static override flags = {
    ...CredentialsBuildProfileFlag,
    ...EasNonInteractiveAndJsonFlags,
  };

  async runAsync(): Promise<void> {
    const { flags } = await this.parse(CredentialsIos);
    if (!resolveNonInteractiveAndJsonFlags(flags).nonInteractive) {
      await this.openMenuAsync(Platform.IOS, flags.profile);
      return;
    }

    const { ctx, app, targets, json } = await this.getIosAppContextAsync(flags);
    const view = await getIosCredentialsViewAsync(ctx, app, targets);
    if (json) {
      printJsonOnlyOutput(view.toJson(), { preserveNulls: true });
    } else {
      view.display();
    }
  }
}
