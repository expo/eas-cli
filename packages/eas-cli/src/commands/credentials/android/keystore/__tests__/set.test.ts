import { vol } from 'memfs';

import { getMockOclifConfig } from '../../../../../__tests__/commands/utils';
import {
  testAndroidAppCredentialsFragment,
  testAndroidBuildCredentialsFragment,
  testJksAndroidKeystoreFragment,
} from '../../../../../credentials/__tests__/fixtures-android';
import {
  jester,
  testAppJson,
  testAppQueryByIdResponse,
  testProjectId,
} from '../../../../../credentials/__tests__/fixtures-constants';
import { AndroidAppBuildCredentialsMutation } from '../../../../../credentials/android/api/graphql/mutations/AndroidAppBuildCredentialsMutation';
import { AndroidAppCredentialsQuery } from '../../../../../credentials/android/api/graphql/queries/AndroidAppCredentialsQuery';
import { AppQuery } from '../../../../../graphql/queries/AppQuery';
import { EnvironmentVariablesQuery } from '../../../../../graphql/queries/EnvironmentVariablesQuery';
import Log from '../../../../../log';
import { promptAsync } from '../../../../../prompts';
import { enableJsonOutput, printJsonOnlyOutput } from '../../../../../utils/json';
import CredentialsAndroidKeystoreSet from '../set';

jest.mock('fs');
jest.mock(
  '../../../../../credentials/android/api/graphql/mutations/AndroidAppBuildCredentialsMutation'
);
jest.mock('../../../../../credentials/android/api/graphql/queries/AndroidAppCredentialsQuery');
jest.mock('../../../../../graphql/queries/AppQuery');
jest.mock('../../../../../graphql/queries/EnvironmentVariablesQuery');
jest.mock('../../../../../log');
jest.mock('../../../../../prompts');
jest.mock('../../../../../utils/json');

const uploadKey = {
  ...testAndroidBuildCredentialsFragment,
  id: 'upload-key-id',
  name: 'upload-key',
  isDefault: false,
};

describe(CredentialsAndroidKeystoreSet, () => {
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
        androidAppBuildCredentialsList: [
          testAndroidBuildCredentialsFragment,
          uploadKey,
          { ...uploadKey, id: 'empty-id', name: 'empty', androidKeystore: null },
        ],
      });
    jest
      .mocked(AndroidAppBuildCredentialsMutation.setDefaultAndroidAppBuildCredentialsAsync)
      .mockResolvedValue({ ...uploadKey, isDefault: true });
  });

  function createCommand(argv: string[]): CredentialsAndroidKeystoreSet {
    const command = new CredentialsAndroidKeystoreSet(argv, mockConfig);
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

  it('sets the default keystore by the name of its build credentials without asking', async () => {
    await createCommand(['upload-key']).runAsync();

    expect(
      AndroidAppBuildCredentialsMutation.setDefaultAndroidAppBuildCredentialsAsync
    ).toHaveBeenCalledWith({}, 'upload-key-id');
    expect(Log.succeed).toHaveBeenCalledWith(
      'The keystore of "upload-key" is now the default keystore of test.com.app'
    );
    expect(promptAsync).not.toHaveBeenCalled();
  });

  it('prints the new default build credentials as JSON without secrets', async () => {
    await createCommand(['upload-key', '--json']).runAsync();

    expect(enableJsonOutput).toHaveBeenCalled();
    expect(printJsonOnlyOutput).toHaveBeenCalledWith(
      {
        name: 'upload-key',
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
      { preserveNulls: true }
    );
  });

  it('fails if no build credentials have the name', async () => {
    await expect(createCommand(['unknown']).runAsync()).rejects.toThrow(
      'test.com.app has no build credentials with the name "unknown" and a keystore. Available names: Google App Store Build Credentials, upload-key.'
    );
  });

  it('fails if the build credentials have no keystore', async () => {
    await expect(createCommand(['empty']).runAsync()).rejects.toThrow(
      'test.com.app has no build credentials with the name "empty" and a keystore.'
    );
    expect(
      AndroidAppBuildCredentialsMutation.setDefaultAndroidAppBuildCredentialsAsync
    ).not.toHaveBeenCalled();
  });
});
