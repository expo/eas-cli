import { Platform } from '@expo/eas-build-job';
import {
  CredentialsSource,
  DistributionType,
  EasJsonAccessor,
  IosEnterpriseProvisioning,
} from '@expo/eas-json';
import chalk from 'chalk';

import { getAppFromContextAsync } from './actions/BuildCredentialsUtils';
import { SetUpBuildCredentials } from './actions/SetUpBuildCredentials';
import { SetUpPushKey } from './actions/SetUpPushKey';
import { App, IosCredentials, Target } from './types';
import {
  isAdHocProfile,
  isDevelopmentProfile,
  isEnterpriseUniversalProfile,
  readAppleTeam,
} from './utils/provisioningProfile';
import { ApplePushKeyFragment } from '../../graphql/generated';
import Log from '../../log';
import { findApplicationTarget } from '../../project/ios/target';
import { isExpoNotificationsInstalled } from '../../project/projectUtils';
import { selectAsync } from '../../prompts';
import { CredentialsContext } from '../context';
import * as credentialsJsonReader from '../credentialsJson/read';
import { ensureAllTargetsAreConfigured } from '../credentialsJson/utils';

interface Options {
  app: App;
  targets: Target[];
  distribution: DistributionType;
  enterpriseProvisioning?: IosEnterpriseProvisioning;
}

enum PushNotificationSetupOption {
  YES,
  NO,
  NO_DONT_ASK_AGAIN,
}

export default class IosCredentialsProvider {
  public readonly platform = Platform.IOS;

  constructor(
    private readonly ctx: CredentialsContext,
    private readonly options: Options
  ) {}

  public async getCredentialsAsync(
    src: CredentialsSource.LOCAL | CredentialsSource.REMOTE
  ): Promise<IosCredentials> {
    let buildCredentials;
    if (src === CredentialsSource.LOCAL) {
      buildCredentials = await this.getLocalAsync();
    } else {
      buildCredentials = await this.getRemoteAsync();
    }
    const pushKey = await this.getPushKeyAsync(this.ctx, this.options.targets);
    if (pushKey) {
      this.logPushKeyStatus(pushKey, buildCredentials);
    }
    return buildCredentials;
  }

  private async getLocalAsync(): Promise<IosCredentials> {
    const applicationTarget = findApplicationTarget(this.options.targets);
    const iosCredentials = await credentialsJsonReader.readIosCredentialsAsync(
      this.ctx.projectDir,
      applicationTarget
    );
    ensureAllTargetsAreConfigured(this.options.targets, iosCredentials);
    for (const target of this.options.targets) {
      this.assertProvisioningProfileType(
        iosCredentials[target.targetName].provisioningProfile,
        target.targetName
      );
    }
    return iosCredentials;
  }

  private async getRemoteAsync(): Promise<IosCredentials> {
    return await new SetUpBuildCredentials({
      app: this.options.app,
      targets: this.options.targets,
      distribution: this.options.distribution,
      enterpriseProvisioning: this.options.enterpriseProvisioning,
    }).runAsync(this.ctx);
  }

  private async getPushKeyAsync(
    ctx: CredentialsContext,
    targets: Target[]
  ): Promise<ApplePushKeyFragment | null> {
    if (ctx.nonInteractive) {
      return null;
    }

    const applicationTarget = findApplicationTarget(targets);
    const app = await getAppFromContextAsync(ctx);
    const appLookupParams = {
      ...app,
      bundleIdentifier: applicationTarget.bundleIdentifier,
      parentBundleIdentifier: applicationTarget.parentBundleIdentifier,
    };

    const pushKey = await ctx.ios.getPushKeyForAppAsync(ctx.graphqlClient, appLookupParams);
    if (pushKey) {
      return pushKey;
    }

    if (ctx.easJsonCliConfig?.promptToConfigurePushNotifications === false) {
      return null;
    } else if (
      ctx.easJsonCliConfig?.promptToConfigurePushNotifications === undefined &&
      !isExpoNotificationsInstalled(ctx.projectDir)
    ) {
      return null;
    }

    const setupOption = await selectAsync(
      `Would you like to set up Push Notifications for your project?`,
      [
        { title: 'Yes', value: PushNotificationSetupOption.YES },
        { title: 'No', value: PushNotificationSetupOption.NO },
        {
          title: `No, don't ask again (preference will be saved to eas.json)`,
          value: PushNotificationSetupOption.NO_DONT_ASK_AGAIN,
        },
      ]
    );
    if (setupOption === PushNotificationSetupOption.YES) {
      const appCredentials = await new SetUpPushKey(appLookupParams).runAsync(ctx);
      return appCredentials?.pushKey ?? null;
    } else {
      if (setupOption === PushNotificationSetupOption.NO_DONT_ASK_AGAIN) {
        await this.disablePushNotificationsSetupInEasJsonAsync(ctx);
      }
      return null;
    }
  }

  private logPushKeyStatus(
    { appleTeam }: ApplePushKeyFragment,
    buildCredentials: IosCredentials
  ): void {
    const { targetName, bundleIdentifier } = findApplicationTarget(this.options.targets);
    const { teamId, teamName } = readAppleTeam(buildCredentials[targetName].provisioningProfile);
    if (!appleTeam || appleTeam.appleTeamIdentifier === teamId) {
      Log.succeed('Push Notifications are set up');
      return;
    }

    // Names saved after an Apple login end with the account type
    const pushKeyTeamName = appleTeam.appleTeamName?.replace(
      / \((Company\/Organization|Individual|In-House)\)$/i,
      ''
    );
    Log.addNewLineIfNone();
    Log.warn(
      [
        `Push notifications may not work in this build of ${bundleIdentifier}.`,
        "This build and the app's push key are from different Apple teams.",
        `What to do depends on ${chalk.bold('which Apple team publishes the app')} in App Store Connect:`,
        `- If it is this build's team, ${teamId} (${teamName}):`,
        '  Switch to a push key from that team.',
        '  Run `eas credentials -p ios`, select "Push Notifications", then',
        '  "Add a new push key" or "Use an existing push key". No new build is needed.',
        `- If it is the push key's team, ${appleTeam.appleTeamIdentifier}${pushKeyTeamName ? ` (${pushKeyTeamName})` : ''}:`,
        '  Keep the push key.',
        "  To receive notifications, sign a new build with that team's credentials.",
      ].join('\n')
    );
  }

  private async disablePushNotificationsSetupInEasJsonAsync(
    ctx: CredentialsContext
  ): Promise<void> {
    const easJsonAccessor = EasJsonAccessor.fromProjectPath(ctx.projectDir);
    await easJsonAccessor.readRawJsonAsync();
    easJsonAccessor.patch(easJsonRawObject => {
      easJsonRawObject.cli = {
        ...easJsonRawObject?.cli,
        promptToConfigurePushNotifications: false,
      };
      return easJsonRawObject;
    });
    await easJsonAccessor.writeAsync();
    Log.withTick('Updated eas.json');
  }

  private assertProvisioningProfileType(provisioningProfile: string, targetName?: string): void {
    const isAdHoc = isAdHocProfile(provisioningProfile);
    const isDevelopment = isDevelopmentProfile(provisioningProfile);
    const isEnterprise = isEnterpriseUniversalProfile(provisioningProfile);
    if (this.options.distribution === 'internal') {
      if (this.options.enterpriseProvisioning === 'universal' && !isEnterprise) {
        throw new Error(
          `You must use a universal provisioning profile${
            targetName ? ` (target '${targetName})'` : ''
          } for internal distribution if you specified "enterpriseProvisioning": "universal" in eas.json`
        );
      } else if (this.options.enterpriseProvisioning === 'adhoc' && !isAdHoc) {
        throw new Error(
          `You must use an adhoc provisioning profile${
            targetName ? ` (target '${targetName})'` : ''
          } for internal distribution if you specified "enterpriseProvisioning": "adhoc" in eas.json`
        );
      } else if (
        !this.options.enterpriseProvisioning &&
        !isEnterprise &&
        !isAdHoc &&
        !isDevelopment
      ) {
        throw new Error(
          `You must use an adhoc or development provisioning profile${
            targetName ? ` (target '${targetName})'` : ''
          } for internal distribution.`
        );
      }
    } else if (isAdHoc || isDevelopment) {
      throw new Error(
        `You can't use ${isAdHoc ? 'an adhoc' : 'a development'} provisioning profile${
          targetName ? ` (target '${targetName}')` : ''
        } for app store distribution.`
      );
    }
  }
}
