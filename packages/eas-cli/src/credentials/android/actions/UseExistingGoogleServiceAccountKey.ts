import { EasCommandError } from '../../../commandUtils/errors';
import { AccountFragment, GoogleServiceAccountKeyFragment } from '../../../graphql/generated';
import Log from '../../../log';
import { CredentialsContext } from '../../context';
import { selectGoogleServiceAccountKeyAsync } from '../utils/googleServiceAccountKey';

export class UseExistingGoogleServiceAccountKey {
  constructor(private readonly account: AccountFragment) {}

  public async runAsync(ctx: CredentialsContext): Promise<GoogleServiceAccountKeyFragment | null> {
    if (ctx.nonInteractive) {
      throw new Error(
        `Existing Google Service Account Key cannot be chosen in non-interactive mode.`
      );
    }
    const gsaKeyFragments = await ctx.android.getGoogleServiceAccountKeysForAccountAsync(
      ctx.graphqlClient,
      this.account
    );
    if (gsaKeyFragments.length === 0) {
      Log.error("There aren't any Google Service Account Keys associated with your account.");
      return null;
    }
    return await selectGoogleServiceAccountKeyAsync(gsaKeyFragments);
  }
}

/** Returns all keys of the account that have this private key ID. Each upload of a key adds one. */
export async function getGoogleServiceAccountKeysByPrivateKeyIdAsync(
  ctx: CredentialsContext,
  account: AccountFragment,
  privateKeyId: string
): Promise<GoogleServiceAccountKeyFragment[]> {
  const keys = await ctx.android.getGoogleServiceAccountKeysForAccountAsync(
    ctx.graphqlClient,
    account
  );
  const matches = keys.filter(key => key.privateKeyIdentifier === privateKeyId);
  if (matches.length === 0) {
    const privateKeyIds = [...new Set(keys.map(key => key.privateKeyIdentifier))].join(', ');
    throw new EasCommandError(
      `The account ${account.name} has no Google Service Account Key with the private key ID "${privateKeyId}". Available IDs: ${privateKeyIds || 'none'}.`
    );
  }
  return matches;
}
