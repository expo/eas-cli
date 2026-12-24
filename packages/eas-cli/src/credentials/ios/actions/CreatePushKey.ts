import { provideOrGeneratePushKeyAsync } from './PushKeyUtils';
import { EasCommandError } from '../../../commandUtils/errors';
import { AccountFragment, ApplePushKeyFragment } from '../../../graphql/generated';
import Log from '../../../log';
import { CredentialsContext } from '../../context';
import { PushKey } from '../appstore/Credentials.types';

export class CreatePushKey {
  constructor(private readonly account: AccountFragment) {}

  public async runAsync(ctx: CredentialsContext): Promise<ApplePushKeyFragment> {
    if (ctx.nonInteractive) {
      throw new Error(`A new push key cannot be created in non-interactive mode.`);
    }

    const pushKey = await provideOrGeneratePushKeyAsync(ctx);
    const result = await ctx.ios.createPushKeyAsync(ctx.graphqlClient, this.account, pushKey);
    Log.succeed('Created push key');
    return result;
  }

  /** Uploads an existing push key. Does not ask, and does not log in to Apple. */
  public async runWithPushKeyAsync(
    ctx: CredentialsContext,
    pushKey: PushKey
  ): Promise<ApplePushKeyFragment> {
    const keyId = pushKey.apnsKeyId;
    const pushKeys = await ctx.ios.getPushKeysForAccountAsync(ctx.graphqlClient, this.account);
    if (pushKeys.some(({ keyIdentifier }) => keyIdentifier === keyId)) {
      throw new EasCommandError(
        `The account ${this.account.name} already has a push key with the ID "${keyId}" on EAS. To use it, run eas credentials:ios:push-key:set ${keyId}`
      );
    }
    return await ctx.ios.createPushKeyAsync(ctx.graphqlClient, this.account, pushKey);
  }
}
