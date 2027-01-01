import { Args, Flags } from '@oclif/core';

import EasCommand from '../../../commandUtils/EasCommand';
import {
  EasBuildProfileFlag,
  EasNonInteractiveAndJsonFlags,
  resolveNonInteractiveAndJsonFlags,
} from '../../../commandUtils/flags';
import { UpdateCredentialsJson as UpdateAndroidCredentialsJson } from '../../../credentials/android/actions/UpdateCredentialsJson';
import { buildAndroidBuildCredentialsJson } from '../../../credentials/android/utils/formatCredentials';
import { createPlatformContextsAsync } from '../../../credentials/createContext';
import { getCredentialsJsonPath } from '../../../credentials/credentialsJson/utils';
import { getIosAppCredentialsMapAsync } from '../../../credentials/ios/actions/BuildCredentialsUtils';
import { UpdateCredentialsJson as UpdateIosCredentialsJson } from '../../../credentials/ios/actions/UpdateCredentialsJson';
import { buildIosAppCredentialsJson } from '../../../credentials/ios/utils/formatCredentials';
import {
  getBuildCredentialsByNameAsync,
  getDefaultBuildCredentialsAsync,
} from '../../../credentials/manager/SelectAndroidBuildCredentials';
import { enableJsonOutput, printJsonOnlyOutput } from '../../../utils/json';

export default class CredentialsLocalDownload extends EasCommand {
  static override description =
    'download credentials from EAS to credentials.json\n\n' +
    'The command replaces the files that credentials.json names.';

  static override args = {
    name: Args.string({
      description:
        'Name of the Android build credentials. Defaults to the default build credentials.',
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
    const { args, flags } = await this.parse(CredentialsLocalDownload);
    const { json, nonInteractive } = resolveNonInteractiveAndJsonFlags(flags);
    if (json) {
      enableJsonOutput();
    }

    const commandContext = await this.getContextAsync(CredentialsLocalDownload, {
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
      const buildCredentials =
        args.name !== undefined
          ? (await getBuildCredentialsByNameAsync(ctx, app, args.name))[0]
          : await getDefaultBuildCredentialsAsync(ctx, app);
      await new UpdateAndroidCredentialsJson().runAsync(ctx, buildCredentials);
      androidJson = buildAndroidBuildCredentialsJson(buildCredentials);
    }

    let iosJson: object | undefined;
    if (ios) {
      const { ctx, app, targets, distributionType } = ios;
      await new UpdateIosCredentialsJson(app, targets, distributionType).runAsync(ctx);
      if (json) {
        const appCredentialsMap = await getIosAppCredentialsMapAsync(ctx, app, targets);
        iosJson = buildIosAppCredentialsJson(app, appCredentialsMap, targets);
      }
    }

    if (json) {
      printJsonOnlyOutput(
        {
          credentialsJsonPath: getCredentialsJsonPath(process.cwd()),
          android: androidJson,
          ios: iosJson,
        },
        { preserveNulls: true }
      );
    }
  }
}
