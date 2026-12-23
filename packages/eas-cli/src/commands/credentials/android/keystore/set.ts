import { Args } from '@oclif/core';

import {
  CredentialsBuildProfileFlag,
  EasNonInteractiveAndJsonFlags,
  parseNonEmptyString,
} from '../../../../commandUtils/flags';
import CredentialsCommand from '../../../../credentials/CredentialsCommand';
import { serializeAndroidBuildCredentials } from '../../../../credentials/android/utils/serializeCredentials';
import { getBuildCredentialsWithKeystoreByNameAsync } from '../../../../credentials/manager/SelectAndroidBuildCredentials';
import Log from '../../../../log';
import { printJsonOnlyOutput } from '../../../../utils/json';

export default class CredentialsAndroidKeystoreSet extends CredentialsCommand {
  static override description = 'set the default keystore, by the name of its build credentials';

  static override examples = [
    '$ eas credentials:android:keystore:set "Build Credentials abc123"',
    '$ eas credentials:android:keystore:set upload-key --profile production --json',
  ];

  static override args = {
    name: Args.string({
      required: true,
      ignoreStdin: true,
      parse: parseNonEmptyString,
      description:
        'Name of the build credentials that contain the keystore. To see the names, run `eas credentials:android --non-interactive --profile PROFILE_NAME`.',
    }),
  };

  static override flags = {
    ...CredentialsBuildProfileFlag,
    ...EasNonInteractiveAndJsonFlags,
  };

  async runAsync(): Promise<void> {
    const {
      args: { name },
      flags,
    } = await this.parse(CredentialsAndroidKeystoreSet);
    const { ctx, app, json } = await this.getAndroidAppContextAsync(flags);

    // Any build credentials with this name and a keystore are correct, so use the first.
    const [selected] = await getBuildCredentialsWithKeystoreByNameAsync(ctx, app, name);
    const buildCredentials = await ctx.android.setDefaultAndroidAppBuildCredentialsAsync(
      ctx.graphqlClient,
      selected
    );

    if (json) {
      printJsonOnlyOutput(
        {
          projectName: app.projectName,
          applicationIdentifier: app.androidApplicationIdentifier,
          buildCredentials: serializeAndroidBuildCredentials(buildCredentials),
        },
        { preserveNulls: true }
      );
    } else {
      Log.succeed(
        `The default build credentials of ${app.androidApplicationIdentifier} are now "${buildCredentials.name}"`
      );
    }
  }
}
