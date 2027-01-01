import fs from 'fs-extra';
import { vol } from 'memfs';
import path from 'path';

import { getMockOclifConfig } from '../../../../../__tests__/commands/utils';
import {
  testAndroidAppCredentialsFragment,
  testAndroidBuildCredentialsFragment,
  testJksAndroidKeystoreFragment,
  testKeystore,
  testKeystore2,
} from '../../../../../credentials/__tests__/fixtures-android';
import {
  jester,
  testAppJson,
  testAppQueryByIdResponse,
  testProjectId,
} from '../../../../../credentials/__tests__/fixtures-constants';
import { AndroidAppCredentialsQuery } from '../../../../../credentials/android/api/graphql/queries/AndroidAppCredentialsQuery';
import { AndroidAppBuildCredentialsFragment } from '../../../../../graphql/generated';
import { AppQuery } from '../../../../../graphql/queries/AppQuery';
import { EnvironmentVariablesQuery } from '../../../../../graphql/queries/EnvironmentVariablesQuery';
import Log from '../../../../../log';
import { confirmAsync } from '../../../../../prompts';
import { enableJsonOutput, printJsonOnlyOutput } from '../../../../../utils/json';
import CredentialsAndroidKeystoreDownload from '../download';

jest.mock('fs');
jest.mock('../../../../../credentials/android/api/graphql/queries/AndroidAppCredentialsQuery');
jest.mock('../../../../../graphql/queries/AppQuery');
jest.mock('../../../../../graphql/queries/EnvironmentVariablesQuery');
jest.mock('../../../../../log');
jest.mock('../../../../../prompts');
jest.mock('../../../../../utils/json');

const uploadKey: AndroidAppBuildCredentialsFragment = {
  ...testAndroidBuildCredentialsFragment,
  id: 'upload-key-id',
  name: 'upload-key',
  isDefault: false,
  androidKeystore: { ...testJksAndroidKeystoreFragment, ...testKeystore2 },
};

describe(CredentialsAndroidKeystoreDownload, () => {
  const mockConfig = getMockOclifConfig();

  beforeEach(() => {
    jest.clearAllMocks();
    vol.reset();
    vol.fromJSON({ 'eas.json': JSON.stringify({ build: { production: {} } }) });
    jest.mocked(AppQuery.byIdAsync).mockResolvedValue(testAppQueryByIdResponse);
    jest.mocked(EnvironmentVariablesQuery.byAppIdWithSensitiveAsync).mockResolvedValue([]);
    jest
      .mocked(AndroidAppCredentialsQuery.withCommonFieldsByApplicationIdentifierAsync)
      .mockResolvedValue({
        ...testAndroidAppCredentialsFragment,
        androidAppBuildCredentialsList: [uploadKey, testAndroidBuildCredentialsFragment],
      });
  });

  function createCommand(argv: string[]): CredentialsAndroidKeystoreDownload {
    const command = new CredentialsAndroidKeystoreDownload(argv, mockConfig);
    const projectConfig = { exp: testAppJson, projectId: testProjectId, projectDir: '.' };
    // @ts-expect-error
    jest.spyOn(command, 'getContextAsync').mockReturnValue({
      loggedIn: { actor: jester, graphqlClient: {} },
      getDynamicPrivateProjectConfigAsync: async () => projectConfig,
      analytics: {},
      vcsClient: {},
    });
    return command;
  }

  it('saves the default keystore without its passwords in the output', async () => {
    await createCommand(['--non-interactive']).runAsync();

    expect(await fs.readFile('@jester__testApp.jks', 'base64')).toBe(testKeystore.keystore);
    expect((await fs.stat('@jester__testApp.jks')).mode & 0o777).toBe(0o600);
    expect(Log.succeed).toHaveBeenCalledWith(
      `Downloaded the keystore of "Google App Store Build Credentials" to ${path.resolve('@jester__testApp.jks')}`
    );
    expect(Log.log).not.toHaveBeenCalledWith(expect.stringContaining('Keystore password'));
    expect(confirmAsync).not.toHaveBeenCalled();
  });

  it('saves the keystore with the name to the output path and keeps the existing file', async () => {
    vol.fromJSON({ 'keys/upload.jks': 'existing file' });

    await createCommand(['upload-key', '--output', 'keys/upload.jks', '--json']).runAsync();

    expect(await fs.readFile('keys/upload.jks', 'base64')).toBe(testKeystore2.keystore);
    expect(await fs.readFile('keys/upload_OLD_1.jks', 'utf8')).toBe('existing file');
    expect(enableJsonOutput).toHaveBeenCalled();
    expect(printJsonOnlyOutput).toHaveBeenCalledWith(
      {
        name: 'upload-key',
        isDefault: false,
        keystore: {
          type: 'JKS',
          keyAlias: testKeystore2.keyAlias,
          md5CertificateFingerprint: 'test-md5',
          sha1CertificateFingerprint: 'test-sha1',
          sha256CertificateFingerprint: 'test-sha256',
          updatedAt: testJksAndroidKeystoreFragment.updatedAt,
        },
        outputPath: path.resolve('keys/upload.jks'),
      },
      { preserveNulls: true }
    );
  });

  it('fails if the output path is a directory and does not rename it', async () => {
    vol.fromJSON({ 'keys/upload.jks': 'existing file' });

    await expect(createCommand(['upload-key', '--output', 'keys']).runAsync()).rejects.toThrow(
      `${path.resolve('keys')} is a directory.`
    );
    expect(await fs.readFile('keys/upload.jks', 'utf8')).toBe('existing file');
  });

  it('shows the passwords only in the JSON output with --json and --show-secrets', async () => {
    await createCommand(['upload-key', '--json', '--show-secrets']).runAsync();

    expect(enableJsonOutput).toHaveBeenCalled();
    expect(printJsonOnlyOutput).toHaveBeenCalledWith(
      expect.objectContaining({
        keystorePassword: testKeystore2.keystorePassword,
        keyPassword: testKeystore2.keyPassword,
      }),
      { preserveNulls: true }
    );
    expect(Log.log).not.toHaveBeenCalledWith(expect.stringContaining('Keystore password'));
  });

  it('shows the passwords in the text with --show-secrets', async () => {
    await createCommand(['--non-interactive', '--show-secrets']).runAsync();

    expect(Log.log).toHaveBeenCalledWith(expect.stringContaining(testKeystore.keystorePassword));
  });

  it('uses the only keystore without a name if it is not the default', async () => {
    jest
      .mocked(AndroidAppCredentialsQuery.withCommonFieldsByApplicationIdentifierAsync)
      .mockResolvedValue({
        ...testAndroidAppCredentialsFragment,
        androidAppBuildCredentialsList: [uploadKey],
      });

    await createCommand(['--non-interactive']).runAsync();

    expect(await fs.readFile('@jester__testApp.jks', 'base64')).toBe(testKeystore2.keystore);
  });

  it('fails with an empty name and does not use the default keystore', async () => {
    await expect(createCommand(['']).runAsync()).rejects.toThrow(
      'test.com.app has no build credentials with the name "" and a keystore.'
    );
  });

  it('fails without a name if no keystore is the default', async () => {
    jest
      .mocked(AndroidAppCredentialsQuery.withCommonFieldsByApplicationIdentifierAsync)
      .mockResolvedValue({
        ...testAndroidAppCredentialsFragment,
        androidAppBuildCredentialsList: [
          uploadKey,
          { ...uploadKey, id: 'other-id', name: 'other-key' },
        ],
      });

    await expect(createCommand(['--non-interactive']).runAsync()).rejects.toThrow(
      'test.com.app has no default keystore. Available names: upload-key, other-key.'
    );
  });
});
