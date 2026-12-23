import {
  AndroidAppBuildCredentialsFragment,
  AndroidKeystoreFragment,
} from '../../graphql/generated';
import Log from '../../log';
import { promptAsync } from '../../prompts';
import { promptForNameAsync, sortBuildCredentials } from '../android/actions/BuildCredentialsUtils';
import { AppLookupParams } from '../android/api/GraphqlClient';
import { AndroidAppBuildCredentialsMetadataInput } from '../android/api/graphql/mutations/AndroidAppBuildCredentialsMutation';
import { CredentialsContext } from '../context';

export enum SelectAndroidBuildCredentialsResultType {
  CREATE_REQUEST,
  EXISTING_CREDENTIALS,
}
/**
 * Return a selected Android Build Credential, or a request to make a new one
 */
export class SelectAndroidBuildCredentials {
  constructor(private readonly app: AppLookupParams) {}

  async runAsync(ctx: CredentialsContext): Promise<
    | {
        resultType: SelectAndroidBuildCredentialsResultType.CREATE_REQUEST;
        result: AndroidAppBuildCredentialsMetadataInput;
      }
    | {
        resultType: SelectAndroidBuildCredentialsResultType.EXISTING_CREDENTIALS;
        result: AndroidAppBuildCredentialsFragment;
      }
  > {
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
    const buildCredentialsResultOrRequestToCreateNew:
      | AndroidAppBuildCredentialsFragment
      | SelectAndroidBuildCredentialsResultType.CREATE_REQUEST = (
      await promptAsync({
        type: 'select',
        name: 'buildCredentialsResultOrRequestToCreateNew',
        message: 'Select build credentials',
        choices: [
          ...getBuildCredentialsChoices(buildCredentialsList),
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
    }
    return await selectOneAsync(ctx, this.app, buildCredentialsList);
  }
}

type AndroidBuildCredentialsWithKeystore = AndroidAppBuildCredentialsFragment & {
  androidKeystore: AndroidKeystoreFragment;
};

/**
 * Selects build credentials that have a keystore, or fails. Without a name, it selects from all
 * build credentials of the app.
 */
export class SelectAndroidBuildCredentialsWithKeystore {
  constructor(
    private readonly app: AppLookupParams,
    private readonly name?: string
  ) {}

  async runAsync(ctx: CredentialsContext): Promise<AndroidBuildCredentialsWithKeystore> {
    if (this.name !== undefined) {
      const matches = await getBuildCredentialsWithKeystoreByNameAsync(ctx, this.app, this.name);
      // The name selects all matches equally, so use the first.
      return matches[0];
    }
    const buildCredentialsList = await getNonEmptyBuildCredentialsListAsync(ctx, this.app);
    const selected = await selectOneAsync(ctx, this.app, buildCredentialsList);
    if (!hasKeystore(selected)) {
      throw createNoKeystoreError(this.app, selected.name);
    }
    return selected;
  }
}

/** Returns all build credentials that have this name and a keystore. Fails if there are none. */
export async function getBuildCredentialsWithKeystoreByNameAsync(
  ctx: CredentialsContext,
  app: AppLookupParams,
  name: string
): Promise<AndroidBuildCredentialsWithKeystore[]> {
  const buildCredentialsList = await getNonEmptyBuildCredentialsListAsync(ctx, app);
  const matches = buildCredentialsList.filter(buildCredentials => buildCredentials.name === name);
  if (matches.length === 0) {
    throw new Error(
      `${app.androidApplicationIdentifier} has no build credentials with the name "${name}". Available build credentials: ${formatNames(buildCredentialsList)}`
    );
  }

  const matchesWithKeystore = matches.filter(hasKeystore);
  if (matchesWithKeystore.length === 0) {
    throw createNoKeystoreError(app, name);
  }
  return matchesWithKeystore;
}

/** Returns the prompt choices for build credentials: the default first, then by name. */
export function getBuildCredentialsChoices(
  buildCredentialsList: AndroidAppBuildCredentialsFragment[]
): { title: string; value: AndroidAppBuildCredentialsFragment }[] {
  return sortBuildCredentials(buildCredentialsList).map(buildCredentials => ({
    title: buildCredentials.isDefault
      ? `${buildCredentials.name} (Default)`
      : buildCredentials.name,
    value: buildCredentials,
  }));
}

async function getNonEmptyBuildCredentialsListAsync(
  ctx: CredentialsContext,
  app: AppLookupParams
): Promise<AndroidAppBuildCredentialsFragment[]> {
  const buildCredentialsList = await ctx.android.getAndroidAppBuildCredentialsListAsync(
    ctx.graphqlClient,
    app
  );
  if (buildCredentialsList.length === 0) {
    throw new Error(
      `${app.androidApplicationIdentifier} has no build credentials. If this is not the correct app, select another build profile with --profile.`
    );
  }
  return buildCredentialsList;
}

/** Asks only if there is more than one. In non-interactive mode, it fails instead. */
async function selectOneAsync(
  ctx: CredentialsContext,
  app: AppLookupParams,
  buildCredentialsList: AndroidAppBuildCredentialsFragment[]
): Promise<AndroidAppBuildCredentialsFragment> {
  if (buildCredentialsList.length === 1) {
    return buildCredentialsList[0];
  }
  if (ctx.nonInteractive) {
    throw new Error(
      `${app.androidApplicationIdentifier} has more than one set of build credentials. Select one with the NAME argument. Available build credentials: ${formatNames(buildCredentialsList)}`
    );
  }
  const { buildCredentials } = await promptAsync({
    type: 'select',
    name: 'buildCredentials',
    message: 'Select build credentials',
    choices: getBuildCredentialsChoices(buildCredentialsList),
  });
  return buildCredentials;
}

function hasKeystore(
  buildCredentials: AndroidAppBuildCredentialsFragment
): buildCredentials is AndroidBuildCredentialsWithKeystore {
  return !!buildCredentials.androidKeystore;
}

function createNoKeystoreError(app: AppLookupParams, name: string): Error {
  return new Error(
    `The build credentials "${name}" of ${app.androidApplicationIdentifier} have no keystore. To see the build credentials that have a keystore, run \`eas credentials:android --non-interactive --profile PROFILE_NAME\`.`
  );
}

function formatNames(buildCredentialsList: AndroidAppBuildCredentialsFragment[]): string {
  const names = sortBuildCredentials(buildCredentialsList).map(({ name }) => `"${name}"`);
  return `[${names.join(', ')}]`;
}
