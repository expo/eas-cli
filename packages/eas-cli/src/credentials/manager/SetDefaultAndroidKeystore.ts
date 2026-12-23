import { getBuildCredentialsByNameAsync } from './SelectAndroidBuildCredentials';
import { AndroidAppBuildCredentialsFragment } from '../../graphql/generated';
import Log from '../../log';
import { promptAsync } from '../../prompts';
import { sortBuildCredentials } from '../android/actions/BuildCredentialsUtils';
import { AppLookupParams } from '../android/api/GraphqlClient';
import { CredentialsContext } from '../context';

export class SetDefaultAndroidKeystore {
  constructor(private readonly app: AppLookupParams) {}

  async runAsync(ctx: CredentialsContext): Promise<AndroidAppBuildCredentialsFragment | undefined> {
    const buildCredentialsList = await ctx.android.getAndroidAppBuildCredentialsListAsync(
      ctx.graphqlClient,
      this.app
    );
    if (buildCredentialsList.length === 0) {
      Log.log(`You don't have any Android build credentials`);
      return;
    }
    const sortedBuildCredentialsList = sortBuildCredentials(buildCredentialsList);
    const sortedBuildCredentialsChoices = sortedBuildCredentialsList.map(buildCredentials => ({
      title: buildCredentials.isDefault
        ? `${buildCredentials.name} (Default)`
        : buildCredentials.name,
      value: buildCredentials,
    }));

    const { buildCredentialsResult } = await promptAsync({
      type: 'select',
      name: 'buildCredentialsResult',
      message: 'Select build credentials',
      choices: [...sortedBuildCredentialsChoices, { title: 'Cancel', value: null }],
    });

    if (!buildCredentialsResult?.androidKeystore) {
      return;
    }
    return await this.setDefaultAsync(ctx, buildCredentialsResult);
  }

  /** Does not ask. */
  async runWithNameAsync(
    ctx: CredentialsContext,
    name: string
  ): Promise<AndroidAppBuildCredentialsFragment> {
    const [buildCredentials] = await getBuildCredentialsByNameAsync(ctx, this.app, name);
    return await this.setDefaultAsync(ctx, buildCredentials);
  }

  private async setDefaultAsync(
    ctx: CredentialsContext,
    buildCredentials: AndroidAppBuildCredentialsFragment
  ): Promise<AndroidAppBuildCredentialsFragment> {
    Log.log('Updating the default build credentials for this project...');
    return await ctx.android.setDefaultAndroidAppBuildCredentialsAsync(ctx.graphqlClient, {
      ...buildCredentials,
      isDefault: true,
    });
  }
}
