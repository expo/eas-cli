import { Platform } from '@expo/eas-build-job';
import { Flags } from '@oclif/core';

import EasCommand from '../../commandUtils/EasCommand';
import { EasCommandError } from '../../commandUtils/errors';
import {
  EasBuildProfileFlag,
  EasNonInteractiveAndJsonFlags,
  resolveNonInteractiveAndJsonFlags,
} from '../../commandUtils/flags';
import { SetUpBuildCredentialsCommandAction } from '../../credentials/manager/SetUpBuildCredentialsCommandAction';
import { selectPlatformAsync } from '../../platform';
import { enableJsonOutput } from '../../utils/json';

export default class InitializeBuildCredentials extends EasCommand {
  static override description = 'set up credentials for building your project';

  static override flags = {
    platform: Flags.option({
      char: 'p',
      description: 'Platform to set up. Required in non-interactive mode.',
      options: [Platform.ANDROID, Platform.IOS] as const,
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
    const { flags } = await this.parse(InitializeBuildCredentials);
    const { json, nonInteractive } = resolveNonInteractiveAndJsonFlags(flags);
    if (json) {
      enableJsonOutput();
    }
    if (nonInteractive && !flags.platform) {
      throw new EasCommandError('--platform is required in non-interactive mode.');
    }

    const commandContext = await this.getContextAsync(InitializeBuildCredentials, {
      nonInteractive,
      withServerSideEnvironment: null,
    });

    const platform = await selectPlatformAsync(flags.platform);

    await new SetUpBuildCredentialsCommandAction(commandContext, platform, {
      profileNameFromFlag: flags.profile,
      nonInteractive,
      json,
    }).runAsync();
  }
}
