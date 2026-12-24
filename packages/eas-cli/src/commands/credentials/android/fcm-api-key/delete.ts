import EasCommand from '../../../../commandUtils/EasCommand';
import { EasCommandError } from '../../../../commandUtils/errors';
import {
  EasBuildProfileFlag,
  EasNonInteractiveAndJsonFlags,
  resolveNonInteractiveAndJsonFlags,
} from '../../../../commandUtils/flags';
import { RemoveFcm } from '../../../../credentials/android/actions/RemoveFcm';
import { buildFcmApiKeyJson } from '../../../../credentials/android/utils/formatCredentials';
import { createAndroidAppContextAsync } from '../../../../credentials/createContext';
import { enableJsonOutput, printJsonOnlyOutput } from '../../../../utils/json';

export default class CredentialsAndroidFcmApiKeyDelete extends EasCommand {
  static override description = 'delete the legacy FCM API Key of the app';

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
    const { flags } = await this.parse(CredentialsAndroidFcmApiKeyDelete);
    const { json, nonInteractive } = resolveNonInteractiveAndJsonFlags(flags);
    if (json) {
      enableJsonOutput();
    }

    const commandContext = await this.getContextAsync(CredentialsAndroidFcmApiKeyDelete, {
      nonInteractive,
      withServerSideEnvironment: null,
    });
    const { ctx, app } = await createAndroidAppContextAsync(commandContext, {
      profileNameFromFlag: flags.profile,
      nonInteractive,
    });

    const deletedFcm = await new RemoveFcm(app).runAsync(ctx);
    if (!deletedFcm) {
      throw new EasCommandError(
        `No FCM API Key was deleted for ${app.androidApplicationIdentifier}.`
      );
    }

    if (json) {
      printJsonOnlyOutput(
        { deletedFcmApiKeys: [buildFcmApiKeyJson(deletedFcm)] },
        { preserveNulls: true }
      );
    }
  }
}
