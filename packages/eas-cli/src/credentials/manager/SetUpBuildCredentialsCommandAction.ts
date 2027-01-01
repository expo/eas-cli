import { Platform } from '@expo/eas-build-job';

import { CredentialsCommandContext, ManageOptions } from './HelperActions';
import { SetUpAndroidBuildCredentials } from '../manager/SetUpAndroidBuildCredentials';
import { SetUpIosBuildCredentials } from '../manager/SetUpIosBuildCredentials';

export class SetUpBuildCredentialsCommandAction {
  constructor(
    public readonly commandContext: CredentialsCommandContext,
    private readonly platform: Platform,
    private readonly options: ManageOptions
  ) {}

  async runAsync(): Promise<void> {
    if (this.platform === Platform.IOS) {
      await new SetUpIosBuildCredentials(this, this.options).runAsync();
      return;
    }
    await new SetUpAndroidBuildCredentials(this, this.options).runAsync();
  }
}
