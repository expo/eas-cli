import { vol } from 'memfs';

import { getMockOclifConfig } from '../../../../../__tests__/commands/utils';
import {
  jester,
  testAppJson,
  testAppQueryByIdResponse,
  testProjectId,
} from '../../../../../credentials/__tests__/fixtures-constants';
import {
  testAppleAppIdentifierFragment,
  testAscApiKeyFragment,
  testCommonIosAppCredentialsFragment,
  testTarget,
} from '../../../../../credentials/__tests__/fixtures-ios';
import { IosAppCredentialsMutation } from '../../../../../credentials/ios/api/graphql/mutations/IosAppCredentialsMutation';
import { AppleAppIdentifierQuery } from '../../../../../credentials/ios/api/graphql/queries/AppleAppIdentifierQuery';
import { AppStoreConnectApiKeyQuery } from '../../../../../credentials/ios/api/graphql/queries/AppStoreConnectApiKeyQuery';
import { IosAppCredentialsQuery } from '../../../../../credentials/ios/api/graphql/queries/IosAppCredentialsQuery';
import { AppQuery } from '../../../../../graphql/queries/AppQuery';
import { EnvironmentVariablesQuery } from '../../../../../graphql/queries/EnvironmentVariablesQuery';
import Log from '../../../../../log';
import { resolveTargetsAsync } from '../../../../../project/ios/target';
import { promptAsync } from '../../../../../prompts';
import { enableJsonOutput, printJsonOnlyOutput } from '../../../../../utils/json';
import CredentialsIosAscApiKeySet from '../set';

jest.mock('fs');
jest.mock('../../../../../credentials/ios/api/graphql/mutations/IosAppCredentialsMutation');
jest.mock('../../../../../credentials/ios/api/graphql/queries/AppleAppIdentifierQuery');
jest.mock('../../../../../credentials/ios/api/graphql/queries/AppStoreConnectApiKeyQuery');
jest.mock('../../../../../credentials/ios/api/graphql/queries/IosAppCredentialsQuery');
jest.mock('../../../../../graphql/queries/AppQuery');
jest.mock('../../../../../graphql/queries/EnvironmentVariablesQuery');
jest.mock('../../../../../log');
jest.mock('../../../../../project/ios/target');
jest.mock('../../../../../prompts');
jest.mock('../../../../../utils/json');

const individualKey = {
  ...testAscApiKeyFragment,
  id: 'individual-key-id',
  keyIdentifier: 'INDIVIDUAL',
  issuerIdentifier: null,
  name: null,
  roles: null,
  appleTeam: null,
};

describe(CredentialsIosAscApiKeySet, () => {
  const mockConfig = getMockOclifConfig();

  beforeEach(() => {
    jest.clearAllMocks();
    vol.reset();
    vol.fromJSON({ 'eas.json': JSON.stringify({ build: { production: {} } }) });
    jest.mocked(AppQuery.byIdAsync).mockResolvedValue(testAppQueryByIdResponse);
    jest.mocked(EnvironmentVariablesQuery.byAppIdWithSensitiveAsync).mockResolvedValue([]);
    jest.mocked(resolveTargetsAsync).mockResolvedValue([testTarget]);
    jest
      .mocked(AppleAppIdentifierQuery.byBundleIdentifierAsync)
      .mockResolvedValue(testAppleAppIdentifierFragment);
    jest
      .mocked(IosAppCredentialsQuery.withCommonFieldsByAppIdentifierIdAsync)
      .mockResolvedValue(testCommonIosAppCredentialsFragment);
    jest
      .mocked(AppStoreConnectApiKeyQuery.getAllForAccountAsync)
      .mockResolvedValue([testAscApiKeyFragment, individualKey]);
  });

  function createCommand(argv: string[]): CredentialsIosAscApiKeySet {
    const command = new CredentialsIosAscApiKeySet(argv, mockConfig);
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

  it('assigns the API key to the app and prints it as JSON', async () => {
    await createCommand(['INDIVIDUAL', '--json']).runAsync();

    expect(
      IosAppCredentialsMutation.setAppStoreConnectApiKeyForSubmissionsAsync
    ).toHaveBeenCalledWith({}, testCommonIosAppCredentialsFragment.id, 'individual-key-id');
    expect(enableJsonOutput).toHaveBeenCalled();
    expect(printJsonOnlyOutput).toHaveBeenCalledWith(
      {
        keyIdentifier: 'INDIVIDUAL',
        issuerIdentifier: null,
        name: null,
        roles: null,
        appleTeam: null,
        updatedAt: individualKey.updatedAt,
      },
      { preserveNulls: true }
    );
  });

  it('fails if the account has no API key with the ID', async () => {
    await expect(createCommand(['UNKNOWN', '--non-interactive']).runAsync()).rejects.toThrow(
      'The account jester has no App Store Connect API Key with the ID "UNKNOWN" on EAS. Available key IDs: test-keyIdentifier, INDIVIDUAL.'
    );
    expect(
      IosAppCredentialsMutation.setAppStoreConnectApiKeyForSubmissionsAsync
    ).not.toHaveBeenCalled();
  });

  it('requires the key ID in non-interactive mode', async () => {
    const command = createCommand(['--non-interactive']);

    await expect(command.runAsync()).rejects.toThrow(
      'The KEY-ID argument is required in non-interactive mode'
    );
    // @ts-expect-error getContextAsync is a protected method
    expect(command.getContextAsync).not.toHaveBeenCalled();
  });

  it('runs the set-up of the menu without a key ID in a terminal', async () => {
    await createCommand([]).runAsync();

    expect(Log.succeed).toHaveBeenCalledWith('App Store Connect API Key already set up.');
    expect(promptAsync).not.toHaveBeenCalled();
  });
});
