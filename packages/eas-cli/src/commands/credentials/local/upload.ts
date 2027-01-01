import { Args, Flags } from '@oclif/core';

import EasCommand from '../../../commandUtils/EasCommand';
import { EasCommandError } from '../../../commandUtils/errors';
import {
  EasBuildProfileFlag,
  EasNonInteractiveAndJsonFlags,
  resolveNonInteractiveAndJsonFlags,
} from '../../../commandUtils/flags';
import { SetUpBuildCredentialsFromCredentialsJson as SetUpAndroidBuildCredentials } from '../../../credentials/android/actions/SetUpBuildCredentialsFromCredentialsJson';
import { buildAndroidBuildCredentialsJson } from '../../../credentials/android/utils/formatCredentials';
import { createPlatformContextsAsync } from '../../../credentials/createContext';
import { getIosAppCredentialsMapAsync } from '../../../credentials/ios/actions/BuildCredentialsUtils';
import { SetUpBuildCredentialsFromCredentialsJson as SetUpIosBuildCredentials } from '../../../credentials/ios/actions/SetUpBuildCredentialsFromCredentialsJson';
import { buildIosAppCredentialsJson } from '../../../credentials/ios/utils/formatCredentials';
import { enableJsonOutput, printJsonOnlyOutput } from '../../../utils/json';

export default class CredentialsLocalUpload extends EasCommand {
  static override description =
    'upload credentials from credentials.json to EAS\n\n' +
    'In non-interactive mode, the command replaces the credentials on EAS. It saves a backup of a replaced keystore in the current directory.';

  static override args = {
    name: Args.string({
      description:
        'Name of the Android build credentials. A new name creates them. Defaults to the default build credentials.',
    }),
  };

  static override flags = {
    platform: Flags.option({
      char: 'p',
      description: 'Required in non-interactive mode.',
      options: ['android', 'ios', 'all'] as const,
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
    const { args, flags } = await this.parse(CredentialsLocalUpload);
    const { json, nonInteractive } = resolveNonInteractiveAndJsonFlags(flags);
    if (json) {
      enableJsonOutput();
    }

    const commandContext = await this.getContextAsync(CredentialsLocalUpload, {
      nonInteractive,
      withServerSideEnvironment: null,
    });
    const { android, ios } = await createPlatformContextsAsync(
      commandContext,
      { platform: flags.platform, name: args.name },
      { profileNameFromFlag: flags.profile, nonInteractive }
    );

    let androidJson: object | undefined;
    if (android) {
      const { ctx, app } = android;
      const result = await new SetUpAndroidBuildCredentials(app, args.name).runAsync(ctx);
      if (!result) {
        throw new EasCommandError('Canceled upload of the keystore.');
      }
      androidJson = {
        ...buildAndroidBuildCredentialsJson(result.buildCredentials),
        backup: result.backup,
      };
    }

    let iosJson: object | undefined;
    if (ios) {
      const { ctx, app, targets, distributionType } = ios;
      await new SetUpIosBuildCredentials(app, targets, distributionType).runAsync(ctx);
      if (json) {
        const appCredentialsMap = await getIosAppCredentialsMapAsync(ctx, app, targets);
        iosJson = buildIosAppCredentialsJson(app, appCredentialsMap, targets);
      }
    }

    if (json) {
      printJsonOnlyOutput({ android: androidJson, ios: iosJson }, { preserveNulls: true });
    }
  }
}
