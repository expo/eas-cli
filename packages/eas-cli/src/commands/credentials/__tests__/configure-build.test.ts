import { vol } from 'memfs';

import { getMockOclifConfig } from '../../../__tests__/commands/utils';
import {
  testAndroidAppCredentialsFragment,
  testAndroidBuildCredentialsFragment,
  testJksAndroidKeystoreFragment,
  testKeystore,
  testLegacyAndroidAppCredentialsFragment,
  testLegacyAndroidBuildCredentialsFragment,
} from '../../../credentials/__tests__/fixtures-android';
import {
  jester,
  testAppJson,
  testAppQueryByIdResponse,
  testPackageName,
  testProjectId,
} from '../../../credentials/__tests__/fixtures-constants';
import {
  testCommonIosAppCredentialsFragment,
  testDistCertFragmentNoDependencies,
  testTarget,
} from '../../../credentials/__tests__/fixtures-ios';
import * as AndroidGraphqlClient from '../../../credentials/android/api/GraphqlClient';
import { generateRandomKeystoreAsync } from '../../../credentials/android/utils/keystore';
import * as IosGraphqlClient from '../../../credentials/ios/api/GraphqlClient';
import { validateProvisioningProfileAsync } from '../../../credentials/ios/validators/validateProvisioningProfile';
import { AndroidKeystoreType } from '../../../graphql/generated';
import { AppQuery } from '../../../graphql/queries/AppQuery';
import { EnvironmentVariablesQuery } from '../../../graphql/queries/EnvironmentVariablesQuery';
import { resolveTargetsAsync } from '../../../project/ios/target';
import { enableJsonOutput, printJsonOnlyOutput } from '../../../utils/json';
import InitializeBuildCredentials from '../configure-build';

jest.mock('fs');
jest.mock('../../../credentials/android/api/GraphqlClient');
jest.mock('../../../credentials/android/utils/keystore');
jest.mock('../../../credentials/ios/api/GraphqlClient');
jest.mock('../../../credentials/ios/validators/validateProvisioningProfile');
jest.mock('../../../graphql/queries/AppQuery');
jest.mock('../../../graphql/queries/EnvironmentVariablesQuery');
jest.mock('../../../log');
jest.mock('../../../ora');
jest.mock('../../../project/ios/target');
jest.mock('../../../prompts');
jest.mock('../../../utils/json');

describe(InitializeBuildCredentials, () => {
  const mockConfig = getMockOclifConfig();

  beforeEach(() => {
    jest.clearAllMocks();
    vol.reset();
    vol.fromJSON({ 'eas.json': JSON.stringify({ build: { production: {} } }) });
    jest.mocked(AppQuery.byIdAsync).mockResolvedValue(testAppQueryByIdResponse);
    jest.mocked(EnvironmentVariablesQuery.byAppIdWithSensitiveAsync).mockResolvedValue([]);
    jest.mocked(resolveTargetsAsync).mockResolvedValue([testTarget]);
    jest
      .mocked(AndroidGraphqlClient.getAndroidAppCredentialsWithCommonFieldsAsync)
      .mockResolvedValue(null);
    jest
      .mocked(AndroidGraphqlClient.getLegacyAndroidAppCredentialsWithCommonFieldsAsync)
      .mockResolvedValue(null);
    jest
      .mocked(AndroidGraphqlClient.getDefaultAndroidAppBuildCredentialsAsync)
      .mockResolvedValue(null);
    jest
      .mocked(AndroidGraphqlClient.createKeystoreAsync)
      .mockResolvedValue(testJksAndroidKeystoreFragment);
    jest.mocked(IosGraphqlClient.getDistributionCertificateForAppAsync).mockResolvedValue(null);
  });

  function createCommand(argv: string[]): InitializeBuildCredentials {
    const command = new InitializeBuildCredentials(argv, mockConfig);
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

  it('prints the Android credentials of the app as JSON', async () => {
    jest
      .mocked(AndroidGraphqlClient.getAndroidAppCredentialsWithCommonFieldsAsync)
      .mockResolvedValue(testAndroidAppCredentialsFragment);
    jest
      .mocked(AndroidGraphqlClient.getDefaultAndroidAppBuildCredentialsAsync)
      .mockResolvedValue(testAndroidBuildCredentialsFragment);

    await createCommand(['--platform', 'android', '--json']).runAsync();

    expect(enableJsonOutput).toHaveBeenCalled();
    expect(AndroidGraphqlClient.createKeystoreAsync).not.toHaveBeenCalled();
    expect(printJsonOnlyOutput).toHaveBeenCalledWith(
      expect.objectContaining({ applicationIdentifier: testPackageName }),
      { preserveNulls: true }
    );
  });

  it('generates a keystore in non-interactive mode if the app has none', async () => {
    const keystore = { ...testKeystore, type: AndroidKeystoreType.Jks };
    jest.mocked(generateRandomKeystoreAsync).mockResolvedValue(keystore);

    await createCommand(['--platform', 'android', '--non-interactive']).runAsync();

    expect(AndroidGraphqlClient.createKeystoreAsync).toHaveBeenCalledWith(
      {},
      jester.accounts[0],
      keystore
    );
    expect(AndroidGraphqlClient.createAndroidAppBuildCredentialsAsync).toHaveBeenCalledWith(
      {},
      expect.objectContaining({ androidApplicationIdentifier: testPackageName }),
      expect.objectContaining({
        isDefault: true,
        androidKeystoreId: testJksAndroidKeystoreFragment.id,
      })
    );
  });

  it('copies the classic keystore in non-interactive mode instead of generating a new one', async () => {
    jest
      .mocked(AndroidGraphqlClient.getLegacyAndroidAppCredentialsWithCommonFieldsAsync)
      .mockResolvedValue({ ...testLegacyAndroidAppCredentialsFragment, androidFcm: null });
    jest
      .mocked(AndroidGraphqlClient.getLegacyAndroidAppBuildCredentialsAsync)
      .mockResolvedValue(testLegacyAndroidBuildCredentialsFragment);
    jest
      .mocked(AndroidGraphqlClient.getDefaultAndroidAppBuildCredentialsAsync)
      .mockResolvedValueOnce(null)
      .mockResolvedValueOnce(testAndroidBuildCredentialsFragment);

    await createCommand(['--platform', 'android', '--non-interactive']).runAsync();

    expect(generateRandomKeystoreAsync).not.toHaveBeenCalled();
    expect(AndroidGraphqlClient.createKeystoreAsync).toHaveBeenCalledTimes(1);
    expect(AndroidGraphqlClient.createKeystoreAsync).toHaveBeenCalledWith(
      {},
      jester.accounts[0],
      expect.objectContaining({ keystore: testJksAndroidKeystoreFragment.keystore })
    );
  });

  it('prints the iOS credentials of the app as JSON', async () => {
    jest
      .mocked(IosGraphqlClient.getDistributionCertificateForAppAsync)
      .mockResolvedValue(testDistCertFragmentNoDependencies);
    jest.mocked(validateProvisioningProfileAsync).mockResolvedValue(true);
    jest
      .mocked(IosGraphqlClient.getIosAppCredentialsWithBuildCredentialsAsync)
      .mockResolvedValue(testCommonIosAppCredentialsFragment);
    jest
      .mocked(IosGraphqlClient.getIosAppCredentialsWithCommonFieldsAsync)
      .mockResolvedValue(testCommonIosAppCredentialsFragment);

    await createCommand(['--platform', 'ios', '--json']).runAsync();

    expect(printJsonOnlyOutput).toHaveBeenCalledWith(
      expect.objectContaining({
        targets: [expect.objectContaining({ bundleIdentifier: 'foo.bar.com' })],
      }),
      { preserveNulls: true }
    );
  });

  it('fails in non-interactive mode if the iOS app has no distribution certificate', async () => {
    await expect(
      createCommand(['--platform', 'ios', '--non-interactive']).runAsync()
    ).rejects.toThrow('Credentials are not set up. Run this command again in interactive mode.');
  });

  it('requires --platform in non-interactive mode', async () => {
    await expect(createCommand(['--non-interactive']).runAsync()).rejects.toThrow(
      '--platform is required in non-interactive mode.'
    );
  });
});
