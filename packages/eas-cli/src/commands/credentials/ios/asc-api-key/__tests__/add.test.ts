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
  testAscApiKey,
  testAscApiKeyFragment,
  testCommonIosAppCredentialsFragment,
  testTarget,
} from '../../../../../credentials/__tests__/fixtures-ios';
import { AppStoreConnectApiKeyMutation } from '../../../../../credentials/ios/api/graphql/mutations/AppStoreConnectApiKeyMutation';
import { IosAppCredentialsMutation } from '../../../../../credentials/ios/api/graphql/mutations/IosAppCredentialsMutation';
import { AppleAppIdentifierQuery } from '../../../../../credentials/ios/api/graphql/queries/AppleAppIdentifierQuery';
import { AppStoreConnectApiKeyQuery } from '../../../../../credentials/ios/api/graphql/queries/AppStoreConnectApiKeyQuery';
import { IosAppCredentialsQuery } from '../../../../../credentials/ios/api/graphql/queries/IosAppCredentialsQuery';
import AppStoreApi from '../../../../../credentials/ios/appstore/AppStoreApi';
import { AppQuery } from '../../../../../graphql/queries/AppQuery';
import { EnvironmentVariablesQuery } from '../../../../../graphql/queries/EnvironmentVariablesQuery';
import Log from '../../../../../log';
import { resolveTargetsAsync } from '../../../../../project/ios/target';
import { confirmAsync, selectAsync } from '../../../../../prompts';
import { enableJsonOutput, printJsonOnlyOutput } from '../../../../../utils/json';
import CredentialsIosAscApiKeyAdd from '../add';

jest.mock('fs');
jest.mock('../../../../../credentials/ios/api/graphql/mutations/AppStoreConnectApiKeyMutation');
jest.mock('../../../../../credentials/ios/api/graphql/mutations/IosAppCredentialsMutation');
jest.mock('../../../../../credentials/ios/api/graphql/queries/AppleAppIdentifierQuery');
jest.mock('../../../../../credentials/ios/api/graphql/queries/AppStoreConnectApiKeyQuery');
jest.mock('../../../../../credentials/ios/api/graphql/queries/IosAppCredentialsQuery');
jest.mock('../../../../../credentials/ios/appstore/AppStoreApi');
jest.mock('../../../../../graphql/queries/AppQuery');
jest.mock('../../../../../graphql/queries/EnvironmentVariablesQuery');
jest.mock('../../../../../log');
jest.mock('../../../../../project/ios/target');
jest.mock('../../../../../prompts');
jest.mock('../../../../../utils/json');

const newKey = {
  ...testAscApiKeyFragment,
  id: 'new-key-id',
  keyIdentifier: 'NEWKEY',
  name: null,
  roles: null,
  appleTeam: null,
};
const p8Flags = ['--p8-path', 'AuthKey.p8', '--key-id', 'NEWKEY', '--issuer-id', 'ISSUER'];

describe(CredentialsIosAscApiKeyAdd, () => {
  const mockConfig = getMockOclifConfig();

  beforeEach(() => {
    jest.clearAllMocks();
    vol.reset();
    vol.fromJSON({
      'eas.json': JSON.stringify({ build: { production: {} } }),
      'AuthKey.p8': 'content of the p8 file',
    });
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
      .mockResolvedValue([testAscApiKeyFragment]);
    jest
      .mocked(AppStoreConnectApiKeyMutation.createAppStoreConnectApiKeyAsync)
      .mockResolvedValue(newKey);
  });

  function createCommand(argv: string[]): CredentialsIosAscApiKeyAdd {
    const command = new CredentialsIosAscApiKeyAdd(argv, mockConfig);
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

  it('uploads the API key and prints it as JSON', async () => {
    await createCommand([...p8Flags, '--json']).runAsync();

    expect(AppStoreConnectApiKeyMutation.createAppStoreConnectApiKeyAsync).toHaveBeenCalledWith(
      {},
      {
        keyP8: 'content of the p8 file',
        keyIdentifier: 'NEWKEY',
        issuerIdentifier: 'ISSUER',
        name: null,
        roles: null,
        appleTeamId: null,
      },
      jester.accounts[0].id
    );
    expect(enableJsonOutput).toHaveBeenCalled();
    expect(printJsonOnlyOutput).toHaveBeenCalledWith(
      {
        keyIdentifier: 'NEWKEY',
        issuerIdentifier: 'test-issuerIdentifier',
        name: null,
        roles: null,
        appleTeam: null,
        updatedAt: newKey.updatedAt,
      },
      { preserveNulls: true }
    );
    expect(Log.warn).not.toHaveBeenCalled();
    expect(
      IosAppCredentialsMutation.setAppStoreConnectApiKeyForSubmissionsAsync
    ).not.toHaveBeenCalled();
  });

  it('assigns the new API key to the app with --set', async () => {
    await createCommand([...p8Flags, '--set', '--non-interactive']).runAsync();

    expect(
      IosAppCredentialsMutation.setAppStoreConnectApiKeyForSubmissionsAsync
    ).toHaveBeenCalledWith({}, testCommonIosAppCredentialsFragment.id, 'new-key-id');
  });

  it('warns that a key without --issuer-id is an individual key', async () => {
    await createCommand([
      '--p8-path',
      'AuthKey.p8',
      '--key-id',
      'NEWKEY',
      '--non-interactive',
    ]).runAsync();

    expect(Log.warn).toHaveBeenCalledWith(
      expect.stringContaining('EAS saves this key as an individual key')
    );
    expect(AppStoreConnectApiKeyMutation.createAppStoreConnectApiKeyAsync).toHaveBeenCalledWith(
      {},
      expect.objectContaining({ keyIdentifier: 'NEWKEY', issuerIdentifier: undefined }),
      jester.accounts[0].id
    );
  });

  it('fails before the upload if the key ID is already on EAS', async () => {
    jest.mocked(AppStoreConnectApiKeyQuery.getAllForAccountAsync).mockResolvedValue([newKey]);

    await expect(createCommand([...p8Flags, '--non-interactive']).runAsync()).rejects.toThrow(
      'The account jester already has an App Store Connect API Key with the ID "NEWKEY" on EAS. To use it, run eas credentials:ios:asc-api-key:set NEWKEY'
    );
    expect(AppStoreConnectApiKeyMutation.createAppStoreConnectApiKeyAsync).not.toHaveBeenCalled();
  });

  it('fails with an empty issuer ID', async () => {
    const argv = ['--p8-path', 'AuthKey.p8', '--key-id', 'NEWKEY', '--issuer-id', ''];

    await expect(createCommand([...argv, '--non-interactive']).runAsync()).rejects.toThrow(
      '--key-id and --issuer-id cannot be empty.'
    );
    expect(AppStoreConnectApiKeyMutation.createAppStoreConnectApiKeyAsync).not.toHaveBeenCalled();
  });

  it('requires --key-id with --p8-path', async () => {
    await expect(createCommand(['--p8-path', 'AuthKey.p8']).runAsync()).rejects.toThrow(
      /--p8-path: --key-id/
    );
  });

  it('does not permit --role with --p8-path', async () => {
    await expect(createCommand([...p8Flags, '--role', 'admin']).runAsync()).rejects.toThrow(
      '--p8-path=AuthKey.p8 cannot also be provided when using --role'
    );
  });

  it('requires --p8-path in non-interactive mode', async () => {
    const command = createCommand(['--non-interactive']);

    await expect(command.runAsync()).rejects.toThrow(
      '--p8-path is required in non-interactive mode'
    );
    // @ts-expect-error getContextAsync is a protected method
    expect(command.getContextAsync).not.toHaveBeenCalled();
  });

  it('offers the Apple login before it asks for the key without --p8-path', async () => {
    // "Do you want to log in?", then "Generate a new key?"
    jest.mocked(confirmAsync).mockResolvedValueOnce(true).mockResolvedValueOnce(true);
    jest.mocked(AppStoreApi.prototype.createAscApiKeyAsync).mockResolvedValueOnce({
      ...testAscApiKey,
      teamId: '',
    });

    await createCommand([]).runAsync();

    expect(jest.mocked(confirmAsync).mock.calls[0][0]).toEqual({
      message: 'Do you want to log in to your Apple account?',
    });
    expect(AppStoreConnectApiKeyMutation.createAppStoreConnectApiKeyAsync).toHaveBeenCalled();
  });

  it('creates an API key with the role from --role on Apple in a terminal', async () => {
    jest.mocked(AppStoreApi.prototype.createAscApiKeyAsync).mockResolvedValueOnce({
      ...testAscApiKey,
      teamId: '',
    });

    await createCommand(['--role', 'app-manager']).runAsync();

    expect(AppStoreApi.prototype.createAscApiKeyAsync).toHaveBeenCalledWith(
      {},
      expect.objectContaining({ roles: ['APP_MANAGER'] })
    );
    expect(AppStoreConnectApiKeyMutation.createAppStoreConnectApiKeyAsync).toHaveBeenCalledWith(
      {},
      expect.objectContaining({ keyIdentifier: testAscApiKey.keyId, roles: ['ADMIN'] }),
      jester.accounts[0].id
    );
    expect(selectAsync).not.toHaveBeenCalled();
  });
});
