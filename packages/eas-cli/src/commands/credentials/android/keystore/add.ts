import { Flags } from '@oclif/core';
import fs from 'fs-extra';

import EasCommand from '../../../../commandUtils/EasCommand';
import { EasCommandError } from '../../../../commandUtils/errors';
import {
  EasBuildProfileFlag,
  EasNonInteractiveAndJsonFlags,
  resolveNonInteractiveAndJsonFlags,
} from '../../../../commandUtils/flags';
import {
  canCopyLegacyCredentialsAsync,
  promptUserAndCopyLegacyCredentialsAsync,
} from '../../../../credentials/android/actions/BuildCredentialsUtils';
import { Keystore } from '../../../../credentials/android/credentials';
import { buildAndroidBuildCredentialsJson } from '../../../../credentials/android/utils/formatCredentials';
import { createAndroidAppContextAsync } from '../../../../credentials/createContext';
import { CreateAndroidBuildCredentials } from '../../../../credentials/manager/CreateAndroidBuildCredentials';
import Log from '../../../../log';
import { enableJsonOutput, printJsonOnlyOutput } from '../../../../utils/json';

export default class CredentialsAndroidKeystoreAdd extends EasCommand {
  static override description = 'add a keystore to the app, from a file or a new one';

  static override flags = {
    'keystore-path': Flags.string({
      description:
        'Path of the keystore file. Without this flag, EAS CLI generates a keystore. Interactive mode asks first.',
      helpValue: 'PATH',
    }),
    'key-alias': Flags.string({
      description: 'Alias of the key in the keystore file.',
      dependsOn: ['keystore-path'],
    }),
    'keystore-password': Flags.string({
      description:
        'Password of the keystore file. Set the environment variable instead of the flag, because the shell history keeps the value of a flag.',
      env: 'EXPO_ANDROID_KEYSTORE_PASSWORD',
    }),
    'key-password': Flags.string({
      description:
        'Password of the key, required for a JKS keystore. Set the environment variable instead of the flag.',
      env: 'EXPO_ANDROID_KEY_PASSWORD',
    }),
    name: Flags.string({
      description: 'Name of the build credentials for the keystore. Defaults to a generated name.',
    }),
    set: Flags.boolean({
      description:
        'Make the keystore the default. This also happens if the app has no default keystore.',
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
    const { flags } = await this.parse(CredentialsAndroidKeystoreAdd);
    const { json, nonInteractive } = resolveNonInteractiveAndJsonFlags(flags);
    if (json) {
      enableJsonOutput();
    }
    const keystore =
      flags['keystore-path'] !== undefined
        ? await readKeystoreAsync(flags['keystore-path'], {
            keyAlias: flags['key-alias'],
            keystorePassword: flags['keystore-password'],
            keyPassword: flags['key-password'],
          })
        : undefined;

    const commandContext = await this.getContextAsync(CredentialsAndroidKeystoreAdd, {
      nonInteractive,
      withServerSideEnvironment: null,
    });
    const { ctx, app } = await createAndroidAppContextAsync(commandContext, {
      profileNameFromFlag: flags.profile,
      nonInteractive,
    });

    if (await canCopyLegacyCredentialsAsync(ctx, app)) {
      await promptUserAndCopyLegacyCredentialsAsync(ctx, app);
    }
    const buildCredentials = await new CreateAndroidBuildCredentials(app, {
      name: flags.name,
      isDefault: flags.set,
      keystore,
    }).runAsync(ctx);

    if (json) {
      printJsonOnlyOutput(buildAndroidBuildCredentialsJson(buildCredentials), {
        preserveNulls: true,
      });
    } else if (buildCredentials.isDefault) {
      Log.succeed(
        `The keystore of "${buildCredentials.name}" is now the default keystore of ${app.androidApplicationIdentifier}`
      );
    }
  }
}

async function readKeystoreAsync(
  keystorePath: string,
  { keyAlias, keystorePassword, keyPassword }: Partial<Keystore>
): Promise<Keystore> {
  if (!keyAlias) {
    throw new EasCommandError('--key-alias is required with --keystore-path.');
  }
  if (keystorePassword === undefined) {
    throw new EasCommandError(
      'The password of the keystore file is required. Set the environment variable EXPO_ANDROID_KEYSTORE_PASSWORD.'
    );
  }
  return {
    keystore: await fs.readFile(keystorePath, 'base64'),
    keystorePassword,
    keyAlias,
    keyPassword,
  };
}
