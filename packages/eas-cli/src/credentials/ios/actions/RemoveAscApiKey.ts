import { selectAscApiKeysFromAccountAsync } from './AscApiKeyUtils';
import { EasCommandError } from '../../../commandUtils/errors';
import { AccountFragment, AppStoreConnectApiKeyFragment } from '../../../graphql/generated';
import Log from '../../../log';
import { confirmAsync } from '../../../prompts';
import { CredentialsContext } from '../../context';
import { getValidAndTrackedAscApiKeysAsync } from '../validators/validateAscApiKey';

export class SelectAndRemoveAscApiKey {
  constructor(private readonly account: AccountFragment) {}

  async runAsync(ctx: CredentialsContext): Promise<void> {
    const selected = await selectAscApiKeysFromAccountAsync(ctx, this.account);
    if (selected) {
      await new RemoveAscApiKey([selected]).runAsync(ctx);
      Log.succeed('Removed App Store Connect API Key');
      Log.newLine();
    }
  }
}

export class RemoveAscApiKey {
  /** EAS can have more than one record of the same API key. */
  constructor(private readonly ascApiKeys: AppStoreConnectApiKeyFragment[]) {}

  /**
   * Asks only in interactive mode. Returns false if the user does not confirm.
   * With `revoke`, it revokes the API key on Apple without asking. This needs an Apple ID login.
   */
  public async runAsync(
    ctx: CredentialsContext,
    { revoke = false }: { revoke?: boolean } = {}
  ): Promise<boolean> {
    const [{ keyIdentifier }] = this.ascApiKeys;
    if (!ctx.nonInteractive) {
      // TODO(quin): add an extra edge on AppStoreConnectApiKey to find the apps using it
      const confirm = await confirmAsync({
        message: `Deleting this API Key may affect your projects that rely on it. Do you want to continue?`,
      });
      if (!confirm) {
        Log.log('Aborting');
        return false;
      }
    }

    if (revoke) {
      const ascApiKeysOnApple = await getValidAndTrackedAscApiKeysAsync(ctx, this.ascApiKeys);
      if (ascApiKeysOnApple.length === 0) {
        throw new EasCommandError(
          `Apple does not list the App Store Connect API Key ${keyIdentifier} for the team of your login (${ctx.appStore.authCtx?.team.id}). Log in with the team of the key, or leave out --revoke if the key is already revoked.`
        );
      }
    }

    Log.log('Removing API Key');
    for (const ascApiKey of this.ascApiKeys) {
      await ctx.ios.deleteAscApiKeyAsync(ctx.graphqlClient, ascApiKey.id);
    }

    let shouldRevoke = revoke;
    if (ctx.nonInteractive) {
      Log.log('Skipping API Key revocation on the Apple Developer Portal.');
    } else if (!revoke) {
      shouldRevoke = await confirmAsync({
        message: `Do you also want to revoke this API Key on the Apple Developer Portal?`,
      });
    }
    if (shouldRevoke) {
      await ctx.appStore.revokeAscApiKeyAsync(keyIdentifier);
    }
    return true;
  }
}
