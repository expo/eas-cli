import { Flags } from '@oclif/core';

import EasCommand from '../../commandUtils/EasCommand';
import {
  EasBuildProfileFlag,
  EasNonInteractiveAndJsonFlags,
  resolveNonInteractiveAndJsonFlags,
} from '../../commandUtils/flags';
import { SelectPlatform } from '../../credentials/manager/SelectPlatform';
import { enableJsonOutput } from '../../utils/json';

export default class Credentials extends EasCommand {
  static override description =
    'manage credentials\n\n' +
    'In non-interactive mode, the command shows the credentials of the app.';

  static override flags = {
    platform: Flags.option({
      char: 'p',
      description: 'Platform of the credentials. Non-interactive mode shows both by default.',
      options: ['android', 'ios'] as const,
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
    const { flags } = await this.parse(Credentials);
    const { json, nonInteractive } = resolveNonInteractiveAndJsonFlags(flags);
    if (json) {
      enableJsonOutput();
    }

    const commandContext = await this.getContextAsync(Credentials, {
      nonInteractive,
      withServerSideEnvironment: null,
    });

    await new SelectPlatform(commandContext, flags.platform, {
      profileNameFromFlag: flags.profile,
      nonInteractive,
      json,
    }).runAsync();
  }
}
