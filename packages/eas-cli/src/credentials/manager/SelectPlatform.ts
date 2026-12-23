import { CredentialsCommandContext, ManageOptions } from './HelperActions';
import { ManageAndroid } from './ManageAndroid';
import { ManageIos } from './ManageIos';
import { selectPlatformWithExitOptionAsync } from '../../platform';

export class SelectPlatform {
  constructor(
    public readonly commandContext: CredentialsCommandContext,
    private readonly flagPlatform?: string,
    private readonly options: ManageOptions = {}
  ) {}

  async runAsync(): Promise<void> {
    const platform = await selectPlatformWithExitOptionAsync(this.flagPlatform);

    if (platform === 'ios') {
      await new ManageIos(this, this.options).runAsync();
      return;
    }
    await new ManageAndroid(this, this.options).runAsync();
  }
}
