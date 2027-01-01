import { getValidAndTrackedPushKeysOnEasServersAsync, selectPushKeyAsync } from './PushKeyUtils';
import { EasCommandError } from '../../../commandUtils/errors';
import { AccountFragment, ApplePushKeyFragment } from '../../../graphql/generated';
import Log from '../../../log';
import { confirmAsync } from '../../../prompts';
import { CredentialsContext } from '../../context';

export class SelectAndRemovePushKey {
  constructor(private readonly account: AccountFragment) {}

  async runAsync(ctx: CredentialsContext): Promise<void> {
    const selected = await selectPushKeyAsync(ctx, this.account);
    if (selected) {
      await new RemovePushKey([selected]).runAsync(ctx);
      Log.succeed('Removed push key');
      Log.newLine();
    }
  }
}

export class RemovePushKey {
  /** EAS can have more than one record of the same push key. */
  constructor(private readonly pushKeys: ApplePushKeyFragment[]) {}

  /**
   * Asks only in interactive mode. With `confirmIfUnused`, it also asks if no app uses the push key.
   * Returns false if the user does not confirm.
   * With `revoke`, it revokes the push key on Apple without asking. This needs an Apple ID login.
   */
  public async runAsync(
    ctx: CredentialsContext,
    {
      revoke = false,
      confirmIfUnused = false,
    }: { revoke?: boolean; confirmIfUnused?: boolean } = {}
  ): Promise<boolean> {
    const [{ keyIdentifier }] = this.pushKeys;
    const apps = this.pushKeys.flatMap(pushKey =>
      pushKey.iosAppCredentialsList.map(appCredentials => appCredentials.app)
    );
    if (!ctx.nonInteractive && (apps.length !== 0 || confirmIfUnused)) {
      // iosAppCredentialsList is capped at 20 on www
      const appFullNames = apps
        .map(app => app.fullName)
        .slice(0, 19)
        .join(',');
      const andMaybeMore = apps.length > 19 ? ' (and more)' : '';
      const confirm = await confirmAsync({
        message:
          apps.length !== 0
            ? `Removing this push key will disable push notifications for ${appFullNames}${andMaybeMore}. Do you want to continue?`
            : `Delete the push key ${keyIdentifier}?`,
      });
      if (!confirm) {
        Log.log('Aborting');
        return false;
      }
    }

    if (revoke) {
      const pushKeysOnApple = await getValidAndTrackedPushKeysOnEasServersAsync(ctx, this.pushKeys);
      if (pushKeysOnApple.length === 0) {
        throw new EasCommandError(
          `Apple does not list the push key ${keyIdentifier} for the team of your login (${ctx.appStore.authCtx?.team.id}). Log in with the team of the key, or leave out --revoke if the key is already revoked.`
        );
      }
    }

    Log.log('Removing Push Key');
    for (const pushKey of this.pushKeys) {
      await ctx.ios.deletePushKeyAsync(ctx.graphqlClient, pushKey.id);
    }

    let shouldRevoke = revoke;
    if (ctx.nonInteractive) {
      Log.log('Skipping push key revocation on the Apple Developer Portal.');
    } else if (!revoke) {
      shouldRevoke = await confirmAsync({
        message: `Do you also want to revoke this Push Key on the Apple Developer Portal?`,
      });
    }
    if (shouldRevoke) {
      await ctx.appStore.revokePushKeyAsync([keyIdentifier]);
    }
    return true;
  }
}
