import { ManageAndroid } from './ManageAndroid';
import {
  canCopyLegacyCredentialsAsync,
  promptUserAndCopyLegacyCredentialsAsync,
} from '../android/actions/BuildCredentialsUtils';
import { SetUpBuildCredentials } from '../android/actions/SetUpBuildCredentials';
import { createAndroidAppContextAsync } from '../createContext';

export class SetUpAndroidBuildCredentials extends ManageAndroid {
  override async runAsync(): Promise<void> {
    const { ctx, app } = await createAndroidAppContextAsync(
      this.callingAction.commandContext,
      this.options
    );
    // SetUpBuildCredentials copies classic credentials only in interactive mode
    if (ctx.nonInteractive && (await canCopyLegacyCredentialsAsync(ctx, app))) {
      await promptUserAndCopyLegacyCredentialsAsync(ctx, app);
    }
    await new SetUpBuildCredentials({ app }).runAsync(ctx);
    if (this.options.json) {
      await this.showCredentialsAsync(ctx, app);
    }
  }
}
