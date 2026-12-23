import { Platform } from '@expo/eas-build-job';

import { IosActionType } from './Actions';
import { CheckBuildProfileFlagAgainstEasJson } from './CheckBuildProfileFlagAgainstEasJson';
import { Action } from './HelperActions';
import { ManageIos } from './ManageIos';
import { resolveIosAppAndTargetsAsync } from '../ios/projectContext';
import { createCredentialsContextAsync } from '../projectContext';

export class SetUpIosBuildCredentials extends ManageIos {
  constructor(
    callingAction: Action,
    projectDir: string,
    private readonly setUpBuildCredentialsWithProfileNameFromFlag: string
  ) {
    super(callingAction, projectDir);
  }

  override async runAsync(): Promise<void> {
    const profileName = await new CheckBuildProfileFlagAgainstEasJson(
      this.projectDir,
      this.setUpBuildCredentialsWithProfileNameFromFlag
    ).getProfileNameFromEasConfigAsync();
    const { ctx, buildProfile } = await createCredentialsContextAsync(
      this.callingAction,
      Platform.IOS,
      { projectDir: this.projectDir, profileName, nonInteractive: false }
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
  }
}
