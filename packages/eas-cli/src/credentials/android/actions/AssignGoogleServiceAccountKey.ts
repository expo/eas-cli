import { copyLegacyCredentialsIfPossibleAsync } from './BuildCredentialsUtils';
import {
  CommonAndroidAppCredentialsFragment,
  GoogleServiceAccountKeyFragment,
} from '../../../graphql/generated';
import Log from '../../../log';
import { CredentialsContext } from '../../context';
import { AppLookupParams } from '../api/GraphqlClient';
import {
  GoogleServiceAccountKeyPurpose,
  googleServiceAccountKeyPurposes,
} from '../googleServiceAccountKeyPurposes';

const purposeNames: Record<GoogleServiceAccountKeyPurpose, string> = {
  submissions: 'submissions',
  'fcm-v1': 'FCM V1',
};

export class AssignGoogleServiceAccountKey {
  constructor(
    private readonly app: AppLookupParams,
    private readonly purpose: GoogleServiceAccountKeyPurpose
  ) {}

  public async runAsync(
    ctx: CredentialsContext,
    googleServiceAccountKey: GoogleServiceAccountKeyFragment
  ): Promise<CommonAndroidAppCredentialsFragment> {
    // The classic FCM key can be copied only before EAS has Android credentials for the app.
    await copyLegacyCredentialsIfPossibleAsync(ctx, this.app);
    const appCredentials =
      await ctx.android.createOrGetExistingAndroidAppCredentialsWithBuildCredentialsAsync(
        ctx.graphqlClient,
        this.app
      );
    const updatedAppCredentials = await ctx.android.updateAndroidAppCredentialsAsync(
      ctx.graphqlClient,
      appCredentials,
      {
        [googleServiceAccountKeyPurposes[this.purpose].inputField]: googleServiceAccountKey.id,
      }
    );
    Log.succeed(
      `Google Service Account Key assigned to ${this.app.androidApplicationIdentifier} for ${purposeNames[this.purpose]}`
    );
    return updatedAppCredentials;
  }
}
