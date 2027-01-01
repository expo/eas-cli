import { EasCommandError } from '../../commandUtils/errors';
import { AndroidAppBuildCredentialsFragment } from '../../graphql/generated';
import Log from '../../log';
import { confirmAsync } from '../../prompts';
import { generateRandomName, promptForNameAsync } from '../android/actions/BuildCredentialsUtils';
import { CreateKeystore } from '../android/actions/CreateKeystore';
import { AppLookupParams } from '../android/api/GraphqlClient';
import { Keystore } from '../android/credentials';
import { CredentialsContext } from '../context';

interface Options {
  name?: string;
  isDefault?: boolean;
  keystore?: Keystore;
}

export class CreateAndroidBuildCredentials {
  constructor(
    private readonly app: AppLookupParams,
    private readonly options: Options = {}
  ) {}

  /** Asks for the missing options, but only in interactive mode. */
  async runAsync(ctx: CredentialsContext): Promise<AndroidAppBuildCredentialsFragment> {
    const name =
      this.options.name ?? (ctx.nonInteractive ? generateRandomName() : await promptForNameAsync());

    const buildCredentialsList = await ctx.android.getAndroidAppBuildCredentialsListAsync(
      ctx.graphqlClient,
      this.app
    );
    const existingBuildCredentials = buildCredentialsList.find(
      buildCredentials => buildCredentials.name === name
    );
    if (existingBuildCredentials?.androidKeystore) {
      throw new EasCommandError(
        `The build credentials "${name}" already have a keystore. Use a different name.`
      );
    }
    const isDefault =
      this.options.isDefault ?? (await this.shouldBeDefaultAsync(ctx, buildCredentialsList));

    const { id: androidKeystoreId } = await new CreateKeystore(this.app.account).runAsync(
      ctx,
      this.options.keystore
    );
    // Build credentials stay on EAS after the deletion of their keystore, so the name can exist.
    let buildCredentials = existingBuildCredentials
      ? await ctx.android.updateAndroidAppBuildCredentialsAsync(
          ctx.graphqlClient,
          existingBuildCredentials,
          { androidKeystoreId }
        )
      : await ctx.android.createAndroidAppBuildCredentialsAsync(ctx.graphqlClient, this.app, {
          name,
          isDefault,
          androidKeystoreId,
        });
    if (isDefault && !buildCredentials.isDefault) {
      buildCredentials = await ctx.android.setDefaultAndroidAppBuildCredentialsAsync(
        ctx.graphqlClient,
        buildCredentials
      );
    }
    Log.succeed(
      `${existingBuildCredentials ? 'Updated' : 'Created'} Android build credentials ${name}`
    );
    return buildCredentials;
  }

  private async shouldBeDefaultAsync(
    ctx: CredentialsContext,
    buildCredentialsList: AndroidAppBuildCredentialsFragment[]
  ): Promise<boolean> {
    if (ctx.nonInteractive) {
      return !buildCredentialsList.some(
        buildCredentials => buildCredentials.isDefault && buildCredentials.androidKeystore
      );
    }
    return (
      buildCredentialsList.length === 0 ||
      (await confirmAsync({
        message: 'Do you want to set this as your default build credentials?',
        initial: false,
      }))
    );
  }
}
