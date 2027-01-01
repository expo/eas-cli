import { Platform } from '@expo/eas-build-job';

import EasCommand from '../../../commandUtils/EasCommand';
import {
  EasBuildProfileFlag,
  EasNonInteractiveAndJsonFlags,
  resolveNonInteractiveAndJsonFlags,
} from '../../../commandUtils/flags';
import { SelectPlatform } from '../../../credentials/manager/SelectPlatform';
import { enableJsonOutput } from '../../../utils/json';

export default class CredentialsAndroid extends EasCommand {
  static override description =
    'manage Android credentials\n\n' +
    'In non-interactive mode, the command shows the credentials of the app.';

  static override flags = {
    ...EasBuildProfileFlag,
    ...EasNonInteractiveAndJsonFlags,
  };

  static override contextDefinition = {
    ...this.ContextOptions.ProjectConfig,
    ...this.ContextOptions.DynamicProjectConfig,
    ...this.ContextOptions.Analytics,
    ...this.ContextOptions.Vcs,
  };

  async runAsync(): Promise<void> {
    const { flags } = await this.parse(CredentialsAndroid);
    const { json, nonInteractive } = resolveNonInteractiveAndJsonFlags(flags);
    if (json) {
      enableJsonOutput();
    }

    const {
      loggedIn: { actor, graphqlClient },
      privateProjectConfig,
      getDynamicPrivateProjectConfigAsync,
      analytics,
      vcsClient,
    } = await this.getContextAsync(CredentialsAndroid, {
      nonInteractive,
      withServerSideEnvironment: null,
    });

    await new SelectPlatform(
      actor,
      graphqlClient,
      vcsClient,
      analytics,
      privateProjectConfig,
      getDynamicPrivateProjectConfigAsync,
      Platform.ANDROID,
      { profileNameFromFlag: flags.profile, nonInteractive, json }
    ).runAsync();
  }
}
