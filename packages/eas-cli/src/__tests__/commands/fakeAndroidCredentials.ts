import { GraphQLError } from 'graphql';

import { FakeEasResource } from './fakeEasServer';
import {
  createGoogleServiceAccountKey,
  testJksAndroidKeystoreFragment,
  testLegacyAndroidFcmFragment,
} from '../../credentials/__tests__/fixtures-android';
import { jester, testAppQueryByIdResponse } from '../../credentials/__tests__/fixtures-constants';
import {
  AndroidAppBuildCredentialsFragment,
  AndroidFcmFragment,
  AndroidKeystoreFragment,
  CommonAndroidAppCredentialsFragment,
  GoogleServiceAccountKeyFragment,
} from '../../graphql/generated';

/** The Android credentials of the project and of the accounts on the fake EAS servers. */
export class FakeAndroidCredentials implements FakeEasResource {
  /** The keystores and FCM keys (their secret content) that EAS refuses. */
  public readonly refused: string[] = [];
  private readonly keystores: Record<string, AndroidKeystoreFragment> = {};
  private readonly fcmKeys: Record<string, AndroidFcmFragment> = {};

  constructor(
    /** EAS credentials, by application ID. */
    public readonly appCredentials: Record<string, CommonAndroidAppCredentialsFragment> = {},
    private readonly classicAppCredentials: CommonAndroidAppCredentialsFragment | null = null,
    /** By account name. */
    public readonly googleServiceAccountKeys: Record<string, GoogleServiceAccountKeyFragment[]> = {}
  ) {}

  public readonly operations: FakeEasResource['operations'] = {
    CommonAndroidAppCredentialsWithBuildCredentialsByApplicationIdentifierQuery: variables => {
      const appCredentials = variables.legacyOnly
        ? this.classicAppCredentials
        : this.appCredentials[variables.applicationIdentifier];
      return {
        app: { byFullName: { androidAppCredentials: appCredentials ? [appCredentials] : [] } },
      };
    },
    CreateAndroidFcmMutation: ({ androidFcmInput }) => {
      if (typeof androidFcmInput.credential !== 'string') {
        // GraphQL prints a value of a wrong type, also if it is a secret.
        const value = JSON.stringify(androidFcmInput.credential);
        throw new GraphQLError(`Variable "$androidFcmInput" got invalid value ${value}`);
      }
      this.refuseIfListed(androidFcmInput.credential);
      if (!androidFcmInput.credential) {
        // The real server also answers an empty key with a server error.
        throw new GraphQLError('Unexpected server error', { extensions: { errorType: 'SYSTEM' } });
      }
      const id = 'copied-fcm-id';
      this.fcmKeys[id] = { ...testLegacyAndroidFcmFragment, ...androidFcmInput, id };
      return { androidFcm: { createAndroidFcm: this.fcmKeys[id] } };
    },
    DeleteAndroidFcmMutation: ({ androidFcmId: id }) => {
      for (const appCredentials of Object.values(this.appCredentials)) {
        if (appCredentials.androidFcm?.id === id) {
          appCredentials.androidFcm = null;
        }
      }
      return { androidFcm: { deleteAndroidFcm: { id } } };
    },
    CreateAndroidAppCredentialsMutation: ({
      applicationIdentifier,
      androidAppCredentialsInput: { fcmId },
    }) => {
      if (this.appCredentials[applicationIdentifier]) {
        throw new GraphQLError('Android application identifier already exists for this app');
      }
      const appCredentials = {
        id: `${applicationIdentifier}-id`,
        isLegacy: false,
        app: testAppQueryByIdResponse,
        androidFcm: this.fcmKeys[fcmId] ?? null,
        androidAppBuildCredentialsList: [],
      };
      this.appCredentials[applicationIdentifier] = appCredentials;
      return { androidAppCredentials: { createAndroidAppCredentials: appCredentials } };
    },
    CreateAndroidKeystoreMutation: ({ androidKeystoreInput }) => {
      const { base64EncodedKeystore, ...input } = androidKeystoreInput;
      this.refuseIfListed(base64EncodedKeystore);
      const id = `${input.keyAlias}-id`;
      this.keystores[id] = {
        ...testJksAndroidKeystoreFragment,
        ...input,
        id,
        keystore: base64EncodedKeystore,
      };
      return { androidKeystore: { createAndroidKeystore: this.keystores[id] } };
    },
    SetKeystoreMutation: ({ androidAppBuildCredentialsId, keystoreId }) => {
      const buildCredentials = this.findBuildCredentials(
        ({ id }) => id === androidAppBuildCredentialsId
      )[0];
      buildCredentials.androidKeystore = this.keystores[keystoreId];
      return { androidAppBuildCredentials: { setKeystore: buildCredentials } };
    },
    // The build credentials stay on EAS without a keystore.
    DeleteAndroidKeystoreMutation: ({ androidKeystoreId: id }) => {
      this.findBuildCredentials(({ androidKeystore }) => androidKeystore?.id === id).forEach(
        buildCredentials => {
          buildCredentials.androidKeystore = null;
        }
      );
      return { androidKeystore: { deleteAndroidKeystore: { id } } };
    },
    CreateAndroidAppBuildCredentialsMutation: ({
      androidAppBuildCredentialsInput: { name, isDefault, keystoreId },
      androidAppCredentialsId,
    }) => {
      const buildCredentials = {
        id: `${name}-id`,
        isLegacy: false,
        name,
        isDefault,
        androidKeystore: this.keystores[keystoreId],
      };
      Object.values(this.appCredentials)
        .find(({ id }) => id === androidAppCredentialsId)!
        .androidAppBuildCredentialsList.push(buildCredentials);
      return { androidAppBuildCredentials: { createAndroidAppBuildCredentials: buildCredentials } };
    },
    SetDefaultAndroidAppBuildCredentialsMutation: ({ androidAppBuildCredentialsId, isDefault }) => {
      const buildCredentialsList = Object.values(this.appCredentials)
        .map(({ androidAppBuildCredentialsList }) => androidAppBuildCredentialsList)
        .find(list => list.some(({ id }) => id === androidAppBuildCredentialsId))!;
      // An app has only one default.
      buildCredentialsList.forEach(buildCredentials => {
        buildCredentials.isDefault = false;
      });
      const setDefault = buildCredentialsList.find(
        ({ id }) => id === androidAppBuildCredentialsId
      )!;
      setDefault.isDefault = isDefault;
      return { androidAppBuildCredentials: { setDefault } };
    },
    GoogleServiceAccountKeysPaginatedByAccountQuery: ({ accountName }) => {
      const keys = this.googleServiceAccountKeys[accountName] ?? [];
      const edges = keys.map(node => ({ cursor: node.id, node }));
      const pageInfo = { hasNextPage: false, hasPreviousPage: false };
      return { account: { byName: { googleServiceAccountKeysPaginated: { edges, pageInfo } } } };
    },
    CreateGoogleServiceAccountKeyMutation: ({
      googleServiceAccountKeyInput: { jsonKey },
      accountId,
    }) => {
      const { name } = jester.accounts.find(({ id }) => id === accountId)!;
      const key = createGoogleServiceAccountKey(jsonKey.private_key_id, {
        clientEmail: jsonKey.client_email,
      });
      (this.googleServiceAccountKeys[name] ??= []).push(key);
      return { googleServiceAccountKey: { createGoogleServiceAccountKey: key } };
    },
    SetGoogleServiceAccountKeyForSubmissionsMutation: variables => ({
      androidAppCredentials: {
        setGoogleServiceAccountKeyForSubmissions: this.setGoogleServiceAccountKey(
          'googleServiceAccountKeyForSubmissions',
          variables
        ),
      },
    }),
    SetGoogleServiceAccountKeyForFcmV1Mutation: variables => ({
      androidAppCredentials: {
        setGoogleServiceAccountKeyForFcmV1: this.setGoogleServiceAccountKey(
          'googleServiceAccountKeyForFcmV1',
          variables
        ),
      },
    }),
  };

  private findBuildCredentials(
    predicate: (buildCredentials: AndroidAppBuildCredentialsFragment) => boolean
  ): AndroidAppBuildCredentialsFragment[] {
    return Object.values(this.appCredentials)
      .flatMap(({ androidAppBuildCredentialsList }) => androidAppBuildCredentialsList)
      .filter(predicate);
  }

  private refuseIfListed(content: string): void {
    if (this.refused.includes(content)) {
      throw new GraphQLError('EAS refuses this credential', { extensions: { errorType: 'USER' } });
    }
  }

  private setGoogleServiceAccountKey(
    field: 'googleServiceAccountKeyForSubmissions' | 'googleServiceAccountKeyForFcmV1',
    { androidAppCredentialsId, googleServiceAccountKeyId }: any
  ): CommonAndroidAppCredentialsFragment {
    const appCredentials = Object.values(this.appCredentials).find(
      ({ id }) => id === androidAppCredentialsId
    )!;
    appCredentials[field] = Object.values(this.googleServiceAccountKeys)
      .flat()
      .find(({ id }) => id === googleServiceAccountKeyId);
    return appCredentials;
  }
}
