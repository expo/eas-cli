import { getAppLookupParamsFromContextAsync } from './android/actions/BuildCredentialsUtils';
import { AppLookupParams } from './android/api/GraphqlClient';
import { createAndroidProjectContextAsync } from './android/projectContext';
import { CredentialsContext } from './context';
import { CredentialsCommandContext } from './manager/HelperActions';
import { SelectPlatform } from './manager/SelectPlatform';
import EasCommand from '../commandUtils/EasCommand';
import { resolveNonInteractiveAndJsonFlags } from '../commandUtils/flags';
import { enableJsonOutput } from '../utils/json';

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
  protected async getAndroidAppContextAsync(flags: {
    profile?: string;
    json?: boolean;
    'non-interactive'?: boolean;
  }): Promise<{ ctx: CredentialsContext; app: AppLookupParams; json: boolean }> {
    const { json, nonInteractive } = resolveNonInteractiveAndJsonFlags(flags);
    if (json) {
      enableJsonOutput();
    }
    const { commandContext, projectDir } = await this.getCommandContextAsync({ nonInteractive });
    const { ctx, gradleContext } = await createAndroidProjectContextAsync(commandContext, {
      projectDir,
      profileName: flags.profile,
      nonInteractive,
    });
    return { ctx, app: await getAppLookupParamsFromContextAsync(ctx, gradleContext), json };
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
