import { Platform } from '@expo/eas-build-job';
import assert from 'assert';

import { AndroidActionType } from './Actions';
import { ManageAndroid } from './ManageAndroid';
import { resolveGradleBuildContextAsync } from '../../project/android/gradle';
import { createCredentialsContextAsync } from '../createContext';

export class SetUpAndroidBuildCredentials extends ManageAndroid {
  override async runAsync(): Promise<void> {
    const { ctx, buildProfile } = await createCredentialsContextAsync(
      this.callingAction.commandContext,
      Platform.ANDROID,
      this.options
    );
    assert(buildProfile, 'buildProfile must be defined in a project context');
    await this.runProjectSpecificActionAsync(
      ctx,
      AndroidActionType.SetUpBuildCredentials,
      await resolveGradleBuildContextAsync(ctx.projectDir, buildProfile, ctx.vcsClient)
    );
  }
}
