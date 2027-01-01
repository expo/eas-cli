import { Platform } from '@expo/eas-build-job';

import { IosActionType } from './Actions';
import { ManageIos } from './ManageIos';
import { createCredentialsContextAsync, resolveIosAppAndTargetsAsync } from '../createContext';

export class SetUpIosBuildCredentials extends ManageIos {
  override async runAsync(): Promise<void> {
    const { ctx, buildProfile } = await createCredentialsContextAsync(
      this.callingAction.commandContext,
      Platform.IOS,
      this.options
    );
    await ctx.bestEffortAppStoreAuthenticateAsync();

    const { app, targets } = await resolveIosAppAndTargetsAsync(ctx, buildProfile);
    await this.runProjectSpecificActionAsync(
      ctx,
      app,
      targets,
      buildProfile,
      IosActionType.SetUpBuildCredentials
    );
    if (this.options.json) {
      await this.showCredentialsAsync(ctx, app, targets);
    }
  }
}
