import { vol } from 'memfs';

import { getMockOclifConfig } from '../../../../../__tests__/commands/utils';
import {
  testAndroidAppCredentialsFragment,
  testAndroidBuildCredentialsFragment,
  testJksAndroidKeystoreFragment,
  testKeystore,
  testKeystore2,
  testLegacyAndroidAppCredentialsFragment,
  testLegacyAndroidBuildCredentialsFragment,
} from '../../../../../credentials/__tests__/fixtures-android';
import {
  jester,
  testAppJson,
  testAppQueryByIdResponse,
  testProjectId,
} from '../../../../../credentials/__tests__/fixtures-constants';
import * as AndroidGraphqlClient from '../../../../../credentials/android/api/GraphqlClient';
import { generateRandomKeystoreAsync } from '../../../../../credentials/android/utils/keystore';
import { AndroidKeystoreType } from '../../../../../graphql/generated';
import { AppQuery } from '../../../../../graphql/queries/AppQuery';
import { EnvironmentVariablesQuery } from '../../../../../graphql/queries/EnvironmentVariablesQuery';
import { enableJsonOutput, printJsonOnlyOutput } from '../../../../../utils/json';
import CredentialsAndroidKeystoreAdd from '../add';

jest.mock('fs');
jest.mock('../../../../../credentials/android/api/GraphqlClient');
jest.mock('../../../../../credentials/android/utils/keystore');
jest.mock('../../../../../graphql/queries/AppQuery');
jest.mock('../../../../../graphql/queries/EnvironmentVariablesQuery');
jest.mock('../../../../../log');
jest.mock('../../../../../ora');
jest.mock('../../../../../prompts');
jest.mock('../../../../../utils/json');

const uploadKey = {
  ...testAndroidBuildCredentialsFragment,
  id: 'upload-key-id',
  name: 'upload-key',
  isDefault: false,
};
const generatedKeystore = { ...testKeystore, type: AndroidKeystoreType.Jks };

describe(CredentialsAndroidKeystoreAdd, () => {
  const mockConfig = getMockOclifConfig();

  beforeEach(() => {
    jest.clearAllMocks();
    vol.reset();
    vol.fromJSON({ 'eas.json': JSON.stringify({ build: { production: {} } }) });
    vol.writeFileSync('upload.jks', Buffer.from(testKeystore2.keystore, 'base64'));
    jest.mocked(AppQuery.byIdAsync).mockResolvedValue(testAppQueryByIdResponse);
    jest.mocked(EnvironmentVariablesQuery.byAppIdWithSensitiveAsync).mockResolvedValue([]);
    jest.mocked(generateRandomKeystoreAsync).mockResolvedValue(generatedKeystore);
    jest
      .mocked(AndroidGraphqlClient.getAndroidAppCredentialsWithCommonFieldsAsync)
      .mockResolvedValue(testAndroidAppCredentialsFragment);
    jest
      .mocked(AndroidGraphqlClient.getAndroidAppBuildCredentialsListAsync)
      .mockResolvedValue([testAndroidBuildCredentialsFragment]);
    jest
      .mocked(AndroidGraphqlClient.createKeystoreAsync)
      .mockResolvedValue({ ...testJksAndroidKeystoreFragment, id: 'new-keystore-id' });
    jest
      .mocked(AndroidGraphqlClient.createAndroidAppBuildCredentialsAsync)
      .mockResolvedValue(uploadKey);
  });

  function createCommand(argv: string[]): CredentialsAndroidKeystoreAdd {
    const command = new CredentialsAndroidKeystoreAdd(argv, mockConfig);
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

  it('adds the keystore from a file and keeps the default keystore', async () => {
    await createCommand([
      '--keystore-path=upload.jks',
      `--key-alias=${testKeystore2.keyAlias}`,
      `--keystore-password=${testKeystore2.keystorePassword}`,
      `--key-password=${testKeystore2.keyPassword}`,
      '--name=upload-key',
      '--json',
    ]).runAsync();

    expect(AndroidGraphqlClient.createKeystoreAsync).toHaveBeenCalledWith({}, jester.accounts[0], {
      ...testKeystore2,
      type: AndroidKeystoreType.Jks,
    });
    expect(AndroidGraphqlClient.createAndroidAppBuildCredentialsAsync).toHaveBeenCalledWith(
      {},
      expect.objectContaining({ androidApplicationIdentifier: 'test.com.app' }),
      { name: 'upload-key', isDefault: false, androidKeystoreId: 'new-keystore-id' }
    );
    expect(enableJsonOutput).toHaveBeenCalled();
    expect(printJsonOnlyOutput).toHaveBeenCalledWith(
      {
        name: 'upload-key',
        isDefault: false,
        keystore: {
          type: 'JKS',
          keyAlias: testJksAndroidKeystoreFragment.keyAlias,
          md5CertificateFingerprint: 'test-md5',
          sha1CertificateFingerprint: 'test-sha1',
          sha256CertificateFingerprint: 'test-sha256',
          updatedAt: testJksAndroidKeystoreFragment.updatedAt,
        },
      },
      { preserveNulls: true }
    );
  });

  it('generates the default keystore of an app that has none', async () => {
    jest
      .mocked(AndroidGraphqlClient.getAndroidAppBuildCredentialsListAsync)
      .mockResolvedValue([{ ...testAndroidBuildCredentialsFragment, androidKeystore: null }]);
    jest
      .mocked(AndroidGraphqlClient.createAndroidAppBuildCredentialsAsync)
      .mockResolvedValue({ ...uploadKey, isDefault: true });

    await createCommand(['--non-interactive']).runAsync();

    expect(AndroidGraphqlClient.createKeystoreAsync).toHaveBeenCalledWith(
      {},
      jester.accounts[0],
      generatedKeystore
    );
    expect(AndroidGraphqlClient.createAndroidAppBuildCredentialsAsync).toHaveBeenCalledWith(
      {},
      expect.anything(),
      {
        name: expect.stringContaining('Build Credentials '),
        isDefault: true,
        androidKeystoreId: 'new-keystore-id',
      }
    );
  });

  it('uses the build credentials with the name if they have no keystore', async () => {
    const uploadKeyWithoutKeystore = { ...uploadKey, androidKeystore: null };
    jest
      .mocked(AndroidGraphqlClient.getAndroidAppBuildCredentialsListAsync)
      .mockResolvedValue([testAndroidBuildCredentialsFragment, uploadKeyWithoutKeystore]);
    jest
      .mocked(AndroidGraphqlClient.updateAndroidAppBuildCredentialsAsync)
      .mockResolvedValue(uploadKey);
    jest
      .mocked(AndroidGraphqlClient.setDefaultAndroidAppBuildCredentialsAsync)
      .mockResolvedValue({ ...uploadKey, isDefault: true });

    await createCommand(['--name=upload-key', '--set', '--non-interactive']).runAsync();

    expect(AndroidGraphqlClient.updateAndroidAppBuildCredentialsAsync).toHaveBeenCalledWith(
      {},
      uploadKeyWithoutKeystore,
      { androidKeystoreId: 'new-keystore-id' }
    );
    expect(AndroidGraphqlClient.setDefaultAndroidAppBuildCredentialsAsync).toHaveBeenCalledWith(
      {},
      uploadKey
    );
    expect(AndroidGraphqlClient.createAndroidAppBuildCredentialsAsync).not.toHaveBeenCalled();
  });

  it('does not replace the keystore of existing build credentials', async () => {
    jest
      .mocked(AndroidGraphqlClient.getAndroidAppBuildCredentialsListAsync)
      .mockResolvedValue([uploadKey]);

    await expect(
      createCommand(['--name=upload-key', '--non-interactive']).runAsync()
    ).rejects.toThrow('The build credentials "upload-key" already have a keystore.');
    expect(AndroidGraphqlClient.createKeystoreAsync).not.toHaveBeenCalled();
  });

  it('copies the classic keystore before it adds the new one', async () => {
    jest
      .mocked(AndroidGraphqlClient.getAndroidAppCredentialsWithCommonFieldsAsync)
      .mockResolvedValue(null);
    jest
      .mocked(AndroidGraphqlClient.getLegacyAndroidAppCredentialsWithCommonFieldsAsync)
      .mockResolvedValue({ ...testLegacyAndroidAppCredentialsFragment, androidFcm: null });
    jest
      .mocked(AndroidGraphqlClient.getLegacyAndroidAppBuildCredentialsAsync)
      .mockResolvedValue(testLegacyAndroidBuildCredentialsFragment);
    jest
      .mocked(generateRandomKeystoreAsync)
      .mockResolvedValue({ ...testKeystore2, type: AndroidKeystoreType.Jks });

    await createCommand(['--non-interactive']).runAsync();

    expect(AndroidGraphqlClient.createKeystoreAsync).toHaveBeenNthCalledWith(
      1,
      {},
      jester.accounts[0],
      expect.objectContaining(testKeystore)
    );
    expect(AndroidGraphqlClient.createKeystoreAsync).toHaveBeenNthCalledWith(
      2,
      {},
      jester.accounts[0],
      expect.objectContaining(testKeystore2)
    );
  });

  it('fails with an empty keystore path and does not generate a keystore', async () => {
    await expect(
      createCommand(['--keystore-path=', '--non-interactive']).runAsync()
    ).rejects.toThrow('--key-alias is required with --keystore-path.');
    expect(AndroidGraphqlClient.createKeystoreAsync).not.toHaveBeenCalled();
  });

  it('fails if the keystore password is not correct', async () => {
    await expect(
      createCommand([
        '--keystore-path=upload.jks',
        `--key-alias=${testKeystore2.keyAlias}`,
        '--keystore-password=wrong',
        '--non-interactive',
      ]).runAsync()
    ).rejects.toThrow('Cannot open the keystore.');
    expect(AndroidGraphqlClient.createKeystoreAsync).not.toHaveBeenCalled();
  });

  it('fails if the key alias or the keystore password is missing', async () => {
    await expect(createCommand(['--keystore-path=upload.jks']).runAsync()).rejects.toThrow(
      '--key-alias is required with --keystore-path.'
    );
    await expect(
      createCommand(['--keystore-path=upload.jks', '--key-alias=upload']).runAsync()
    ).rejects.toThrow('Set the environment variable EXPO_ANDROID_KEYSTORE_PASSWORD.');
  });
});
