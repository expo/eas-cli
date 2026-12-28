import { UserError } from '@expo/eas-build-job';
import { Client, CombinedError } from '@urql/core';

import { resolveStoredAndroidKeystoreAsync } from '../storedKeystore';

const APP_ID = 'app-id';
const APPLICATION_IDENTIFIER = 'dev.expo.nativeapp';

const UPLOAD_KEYSTORE = {
  id: 'upload-keystore-id',
  keystore: 'dXBsb2FkLWtleXN0b3Jl',
  keystorePassword: 'upload-store-password',
  keyAlias: 'upload',
  keyPassword: 'upload-key-password',
};
const INTERNAL_KEYSTORE = {
  id: 'internal-keystore-id',
  keystore: 'aW50ZXJuYWwta2V5c3RvcmU=',
  keystorePassword: 'internal-store-password',
  keyAlias: 'internal',
  keyPassword: null,
};

function createGraphqlClient(result: object): Client {
  return { query: jest.fn(() => ({ toPromise: async () => result })) } as unknown as Client;
}

function buildCredentialsResult(
  androidAppBuildCredentialsList: object[] | undefined
): Record<string, unknown> {
  return {
    data: {
      app: {
        byId: {
          id: APP_ID,
          androidAppCredentials: androidAppBuildCredentialsList
            ? [{ id: 'android-app-credentials-id', androidAppBuildCredentialsList }]
            : [],
        },
      },
    },
  };
}

const STORED_BUILD_CREDENTIALS = [
  { id: 'internal-id', name: 'Internal', isDefault: false, androidKeystore: INTERNAL_KEYSTORE },
  { id: 'upload-id', name: 'Upload', isDefault: true, androidKeystore: UPLOAD_KEYSTORE },
];

describe(resolveStoredAndroidKeystoreAsync, () => {
  it('returns the default keystore of the application ID when the job names no keystore', async () => {
    const graphqlClient = createGraphqlClient(buildCredentialsResult(STORED_BUILD_CREDENTIALS));

    await expect(
      resolveStoredAndroidKeystoreAsync(graphqlClient, {
        appId: APP_ID,
        applicationIdentifier: APPLICATION_IDENTIFIER,
      })
    ).resolves.toEqual({
      dataBase64: 'dXBsb2FkLWtleXN0b3Jl',
      keystorePassword: 'upload-store-password',
      keyAlias: 'upload',
      keyPassword: 'upload-key-password',
    });
    expect(graphqlClient.query).toHaveBeenCalledWith(expect.anything(), {
      appId: APP_ID,
      applicationIdentifier: APPLICATION_IDENTIFIER,
    });
  });

  it('returns the keystore that the job names, with no key password when none is stored', async () => {
    const graphqlClient = createGraphqlClient(buildCredentialsResult(STORED_BUILD_CREDENTIALS));

    await expect(
      resolveStoredAndroidKeystoreAsync(graphqlClient, {
        appId: APP_ID,
        applicationIdentifier: APPLICATION_IDENTIFIER,
        keystoreName: 'Internal',
      })
    ).resolves.toEqual({
      dataBase64: 'aW50ZXJuYWwta2V5c3RvcmU=',
      keystorePassword: 'internal-store-password',
      keyAlias: 'internal',
      keyPassword: undefined,
    });
  });

  it.each([
    ['no credentials are stored for the application ID', undefined],
    ['the credentials of the application ID hold no keystore', []],
  ])('fails when %s', async (_name, androidAppBuildCredentialsList) => {
    const graphqlClient = createGraphqlClient(
      buildCredentialsResult(androidAppBuildCredentialsList)
    );

    await expect(
      resolveStoredAndroidKeystoreAsync(graphqlClient, {
        appId: APP_ID,
        applicationIdentifier: APPLICATION_IDENTIFIER,
      })
    ).rejects.toThrow(
      new UserError(
        'ANDROID_CREDENTIALS_NOT_USABLE',
        'No keystore is stored for the application ID "dev.expo.nativeapp". Add a keystore on the Credentials page of the project on expo.dev, or check that "app_identifier" is the application ID that the keystore is stored for. To let the project sign the build, set "credentials: none".'
      )
    );
  });

  it('fails and lists the stored keystores when none of them is the default', async () => {
    const graphqlClient = createGraphqlClient(
      buildCredentialsResult(
        STORED_BUILD_CREDENTIALS.map(buildCredentials => ({
          ...buildCredentials,
          isDefault: false,
        }))
      )
    );

    await expect(
      resolveStoredAndroidKeystoreAsync(graphqlClient, {
        appId: APP_ID,
        applicationIdentifier: APPLICATION_IDENTIFIER,
      })
    ).rejects.toThrow(
      new UserError(
        'ANDROID_CREDENTIALS_NOT_USABLE',
        'No default keystore is stored for the application ID "dev.expo.nativeapp". Set "keystore_name" to the keystore that signs the build. The stored keystores are: "Internal", "Upload".'
      )
    );
  });

  it('fails and lists the stored keystores when none of them has the name that the job gives', async () => {
    const graphqlClient = createGraphqlClient(buildCredentialsResult(STORED_BUILD_CREDENTIALS));

    await expect(
      resolveStoredAndroidKeystoreAsync(graphqlClient, {
        appId: APP_ID,
        applicationIdentifier: APPLICATION_IDENTIFIER,
        keystoreName: 'Release',
      })
    ).rejects.toThrow(
      new UserError(
        'ANDROID_CREDENTIALS_NOT_USABLE',
        'No keystore with the name "Release" is stored for the application ID "dev.expo.nativeapp". Set "keystore_name" to one of the stored keystores: "Internal", "Upload".'
      )
    );
  });

  it('fails when the selected build credentials have no keystore', async () => {
    const graphqlClient = createGraphqlClient(
      buildCredentialsResult([
        { id: 'upload-id', name: 'Upload', isDefault: true, androidKeystore: null },
      ])
    );

    await expect(
      resolveStoredAndroidKeystoreAsync(graphqlClient, {
        appId: APP_ID,
        applicationIdentifier: APPLICATION_IDENTIFIER,
      })
    ).rejects.toThrow(
      new UserError(
        'ANDROID_CREDENTIALS_NOT_USABLE',
        'The build credentials "Upload" that are stored for the application ID "dev.expo.nativeapp" have no keystore. Add a keystore to them on the Credentials page of the project on expo.dev.'
      )
    );
  });

  it('fails with a user error and the reason of the server when the token cannot read the credentials', async () => {
    const graphqlClient = createGraphqlClient({
      error: new CombinedError({
        graphQLErrors: [
          {
            message: 'Entity not authorized: AccountEntity[id]',
            extensions: { errorCode: 'UNAUTHORIZED_ERROR' },
          },
        ],
      }),
    });

    await expect(
      resolveStoredAndroidKeystoreAsync(graphqlClient, {
        appId: APP_ID,
        applicationIdentifier: APPLICATION_IDENTIFIER,
      })
    ).rejects.toMatchObject({
      errorCode: 'ANDROID_CREDENTIALS_ACCESS_DENIED',
      message: expect.stringContaining('Entity not authorized: AccountEntity[id]'),
    });
  });
});
