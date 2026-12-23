import { AndroidFcmFragment } from '../../../graphql/generated';
import Log from '../../../log';
import { confirmAsync } from '../../../prompts';
import { CredentialsContext } from '../../context';
import { AppLookupParams, formatProjectFullName } from '../api/GraphqlClient';

export class RemoveFcm {
  constructor(private readonly app: AppLookupParams) {}

  /** Asks only in interactive mode. Returns the deleted key, or null if nothing was deleted. */
  async runAsync(ctx: CredentialsContext): Promise<AndroidFcmFragment | null> {
    const appCredentials = await ctx.android.getAndroidAppCredentialsWithCommonFieldsAsync(
      ctx.graphqlClient,
      this.app
    );
    const fcm = appCredentials?.androidFcm;
    if (!fcm) {
      Log.warn(
        `There is no valid FCM API Key defined for ${formatProjectFullName(this.app)}, ${
          this.app.androidApplicationIdentifier
        }`
      );
      return null;
    }

    if (!ctx.nonInteractive) {
      const confirm = await confirmAsync({
        message: 'Permanently delete the FCM API Key from Expo servers?',
        initial: false,
      });
      if (!confirm) {
        return null;
      }
    }

    await ctx.android.deleteFcmAsync(ctx.graphqlClient, fcm);
    Log.succeed('FCM API Key removed');
    return fcm;
  }
}
