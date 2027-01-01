import fs from 'fs-extra';
import { vol } from 'memfs';

import { getMockOclifConfig } from '../../../../../__tests__/commands/utils';
import {
  testAndroidAppCredentialsFragment,
  testAndroidBuildCredentialsFragment,
  testJksAndroidKeystoreFragment,
  testKeystore,
} from '../../../../../credentials/__tests__/fixtures-android';
import {
  jester,
  testAppJson,
  testAppQueryByIdResponse,
  testProjectId,
} from '../../../../../credentials/__tests__/fixtures-constants';
import { AndroidKeystoreMutation } from '../../../../../credentials/android/api/graphql/mutations/AndroidKeystoreMutation';
import { AndroidAppCredentialsQuery } from '../../../../../credentials/android/api/graphql/queries/AndroidAppCredentialsQuery';
import { AppQuery } from '../../../../../graphql/queries/AppQuery';
import { EnvironmentVariablesQuery } from '../../../../../graphql/queries/EnvironmentVariablesQuery';
import Log from '../../../../../log';
import { confirmAsync } from '../../../../../prompts';
import { enableJsonOutput, printJsonOnlyOutput } from '../../../../../utils/json';
import CredentialsAndroidKeystoreDelete from '../delete';

jest.mock('fs');
jest.mock('../../../../../credentials/android/api/graphql/mutations/AndroidKeystoreMutation');
jest.mock('../../../../../credentials/android/api/graphql/queries/AndroidAppCredentialsQuery');
jest.mock('../../../../../graphql/queries/AppQuery');
jest.mock('../../../../../graphql/queries/EnvironmentVariablesQuery');
jest.mock('../../../../../log');
jest.mock('../../../../../prompts');
jest.mock('../../../../../utils/json');

const uploadKey = {
  ...testAndroidBuildCredentialsFragment,
  name: 'upload-key',
  isDefault: false,
  androidKeystore: { ...testJksAndroidKeystoreFragment, id: 'keystore-1' },
};

describe(CredentialsAndroidKeystoreDelete, () => {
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
        androidAppBuildCredentialsList: [testAndroidBuildCredentialsFragment, uploadKey],
      });
  });

  function createCommand(argv: string[]): CredentialsAndroidKeystoreDelete {
    const command = new CredentialsAndroidKeystoreDelete(argv, mockConfig);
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

  it('deletes the keystore without asking, after a backup in the format of credentials.json', async () => {
    await createCommand(['upload-key', '--non-interactive']).runAsync();

    expect(AndroidKeystoreMutation.deleteAndroidKeystoreAsync).toHaveBeenCalledTimes(1);
    expect(AndroidKeystoreMutation.deleteAndroidKeystoreAsync).toHaveBeenCalledWith(
      {},
      'keystore-1'
    );
    expect(await fs.readFile('@jester__testApp.keystore-1.bak.jks', 'base64')).toBe(
      testKeystore.keystore
    );
    expect(await fs.readJson('@jester__testApp.keystore-1.bak.json')).toEqual({
      android: {
        keystore: {
          keystorePath: '@jester__testApp.keystore-1.bak.jks',
          keystorePassword: testKeystore.keystorePassword,
          keyAlias: testKeystore.keyAlias,
          keyPassword: testKeystore.keyPassword,
        },
      },
    });
    expect((await fs.stat('@jester__testApp.keystore-1.bak.json')).mode & 0o777).toBe(0o600);
    expect(Log.log).not.toHaveBeenCalledWith(
      expect.stringContaining(testKeystore.keystorePassword)
    );
    expect(confirmAsync).not.toHaveBeenCalled();
  });

  it('prints the deleted keystore and the paths of the backup as JSON without secrets', async () => {
    await createCommand(['upload-key', '--json']).runAsync();

    expect(enableJsonOutput).toHaveBeenCalled();
    expect(printJsonOnlyOutput).toHaveBeenCalledWith(
      {
        deletedKeystores: [
          {
            name: 'upload-key',
            isDefault: false,
            keystore: {
              type: 'JKS',
              keyAlias: testKeystore.keyAlias,
              md5CertificateFingerprint: 'test-md5',
              sha1CertificateFingerprint: 'test-sha1',
              sha256CertificateFingerprint: 'test-sha256',
              updatedAt: testJksAndroidKeystoreFragment.updatedAt,
            },
            backup: {
              keystorePath: '@jester__testApp.keystore-1.bak.jks',
              credentialsJsonPath: '@jester__testApp.keystore-1.bak.json',
            },
          },
        ],
      },
      { preserveNulls: true }
    );
  });

  it('deletes all keystores that have the name', async () => {
    jest
      .mocked(AndroidAppCredentialsQuery.withCommonFieldsByApplicationIdentifierAsync)
      .mockResolvedValue({
        ...testAndroidAppCredentialsFragment,
        androidAppBuildCredentialsList: [
          uploadKey,
          {
            ...uploadKey,
            androidKeystore: { ...testJksAndroidKeystoreFragment, id: 'keystore-2' },
          },
        ],
      });

    await createCommand(['upload-key', '--non-interactive']).runAsync();

    expect(AndroidKeystoreMutation.deleteAndroidKeystoreAsync).toHaveBeenCalledWith(
      {},
      'keystore-1'
    );
    expect(AndroidKeystoreMutation.deleteAndroidKeystoreAsync).toHaveBeenCalledWith(
      {},
      'keystore-2'
    );
  });

  it('fails and deletes nothing if no keystore has the name', async () => {
    await expect(createCommand(['unknown', '--non-interactive']).runAsync()).rejects.toThrow(
      'test.com.app has no build credentials with the name "unknown" and a keystore.'
    );
    expect(AndroidKeystoreMutation.deleteAndroidKeystoreAsync).not.toHaveBeenCalled();
  });
});
