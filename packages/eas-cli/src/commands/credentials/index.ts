import { Flags } from '@oclif/core';

import EasCommand from '../../commandUtils/EasCommand';
import { SelectPlatform } from '../../credentials/manager/SelectPlatform';

export default class Credentials extends EasCommand {
  static override description = 'manage credentials';

  static override flags = {
    platform: Flags.option({ char: 'p', options: ['android', 'ios'] as const })(),
  };

  static override contextDefinition = {
    ...this.ContextOptions.LoggedIn,
    ...this.ContextOptions.DynamicProjectConfig,
    ...this.ContextOptions.Analytics,
    ...this.ContextOptions.Vcs,
  };

  async runAsync(): Promise<void> {
    const { flags } = await this.parse(Credentials);
    const commandContext = await this.getContextAsync(Credentials, {
      nonInteractive: false,
      withServerSideEnvironment: null,
    });

    await new SelectPlatform(commandContext, flags.platform).runAsync();
  }
}
