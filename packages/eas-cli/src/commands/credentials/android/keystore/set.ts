import { Args } from '@oclif/core';

import EasCommand from '../../../../commandUtils/EasCommand';
import {
  EasBuildProfileFlag,
  EasNonInteractiveAndJsonFlags,
  resolveNonInteractiveAndJsonFlags,
} from '../../../../commandUtils/flags';
import { buildAndroidBuildCredentialsJson } from '../../../../credentials/android/utils/formatCredentials';
import { createAndroidAppContextAsync } from '../../../../credentials/createContext';
import { SetDefaultAndroidKeystore } from '../../../../credentials/manager/SetDefaultAndroidKeystore';
import Log from '../../../../log';
import { enableJsonOutput, printJsonOnlyOutput } from '../../../../utils/json';

export default class CredentialsAndroidKeystoreSet extends EasCommand {
  static override description = 'set the default keystore of the app';

  static override args = {
    name: Args.string({
      description:
        'Name of the build credentials that contain the keystore. To see the names, run eas credentials:android --non-interactive',
      required: true,
    }),
  };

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
    const { args, flags } = await this.parse(CredentialsAndroidKeystoreSet);
    const { json, nonInteractive } = resolveNonInteractiveAndJsonFlags(flags);
    if (json) {
      enableJsonOutput();
    }

    const commandContext = await this.getContextAsync(CredentialsAndroidKeystoreSet, {
      nonInteractive,
      withServerSideEnvironment: null,
    });
    const { ctx, app } = await createAndroidAppContextAsync(commandContext, {
      profileNameFromFlag: flags.profile,
      nonInteractive,
    });

    const buildCredentials = await new SetDefaultAndroidKeystore(app).runWithNameAsync(
      ctx,
      args.name
    );

    if (json) {
      printJsonOnlyOutput(buildAndroidBuildCredentialsJson(buildCredentials), {
        preserveNulls: true,
      });
    } else {
      Log.succeed(
        `The keystore of "${buildCredentials.name}" is now the default keystore of ${app.androidApplicationIdentifier}`
      );
    }
  }
}
