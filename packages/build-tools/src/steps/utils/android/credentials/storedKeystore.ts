import { Android, UserError } from '@expo/eas-build-job';
import { Client } from '@urql/core';
import { graphql } from 'gql.tada';

import { queryStoredCredentialsAsync } from '../../storedCredentialsRequest';

const ERROR_CODE = 'ANDROID_CREDENTIALS_NOT_USABLE';
const CREDENTIALS_PAGE = 'the Credentials page of the project on expo.dev';

const ANDROID_BUILD_CREDENTIALS_QUERY = graphql(`
  query AndroidBuildCredentialsQuery($appId: String!, $applicationIdentifier: String!) {
    app {
      byId(appId: $appId) {
        id
        androidAppCredentials(
          filter: { applicationIdentifier: $applicationIdentifier, legacyOnly: false }
        ) {
          id
          androidAppBuildCredentialsList {
            id
            name
            isDefault
            androidKeystore {
              id
              keystore
              keystorePassword
              keyAlias
              keyPassword
            }
          }
        }
      }
    }
  }
`);

interface StoredAndroidBuildCredentials {
  name: string;
  isDefault: boolean;
  androidKeystore: {
    keystore: string;
    keystorePassword: string;
    keyAlias: string;
    keyPassword: string | null;
  } | null;
}

export async function resolveStoredAndroidKeystoreAsync(
  graphqlClient: Client,
  {
    appId,
    applicationIdentifier,
    keystoreName,
  }: { appId: string; applicationIdentifier: string; keystoreName?: string }
): Promise<Android.Keystore> {
  const data = await queryStoredCredentialsAsync(
    () =>
      graphqlClient
        .query(ANDROID_BUILD_CREDENTIALS_QUERY, { appId, applicationIdentifier })
        .toPromise(),
    {
      operation: 'android_credentials.read',
      accessDeniedErrorCode: 'ANDROID_CREDENTIALS_ACCESS_DENIED',
    }
  );
  const buildCredentialsList: StoredAndroidBuildCredentials[] =
    data.app.byId.androidAppCredentials.at(0)?.androidAppBuildCredentialsList ?? [];
  const buildCredentials = buildCredentialsList.find(({ name, isDefault }) =>
    keystoreName === undefined ? isDefault : name === keystoreName
  );
  if (!buildCredentials) {
    throw new UserError(
      ERROR_CODE,
      describeMissingBuildCredentials({ applicationIdentifier, keystoreName, buildCredentialsList })
    );
  }
  if (!buildCredentials.androidKeystore) {
    throw new UserError(
      ERROR_CODE,
      `The build credentials "${buildCredentials.name}" that are stored for the application ID "${applicationIdentifier}" have no keystore. Add a keystore to them on ${CREDENTIALS_PAGE}.`
    );
  }
  const { keystore, keystorePassword, keyAlias, keyPassword } = buildCredentials.androidKeystore;
  return {
    dataBase64: keystore,
    keystorePassword,
    keyAlias,
    keyPassword: keyPassword ?? undefined,
  };
}

function describeMissingBuildCredentials({
  applicationIdentifier,
  keystoreName,
  buildCredentialsList,
}: {
  applicationIdentifier: string;
  keystoreName?: string;
  buildCredentialsList: StoredAndroidBuildCredentials[];
}): string {
  if (buildCredentialsList.length === 0) {
    return `No keystore is stored for the application ID "${applicationIdentifier}". Add a keystore on ${CREDENTIALS_PAGE}, or check that "app_identifier" is the application ID that the keystore is stored for. To let the project sign the build, set "credentials: none".`;
  }
  const storedNames = buildCredentialsList.map(({ name }) => `"${name}"`).join(', ');
  return keystoreName === undefined
    ? `No default keystore is stored for the application ID "${applicationIdentifier}". Set "keystore_name" to the keystore that signs the build. The stored keystores are: ${storedNames}.`
    : `No keystore with the name "${keystoreName}" is stored for the application ID "${applicationIdentifier}". Set "keystore_name" to one of the stored keystores: ${storedNames}.`;
}
