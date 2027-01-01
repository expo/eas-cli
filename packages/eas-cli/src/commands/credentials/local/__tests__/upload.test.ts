import { vol } from 'memfs';

import { getMockOclifConfig } from '../../../../__tests__/commands/utils';
import {
  testAndroidAppCredentialsFragment,
  testAndroidBuildCredentialsFragment,
  testJksAndroidKeystoreFragment,
  testKeystore,
  testKeystore2,
  testLegacyAndroidAppCredentialsFragment,
  testLegacyAndroidBuildCredentialsFragment,
} from '../../../../credentials/__tests__/fixtures-android';
import {
  jester,
  testAppJson,
  testAppQueryByIdResponse,
  testProjectId,
} from '../../../../credentials/__tests__/fixtures-constants';
import {
  testAppleAppIdentifierFragment,
  testAppleTeamFragment,
  testCommonIosAppCredentialsFragment,
  testDistCertFragmentNoDependencies,
  testIosAppBuildCredentialsFragment,
  testProvisioningProfileFragment,
  testTarget,
} from '../../../../credentials/__tests__/fixtures-ios';
import * as AndroidGraphqlClient from '../../../../credentials/android/api/GraphqlClient';
import * as IosGraphqlClient from '../../../../credentials/ios/api/GraphqlClient';
import { AndroidKeystoreType, IosDistributionType } from '../../../../graphql/generated';
import { AppQuery } from '../../../../graphql/queries/AppQuery';
import { EnvironmentVariablesQuery } from '../../../../graphql/queries/EnvironmentVariablesQuery';
import { resolveTargetsAsync } from '../../../../project/ios/target';
import { confirmAsync, promptAsync } from '../../../../prompts';
import { enableJsonOutput, printJsonOnlyOutput } from '../../../../utils/json';
import CredentialsLocalUpload from '../upload';

jest.mock('fs');
jest.mock('../../../../credentials/android/api/GraphqlClient');
jest.mock('../../../../credentials/ios/api/GraphqlClient');
jest.mock('../../../../graphql/queries/AppQuery');
jest.mock('../../../../graphql/queries/EnvironmentVariablesQuery');
jest.mock('../../../../log');
jest.mock('../../../../ora');
jest.mock('../../../../project/ios/target');
jest.mock('../../../../prompts');
jest.mock('../../../../utils/json');

const credentialsJson = {
  android: {
    keystore: {
      keystorePath: 'upload.jks',
      keystorePassword: testKeystore2.keystorePassword,
      keyAlias: testKeystore2.keyAlias,
      keyPassword: testKeystore2.keyPassword,
    },
  },
  ios: {
    testapp: {
      provisioningProfilePath: 'profile.mobileprovision',
      distributionCertificate: { path: 'cert.p12', password: 'cert-password' },
    },
  },
};
const backupPath = `@jester__testApp.${testJksAndroidKeystoreFragment.id}.bak`;
const uploadKey = {
  ...testAndroidBuildCredentialsFragment,
  id: 'upload-key-id',
  name: 'upload-key',
  isDefault: false,
};

describe(CredentialsLocalUpload, () => {
  const mockConfig = getMockOclifConfig();

  beforeEach(() => {
    jest.clearAllMocks();
    vol.reset();
    vol.fromJSON({
      'eas.json': JSON.stringify({ build: { production: {} } }),
      'credentials.json': JSON.stringify(credentialsJson),
      'profile.mobileprovision':
        '<plist version="1.0"><dict><key>TeamIdentifier</key><array><string>TEAM123456</string></array></dict></plist>',
      'cert.p12': 'certificate',
    });
    vol.writeFileSync('upload.jks', Buffer.from(testKeystore2.keystore, 'base64'));
    jest.mocked(AppQuery.byIdAsync).mockResolvedValue(testAppQueryByIdResponse);
    jest.mocked(EnvironmentVariablesQuery.byAppIdWithSensitiveAsync).mockResolvedValue([]);
    jest.mocked(AndroidGraphqlClient.formatProjectFullName).mockReturnValue('@jester/testApp');
    jest
      .mocked(AndroidGraphqlClient.getAndroidAppCredentialsWithCommonFieldsAsync)
      .mockResolvedValue(testAndroidAppCredentialsFragment);
    jest
      .mocked(AndroidGraphqlClient.getAndroidAppBuildCredentialsListAsync)
      .mockResolvedValue([uploadKey, testAndroidBuildCredentialsFragment]);
    jest
      .mocked(AndroidGraphqlClient.createKeystoreAsync)
      .mockResolvedValue({ ...testJksAndroidKeystoreFragment, id: 'new-keystore-id' });
    jest
      .mocked(AndroidGraphqlClient.updateAndroidAppBuildCredentialsAsync)
      .mockResolvedValue(testAndroidBuildCredentialsFragment);
    jest.mocked(resolveTargetsAsync).mockResolvedValue([testTarget]);
    jest
      .mocked(IosGraphqlClient.getIosAppCredentialsWithCommonFieldsAsync)
      .mockResolvedValue(testCommonIosAppCredentialsFragment);
    jest
      .mocked(IosGraphqlClient.createOrGetExistingAppleTeamAndUpdateNameIfChangedAsync)
      .mockResolvedValue(testAppleTeamFragment);
    jest
      .mocked(IosGraphqlClient.createDistributionCertificateAsync)
      .mockResolvedValue(testDistCertFragmentNoDependencies);
    jest
      .mocked(IosGraphqlClient.createOrGetExistingAppleAppIdentifierAsync)
      .mockResolvedValue(testAppleAppIdentifierFragment);
    jest
      .mocked(IosGraphqlClient.createProvisioningProfileAsync)
      .mockResolvedValue(testProvisioningProfileFragment);
    jest
      .mocked(IosGraphqlClient.createOrUpdateIosAppBuildCredentialsAsync)
      .mockResolvedValue(testIosAppBuildCredentialsFragment);
  });

  function createCommand(argv: string[]): CredentialsLocalUpload {
    const command = new CredentialsLocalUpload(argv, mockConfig);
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

  it('uploads the credentials of both platforms without asking and prints no secrets', async () => {
    await createCommand(['--platform=all', '--json']).runAsync();

    expect(AndroidGraphqlClient.createKeystoreAsync).toHaveBeenCalledWith({}, jester.accounts[0], {
      ...testKeystore2,
      type: AndroidKeystoreType.Jks,
    });
    expect(AndroidGraphqlClient.updateAndroidAppBuildCredentialsAsync).toHaveBeenCalledWith(
      {},
      testAndroidBuildCredentialsFragment,
      { androidKeystoreId: 'new-keystore-id' }
    );
    expect(IosGraphqlClient.createOrUpdateIosAppBuildCredentialsAsync).toHaveBeenCalledWith(
      {},
      expect.objectContaining({ bundleIdentifier: testTarget.bundleIdentifier }),
      {
        appleTeam: testAppleTeamFragment,
        appleAppIdentifierId: testAppleAppIdentifierFragment.id,
        iosDistributionType: IosDistributionType.AppStore,
        appleProvisioningProfileId: testProvisioningProfileFragment.id,
        appleDistributionCertificateId: testDistCertFragmentNoDependencies.id,
      }
    );
    expect(enableJsonOutput).toHaveBeenCalled();
    expect(printJsonOnlyOutput).toHaveBeenCalledWith(
      {
        android: expect.objectContaining({
          name: testAndroidBuildCredentialsFragment.name,
          backup: {
            keystorePath: `${backupPath}.jks`,
            credentialsJsonPath: `${backupPath}.json`,
          },
        }),
        ios: expect.objectContaining({ targets: expect.any(Array) }),
      },
      { preserveNulls: true }
    );
    expect(JSON.stringify(jest.mocked(printJsonOnlyOutput).mock.calls)).not.toMatch(
      /Password|certificateP12|"provisioningProfile":"/
    );
    expect(confirmAsync).not.toHaveBeenCalled();
    expect(promptAsync).not.toHaveBeenCalled();
  });

  it('saves the old keystore before it changes EAS', async () => {
    jest.mocked(AndroidGraphqlClient.createKeystoreAsync).mockRejectedValue(new Error('server'));

    await expect(createCommand(['-p', 'android', '--non-interactive']).runAsync()).rejects.toThrow(
      'server'
    );

    expect(vol.readFileSync(`${backupPath}.jks`, 'base64')).toBe(
      testJksAndroidKeystoreFragment.keystore
    );
    expect(vol.existsSync(`${backupPath}.json`)).toBe(true);
  });

  it('replaces the keystore of the named build credentials', async () => {
    await createCommand(['upload-key', '-p', 'android', '--non-interactive']).runAsync();

    expect(AndroidGraphqlClient.updateAndroidAppBuildCredentialsAsync).toHaveBeenCalledWith(
      {},
      uploadKey,
      { androidKeystoreId: 'new-keystore-id' }
    );
  });

  it('creates default build credentials for an app without credentials', async () => {
    jest.mocked(AndroidGraphqlClient.getAndroidAppBuildCredentialsListAsync).mockResolvedValue([]);
    jest
      .mocked(AndroidGraphqlClient.createAndroidAppBuildCredentialsAsync)
      .mockResolvedValue(testAndroidBuildCredentialsFragment);

    await createCommand(['-p', 'android', '--non-interactive']).runAsync();

    expect(AndroidGraphqlClient.createAndroidAppBuildCredentialsAsync).toHaveBeenCalledWith(
      {},
      expect.anything(),
      { name: expect.any(String), isDefault: true, androidKeystoreId: 'new-keystore-id' }
    );
  });

  it('creates build credentials with a new name', async () => {
    jest
      .mocked(AndroidGraphqlClient.createAndroidAppBuildCredentialsAsync)
      .mockResolvedValue(testAndroidBuildCredentialsFragment);

    await createCommand(['new-key', '-p', 'android', '--non-interactive']).runAsync();

    expect(AndroidGraphqlClient.createAndroidAppBuildCredentialsAsync).toHaveBeenCalledWith(
      {},
      expect.anything(),
      { name: 'new-key', isDefault: false, androidKeystoreId: 'new-keystore-id' }
    );
    expect(AndroidGraphqlClient.updateAndroidAppBuildCredentialsAsync).not.toHaveBeenCalled();
  });

  it('copies the classic keystore before it uploads the new one', async () => {
    jest
      .mocked(AndroidGraphqlClient.getAndroidAppCredentialsWithCommonFieldsAsync)
      .mockResolvedValue(null);
    jest
      .mocked(AndroidGraphqlClient.getLegacyAndroidAppCredentialsWithCommonFieldsAsync)
      .mockResolvedValue({ ...testLegacyAndroidAppCredentialsFragment, androidFcm: null });
    jest
      .mocked(AndroidGraphqlClient.getLegacyAndroidAppBuildCredentialsAsync)
      .mockResolvedValue(testLegacyAndroidBuildCredentialsFragment);

    await createCommand(['-p', 'android', '--non-interactive']).runAsync();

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

  it('changes nothing if the keystore cannot be parsed', async () => {
    vol.writeFileSync('upload.jks', 'not a keystore');

    await expect(createCommand(['-p', 'all', '--non-interactive']).runAsync()).rejects.toThrow(
      'The keystore in credentials.json cannot be parsed.'
    );

    expect(vol.existsSync(`${backupPath}.jks`)).toBe(false);
    expect(AndroidGraphqlClient.createKeystoreAsync).not.toHaveBeenCalled();
    expect(IosGraphqlClient.createDistributionCertificateAsync).not.toHaveBeenCalled();
  });

  it('does not accept an empty name', async () => {
    await expect(
      createCommand(['', '-p', 'android', '--non-interactive']).runAsync()
    ).rejects.toThrow('The name argument is empty.');

    expect(AndroidGraphqlClient.createKeystoreAsync).not.toHaveBeenCalled();
  });

  it('changes nothing if the key alias is wrong', async () => {
    const keystore = { ...credentialsJson.android.keystore, keyAlias: 'wrong-alias' };
    vol.writeFileSync('credentials.json', JSON.stringify({ android: { keystore } }));

    await expect(createCommand(['-p', 'android', '--non-interactive']).runAsync()).rejects.toThrow(
      'JKS Keystore does not contain alias: wrong-alias'
    );

    expect(vol.existsSync(`${backupPath}.jks`)).toBe(false);
    expect(AndroidGraphqlClient.createKeystoreAsync).not.toHaveBeenCalled();
  });

  it.each(['wrong-password', undefined])(
    'changes nothing if the key password is %s',
    async keyPassword => {
      const keystore = { ...credentialsJson.android.keystore, keyPassword };
      vol.writeFileSync('credentials.json', JSON.stringify({ android: { keystore } }));

      await expect(
        createCommand(['-p', 'android', '--non-interactive']).runAsync()
      ).rejects.toThrow('Check that your key password is correct');

      expect(vol.existsSync(`${backupPath}.jks`)).toBe(false);
      expect(AndroidGraphqlClient.createKeystoreAsync).not.toHaveBeenCalled();
    }
  );

  it('stops before iOS if the user does not overwrite the keystore', async () => {
    jest.mocked(confirmAsync).mockResolvedValue(false);

    await expect(createCommand(['upload-key', '-p', 'all']).runAsync()).rejects.toThrow(
      'Canceled upload of the keystore.'
    );

    expect(confirmAsync).toHaveBeenCalledWith({
      message: 'The build configuration upload-key already has a keystore configured. Overwrite?',
    });
    expect(AndroidGraphqlClient.createKeystoreAsync).not.toHaveBeenCalled();
    expect(IosGraphqlClient.createDistributionCertificateAsync).not.toHaveBeenCalled();
  });
});
