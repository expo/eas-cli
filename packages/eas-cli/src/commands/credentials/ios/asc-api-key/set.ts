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
import {
  AppStoreApiKeyPurpose,
  getAscApiKeysByKeyIdAsync,
} from '../../../../credentials/ios/actions/AscApiKeyUtils';
import { AssignAscApiKey } from '../../../../credentials/ios/actions/AssignAscApiKey';
import {
  getAppLookupParamsFromContextAsync,
  selectTargetAsync,
} from '../../../../credentials/ios/actions/BuildCredentialsUtils';
import { SetUpAscApiKey } from '../../../../credentials/ios/actions/SetUpAscApiKey';
import { buildAscApiKeyJson } from '../../../../credentials/ios/utils/formatCredentials';
import { enableJsonOutput, printJsonOnlyOutput } from '../../../../utils/json';

export default class CredentialsIosAscApiKeySet extends EasCommand {
  static override description =
    'set the App Store Connect API Key that EAS Submit uses for an iOS app';

  static override args = {
    'key-id': Args.string({
      description:
        'ID of an App Store Connect API Key on EAS. Required in non-interactive mode. Without it, the command asks for a key only if the app has none for EAS Submit. If the app has one, the command changes nothing.',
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
    } = await this.parse(CredentialsIosAscApiKeySet);
    const { json, nonInteractive } = resolveNonInteractiveAndJsonFlags(flags);
    if (json) {
      enableJsonOutput();
    }
    if (nonInteractive && keyId === undefined) {
      throw new EasCommandError(
        'The KEY-ID argument is required in non-interactive mode, because a new key needs a login with an Apple ID. Use the ID of an App Store Connect API Key on EAS, or add one with eas credentials:ios:asc-api-key:add --p8-path.'
      );
    }

    const commandContext = await this.getContextAsync(CredentialsIosAscApiKeySet, {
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
      await new SetUpAscApiKey(app, AppStoreApiKeyPurpose.SUBMISSION_SERVICE).runAsync(ctx);
      return;
    }
    const [ascApiKey] = await getAscApiKeysByKeyIdAsync(ctx, app.account, keyId);
    await new AssignAscApiKey(app).runAsync(
      ctx,
      ascApiKey,
      AppStoreApiKeyPurpose.SUBMISSION_SERVICE
    );

    if (json) {
      printJsonOnlyOutput(buildAscApiKeyJson(ascApiKey), { preserveNulls: true });
    }
  }
}
