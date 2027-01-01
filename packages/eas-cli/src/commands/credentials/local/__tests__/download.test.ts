import { vol } from 'memfs';
import path from 'path';

import { getMockOclifConfig } from '../../../../__tests__/commands/utils';
import {
  testAndroidAppCredentialsFragment,
  testAndroidBuildCredentialsFragment,
  testJksAndroidKeystoreFragment,
} from '../../../../credentials/__tests__/fixtures-android';
import {
  jester,
  testAppJson,
  testAppQueryByIdResponse,
  testProjectId,
  testSlug,
} from '../../../../credentials/__tests__/fixtures-constants';
import {
  testAppleAppIdentifierFragment,
  testCommonIosAppCredentialsFragment,
  testTarget,
} from '../../../../credentials/__tests__/fixtures-ios';
import { AndroidAppCredentialsQuery } from '../../../../credentials/android/api/graphql/queries/AndroidAppCredentialsQuery';
import { AppleAppIdentifierQuery } from '../../../../credentials/ios/api/graphql/queries/AppleAppIdentifierQuery';
import { IosAppCredentialsQuery } from '../../../../credentials/ios/api/graphql/queries/IosAppCredentialsQuery';
import { AppQuery } from '../../../../graphql/queries/AppQuery';
import { EnvironmentVariablesQuery } from '../../../../graphql/queries/EnvironmentVariablesQuery';
import { resolveTargetsAsync } from '../../../../project/ios/target';
import { promptAsync } from '../../../../prompts';
import { enableJsonOutput, printJsonOnlyOutput } from '../../../../utils/json';
import CredentialsLocalDownload from '../download';

jest.mock('fs');
jest.mock('../../../../credentials/android/api/graphql/queries/AndroidAppCredentialsQuery');
jest.mock('../../../../credentials/ios/api/graphql/queries/AppleAppIdentifierQuery');
jest.mock('../../../../credentials/ios/api/graphql/queries/IosAppCredentialsQuery');
jest.mock('../../../../graphql/queries/AppQuery');
jest.mock('../../../../graphql/queries/EnvironmentVariablesQuery');
jest.mock('../../../../log');
jest.mock('../../../../project/ios/target');
jest.mock('../../../../prompts');
jest.mock('../../../../utils/json');

const uploadKey = {
  ...testAndroidBuildCredentialsFragment,
  id: 'upload-key-id',
  name: 'upload-key',
  isDefault: false,
  androidKeystore: { ...testJksAndroidKeystoreFragment, keyAlias: 'upload-alias' },
};

describe(CredentialsLocalDownload, () => {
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
    jest.mocked(resolveTargetsAsync).mockResolvedValue([testTarget]);
    jest
      .mocked(AppleAppIdentifierQuery.byBundleIdentifierAsync)
      .mockResolvedValue(testAppleAppIdentifierFragment);
    jest
      .mocked(IosAppCredentialsQuery.withCommonFieldsByAppIdentifierIdAsync)
      .mockResolvedValue(testCommonIosAppCredentialsFragment);
  });

  function createCommand(argv: string[]): CredentialsLocalDownload {
    const command = new CredentialsLocalDownload(argv, mockConfig);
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

  it('saves the credentials of both platforms and prints no secrets', async () => {
    await createCommand(['--platform=all', '--json']).runAsync();

    expect(JSON.parse(vol.readFileSync('credentials.json', 'utf8') as string)).toEqual({
      android: {
        keystore: expect.objectContaining({ keystorePath: 'credentials/android/keystore.jks' }),
      },
      ios: expect.objectContaining({
        provisioningProfilePath: 'credentials/ios/profile.mobileprovision',
      }),
    });
    expect(vol.existsSync('credentials/android/keystore.jks')).toBe(true);
    expect(vol.existsSync('credentials/ios/dist-cert.p12')).toBe(true);
    expect(enableJsonOutput).toHaveBeenCalled();
    expect(printJsonOnlyOutput).toHaveBeenCalledWith(
      {
        credentialsJsonPath: path.resolve('credentials.json'),
        android: {
          name: testAndroidBuildCredentialsFragment.name,
          isDefault: true,
          keystore: {
            type: 'JKS',
            keyAlias: testJksAndroidKeystoreFragment.keyAlias,
            md5CertificateFingerprint: 'test-md5',
            sha1CertificateFingerprint: 'test-sha1',
            sha256CertificateFingerprint: 'test-sha256',
            updatedAt: testJksAndroidKeystoreFragment.updatedAt,
          },
        },
        ios: {
          projectName: testSlug,
          targets: [expect.objectContaining({ targetName: 'testapp' })],
        },
      },
      { preserveNulls: true }
    );
    expect(JSON.stringify(jest.mocked(printJsonOnlyOutput).mock.calls)).not.toMatch(
      /Password|certificateP12|"provisioningProfile":"/
    );
    expect(promptAsync).not.toHaveBeenCalled();
  });

  it('saves the keystore of the named build credentials', async () => {
    await createCommand(['upload-key', '-p', 'android', '--non-interactive']).runAsync();

    expect(JSON.parse(vol.readFileSync('credentials.json', 'utf8') as string)).toEqual({
      android: { keystore: expect.objectContaining({ keyAlias: 'upload-alias' }) },
    });
  });

  it('requires --platform in non-interactive mode', async () => {
    await expect(createCommand(['--non-interactive']).runAsync()).rejects.toThrow(
      '--platform is required in non-interactive mode.'
    );
  });

  it('does not accept a name for iOS', async () => {
    await expect(createCommand(['upload-key', '-p', 'ios']).runAsync()).rejects.toThrow(
      'The name argument is the name of Android build credentials.'
    );
  });

  it('writes nothing if one platform cannot be resolved', async () => {
    jest.mocked(resolveTargetsAsync).mockRejectedValue(new Error('no bundle identifier'));

    await expect(createCommand(['-p', 'all', '--non-interactive']).runAsync()).rejects.toThrow(
      'no bundle identifier'
    );
    expect(vol.existsSync('credentials.json')).toBe(false);
  });
});
