import { nanoid } from 'nanoid';

import { isPermanentGraphqlError } from '../../../graphql/client';
import {
  AndroidAppBuildCredentialsFragment,
  AndroidFcmVersion,
  AndroidKeystoreFragment,
} from '../../../graphql/generated';
import Log from '../../../log';
import { ora } from '../../../ora';
import { getApplicationIdAsync } from '../../../project/android/applicationId';
import { GradleBuildContext } from '../../../project/android/gradle';
import { getOwnerAccountForProjectIdAsync } from '../../../project/projectUtils';
import { promptAsync } from '../../../prompts';
import { CredentialsContext } from '../../context';
import { AppLookupParams } from '../api/GraphqlClient';

/**
 * Returns the classic keystore if it is not on EAS yet. Do not create another keystore for the app
 * then: a build with a different keystore cannot update the app in the store.
 *
 * The build credentials stay on EAS after their keystore is deleted, so this returns null then.
 */
export async function getUncopiedLegacyKeystoreAsync(
  ctx: CredentialsContext,
  app: AppLookupParams
): Promise<AndroidKeystoreFragment | null> {
  const buildCredentialsList = await ctx.android.getAndroidAppBuildCredentialsListAsync(
    ctx.graphqlClient,
    app
  );
  if (buildCredentialsList.length > 0) {
    return null;
  }
  const legacyBuildCredentials = await ctx.android.getLegacyAndroidAppBuildCredentialsAsync(
    ctx.graphqlClient,
    app
  );
  return legacyBuildCredentials?.androidKeystore ?? null;
}

/**
 * Copies the classic credentials that are not on EAS yet. It never prompts.
 *
 * The request that creates a record on EAS also links the copied credential. So an interrupted copy
 * continues in the next run, and a credential with a record on EAS does not come back after a deletion.
 *
 * If EAS refuses a credential, this prints a warning and does not throw, because not every caller
 * needs the credential. Use `getUncopiedLegacyKeystoreAsync` before you create a keystore.
 */
export async function copyLegacyCredentialsIfPossibleAsync(
  ctx: CredentialsContext,
  app: AppLookupParams
): Promise<void> {
  // EAS can have a new record although the last copy failed, if only the response was lost.
  const appCredentials = await ctx.android.getAndroidAppCredentialsWithCommonFieldsAsync(
    ctx.graphqlClient,
    app,
    { useCache: false }
  );
  const legacyKeystore = await getUncopiedLegacyKeystoreAsync(ctx, app);
  const legacyAppCredentials = appCredentials
    ? null
    : await ctx.android.getLegacyAndroidAppCredentialsWithCommonFieldsAsync(ctx.graphqlClient, app);
  // EAS answers an empty FCM API Key with a server error.
  const legacyFcm = legacyAppCredentials?.androidFcm?.credential
    ? legacyAppCredentials.androidFcm
    : null;
  if (!legacyKeystore && !legacyFcm) {
    return;
  }

  const spinner = ora('Classic credentials detected, copying to EAS...').start();
  let isComplete = true;
  const uploadAsync = async <T>(name: string, upload: () => Promise<T>): Promise<T | null> => {
    try {
      return await upload();
    } catch (error) {
      const message = (error as Error).message.replace('[GraphQL] ', '');
      // GraphQL refuses a value of a wrong type and prints the value, which can be a secret.
      const isInvalidValue = message.includes('got invalid value');
      if (!isPermanentGraphqlError(error) && !isInvalidValue) {
        throw error;
      }
      isComplete = false;
      const reason = isInvalidValue ? 'Its format is not valid.' : message;
      Log.warn(`EAS refused the classic ${name} of this app: ${reason}`);
      return null;
    }
  };

  try {
    if (!appCredentials) {
      const fcm =
        legacyFcm?.version === AndroidFcmVersion.Legacy
          ? await uploadAsync('FCM API Key', () =>
              ctx.android.createFcmAsync(
                ctx.graphqlClient,
                app.account,
                legacyFcm.credential,
                legacyFcm.version
              )
            )
          : null;
      await ctx.android.createAndroidAppCredentialsAsync(ctx.graphqlClient, app, {
        fcmId: fcm?.id,
      });
      if (legacyFcm && !fcm) {
        isComplete = false;
        Log.warn(
          `The classic FCM API Key of this app (version ${legacyFcm.version}) is not on EAS, and EAS CLI does not try to copy it again. To set up push notifications, run "eas credentials:android" and select "Google Service Account".`
        );
      }
    }
    const keystore =
      legacyKeystore &&
      (await uploadAsync('keystore', () =>
        ctx.android.createKeystoreAsync(ctx.graphqlClient, app.account, {
          ...legacyKeystore,
          keyPassword: legacyKeystore.keyPassword ?? undefined,
        })
      ));
    if (keystore) {
      await createOrUpdateDefaultAndroidAppBuildCredentialsAsync(ctx, app, {
        androidKeystoreId: keystore.id,
      });
    }
  } catch (error) {
    spinner.fail(
      'Unable to copy the classic credentials to EAS. The next run tries again. If it fails each time, set up a keystore with "eas credentials:android".'
    );
    throw error;
  }

  if (isComplete) {
    spinner.succeed('Credentials copied to EAS.');
  } else {
    spinner.warn('Not all classic credentials were copied to EAS.');
  }
}

export async function getAppLookupParamsFromContextAsync(
  ctx: CredentialsContext,
  gradleContext?: GradleBuildContext
): Promise<AppLookupParams> {
  const exp = await ctx.getExpoConfigAsync();
  const projectName = exp.slug;
  const projectId = await ctx.getProjectIdAsync();
  const account = await getOwnerAccountForProjectIdAsync(ctx.graphqlClient, projectId);

  const androidApplicationIdentifier = await getApplicationIdAsync(
    ctx.projectDir,
    exp,
    ctx.vcsClient,
    gradleContext
  );
  if (!androidApplicationIdentifier) {
    throw new Error('Could not read applicationId from Android project.');
  }

  return { account, projectName, androidApplicationIdentifier };
}

export async function createOrUpdateDefaultAndroidAppBuildCredentialsAsync(
  ctx: CredentialsContext,
  appLookupParams: AppLookupParams,
  {
    androidKeystoreId,
  }: {
    androidKeystoreId: string;
  }
): Promise<AndroidAppBuildCredentialsFragment> {
  const existingDefaultBuildCredentials =
    await ctx.android.getDefaultAndroidAppBuildCredentialsAsync(ctx.graphqlClient, appLookupParams);
  if (existingDefaultBuildCredentials) {
    return await ctx.android.updateAndroidAppBuildCredentialsAsync(
      ctx.graphqlClient,
      existingDefaultBuildCredentials,
      { androidKeystoreId }
    );
  }
  return await ctx.android.createAndroidAppBuildCredentialsAsync(
    ctx.graphqlClient,
    appLookupParams,
    {
      name: generateRandomName(),
      isDefault: true,
      androidKeystoreId,
    }
  );
}

export async function promptForNameAsync(): Promise<string> {
  const { providedName } = await promptAsync({
    type: 'text',
    name: 'providedName',
    message: 'Assign a name to your build credentials:',
    initial: generateRandomName(),
    validate: (input: string) => input !== '',
  });
  return providedName;
}

/**
 * sort a build credentials array in descending order of preference
 * prefer default credentials, then prefer names that come first lexicographically
 */
export function sortBuildCredentials(
  androidAppBuildCredentialsList: AndroidAppBuildCredentialsFragment[]
): AndroidAppBuildCredentialsFragment[] {
  return androidAppBuildCredentialsList.sort((buildCredentialsA, buildCredentialsB) => {
    if (buildCredentialsA.isDefault) {
      return -1;
    } else if (buildCredentialsB.isDefault) {
      return 1;
    }
    return buildCredentialsA.name.localeCompare(buildCredentialsB.name);
  });
}

function generateRandomName(): string {
  return `Build Credentials ${nanoid(10)}`;
}
