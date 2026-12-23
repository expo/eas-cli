import { ActionInfo, AndroidActionType, Scope } from './Actions';
import {
  buildCredentialsActions,
  credentialsJsonActions,
  fcmActions,
  gsaActions,
  gsaKeyActionsForFcmV1,
  gsaKeyActionsForSubmissions,
  highLevelActions,
} from './AndroidActions';
import { CreateAndroidBuildCredentials } from './CreateAndroidBuildCredentials';
import { Action, PressAnyKeyToContinue } from './HelperActions';
import { SelectExistingAndroidBuildCredentials } from './SelectAndroidBuildCredentials';
import { SetDefaultAndroidKeystore } from './SetDefaultAndroidKeystore';
import Log, { learnMore } from '../../log';
import { confirmAsync, promptAsync } from '../../prompts';
import { AssignFcm } from '../android/actions/AssignFcm';
import { AssignGoogleServiceAccountKeyForFcmV1 } from '../android/actions/AssignGoogleServiceAccountKeyForFcmV1';
import { AssignGoogleServiceAccountKeyForSubmissions } from '../android/actions/AssignGoogleServiceAccountKeyForSubmissions';
import {
  copyLegacyCredentialsIfPossibleAsync,
  getAppLookupParamsFromContextAsync,
  getUncopiedLegacyKeystoreAsync,
} from '../android/actions/BuildCredentialsUtils';
import { CreateFcm } from '../android/actions/CreateFcm';
import { CreateGoogleServiceAccountKey } from '../android/actions/CreateGoogleServiceAccountKey';
import { DownloadKeystore } from '../android/actions/DownloadKeystore';
import { RemoveFcm } from '../android/actions/RemoveFcm';
import { SelectAndRemoveGoogleServiceAccountKey } from '../android/actions/RemoveGoogleServiceAccountKey';
import { RemoveKeystore } from '../android/actions/RemoveKeystore';
import { SetUpBuildCredentials } from '../android/actions/SetUpBuildCredentials';
import { SetUpBuildCredentialsFromCredentialsJson } from '../android/actions/SetUpBuildCredentialsFromCredentialsJson';
import { SetUpGoogleServiceAccountKeyForFcmV1 } from '../android/actions/SetUpGoogleServiceAccountKeyForFcmV1';
import { SetUpGoogleServiceAccountKeyForSubmissions } from '../android/actions/SetUpGoogleServiceAccountKeyForSubmissions';
import { UpdateCredentialsJson } from '../android/actions/UpdateCredentialsJson';
import { UseExistingGoogleServiceAccountKey } from '../android/actions/UseExistingGoogleServiceAccountKey';
import { AppLookupParams } from '../android/api/GraphqlClient';
import { createAndroidProjectContextAsync } from '../android/projectContext';
import { CredentialsContext } from '../context';
import { getAndroidCredentialsViewAsync } from '../credentialsView';

export class ManageAndroid {
  constructor(
    protected callingAction: Action,
    protected projectDir: string,
    private readonly profileName?: string
  ) {}

  async runAsync(currentActions: ActionInfo[] = highLevelActions): Promise<void> {
    const { ctx, gradleContext } = await createAndroidProjectContextAsync(this.callingAction, {
      projectDir: this.projectDir,
      profileName: this.profileName,
      nonInteractive: false,
    });
    const appLookupParams = await getAppLookupParamsFromContextAsync(ctx, gradleContext);

    let mustRetryLegacyCopy = !(await this.tryToCopyLegacyCredentialsAsync(ctx, appLookupParams));

    while (true) {
      try {
        const view = await getAndroidCredentialsViewAsync(ctx, appLookupParams);
        view.display();

        const { action: chosenAction } = await promptAsync({
          type: 'select',
          name: 'action',
          message: 'What do you want to do?',
          choices: currentActions.map(action => ({
            value: action.value,
            title: action.title,
          })),
        });
        const actionInfo = currentActions.find(action => action.value === chosenAction);
        if (!actionInfo) {
          throw new Error('Action not supported yet');
        }
        if (actionInfo.scope === Scope.Manager) {
          if (chosenAction === AndroidActionType.ManageBuildCredentials) {
            currentActions = buildCredentialsActions;
            continue;
          } else if (chosenAction === AndroidActionType.ManageFcm) {
            currentActions = fcmActions;
            continue;
          } else if (chosenAction === AndroidActionType.ManageGoogleServiceAccount) {
            currentActions = gsaActions;
            continue;
          } else if (
            chosenAction === AndroidActionType.ManageGoogleServiceAccountKeyForSubmissions
          ) {
            currentActions = gsaKeyActionsForSubmissions;
            continue;
          } else if (chosenAction === AndroidActionType.ManageGoogleServiceAccountKeyForFcmV1) {
            currentActions = gsaKeyActionsForFcmV1;
            continue;
          } else if (chosenAction === AndroidActionType.ManageCredentialsJson) {
            currentActions = credentialsJsonActions;
            continue;
          } else if (chosenAction === AndroidActionType.GoBackToHighLevelActions) {
            currentActions = highLevelActions;
            continue;
          } else if (chosenAction === AndroidActionType.GoBackToCaller) {
            await this.callingAction.runAsync(ctx);
            return;
          } else if (chosenAction === AndroidActionType.Exit) {
            return;
          }
        }

        // An action can create the record on EAS that ends the copy, so the copy must finish first.
        if (mustRetryLegacyCopy) {
          mustRetryLegacyCopy = !(await this.tryToCopyLegacyCredentialsAsync(ctx, appLookupParams));
        }
        const setsUpKeystore =
          chosenAction === AndroidActionType.CreateKeystore ||
          chosenAction === AndroidActionType.SetUpBuildCredentialsFromCredentialsJson;
        if (mustRetryLegacyCopy && !setsUpKeystore) {
          Log.warn(
            'The action did not start, because the copy of the classic credentials to EAS is not complete. Select the action again to retry.'
          );
        } else if (
          !setsUpKeystore ||
          (await this.confirmKeystoreSetUpAsync(ctx, appLookupParams, mustRetryLegacyCopy))
        ) {
          await this.runProjectSpecificActionAsync(ctx, appLookupParams, chosenAction);
        }
      } catch (err) {
        Log.error(err);
        if (process.env.DEBUG) {
          throw err; // breaks out of the loop so we can get stack trace
        }
        Log.error(`Cryptic error? ${learnMore('https://expo.fyi/cryptic-error-eas')}`);
      }
      await new PressAnyKeyToContinue().runAsync();
    }
  }

  /** Shows an error and returns false, so that the menu opens without the classic credentials. */
  private async tryToCopyLegacyCredentialsAsync(
    ctx: CredentialsContext,
    app: AppLookupParams
  ): Promise<boolean> {
    try {
      await copyLegacyCredentialsIfPossibleAsync(ctx, app);
      return true;
    } catch (err) {
      Log.error(err);
      return false;
    }
  }

  /** Asks only if a new keystore would replace classic credentials that are not on EAS. */
  private async confirmKeystoreSetUpAsync(
    ctx: CredentialsContext,
    app: AppLookupParams,
    didLegacyCopyFail: boolean
  ): Promise<boolean> {
    if (!didLegacyCopyFail && !(await getUncopiedLegacyKeystoreAsync(ctx, app))) {
      return true;
    }
    Log.warn(
      'The copy of the classic credentials of this app to EAS is not complete. If you set up a keystore now, EAS CLI does not copy the rest later. If the app in the store is signed with a classic keystore, a build with a different keystore cannot update it.'
    );
    return await confirmAsync({ message: 'Do you want to continue?', initial: false });
  }

  protected async runProjectSpecificActionAsync(
    ctx: CredentialsContext,
    appLookupParams: AppLookupParams,
    action: AndroidActionType
  ): Promise<void> {
    if (action === AndroidActionType.CreateKeystore) {
      await new CreateAndroidBuildCredentials(appLookupParams).runAsync(ctx);
    } else if (action === AndroidActionType.SetDefaultKeystore) {
      await new SetDefaultAndroidKeystore(appLookupParams).runAsync(ctx);
    } else if (action === AndroidActionType.DownloadKeystore) {
      const buildCredentials = await new SelectExistingAndroidBuildCredentials(
        appLookupParams
      ).runAsync(ctx);
      if (buildCredentials?.androidKeystore) {
        await new DownloadKeystore({ app: appLookupParams }).runAsync(
          ctx,
          buildCredentials.androidKeystore
        );
      } else if (buildCredentials) {
        Log.warn(
          `There is no valid Keystore defined for build credentials: ${buildCredentials.name}`
        );
      }
    } else if (action === AndroidActionType.RemoveKeystore) {
      const buildCredentials = await new SelectExistingAndroidBuildCredentials(
        appLookupParams
      ).runAsync(ctx);
      if (buildCredentials) {
        await new RemoveKeystore(appLookupParams).runAsync(ctx, buildCredentials);
      }
    } else if (action === AndroidActionType.CreateFcm) {
      const fcm = await new CreateFcm(appLookupParams.account).runAsync(ctx);
      await new AssignFcm(appLookupParams).runAsync(ctx, fcm);
    } else if (action === AndroidActionType.RemoveFcm) {
      await new RemoveFcm(appLookupParams).runAsync(ctx);
    } else if (action === AndroidActionType.SetUpGsaKeyForSubmissions) {
      await new SetUpGoogleServiceAccountKeyForSubmissions(appLookupParams).runAsync(ctx);
    } else if (action === AndroidActionType.UseExistingGsaKeyForSubmissions) {
      const gsaKey = await new UseExistingGoogleServiceAccountKey(appLookupParams.account).runAsync(
        ctx
      );
      if (gsaKey) {
        await new AssignGoogleServiceAccountKeyForSubmissions(appLookupParams).runAsync(
          ctx,
          gsaKey
        );
      }
    } else if (action === AndroidActionType.SetUpGsaKeyForFcmV1) {
      await new SetUpGoogleServiceAccountKeyForFcmV1(appLookupParams).runAsync(ctx);
    } else if (action === AndroidActionType.UseExistingGsaKeyForFcmV1) {
      const gsaKey = await new UseExistingGoogleServiceAccountKey(appLookupParams.account).runAsync(
        ctx
      );
      if (gsaKey) {
        await new AssignGoogleServiceAccountKeyForFcmV1(appLookupParams).runAsync(ctx, gsaKey);
      }
    } else if (action === AndroidActionType.CreateGsaKey) {
      await new CreateGoogleServiceAccountKey(appLookupParams.account).runAsync(ctx);
    } else if (action === AndroidActionType.RemoveGsaKey) {
      await new SelectAndRemoveGoogleServiceAccountKey(appLookupParams.account).runAsync(ctx);
    } else if (action === AndroidActionType.UpdateCredentialsJson) {
      const buildCredentials = await new SelectExistingAndroidBuildCredentials(
        appLookupParams
      ).runAsync(ctx);
      if (buildCredentials) {
        await new UpdateCredentialsJson().runAsync(ctx, buildCredentials);
      }
    } else if (action === AndroidActionType.SetUpBuildCredentialsFromCredentialsJson) {
      await new SetUpBuildCredentialsFromCredentialsJson(appLookupParams).runAsync(ctx);
    } else if (action === AndroidActionType.SetUpBuildCredentials) {
      await new SetUpBuildCredentials({ app: appLookupParams }).runAsync(ctx);
    }
  }
}
