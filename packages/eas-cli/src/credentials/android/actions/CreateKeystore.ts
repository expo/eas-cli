import { Analytics } from '../../../analytics/AnalyticsManager';
import { ExpoGraphqlClient } from '../../../commandUtils/context/contextUtils/createGraphqlClient';
import { EasCommandError } from '../../../commandUtils/errors';
import {
  AccountFragment,
  AndroidKeystoreFragment,
  AndroidKeystoreType,
} from '../../../graphql/generated';
import Log from '../../../log';
import { CredentialsContext } from '../../context';
import { askForUserProvidedAsync } from '../../utils/promptForCredentials';
import { Keystore, KeystoreWithType, keystoreSchema } from '../credentials';
import { generateRandomKeystoreAsync } from '../utils/keystore';
import { getKeystoreWithType, validateKeystore } from '../utils/keystoreNew';

export class CreateKeystore {
  constructor(private readonly account: AccountFragment) {}

  /** Without a given keystore, it asks for one in interactive mode, or generates one. */
  public async runAsync(
    ctx: CredentialsContext,
    givenKeystore?: Keystore
  ): Promise<AndroidKeystoreFragment> {
    const projectId = await ctx.getProjectIdAsync();
    const keystore = givenKeystore
      ? this.checkGivenKeystore(givenKeystore)
      : await this.provideOrGenerateAsync(
          ctx.graphqlClient,
          ctx.analytics,
          projectId,
          ctx.nonInteractive
        );
    const keystoreFragment = await ctx.android.createKeystoreAsync(
      ctx.graphqlClient,
      this.account,
      keystore
    );
    Log.succeed('Created keystore');
    return keystoreFragment;
  }

  private checkGivenKeystore(givenKeystore: Keystore): KeystoreWithType {
    const keystore = getKeystoreWithType(givenKeystore);
    if (keystore.type === AndroidKeystoreType.Unknown) {
      throw new EasCommandError(
        'Cannot open the keystore. Check that the file is a JKS or PKCS#12 keystore, and that the keystore password is correct.'
      );
    }
    validateKeystore(keystore);
    return keystore;
  }

  private async provideOrGenerateAsync(
    graphqlClient: ExpoGraphqlClient,
    analytics: Analytics,
    projectId: string,
    nonInteractive = false
  ): Promise<KeystoreWithType> {
    if (!nonInteractive) {
      const providedKeystore = await askForUserProvidedAsync(keystoreSchema);
      if (providedKeystore) {
        const providedKeystoreWithType = getKeystoreWithType(providedKeystore);
        validateKeystore(providedKeystoreWithType);
        return providedKeystoreWithType;
      }
    }
    return await generateRandomKeystoreAsync(graphqlClient, analytics, projectId);
  }
}
