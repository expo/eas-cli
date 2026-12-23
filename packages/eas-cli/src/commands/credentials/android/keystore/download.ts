import { Args, Flags } from '@oclif/core';

import {
  CredentialsBuildProfileFlag,
  EasNonInteractiveAndJsonFlags,
  parseNonEmptyString,
} from '../../../../commandUtils/flags';
import CredentialsCommand from '../../../../credentials/CredentialsCommand';
import { DownloadKeystore } from '../../../../credentials/android/actions/DownloadKeystore';
import { serializeAndroidBuildCredentials } from '../../../../credentials/android/utils/serializeCredentials';
import { SelectAndroidBuildCredentialsWithKeystore } from '../../../../credentials/manager/SelectAndroidBuildCredentials';
import Log from '../../../../log';
import { printJsonOnlyOutput } from '../../../../utils/json';

export default class CredentialsAndroidKeystoreDownload extends CredentialsCommand {
  static override description = 'download a keystore, by the name of its build credentials';

  static override examples = [
    '$ eas credentials:android:keystore:download',
    '$ eas credentials:android:keystore:download "Build Credentials abc123" --output keystores/upload.jks',
    '$ eas credentials:android:keystore:download upload-key --profile production --json --show-secrets',
  ];

  static override args = {
    name: Args.string({
      ignoreStdin: true,
      parse: parseNonEmptyString,
      description:
        'Name of the build credentials that contain the keystore. Required in non-interactive mode if the app has more than one set of build credentials. To see the names, run `eas credentials:android --non-interactive --profile PROFILE_NAME`.',
    }),
  };

  static override flags = {
    output: Flags.string({
      char: 'o',
      parse: parseNonEmptyString,
      description:
        'Path of the new file. The directory must exist. A file that exists at this path gets a new name. Defaults to "@ACCOUNT__PROJECT.jks" in the current directory.',
      helpValue: 'PATH',
    }),
    'show-secrets': Flags.boolean({
      description:
        'Show the passwords of the keystore. Without this flag, interactive mode asks, and non-interactive mode shows no passwords.',
    }),
    ...CredentialsBuildProfileFlag,
    ...EasNonInteractiveAndJsonFlags,
  };

  async runAsync(): Promise<void> {
    const {
      args: { name },
      flags,
    } = await this.parse(CredentialsAndroidKeystoreDownload);
    const { ctx, app, json } = await this.getAndroidAppContextAsync(flags);
    const showSecrets = flags['show-secrets'];

    const buildCredentials = await new SelectAndroidBuildCredentialsWithKeystore(
      app,
      name
    ).runAsync(ctx);
    const { androidKeystore } = buildCredentials;
    const outputPath = await new DownloadKeystore({
      app,
      outputPath: flags.output,
      // With --json, only the JSON document shows the passwords, and not also the log.
      displaySensitiveInformation: json ? false : showSecrets,
    }).runAsync(ctx, androidKeystore);

    if (json) {
      printJsonOnlyOutput(
        {
          projectName: app.projectName,
          applicationIdentifier: app.androidApplicationIdentifier,
          buildCredentials: serializeAndroidBuildCredentials(buildCredentials),
          outputPath,
          ...(showSecrets && {
            secrets: {
              keystorePassword: androidKeystore.keystorePassword,
              keyPassword: androidKeystore.keyPassword ?? null,
            },
          }),
        },
        { preserveNulls: true }
      );
    } else {
      Log.succeed(`Downloaded the keystore of "${buildCredentials.name}" to ${outputPath}`);
    }
  }
}
