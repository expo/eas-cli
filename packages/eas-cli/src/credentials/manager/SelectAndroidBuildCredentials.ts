import { EasCommandError } from '../../commandUtils/errors';
import { AndroidAppBuildCredentialsFragment } from '../../graphql/generated';
import Log from '../../log';
import { promptAsync } from '../../prompts';
import {
  generateRandomName,
  promptForNameAsync,
  sortBuildCredentials,
} from '../android/actions/BuildCredentialsUtils';
import { AppLookupParams } from '../android/api/GraphqlClient';
import { AndroidAppBuildCredentialsMetadataInput } from '../android/api/graphql/mutations/AndroidAppBuildCredentialsMutation';
import { CredentialsContext } from '../context';

export enum SelectAndroidBuildCredentialsResultType {
  CREATE_REQUEST,
  EXISTING_CREDENTIALS,
}
type SelectAndroidBuildCredentialsResult =
  | {
      resultType: SelectAndroidBuildCredentialsResultType.CREATE_REQUEST;
      result: AndroidAppBuildCredentialsMetadataInput;
    }
  | {
      resultType: SelectAndroidBuildCredentialsResultType.EXISTING_CREDENTIALS;
      result: AndroidAppBuildCredentialsFragment;
    };

/**
 * Return a selected Android Build Credential, or a request to make a new one
 */
export class SelectAndroidBuildCredentials {
  constructor(private readonly app: AppLookupParams) {}

  async runAsync(ctx: CredentialsContext): Promise<SelectAndroidBuildCredentialsResult> {
    const buildCredentialsList = await ctx.android.getAndroidAppBuildCredentialsListAsync(
      ctx.graphqlClient,
      this.app
    );
    if (buildCredentialsList.length === 0) {
      return {
        resultType: SelectAndroidBuildCredentialsResultType.CREATE_REQUEST,
        result: {
          isDefault: true,
          name: await promptForNameAsync(),
        },
      };
    }
    const sortedBuildCredentialsList = sortBuildCredentials(buildCredentialsList);
    const sortedBuildCredentialsChoices = sortedBuildCredentialsList.map(buildCredentials => ({
      title: buildCredentials.isDefault
        ? `${buildCredentials.name} (Default)`
        : buildCredentials.name,
      value: buildCredentials,
    }));

    const buildCredentialsResultOrRequestToCreateNew:
      | AndroidAppBuildCredentialsFragment
      | SelectAndroidBuildCredentialsResultType.CREATE_REQUEST = (
      await promptAsync({
        type: 'select',
        name: 'buildCredentialsResultOrRequestToCreateNew',
        message: 'Select build credentials',
        choices: [
          ...sortedBuildCredentialsChoices,
          {
            title: 'Create A New Build Credential Configuration',
            value: SelectAndroidBuildCredentialsResultType.CREATE_REQUEST,
          },
        ],
      })
    ).buildCredentialsResultOrRequestToCreateNew;
    if (
      buildCredentialsResultOrRequestToCreateNew !==
      SelectAndroidBuildCredentialsResultType.CREATE_REQUEST
    ) {
      return {
        resultType: SelectAndroidBuildCredentialsResultType.EXISTING_CREDENTIALS,
        result: buildCredentialsResultOrRequestToCreateNew,
      };
    }

    const defaultCredentialsExists = buildCredentialsList.some(
      buildCredentials => buildCredentials.isDefault
    );
    return {
      resultType: SelectAndroidBuildCredentialsResultType.CREATE_REQUEST,
      result: {
        isDefault: !defaultCredentialsExists, // make default if there isn't one
        name: await promptForNameAsync(),
      },
    };
  }

  /** Does not ask. Without a name, it selects the default build credentials. */
  async runWithNameAsync(
    ctx: CredentialsContext,
    name?: string
  ): Promise<SelectAndroidBuildCredentialsResult> {
    const buildCredentialsList = await ctx.android.getAndroidAppBuildCredentialsListAsync(
      ctx.graphqlClient,
      this.app
    );
    const existingBuildCredentials = buildCredentialsList.find(buildCredentials =>
      name !== undefined ? buildCredentials.name === name : buildCredentials.isDefault
    );
    if (existingBuildCredentials) {
      return {
        resultType: SelectAndroidBuildCredentialsResultType.EXISTING_CREDENTIALS,
        result: existingBuildCredentials,
      };
    }
    return {
      resultType: SelectAndroidBuildCredentialsResultType.CREATE_REQUEST,
      result: {
        isDefault: !buildCredentialsList.some(buildCredentials => buildCredentials.isDefault),
        name: name ?? generateRandomName(),
      },
    };
  }
}

export class SelectExistingAndroidBuildCredentials {
  constructor(private readonly app: AppLookupParams) {}

  async runAsync(ctx: CredentialsContext): Promise<AndroidAppBuildCredentialsFragment | null> {
    const buildCredentialsList = await ctx.android.getAndroidAppBuildCredentialsListAsync(
      ctx.graphqlClient,
      this.app
    );
    if (buildCredentialsList.length === 0) {
      Log.log(`You don't have any Android Build Credentials`);
      return null;
    } else if (buildCredentialsList.length === 1) {
      return buildCredentialsList[0];
    }

    const sortedBuildCredentialsList = sortBuildCredentials(buildCredentialsList);
    const sortedBuildCredentialsChoices = sortedBuildCredentialsList.map(buildCredentials => ({
      title: buildCredentials.isDefault
        ? `${buildCredentials.name} (Default)`
        : buildCredentials.name,
      value: buildCredentials,
    }));

    return (
      await promptAsync({
        type: 'select',
        name: 'buildCredentials',
        message: 'Select build credentials',
        choices: sortedBuildCredentialsChoices,
      })
    ).buildCredentials;
  }
}

/** Returns all build credentials that have this name and a keystore. A name is not always unique. */
export async function getBuildCredentialsByNameAsync(
  ctx: CredentialsContext,
  app: AppLookupParams,
  name: string
): Promise<AndroidAppBuildCredentialsFragment[]> {
  const buildCredentialsList = await getBuildCredentialsWithKeystoreAsync(ctx, app);
  const matches = buildCredentialsList.filter(buildCredentials => buildCredentials.name === name);
  if (matches.length === 0) {
    throw new EasCommandError(
      `${app.androidApplicationIdentifier} has no build credentials with the name "${name}" and a keystore. Available names: ${formatNames(buildCredentialsList)}.`
    );
  }
  return matches;
}

/** Returns the default build credentials, or the only ones that have a keystore. */
export async function getDefaultBuildCredentialsAsync(
  ctx: CredentialsContext,
  app: AppLookupParams
): Promise<AndroidAppBuildCredentialsFragment> {
  const buildCredentialsList = await getBuildCredentialsWithKeystoreAsync(ctx, app);
  if (buildCredentialsList.length === 1) {
    return buildCredentialsList[0];
  }
  const defaultBuildCredentials = buildCredentialsList.find(({ isDefault }) => isDefault);
  if (!defaultBuildCredentials) {
    throw new EasCommandError(
      `${app.androidApplicationIdentifier} has no default keystore. Available names: ${formatNames(buildCredentialsList)}.`
    );
  }
  return defaultBuildCredentials;
}

async function getBuildCredentialsWithKeystoreAsync(
  ctx: CredentialsContext,
  app: AppLookupParams
): Promise<AndroidAppBuildCredentialsFragment[]> {
  const buildCredentialsList = await ctx.android.getAndroidAppBuildCredentialsListAsync(
    ctx.graphqlClient,
    app
  );
  return buildCredentialsList.filter(buildCredentials => buildCredentials.androidKeystore);
}

function formatNames(buildCredentialsList: AndroidAppBuildCredentialsFragment[]): string {
  return buildCredentialsList.map(({ name }) => name).join(', ') || 'none';
}
