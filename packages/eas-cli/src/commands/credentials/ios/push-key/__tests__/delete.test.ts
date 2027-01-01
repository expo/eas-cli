import { vol } from 'memfs';

import { getMockOclifConfig } from '../../../../../__tests__/commands/utils';
import {
  jester,
  testAppJson,
  testAppQueryByIdResponse,
  testProjectId,
} from '../../../../../credentials/__tests__/fixtures-constants';
import {
  testCommonIosAppCredentialsFragment,
  testPushKey,
} from '../../../../../credentials/__tests__/fixtures-ios';
import { ApplePushKeyMutation } from '../../../../../credentials/ios/api/graphql/mutations/ApplePushKeyMutation';
import { ApplePushKeyQuery } from '../../../../../credentials/ios/api/graphql/queries/ApplePushKeyQuery';
import AppStoreApi from '../../../../../credentials/ios/appstore/AppStoreApi';
import { AppQuery } from '../../../../../graphql/queries/AppQuery';
import { EnvironmentVariablesQuery } from '../../../../../graphql/queries/EnvironmentVariablesQuery';
import { confirmAsync } from '../../../../../prompts';
import { enableJsonOutput, printJsonOnlyOutput } from '../../../../../utils/json';
import CredentialsIosPushKeyDelete from '../delete';

jest.mock('fs');
jest.mock('../../../../../credentials/ios/api/graphql/mutations/ApplePushKeyMutation');
jest.mock('../../../../../credentials/ios/api/graphql/queries/ApplePushKeyQuery');
jest.mock('../../../../../credentials/ios/appstore/AppStoreApi');
jest.mock('../../../../../graphql/queries/AppQuery');
jest.mock('../../../../../graphql/queries/EnvironmentVariablesQuery');
jest.mock('../../../../../log');
jest.mock('../../../../../prompts');
jest.mock('../../../../../utils/json');

const usedPushKey = {
  ...testPushKey,
  keyIdentifier: 'USEDKEY',
  iosAppCredentialsList: [testCommonIosAppCredentialsFragment],
};

describe(CredentialsIosPushKeyDelete, () => {
  const mockConfig = getMockOclifConfig();

  beforeEach(() => {
    jest.clearAllMocks();
    vol.reset();
    vol.fromJSON({ 'eas.json': JSON.stringify({ build: { production: {} } }) });
    jest.mocked(AppQuery.byIdAsync).mockResolvedValue(testAppQueryByIdResponse);
    jest.mocked(EnvironmentVariablesQuery.byAppIdWithSensitiveAsync).mockResolvedValue([]);
    jest
      .mocked(ApplePushKeyQuery.getAllForAccountAsync)
      .mockResolvedValue([
        testPushKey,
        { ...usedPushKey, id: 'first-id' },
        { ...usedPushKey, id: 'second-id', appleTeam: null },
      ]);
  });

  function createCommand(argv: string[]): CredentialsIosPushKeyDelete {
    const command = new CredentialsIosPushKeyDelete(argv, mockConfig);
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

  it('deletes all push keys with the ID without asking and prints them as JSON', async () => {
    const { updatedAt } = testPushKey;

    await createCommand(['USEDKEY', '--json']).runAsync();

    expect(jest.mocked(ApplePushKeyMutation.deleteApplePushKeyAsync).mock.calls).toEqual([
      [{}, 'first-id'],
      [{}, 'second-id'],
    ]);
    expect(enableJsonOutput).toHaveBeenCalled();
    expect(printJsonOnlyOutput).toHaveBeenCalledWith(
      {
        deletedPushKeys: [
          {
            keyIdentifier: 'USEDKEY',
            appleTeam: { appleTeamIdentifier: 'test-apple-team-identifier' },
            updatedAt,
          },
          { keyIdentifier: 'USEDKEY', appleTeam: null, updatedAt },
        ],
      },
      { preserveNulls: true }
    );
    expect(confirmAsync).not.toHaveBeenCalled();
  });

  it('fails without a change if the user does not confirm', async () => {
    jest.mocked(confirmAsync).mockResolvedValueOnce(false);

    await expect(createCommand(['USEDKEY']).runAsync()).rejects.toThrow(
      'Canceled deletion of the push key "USEDKEY".'
    );
    expect(ApplePushKeyMutation.deleteApplePushKeyAsync).not.toHaveBeenCalled();
  });

  it('asks before it deletes a push key that no app uses', async () => {
    jest.mocked(confirmAsync).mockResolvedValueOnce(false);

    await expect(createCommand(['test-key-identifier', '--revoke']).runAsync()).rejects.toThrow(
      'Canceled deletion of the push key "test-key-identifier".'
    );
    expect(confirmAsync).toHaveBeenCalledWith({
      message: 'Delete the push key test-key-identifier?',
    });
    expect(AppStoreApi.prototype.revokePushKeyAsync).not.toHaveBeenCalled();
    expect(ApplePushKeyMutation.deleteApplePushKeyAsync).not.toHaveBeenCalled();
  });

  it('revokes the push key on Apple with --revoke in a terminal', async () => {
    jest.mocked(confirmAsync).mockResolvedValueOnce(true);
    jest
      .mocked(AppStoreApi.prototype.listPushKeysAsync)
      .mockResolvedValue([{ id: 'USEDKEY', name: 'Push key' }]);

    await createCommand(['USEDKEY', '--revoke']).runAsync();

    expect(AppStoreApi.prototype.revokePushKeyAsync).toHaveBeenCalledWith(['USEDKEY']);
    expect(confirmAsync).toHaveBeenCalledTimes(1);
  });

  it('fails if the account has no push key with the ID', async () => {
    await expect(createCommand(['UNKNOWN', '--non-interactive']).runAsync()).rejects.toThrow(
      'The account jester has no push key with the ID "UNKNOWN" on EAS.'
    );
  });

  it('does not permit --revoke in non-interactive mode', async () => {
    const command = createCommand(['USEDKEY', '--revoke', '--non-interactive']);

    await expect(command.runAsync()).rejects.toThrow(
      '--revoke needs a login with an Apple ID, which is not possible in non-interactive mode.'
    );
    // @ts-expect-error getContextAsync is a protected method
    expect(command.getContextAsync).not.toHaveBeenCalled();
  });
});
