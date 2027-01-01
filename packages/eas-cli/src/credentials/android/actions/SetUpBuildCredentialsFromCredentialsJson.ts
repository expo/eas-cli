import {
  canCopyLegacyCredentialsAsync,
  promptUserAndCopyLegacyCredentialsAsync,
} from './BuildCredentialsUtils';
import { BackupKeystore, KeystoreBackup } from './DownloadKeystore';
import { EasCommandError } from '../../../commandUtils/errors';
import {
  AndroidAppBuildCredentialsFragment,
  AndroidKeystoreType,
} from '../../../graphql/generated';
import Log from '../../../log';
import { confirmAsync } from '../../../prompts';
import { CredentialsContext } from '../../context';
import { readAndroidCredentialsAsync } from '../../credentialsJson/read';
import {
  SelectAndroidBuildCredentials,
  SelectAndroidBuildCredentialsResultType,
} from '../../manager/SelectAndroidBuildCredentials';
import { AppLookupParams } from '../api/GraphqlClient';
import { getKeystoreWithType, validateKeystore } from '../utils/keystoreNew';

export class SetUpBuildCredentialsFromCredentialsJson {
  constructor(
    private readonly app: AppLookupParams,
    private readonly name?: string
  ) {}

  /**
   * In interactive mode, it asks before it replaces a keystore, and without a name it asks for the
   * build credentials. Returns `null` if the user says no.
   */
  async runAsync(ctx: CredentialsContext): Promise<{
    buildCredentials: AndroidAppBuildCredentialsFragment;
    backup: KeystoreBackup | null;
  } | null> {
    let localCredentials;
    try {
      localCredentials = await readAndroidCredentialsAsync(ctx.projectDir);
    } catch (error) {
      Log.error(
        'Reading credentials from credentials.json failed. Make sure this file is correct and all credentials are present there.'
      );
      throw error;
    }

    const providedKeystoreWithType = getKeystoreWithType(localCredentials.keystore);
    const isUnknownKeystore = providedKeystoreWithType.type === AndroidKeystoreType.Unknown;
    if (ctx.nonInteractive) {
      if (isUnknownKeystore) {
        throw new EasCommandError(
          'The keystore in credentials.json cannot be parsed. Check the keystore file and its password.'
        );
      }
      validateKeystore(providedKeystoreWithType);
    }

    // The menu did this already. A command must do it before it creates the first EAS record.
    if (await canCopyLegacyCredentialsAsync(ctx, this.app)) {
      await promptUserAndCopyLegacyCredentialsAsync(ctx, this.app);
    }

    const select = new SelectAndroidBuildCredentials(this.app);
    const selectBuildCredentialsResult =
      this.name !== undefined || ctx.nonInteractive
        ? await select.runWithNameAsync(ctx, this.name)
        : await select.runAsync(ctx);
    let backup: KeystoreBackup | null = null;
    if (
      selectBuildCredentialsResult.resultType ===
        SelectAndroidBuildCredentialsResultType.EXISTING_CREDENTIALS &&
      selectBuildCredentialsResult.result.androidKeystore
    ) {
      const buildCredentials = selectBuildCredentialsResult.result;
      if (!ctx.nonInteractive) {
        const confirmOverwrite = await confirmAsync({
          message: `The build configuration ${buildCredentials.name} already has a keystore configured. Overwrite?`,
        });
        if (!confirmOverwrite) {
          return null;
        }
      }
      backup = await new BackupKeystore(this.app).runAsync(ctx, buildCredentials);
    }

    if (isUnknownKeystore) {
      const confirmKeystoreIsSketchy = await confirmAsync({
        message: `The keystore you provided could not be parsed and may be corrupt. Proceed anyway?`,
      });
      if (!confirmKeystoreIsSketchy) {
        return null;
      }
    }
    const keystoreFragment = await ctx.android.createKeystoreAsync(
      ctx.graphqlClient,
      this.app.account,
      providedKeystoreWithType
    );
    let buildCredentials: AndroidAppBuildCredentialsFragment;
    if (
      selectBuildCredentialsResult.resultType ===
      SelectAndroidBuildCredentialsResultType.CREATE_REQUEST
    ) {
      buildCredentials = await ctx.android.createAndroidAppBuildCredentialsAsync(
        ctx.graphqlClient,
        this.app,
        {
          ...selectBuildCredentialsResult.result,
          androidKeystoreId: keystoreFragment.id,
        }
      );
    } else {
      buildCredentials = await ctx.android.updateAndroidAppBuildCredentialsAsync(
        ctx.graphqlClient,
        selectBuildCredentialsResult.result,
        {
          androidKeystoreId: keystoreFragment.id,
        }
      );
    }
    Log.succeed('Keystore updated');
    return { buildCredentials, backup };
  }
}
