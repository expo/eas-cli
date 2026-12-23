import chalk from 'chalk';

import {
  AndroidAppBuildCredentialsFragment,
  AndroidKeystoreFragment,
} from '../../../graphql/generated';
import Log from '../../../log';
import { confirmAsync } from '../../../prompts';
import { writePrivateFileAsync } from '../../../utils/files';
import { CredentialsContext } from '../../context';
import { AppLookupParams, formatProjectFullName } from '../api/GraphqlClient';
import { displayAndroidKeystore } from '../utils/printCredentials';

interface DownloadKeystoreOptions {
  app: AppLookupParams;
  displaySensitiveInformation?: boolean;
  outputPath?: string;
}

export class DownloadKeystore {
  constructor(private readonly options: DownloadKeystoreOptions) {}

  /** Saves the keystore in a file and returns the absolute path of the file. */
  public async runAsync(
    ctx: CredentialsContext,
    keystore: AndroidKeystoreFragment
  ): Promise<string> {
    let displaySensitiveInformation = this.options?.displaySensitiveInformation;
    if (displaySensitiveInformation === undefined && !ctx.nonInteractive) {
      displaySensitiveInformation = await confirmAsync({
        message: 'Do you want to display the sensitive information of the Android Keystore?',
      });
    }
    const projectFullName = formatProjectFullName(this.options.app);
    const keystorePath = this.options?.outputPath ?? `${projectFullName.replace('/', '__')}.jks`;

    Log.log(`Saving Keystore to ${keystorePath}`);
    const absolutePath = await writePrivateFileAsync(
      keystorePath,
      Buffer.from(keystore.keystore, 'base64')
    );

    // non-sensitive information
    displayAndroidKeystore(keystore);

    if (displaySensitiveInformation) {
      const keyPasswordLine = keystore.keyPassword
        ? `\n    Key password:      ${chalk.bold(keystore.keyPassword)}`
        : '';
      Log.newLine();
      Log.log(`Sensitive Keystore information:
    Keystore password: ${chalk.bold(keystore.keystorePassword)}
    Key alias:         ${chalk.bold(keystore.keyAlias)}${keyPasswordLine}

    Path to Keystore:  ${keystorePath}
      `);
    }
    Log.newLine();
    return absolutePath;
  }
}

export class BackupKeystore {
  constructor(private readonly app: AppLookupParams) {}

  public async runAsync(
    ctx: CredentialsContext,
    buildCredentials: AndroidAppBuildCredentialsFragment
  ): Promise<void> {
    if (!buildCredentials.androidKeystore) {
      return;
    }
    const projectFullName = formatProjectFullName(this.app);
    Log.warn('Backing up your old Android Keystore now...');
    await new DownloadKeystore({
      app: this.app,
      outputPath: `${projectFullName}.bak.jks`.replace('/', '__'),
      displaySensitiveInformation: true,
    }).runAsync(ctx, buildCredentials.androidKeystore);
  }
}
