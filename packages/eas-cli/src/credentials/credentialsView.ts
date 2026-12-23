import { AppLookupParams } from './android/api/GraphqlClient';
import { displayAndroidAppCredentials } from './android/utils/printCredentials';
import { serializeAndroidAppCredentials } from './android/utils/serializeCredentials';
import { CredentialsContext } from './context';
import { getIosAppCredentialsMapAsync } from './ios/actions/BuildCredentialsUtils';
import { App, Target } from './ios/types';
import { displayIosCredentials } from './ios/utils/printCredentials';
import { serializeIosCredentials } from './ios/utils/serializeCredentials';

/** The credentials that EAS has for an app on one platform. The output has no secrets. */
export interface CredentialsView {
  display(): void;
  toJson(): object;
}

export async function getAndroidCredentialsViewAsync(
  ctx: CredentialsContext,
  app: AppLookupParams
): Promise<CredentialsView> {
  const appCredentials = await ctx.android.getAndroidAppCredentialsWithCommonFieldsAsync(
    ctx.graphqlClient,
    app
  );
  return {
    display: () => {
      displayAndroidAppCredentials({ appLookupParams: app, appCredentials });
    },
    toJson: () => serializeAndroidAppCredentials(app, appCredentials),
  };
}

export async function getIosCredentialsViewAsync(
  ctx: CredentialsContext,
  app: App,
  targets: Target[]
): Promise<CredentialsView> {
  const appCredentialsMap = await getIosAppCredentialsMapAsync(ctx, app, targets);
  return {
    display: () => {
      displayIosCredentials(app, appCredentialsMap, targets);
    },
    toJson: () => serializeIosCredentials(app, appCredentialsMap, targets),
  };
}
