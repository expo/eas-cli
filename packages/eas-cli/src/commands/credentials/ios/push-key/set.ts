import { Args } from '@oclif/core';

import EasCommand from '../../../../commandUtils/EasCommand';
import { EasCommandError } from '../../../../commandUtils/errors';
import {
  EasBuildProfileFlag,
  EasIosTargetFlag,
  EasNonInteractiveAndJsonFlags,
  resolveNonInteractiveAndJsonFlags,
} from '../../../../commandUtils/flags';
import { createIosAppContextAsync } from '../../../../credentials/createContext';
import { AssignPushKey } from '../../../../credentials/ios/actions/AssignPushKey';
import {
  getAppLookupParamsFromContextAsync,
  selectTargetAsync,
} from '../../../../credentials/ios/actions/BuildCredentialsUtils';
import { getPushKeysByKeyIdAsync } from '../../../../credentials/ios/actions/PushKeyUtils';
import { SetUpPushKey } from '../../../../credentials/ios/actions/SetUpPushKey';
import { buildPushKeyJson } from '../../../../credentials/ios/utils/formatCredentials';
import { enableJsonOutput, printJsonOnlyOutput } from '../../../../utils/json';

export default class CredentialsIosPushKeySet extends EasCommand {
  static override description = 'set the push key of an iOS app';

  static override args = {
    'key-id': Args.string({
      description:
        'ID of a push key on EAS. Required in non-interactive mode. Without it, the command asks for a push key only if the app has none. If the app has one, the command changes nothing.',
    }),
  };

  static override flags = {
    ...EasBuildProfileFlag,
    ...EasIosTargetFlag,
    ...EasNonInteractiveAndJsonFlags,
  };

  static override contextDefinition = {
    ...this.ContextOptions.LoggedIn,
    ...this.ContextOptions.DynamicProjectConfig,
    ...this.ContextOptions.Analytics,
    ...this.ContextOptions.Vcs,
  };

  async runAsync(): Promise<void> {
    const {
      args: { 'key-id': keyId },
      flags,
    } = await this.parse(CredentialsIosPushKeySet);
    const { json, nonInteractive } = resolveNonInteractiveAndJsonFlags(flags);
    if (json) {
      enableJsonOutput();
    }
    if (nonInteractive && keyId === undefined) {
      throw new EasCommandError(
        'The KEY-ID argument is required in non-interactive mode, because a new push key needs a login with an Apple ID. Use the ID of a push key on EAS, or add one with eas credentials:ios:push-key:add --p8-path.'
      );
    }

    const commandContext = await this.getContextAsync(CredentialsIosPushKeySet, {
      nonInteractive,
      withServerSideEnvironment: null,
    });
    const { ctx, targets } = await createIosAppContextAsync(commandContext, {
      profileNameFromFlag: flags.profile,
      nonInteractive,
    });
    const target = await selectTargetAsync(targets, {
      targetNameFromFlag: flags.target,
      nonInteractive,
    });
    const app = await getAppLookupParamsFromContextAsync(ctx, target);

    if (keyId === undefined) {
      await ctx.bestEffortAppStoreAuthenticateAsync();
      await new SetUpPushKey(app).runAsync(ctx);
      return;
    }
    const [pushKey] = await getPushKeysByKeyIdAsync(ctx, app.account, keyId);
    await new AssignPushKey(app).runAsync(ctx, pushKey);

    if (json) {
      printJsonOnlyOutput(buildPushKeyJson(pushKey), { preserveNulls: true });
    }
  }
}
