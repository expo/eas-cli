import { CredentialsCommandContext, ManageOptions } from './HelperActions';
import { ManageAndroid } from './ManageAndroid';
import { ManageIos } from './ManageIos';
import { selectPlatformWithExitOptionAsync } from '../../platform';
import { printJsonOnlyOutput } from '../../utils/json';
import { buildAndroidAppCredentialsJson } from '../android/utils/formatCredentials';
import { createAndroidAppContextAsync, createIosAppContextAsync } from '../createContext';
import { getIosAppCredentialsMapAsync } from '../ios/actions/BuildCredentialsUtils';
import { buildIosAppCredentialsJson } from '../ios/utils/formatCredentials';

export class SelectPlatform {
  constructor(
    public readonly commandContext: CredentialsCommandContext,
    private readonly flagPlatform?: string,
    private readonly options: ManageOptions = {}
  ) {}

  async runAsync(): Promise<void> {
    if (this.options.nonInteractive && !this.flagPlatform) {
      await this.showCredentialsOfBothPlatformsAsync();
      return;
    }

    const platform = await selectPlatformWithExitOptionAsync(this.flagPlatform);

    if (platform === 'ios') {
      await new ManageIos(this, this.options).runAsync();
      return;
    }
    await new ManageAndroid(this, this.options).runAsync();
  }

  private async showCredentialsOfBothPlatformsAsync(): Promise<void> {
    if (!this.options.json) {
      await new ManageAndroid(this, this.options).runAsync();
      await new ManageIos(this, this.options).runAsync();
      return;
    }
    const android = await createAndroidAppContextAsync(this.commandContext, this.options);
    const androidAppCredentials =
      await android.ctx.android.getAndroidAppCredentialsWithCommonFieldsAsync(
        android.ctx.graphqlClient,
        android.app
      );
    const ios = await createIosAppContextAsync(this.commandContext, this.options);
    const iosAppCredentialsMap = await getIosAppCredentialsMapAsync(ios.ctx, ios.app, ios.targets);
    printJsonOnlyOutput(
      {
        android: buildAndroidAppCredentialsJson(android.app, androidAppCredentials),
        ios: buildIosAppCredentialsJson(ios.app, iosAppCredentialsMap, ios.targets),
      },
      { preserveNulls: true }
    );
  }
}
