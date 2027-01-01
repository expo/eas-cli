import { Args, Flags } from '@oclif/core';

import EasCommand from '../../../../commandUtils/EasCommand';
import {
  EasBuildProfileFlag,
  EasNonInteractiveAndJsonFlags,
  resolveNonInteractiveAndJsonFlags,
} from '../../../../commandUtils/flags';
import { DownloadKeystore } from '../../../../credentials/android/actions/DownloadKeystore';
import { buildAndroidBuildCredentialsJson } from '../../../../credentials/android/utils/formatCredentials';
import { createAndroidAppContextAsync } from '../../../../credentials/createContext';
import {
  getBuildCredentialsByNameAsync,
  getDefaultBuildCredentialsAsync,
} from '../../../../credentials/manager/SelectAndroidBuildCredentials';
import Log from '../../../../log';
import { enableJsonOutput, printJsonOnlyOutput } from '../../../../utils/json';

export default class CredentialsAndroidKeystoreDownload extends EasCommand {
  static override description = 'download a keystore of the app';

  static override args = {
    name: Args.string({
      description:
        'Name of the build credentials that contain the keystore. Defaults to the default build credentials.',
    }),
  };

  static override flags = {
    output: Flags.string({
      char: 'o',
      description: 'Path of the new file. Defaults to @ACCOUNT__PROJECT.jks.',
      helpValue: 'PATH',
    }),
    'show-secrets': Flags.boolean({
      description: 'Show the passwords of the keystore.',
    }),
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
    const { args, flags } = await this.parse(CredentialsAndroidKeystoreDownload);
    const { json, nonInteractive } = resolveNonInteractiveAndJsonFlags(flags);
    if (json) {
      enableJsonOutput();
    }

    const commandContext = await this.getContextAsync(CredentialsAndroidKeystoreDownload, {
      nonInteractive,
      withServerSideEnvironment: null,
    });
    const { ctx, app } = await createAndroidAppContextAsync(commandContext, {
      profileNameFromFlag: flags.profile,
      nonInteractive,
    });

    const buildCredentials =
      args.name !== undefined
        ? (await getBuildCredentialsByNameAsync(ctx, app, args.name))[0]
        : await getDefaultBuildCredentialsAsync(ctx, app);
    const outputPath = await new DownloadKeystore({
      app,
      outputPath: flags.output,
      // With --json, the log goes to stderr, and only the JSON output contains the passwords.
      displaySensitiveInformation: json ? false : flags['show-secrets'],
    }).runAsync(ctx, buildCredentials);

    if (json) {
      printJsonOnlyOutput(
        {
          ...buildAndroidBuildCredentialsJson(buildCredentials),
          outputPath,
          ...(flags['show-secrets'] && {
            keystorePassword: buildCredentials.androidKeystore?.keystorePassword,
            keyPassword: buildCredentials.androidKeystore?.keyPassword,
          }),
        },
        { preserveNulls: true }
      );
    } else {
      Log.succeed(`Downloaded the keystore of "${buildCredentials.name}" to ${outputPath}`);
    }
  }
}
