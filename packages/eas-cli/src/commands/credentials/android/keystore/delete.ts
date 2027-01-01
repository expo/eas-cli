import { Args } from '@oclif/core';

import EasCommand from '../../../../commandUtils/EasCommand';
import { EasCommandError } from '../../../../commandUtils/errors';
import {
  EasBuildProfileFlag,
  EasNonInteractiveAndJsonFlags,
  resolveNonInteractiveAndJsonFlags,
} from '../../../../commandUtils/flags';
import { RemoveKeystore } from '../../../../credentials/android/actions/RemoveKeystore';
import { buildAndroidBuildCredentialsJson } from '../../../../credentials/android/utils/formatCredentials';
import { createAndroidAppContextAsync } from '../../../../credentials/createContext';
import { getBuildCredentialsByNameAsync } from '../../../../credentials/manager/SelectAndroidBuildCredentials';
import { enableJsonOutput, printJsonOnlyOutput } from '../../../../utils/json';

export default class CredentialsAndroidKeystoreDelete extends EasCommand {
  static override description =
    'delete a keystore of the app from EAS, after a backup to the current directory';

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
    const { args, flags } = await this.parse(CredentialsAndroidKeystoreDelete);
    const { json, nonInteractive } = resolveNonInteractiveAndJsonFlags(flags);
    if (json) {
      enableJsonOutput();
    }

    const commandContext = await this.getContextAsync(CredentialsAndroidKeystoreDelete, {
      nonInteractive,
      withServerSideEnvironment: null,
    });
    const { ctx, app } = await createAndroidAppContextAsync(commandContext, {
      profileNameFromFlag: flags.profile,
      nonInteractive,
    });

    const deletedKeystores = [];
    for (const buildCredentials of await getBuildCredentialsByNameAsync(ctx, app, args.name)) {
      const backup = await new RemoveKeystore(app).runAsync(ctx, buildCredentials);
      if (!backup) {
        throw new EasCommandError(`Canceled deletion of the keystore of "${args.name}".`);
      }
      deletedKeystores.push({ ...buildAndroidBuildCredentialsJson(buildCredentials), backup });
    }

    if (json) {
      printJsonOnlyOutput({ deletedKeystores }, { preserveNulls: true });
    }
  }
}
