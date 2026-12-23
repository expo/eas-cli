import chalk from 'chalk';
import fs from 'fs-extra';

import { AndroidAppBuildCredentialsFragment } from '../../../graphql/generated';
import Log from '../../../log';
import { confirmAsync } from '../../../prompts';
import { maybeRenameExistingFileAsync, saveCredentialsFileAsync } from '../../../utils/files';
import { CredentialsContext } from '../../context';
import { CredentialsJson } from '../../credentialsJson/types';
import { displayUntrackedFilesWarning, isFileUntrackedAsync } from '../../credentialsJson/update';
import { AppLookupParams, formatProjectFullName } from '../api/GraphqlClient';
import { displayAndroidKeystore } from '../utils/printCredentials';

interface DownloadKeystoreOptions {
  app: AppLookupParams;
  displaySensitiveInformation?: boolean;
  outputPath?: string;
}

export class DownloadKeystore {
  constructor(private readonly options: DownloadKeystoreOptions) {}

  /** Returns the absolute path of the new file, or `null` if the build credentials have no keystore. */
  public async runAsync(
    ctx: CredentialsContext,
    buildCredentials: AndroidAppBuildCredentialsFragment
  ): Promise<string | null> {
    const keystore = buildCredentials.androidKeystore;
    if (!keystore) {
      Log.warn(
        `There is no valid Keystore defined for build credentials: ${buildCredentials.name}`
      );
      return null;
    }

    let displaySensitiveInformation = this.options?.displaySensitiveInformation;
    if (displaySensitiveInformation === undefined && !ctx.nonInteractive) {
      displaySensitiveInformation = await confirmAsync({
        message: 'Do you want to display the sensitive information of the Android Keystore?',
      });
    }
    const projectFullName = formatProjectFullName(this.options.app);
    const keystorePath = this.options?.outputPath ?? `${projectFullName.replace('/', '__')}.jks`;

    Log.log(`Saving Keystore to ${keystorePath}`);
    const absolutePath = await saveCredentialsFileAsync(keystorePath, keystore.keystore);

    // non-sensitive information
    displayAndroidKeystore(keystore);

    if (displaySensitiveInformation) {
      Log.newLine();
      Log.log(`Sensitive Keystore information:
    Keystore password: ${chalk.bold(keystore.keystorePassword)}
    Key alias:         ${chalk.bold(keystore.keyAlias)}
    Key password:      ${chalk.bold(keystore.keyPassword)}

    Path to Keystore:  ${keystorePath}
      `);
    }
    Log.newLine();
    return absolutePath;
  }
}

export interface KeystoreBackup {
  keystorePath: string;
  credentialsJsonPath: string;
}

/**
 * Saves the keystore, and its passwords and key alias in the format of credentials.json. To restore
 * the keystore, put both files in the project root and rename the .json file to `credentials.json`.
 */
export class BackupKeystore {
  constructor(private readonly app: AppLookupParams) {}

  public async runAsync(
    ctx: CredentialsContext,
    buildCredentials: AndroidAppBuildCredentialsFragment
  ): Promise<KeystoreBackup | null> {
    const keystore = buildCredentials.androidKeystore;
    if (!keystore) {
      return null;
    }
    const basename = `${formatProjectFullName(this.app)}.${keystore.id}.bak`.replace('/', '__');
    const keystorePath = `${basename}.jks`;
    const credentialsJsonPath = `${basename}.json`;

    Log.warn('Backing up your old Android Keystore now...');
    await new DownloadKeystore({
      app: this.app,
      outputPath: keystorePath,
      displaySensitiveInformation: false,
    }).runAsync(ctx, buildCredentials);

    await maybeRenameExistingFileAsync(ctx.projectDir, credentialsJsonPath);
    Log.log(
      `Saving Keystore passwords and key alias to ${credentialsJsonPath} (credentials.json format)`
    );
    const credentialsJson: CredentialsJson = {
      android: {
        keystore: {
          keystorePath,
          keystorePassword: keystore.keystorePassword,
          keyAlias: keystore.keyAlias,
          keyPassword: keystore.keyPassword ?? undefined,
        },
      },
    };
    await fs.writeJson(credentialsJsonPath, credentialsJson, { spaces: 2, mode: 0o600 });

    const untrackedFilePaths = [];
    for (const filePath of [keystorePath, credentialsJsonPath]) {
      if (await isFileUntrackedAsync(filePath, ctx.vcsClient)) {
        untrackedFilePaths.push(filePath);
      }
    }
    displayUntrackedFilesWarning(untrackedFilePaths);
    return { keystorePath, credentialsJsonPath };
  }
}
