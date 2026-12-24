import { UserRole } from '@expo/apple-utils';

import {
  AppStoreApiKeyPurpose,
  getAscApiKeysFromAccountAsync,
  provideOrGenerateAscApiKeyAsync,
} from './AscApiKeyUtils';
import { EasCommandError } from '../../../commandUtils/errors';
import { AccountFragment, AppStoreConnectApiKeyFragment } from '../../../graphql/generated';
import { CredentialsContext } from '../../context';
import { MinimalAscApiKey } from '../credentials';

export class CreateAscApiKey {
  constructor(private readonly account: AccountFragment) {}

  /** With `role`, it creates a key with this role on Apple. Without it, it asks. */
  public async runAsync(
    ctx: CredentialsContext,
    purpose: AppStoreApiKeyPurpose,
    { role }: { role?: UserRole } = {}
  ): Promise<AppStoreConnectApiKeyFragment> {
    if (ctx.nonInteractive) {
      throw new Error(`A new App Store Connect API Key cannot be created in non-interactive mode.`);
    }

    const ascApiKey = await provideOrGenerateAscApiKeyAsync(ctx, purpose, { role });
    return await ctx.ios.createAscApiKeyAsync(ctx.graphqlClient, this.account, ascApiKey);
  }

  /** Uploads an existing API key. Does not ask, and does not log in to Apple. */
  public async runWithAscApiKeyAsync(
    ctx: CredentialsContext,
    ascApiKey: MinimalAscApiKey
  ): Promise<AppStoreConnectApiKeyFragment> {
    const { keyId } = ascApiKey;
    const ascApiKeys = await getAscApiKeysFromAccountAsync(ctx, this.account);
    if (ascApiKeys.some(({ keyIdentifier }) => keyIdentifier === keyId)) {
      throw new EasCommandError(
        `The account ${this.account.name} already has an App Store Connect API Key with the ID "${keyId}" on EAS. To use it, run eas credentials:ios:asc-api-key:set ${keyId}`
      );
    }
    return await ctx.ios.createAscApiKeyAsync(ctx.graphqlClient, this.account, ascApiKey);
  }
}
