import { Platform } from '@expo/eas-build-job';

import { getAppLookupParamsFromContextAsync } from './android/actions/BuildCredentialsUtils';
import { AppLookupParams } from './android/api/GraphqlClient';
import { createAndroidProjectContextAsync } from './android/projectContext';
import { CredentialsContext } from './context';
import { resolveIosAppAndTargetsAsync } from './ios/projectContext';
import { App, Target } from './ios/types';
import { CredentialsCommandContext } from './manager/HelperActions';
import { SelectPlatform } from './manager/SelectPlatform';
import { ProjectContextOptions, createCredentialsContextAsync } from './projectContext';
import EasCommand from '../commandUtils/EasCommand';
import { resolveNonInteractiveAndJsonFlags } from '../commandUtils/flags';
import { enableJsonOutput } from '../utils/json';

interface Flags {
  profile?: string;
  json?: boolean;
  'non-interactive'?: boolean;
}

/** Base class of the credentials commands. It supplies the start that they share. */
export default abstract class CredentialsCommand extends EasCommand {
  static override contextDefinition = {
    ...this.ContextOptions.LoggedIn,
    ...this.ContextOptions.ProjectDir,
    ...this.ContextOptions.DynamicProjectConfig,
    ...this.ContextOptions.Analytics,
    ...this.ContextOptions.Vcs,
  };

  /** Opens the credentials menu. Without `platform`, the menu asks for the platform. */
  protected async openMenuAsync(platform?: string, profileName?: string): Promise<void> {
    const { commandContext, projectDir } = await this.getCommandContextAsync({
      nonInteractive: false,
    });
    await new SelectPlatform(
      commandContext.actor,
      commandContext.graphqlClient,
      commandContext.vcsClient,
      commandContext.analytics,
      await commandContext.getDynamicPrivateProjectConfigAsync(),
      commandContext.getDynamicPrivateProjectConfigAsync,
      projectDir,
      platform,
      profileName
    ).runAsync();
  }

  /**
   * Resolves the flags to the Android app that the command works on. With `--json`, this method also
   * sends all later logs to stderr, so that the command can print its result with
   * `printJsonOnlyOutput`.
   */
  protected async getAndroidAppContextAsync(
    flags: Flags
  ): Promise<{ ctx: CredentialsContext; app: AppLookupParams; json: boolean }> {
    const { commandContext, options, json } = await this.applyFlagsAsync(flags);
    const { ctx, gradleContext } = await createAndroidProjectContextAsync(commandContext, options);
    return { ctx, app: await getAppLookupParamsFromContextAsync(ctx, gradleContext), json };
  }

  /**
   * Does the same as `getAndroidAppContextAsync` for the iOS app and its targets. It never logs in to
   * Apple.
   */
  protected async getIosAppContextAsync(flags: Flags): Promise<{
    ctx: CredentialsContext;
    app: App;
    targets: Target[];
    json: boolean;
  }> {
    const { commandContext, options, json } = await this.applyFlagsAsync(flags);
    const { ctx, buildProfile } = await createCredentialsContextAsync(
      commandContext,
      Platform.IOS,
      options
    );
    const { app, targets } = await resolveIosAppAndTargetsAsync(ctx, buildProfile);
    return { ctx, app, targets, json };
  }

  private async applyFlagsAsync(flags: Flags): Promise<{
    commandContext: CredentialsCommandContext;
    options: ProjectContextOptions;
    json: boolean;
  }> {
    const { json, nonInteractive } = resolveNonInteractiveAndJsonFlags(flags);
    if (json) {
      enableJsonOutput();
    }
    const { commandContext, projectDir } = await this.getCommandContextAsync({ nonInteractive });
    return {
      commandContext,
      options: { projectDir, profileName: flags.profile, nonInteractive },
      json,
    };
  }

  private async getCommandContextAsync({ nonInteractive }: { nonInteractive: boolean }): Promise<{
    commandContext: CredentialsCommandContext;
    projectDir: string;
  }> {
    const { loggedIn, projectDir, ...context } = await this.getContextAsync(
      this.constructor as typeof CredentialsCommand,
      {
        nonInteractive,
        withServerSideEnvironment: null,
      }
    );
    return { commandContext: { ...loggedIn, ...context }, projectDir };
  }
}
