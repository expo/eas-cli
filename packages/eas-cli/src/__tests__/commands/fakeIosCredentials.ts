import { FakeEasResource } from './fakeEasServer';
import {
  AppStoreConnectApiKeyFragment,
  CommonIosAppCredentialsFragment,
} from '../../graphql/generated';

/** The iOS credentials of the project and of the accounts on the fake EAS servers. */
export class FakeIosCredentials implements FakeEasResource {
  constructor(
    /** By bundle identifier. The bundle identifier is also the ID of the Apple app identifier. */
    public readonly appCredentials: Record<string, CommonIosAppCredentialsFragment> = {},
    /** By account name. */
    public readonly ascApiKeys: Record<string, AppStoreConnectApiKeyFragment[]> = {}
  ) {}

  public readonly operations: FakeEasResource['operations'] = {
    AppleAppIdentifierByBundleIdQuery: ({ bundleIdentifier }) => {
      const appleAppIdentifiers = this.appCredentials[bundleIdentifier]
        ? [{ id: bundleIdentifier, bundleIdentifier }]
        : [];
      return { account: { byName: { appleAppIdentifiers } } };
    },
    CommonIosAppCredentialsWithBuildCredentialsByAppIdentifierIdQuery: ({
      appleAppIdentifierId,
    }) => {
      const iosAppCredentials = [this.appCredentials[appleAppIdentifierId]];
      return { app: { byFullName: { iosAppCredentials } } };
    },
    AppStoreConnectApiKeysPaginatedByAccountQuery: ({ accountName }) => {
      const edges = this.ascApiKeys[accountName].map(node => ({ cursor: node.id, node }));
      const pageInfo = { hasNextPage: false, hasPreviousPage: false };
      return { account: { byName: { appStoreConnectApiKeysPaginated: { edges, pageInfo } } } };
    },
    DeleteAppStoreConnectApiKeyMutation: ({ appStoreConnectApiKeyId: id }) => {
      for (const accountName of Object.keys(this.ascApiKeys)) {
        this.ascApiKeys[accountName] = this.ascApiKeys[accountName].filter(key => key.id !== id);
      }
      return { appStoreConnectApiKey: { deleteAppStoreConnectApiKey: { id } } };
    },
  };
}
