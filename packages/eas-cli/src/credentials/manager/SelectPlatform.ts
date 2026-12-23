import { CredentialsCommandContext } from './HelperActions';
import { ManageAndroid } from './ManageAndroid';
import { ManageIos } from './ManageIos';
import { selectPlatformWithExitOptionAsync } from '../../platform';

export class SelectPlatform {
  constructor(
    private readonly commandContext: CredentialsCommandContext,
    private readonly options: {
      projectDir: string;
      /** Without this value, the menu asks for the platform. */
      platform?: string;
      /** Value of the `--profile` flag. */
      profileName?: string;
    }
  ) {}

  async runAsync(): Promise<void> {
    const { projectDir, profileName } = this.options;
    const platform = await selectPlatformWithExitOptionAsync(this.options.platform);

    // "Go back" in the menu of a platform runs this action again.
    const callingAction = {
      ...this.commandContext,
      runAsync: async () => {
        await this.runAsync();
      },
    };
    if (platform === 'ios') {
      await new ManageIos(callingAction, projectDir, profileName).runAsync();
      return;
    }
    await new ManageAndroid(callingAction, projectDir, profileName).runAsync();
  }
}
