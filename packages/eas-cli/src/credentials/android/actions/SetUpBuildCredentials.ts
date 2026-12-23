import nullthrows from 'nullthrows';

import {
  copyLegacyCredentialsIfPossibleAsync,
  createOrUpdateDefaultAndroidAppBuildCredentialsAsync,
  getUncopiedLegacyKeystoreAsync,
} from './BuildCredentialsUtils';
import { CreateKeystore } from './CreateKeystore';
import {
  AndroidAppBuildCredentialsFragment,
  AndroidKeystoreFragment,
} from '../../../graphql/generated';
import Log from '../../../log';
import { ora } from '../../../ora';
import { CredentialsContext } from '../../context';
import { AppLookupParams } from '../api/GraphqlClient';

interface Options {
  app: AppLookupParams;
  name?: string;
}

/**
 * Sets up Build Credentials for Android
 * @name: sets up build credentials for the specified configuration. If no name is specified, the default configuration is setup
 */
export class SetUpBuildCredentials {
  constructor(private readonly options: Options) {}

  async runAsync(ctx: CredentialsContext): Promise<AndroidAppBuildCredentialsFragment> {
    const { app, name: maybeName } = this.options;

    await copyLegacyCredentialsIfPossibleAsync(ctx, app);
    if (await getUncopiedLegacyKeystoreAsync(ctx, app)) {
      throw new Error(
        'The classic keystore of this app is not on EAS. EAS CLI does not generate a new keystore, because a build with a different keystore cannot update the app in the store. ' +
          'To set up a keystore, run "eas credentials:android" and select "Keystore: Manage everything needed to build your project", then "Set up a new keystore".' +
          (maybeName ? ` Name the build credentials "${maybeName}".` : '')
      );
    }

    const alreadySetupBuildCredentials = await this.getFullySetupBuildCredentialsAsync({
      ctx,
      app,
      name: maybeName,
    });
    if (alreadySetupBuildCredentials) {
      return alreadySetupBuildCredentials;
    }

    const keystore = await new CreateKeystore(app.account).runAsync(ctx);
    return await this.assignBuildCredentialsAsync({ ctx, app, name: maybeName, keystore });
  }

  async assignBuildCredentialsAsync({
    ctx,
    app,
    name,
    keystore,
  }: {
    ctx: CredentialsContext;
    app: AppLookupParams;
    name?: string;
    keystore: AndroidKeystoreFragment;
  }): Promise<AndroidAppBuildCredentialsFragment> {
    if (name) {
      return await ctx.android.createOrUpdateAndroidAppBuildCredentialsByNameAsync(
        ctx.graphqlClient,
        app,
        name,
        {
          androidKeystoreId: keystore.id,
        }
      );
    }
    return await createOrUpdateDefaultAndroidAppBuildCredentialsAsync(ctx, app, {
      androidKeystoreId: keystore.id,
    });
  }

  async getFullySetupBuildCredentialsAsync({
    ctx,
    app,
    name,
  }: {
    ctx: CredentialsContext;
    app: AppLookupParams;
    name?: string;
  }): Promise<AndroidAppBuildCredentialsFragment | null> {
    if (name) {
      return await this.getFullySetupBuildCredentialsByNameAsync({ ctx, app, name });
    }

    const defaultBuildCredentials = await ctx.android.getDefaultAndroidAppBuildCredentialsAsync(
      ctx.graphqlClient,
      app
    );
    const defaultKeystore = defaultBuildCredentials?.androidKeystore ?? null;
    if (defaultKeystore) {
      ora(
        `Using Keystore from configuration: ${nullthrows(defaultBuildCredentials).name} (default)`
      ).succeed();
      return defaultBuildCredentials;
    }
    return null;
  }

  async getFullySetupBuildCredentialsByNameAsync({
    ctx,
    app,
    name,
  }: {
    ctx: CredentialsContext;
    app: AppLookupParams;
    name: string;
  }): Promise<AndroidAppBuildCredentialsFragment | null> {
    const maybeBuildCredentials = await ctx.android.getAndroidAppBuildCredentialsByNameAsync(
      ctx.graphqlClient,
      app,
      name
    );
    const keystore = maybeBuildCredentials?.androidKeystore ?? null;
    if (keystore) {
      const buildCredentials = nullthrows(maybeBuildCredentials);
      ora(
        `Using Keystore from configuration: ${buildCredentials.name}${
          buildCredentials.isDefault ? ' (default)' : ''
        }`
      ).succeed();
      return buildCredentials;
    }
    Log.log(
      `No Keystore found for configuration: ${name}${
        maybeBuildCredentials?.isDefault ? ' (default)' : ''
      }`
    );
    return null;
  }
}
