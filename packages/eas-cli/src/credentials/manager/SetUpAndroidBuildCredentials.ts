import { AndroidActionType } from './Actions';
import { CheckBuildProfileFlagAgainstEasJson } from './CheckBuildProfileFlagAgainstEasJson';
import { Action } from './HelperActions';
import { ManageAndroid } from './ManageAndroid';
import { getAppLookupParamsFromContextAsync } from '../android/actions/BuildCredentialsUtils';
import { createAndroidProjectContextAsync } from '../android/projectContext';

export class SetUpAndroidBuildCredentials extends ManageAndroid {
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
    const { ctx, gradleContext } = await createAndroidProjectContextAsync(this.callingAction, {
      projectDir: this.projectDir,
      profileName,
      nonInteractive: false,
    });

    if (this.setUpBuildCredentialsWithProfileNameFromFlag) {
      await this.runProjectSpecificActionAsync(
        ctx,
        await getAppLookupParamsFromContextAsync(ctx, gradleContext),
        AndroidActionType.SetUpBuildCredentials
      );
    }
  }
}
