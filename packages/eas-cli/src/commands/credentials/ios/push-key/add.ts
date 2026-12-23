import { Flags } from '@oclif/core';
import fs from 'fs-extra';

import EasCommand from '../../../../commandUtils/EasCommand';
import { EasCommandError } from '../../../../commandUtils/errors';
import {
  EasBuildProfileFlag,
  EasIosTargetForSetFlag,
  EasNonInteractiveAndJsonFlags,
  resolveNonInteractiveAndJsonFlags,
} from '../../../../commandUtils/flags';
import { createIosAppContextAsync } from '../../../../credentials/createContext';
import { AssignPushKey } from '../../../../credentials/ios/actions/AssignPushKey';
import {
  getAppLookupParamsFromContextAsync,
  selectTargetAsync,
} from '../../../../credentials/ios/actions/BuildCredentialsUtils';
import { CreatePushKey } from '../../../../credentials/ios/actions/CreatePushKey';
import { buildPushKeyJson } from '../../../../credentials/ios/utils/formatCredentials';
import Log from '../../../../log';
import { enableJsonOutput, printJsonOnlyOutput } from '../../../../utils/json';

export default class CredentialsIosPushKeyAdd extends EasCommand {
  static override description =
    'add a push key to the account of the project\n\n' +
    'Without --p8-path, the command can create the push key on Apple. This needs a login with an Apple ID, so it is not possible in non-interactive mode.';

  static override flags = {
    'p8-path': Flags.string({
      description: 'Path to the .p8 file of a push key from Apple',
      dependsOn: ['key-id', 'apple-team-id'],
    }),
    'key-id': Flags.string({
      description: 'ID of the push key in the .p8 file',
      dependsOn: ['p8-path'],
    }),
    'apple-team-id': Flags.string({
      description: 'ID of the Apple team that owns the push key in the .p8 file',
      dependsOn: ['p8-path'],
    }),
    set: Flags.boolean({
      description: 'Also set it as the push key of the app',
    }),
    ...EasBuildProfileFlag,
    ...EasIosTargetForSetFlag,
    ...EasNonInteractiveAndJsonFlags,
  };

  static override contextDefinition = {
    ...this.ContextOptions.LoggedIn,
    ...this.ContextOptions.DynamicProjectConfig,
    ...this.ContextOptions.Analytics,
    ...this.ContextOptions.Vcs,
  };

  async runAsync(): Promise<void> {
    const { flags } = await this.parse(CredentialsIosPushKeyAdd);
    const { 'p8-path': p8Path, 'key-id': apnsKeyId, 'apple-team-id': teamId } = flags;
    const { json, nonInteractive } = resolveNonInteractiveAndJsonFlags(flags);
    if (json) {
      enableJsonOutput();
    }
    if (nonInteractive && p8Path === undefined) {
      throw new EasCommandError(
        '--p8-path is required in non-interactive mode, because a new push key needs a login with an Apple ID. Create the push key on the Apple Developer Portal, and use --p8-path, --key-id and --apple-team-id.'
      );
    }
    if (apnsKeyId === '' || teamId === '') {
      throw new EasCommandError('--key-id and --apple-team-id cannot be empty.');
    }
    const existingPushKey =
      p8Path !== undefined && apnsKeyId !== undefined && teamId !== undefined
        ? { apnsKeyP8: await fs.readFile(p8Path, 'utf8'), apnsKeyId, teamId }
        : null;

    const commandContext = await this.getContextAsync(CredentialsIosPushKeyAdd, {
      nonInteractive,
      withServerSideEnvironment: null,
    });
    const { ctx, app, targets } = await createIosAppContextAsync(commandContext, {
      profileNameFromFlag: flags.profile,
      nonInteractive,
    });
    // Select the target first, so that a wrong --target fails before the upload
    const target = flags.set
      ? await selectTargetAsync(targets, { targetNameFromFlag: flags.target, nonInteractive })
      : null;

    if (!existingPushKey) {
      await ctx.bestEffortAppStoreAuthenticateAsync();
    }
    const createPushKeyAction = new CreatePushKey(app.account);
    const pushKey = existingPushKey
      ? await createPushKeyAction.runWithPushKeyAsync(ctx, existingPushKey)
      : await createPushKeyAction.runAsync(ctx);
    Log.succeed(`Added the push key "${pushKey.keyIdentifier}" to the account ${app.account.name}`);
    if (target) {
      const appLookupParams = await getAppLookupParamsFromContextAsync(ctx, target);
      await new AssignPushKey(appLookupParams).runAsync(ctx, pushKey);
    }

    if (json) {
      printJsonOnlyOutput(buildPushKeyJson(pushKey), { preserveNulls: true });
    }
  }
}
