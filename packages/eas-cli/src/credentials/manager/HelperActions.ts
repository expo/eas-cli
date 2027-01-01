import { Analytics } from '../../analytics/AnalyticsManager';
import { DynamicConfigContextFn } from '../../commandUtils/context/DynamicProjectConfigContextField';
import { ExpoGraphqlClient } from '../../commandUtils/context/contextUtils/createGraphqlClient';
import Log from '../../log';
import { pressAnyKeyToContinueAsync } from '../../prompts';
import { Actor } from '../../user/User';
import { Client } from '../../vcs/vcs';
import { CredentialsContext } from '../context';

/** What a credentials command gets from `getContextAsync`. */
export interface CredentialsCommandContext {
  loggedIn: { actor: Actor; graphqlClient: ExpoGraphqlClient };
  getDynamicPrivateProjectConfigAsync: DynamicConfigContextFn;
  analytics: Analytics;
  vcsClient: Client;
}

export interface Action<T = void> {
  commandContext: CredentialsCommandContext;
  runAsync(ctx: CredentialsContext): Promise<T>;
}

export interface ManageOptions {
  profileNameFromFlag?: string;
  /** Never ask. Instead of opening the menu, show the credentials and return. */
  nonInteractive?: boolean;
  json?: boolean;
}

export class PressAnyKeyToContinue {
  public async runAsync(): Promise<void> {
    Log.log('Press any key to continue...');
    await pressAnyKeyToContinueAsync();
    Log.newLine();
    Log.newLine();
  }
}
