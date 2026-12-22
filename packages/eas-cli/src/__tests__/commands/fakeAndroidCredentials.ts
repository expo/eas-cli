import { FakeEasResource } from './fakeEasServer';
import { testJksAndroidKeystoreFragment } from '../../credentials/__tests__/fixtures-android';
import { testAppQueryByIdResponse } from '../../credentials/__tests__/fixtures-constants';
import {
  AndroidKeystoreFragment,
  CommonAndroidAppCredentialsFragment,
} from '../../graphql/generated';

/** The Android credentials of the project on the fake EAS servers. */
export class FakeAndroidCredentials implements FakeEasResource {
  private readonly keystores: Record<string, AndroidKeystoreFragment> = {};

  constructor(
    /** EAS credentials, by application ID. */
    public readonly appCredentials: Record<string, CommonAndroidAppCredentialsFragment> = {},
    public readonly classicAppCredentials: CommonAndroidAppCredentialsFragment | null = null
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
    CreateAndroidAppCredentialsMutation: ({ applicationIdentifier }) => {
      const appCredentials = {
        id: `${applicationIdentifier}-id`,
        isLegacy: false,
        app: testAppQueryByIdResponse,
        androidAppBuildCredentialsList: [],
      };
      this.appCredentials[applicationIdentifier] = appCredentials;
      return { androidAppCredentials: { createAndroidAppCredentials: appCredentials } };
    },
    CreateAndroidKeystoreMutation: ({ androidKeystoreInput }) => {
      const { base64EncodedKeystore, ...input } = androidKeystoreInput;
      const id = `${input.keyAlias}-id`;
      this.keystores[id] = {
        ...testJksAndroidKeystoreFragment,
        ...input,
        id,
        keystore: base64EncodedKeystore,
      };
      return { androidKeystore: { createAndroidKeystore: this.keystores[id] } };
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
  };
}
