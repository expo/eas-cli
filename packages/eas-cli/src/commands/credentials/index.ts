import { Flags, Interfaces } from '@oclif/core';

import {
  CredentialsBuildProfileFlag,
  EasNonInteractiveAndJsonFlags,
  resolveNonInteractiveAndJsonFlags,
} from '../../commandUtils/flags';
import CredentialsCommand from '../../credentials/CredentialsCommand';
import {
  CredentialsView,
  getAndroidCredentialsViewAsync,
  getIosCredentialsViewAsync,
} from '../../credentials/credentialsView';
import Log from '../../log';
import { AppIdentifierNotDefinedError } from '../../project/appIdentifierNotDefinedError';
import { printJsonOnlyOutput } from '../../utils/json';

type CredentialsFlags = Interfaces.InferredFlags<typeof Credentials.flags>;

const notConfiguredWarnings = {
  android: 'Android credentials are not shown, because the app config has no "android.package".',
  ios: 'iOS credentials are not shown, because the app config has no "ios.bundleIdentifier".',
};

export default class Credentials extends CredentialsCommand {
  static override description = 'manage credentials, or show them in non-interactive mode';

  static override examples = [
    '$ eas credentials \t # Open the menu to manage credentials',
    '$ eas credentials --non-interactive \t # Show the Android and iOS credentials of the project',
    '$ eas credentials --json --profile production \t # Print the Android and iOS credentials as JSON',
  ];

  static override flags = {
    platform: Flags.option({
      char: 'p',
      description:
        'Platform of the credentials. In non-interactive mode, the default is both platforms.',
      options: ['android', 'ios'] as const,
    })(),
    ...CredentialsBuildProfileFlag,
    ...EasNonInteractiveAndJsonFlags,
  };

  async runAsync(): Promise<void> {
    const { flags } = await this.parse(Credentials);
    const { json, nonInteractive } = resolveNonInteractiveAndJsonFlags(flags);
    if (!nonInteractive) {
      await this.openMenuAsync(flags.platform, flags.profile);
      return;
    }

    // Get all credentials before the output, so that a failure does not print half of them.
    const views = flags.platform
      ? { [flags.platform]: await this.getViewAsync(flags.platform, flags) }
      : {
          android: await this.getViewIfConfiguredAsync('android', flags),
          ios: await this.getViewIfConfiguredAsync('ios', flags),
        };
    if (Object.values(views).every(view => !view)) {
      throw new Error(
        'Specify "android.package" or "ios.bundleIdentifier" in the app config and run this command again.'
      );
    }

    if (json) {
      const output = Object.entries(views).map(([platform, view]) => [
        platform,
        view?.toJson() ?? null,
      ]);
      printJsonOnlyOutput(Object.fromEntries(output), { preserveNulls: true });
    } else {
      Object.values(views).forEach(view => view?.display());
    }
  }

  private async getViewAsync(
    platform: 'android' | 'ios',
    flags: CredentialsFlags
  ): Promise<CredentialsView> {
    if (platform === 'android') {
      const { ctx, app } = await this.getAndroidAppContextAsync(flags);
      return await getAndroidCredentialsViewAsync(ctx, app);
    }
    const { ctx, app, targets } = await this.getIosAppContextAsync(flags);
    return await getIosCredentialsViewAsync(ctx, app, targets);
  }

  /** Returns `null` for a platform that has no app identifier in the app config. */
  private async getViewIfConfiguredAsync(
    platform: 'android' | 'ios',
    flags: CredentialsFlags
  ): Promise<CredentialsView | null> {
    try {
      return await this.getViewAsync(platform, flags);
    } catch (error) {
      if (error instanceof AppIdentifierNotDefinedError) {
        Log.warnToStderr(notConfiguredWarnings[platform]);
        return null;
      }
      throw error;
    }
  }
}
