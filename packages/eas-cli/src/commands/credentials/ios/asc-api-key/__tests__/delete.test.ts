import { vol } from 'memfs';

import { getMockOclifConfig } from '../../../../../__tests__/commands/utils';
import {
  jester,
  testAppJson,
  testAppQueryByIdResponse,
  testProjectId,
} from '../../../../../credentials/__tests__/fixtures-constants';
import {
  testAscApiKey,
  testAscApiKeyFragment,
} from '../../../../../credentials/__tests__/fixtures-ios';
import { AppStoreConnectApiKeyMutation } from '../../../../../credentials/ios/api/graphql/mutations/AppStoreConnectApiKeyMutation';
import { AppStoreConnectApiKeyQuery } from '../../../../../credentials/ios/api/graphql/queries/AppStoreConnectApiKeyQuery';
import AppStoreApi from '../../../../../credentials/ios/appstore/AppStoreApi';
import { AppQuery } from '../../../../../graphql/queries/AppQuery';
import { EnvironmentVariablesQuery } from '../../../../../graphql/queries/EnvironmentVariablesQuery';
import { confirmAsync } from '../../../../../prompts';
import { enableJsonOutput, printJsonOnlyOutput } from '../../../../../utils/json';
import CredentialsIosAscApiKeyDelete from '../delete';

jest.mock('fs');
jest.mock('../../../../../credentials/ios/api/graphql/mutations/AppStoreConnectApiKeyMutation');
jest.mock('../../../../../credentials/ios/api/graphql/queries/AppStoreConnectApiKeyQuery');
jest.mock('../../../../../credentials/ios/appstore/AppStoreApi');
jest.mock('../../../../../graphql/queries/AppQuery');
jest.mock('../../../../../graphql/queries/EnvironmentVariablesQuery');
jest.mock('../../../../../log');
jest.mock('../../../../../prompts');
jest.mock('../../../../../utils/json');

const oldKey = { ...testAscApiKeyFragment, keyIdentifier: 'OLDKEY' };

describe(CredentialsIosAscApiKeyDelete, () => {
  const mockConfig = getMockOclifConfig();

  beforeEach(() => {
    jest.clearAllMocks();
    vol.reset();
    vol.fromJSON({ 'eas.json': JSON.stringify({ build: { production: {} } }) });
    jest.mocked(AppQuery.byIdAsync).mockResolvedValue(testAppQueryByIdResponse);
    jest.mocked(EnvironmentVariablesQuery.byAppIdWithSensitiveAsync).mockResolvedValue([]);
    jest
      .mocked(AppStoreConnectApiKeyQuery.getAllForAccountAsync)
      .mockResolvedValue([
        testAscApiKeyFragment,
        { ...oldKey, id: 'first-id' },
        { ...oldKey, id: 'second-id', issuerIdentifier: null },
      ]);
  });

  function createCommand(argv: string[]): CredentialsIosAscApiKeyDelete {
    const command = new CredentialsIosAscApiKeyDelete(argv, mockConfig);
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

  it('deletes all API keys with the ID without asking and prints them as JSON', async () => {
    const expectedKey = {
      keyIdentifier: 'OLDKEY',
      name: 'test-name',
      roles: ['ADMIN'],
      appleTeam: { appleTeamIdentifier: 'test-apple-team-identifier' },
      updatedAt: oldKey.updatedAt,
    };

    await createCommand(['OLDKEY', '--json']).runAsync();

    expect(
      jest.mocked(AppStoreConnectApiKeyMutation.deleteAppStoreConnectApiKeyAsync).mock.calls
    ).toEqual([
      [{}, 'first-id'],
      [{}, 'second-id'],
    ]);
    expect(enableJsonOutput).toHaveBeenCalled();
    expect(printJsonOnlyOutput).toHaveBeenCalledWith(
      {
        deletedAscApiKeys: [
          { ...expectedKey, issuerIdentifier: 'test-issuerIdentifier' },
          { ...expectedKey, issuerIdentifier: null },
        ],
      },
      { preserveNulls: true }
    );
    expect(confirmAsync).not.toHaveBeenCalled();
  });

  it('fails without a change if the user does not confirm', async () => {
    jest.mocked(confirmAsync).mockResolvedValueOnce(false);

    await expect(createCommand(['OLDKEY']).runAsync()).rejects.toThrow(
      'Canceled deletion of the App Store Connect API Key "OLDKEY".'
    );
    expect(AppStoreConnectApiKeyMutation.deleteAppStoreConnectApiKeyAsync).not.toHaveBeenCalled();
  });

  it('revokes the API key on Apple with --revoke in a terminal', async () => {
    jest.mocked(confirmAsync).mockResolvedValueOnce(true);
    jest
      .mocked(AppStoreApi.prototype.listAscApiKeysAsync)
      .mockResolvedValue([{ ...testAscApiKey, keyId: 'OLDKEY' }]);

    await createCommand(['OLDKEY', '--revoke']).runAsync();

    expect(AppStoreApi.prototype.revokeAscApiKeyAsync).toHaveBeenCalledWith('OLDKEY');
    expect(confirmAsync).toHaveBeenCalledTimes(1);
  });

  it('fails if the account has no API key with the ID', async () => {
    await expect(createCommand(['UNKNOWN', '--non-interactive']).runAsync()).rejects.toThrow(
      'The account jester has no App Store Connect API Key with the ID "UNKNOWN" on EAS.'
    );
  });

  it('does not permit --revoke in non-interactive mode', async () => {
    const command = createCommand(['OLDKEY', '--revoke', '--non-interactive']);

    await expect(command.runAsync()).rejects.toThrow(
      '--revoke needs a login with an Apple ID, which is not possible in non-interactive mode.'
    );
    // @ts-expect-error getContextAsync is a protected method
    expect(command.getContextAsync).not.toHaveBeenCalled();
  });
});
