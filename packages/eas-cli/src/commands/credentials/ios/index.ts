import { Platform } from '@expo/eas-build-job';

import EasCommand from '../../../commandUtils/EasCommand';
import {
  EasBuildProfileFlag,
  EasNonInteractiveAndJsonFlags,
  resolveNonInteractiveAndJsonFlags,
} from '../../../commandUtils/flags';
import { SelectPlatform } from '../../../credentials/manager/SelectPlatform';
import { enableJsonOutput } from '../../../utils/json';

export default class CredentialsIos extends EasCommand {
  static override description =
    'manage iOS credentials\n\n' +
    'In non-interactive mode, the command shows the credentials of all targets of the app.';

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
    const { flags } = await this.parse(CredentialsIos);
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
    } = await this.getContextAsync(CredentialsIos, {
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
      Platform.IOS,
      { profileNameFromFlag: flags.profile, nonInteractive, json }
    ).runAsync();
  }
}
