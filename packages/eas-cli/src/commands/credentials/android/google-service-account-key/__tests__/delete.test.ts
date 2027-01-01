import { vol } from 'memfs';

import { getMockOclifConfig } from '../../../../../__tests__/commands/utils';
import { testGoogleServiceAccountKeyFragment } from '../../../../../credentials/__tests__/fixtures-android';
import {
  jester,
  testAppJson,
  testAppQueryByIdResponse,
  testProjectId,
} from '../../../../../credentials/__tests__/fixtures-constants';
import * as AndroidGraphqlClient from '../../../../../credentials/android/api/GraphqlClient';
import { AppQuery } from '../../../../../graphql/queries/AppQuery';
import { EnvironmentVariablesQuery } from '../../../../../graphql/queries/EnvironmentVariablesQuery';
import { confirmAsync } from '../../../../../prompts';
import { enableJsonOutput, printJsonOnlyOutput } from '../../../../../utils/json';
import CredentialsAndroidGoogleServiceAccountKeyDelete from '../delete';

jest.mock('fs');
jest.mock('../../../../../credentials/android/api/GraphqlClient');
jest.mock('../../../../../graphql/queries/AppQuery');
jest.mock('../../../../../graphql/queries/EnvironmentVariablesQuery');
jest.mock('../../../../../log');
jest.mock('../../../../../prompts');
jest.mock('../../../../../utils/json');

const otherKey = testGoogleServiceAccountKeyFragment;
const oldKey = { ...otherKey, id: 'old-key-id', privateKeyIdentifier: 'old-private-key-id' };
const oldKeyAgain = { ...oldKey, id: 'old-key-again-id', updatedAt: '2026-01-01T00:00:00.000Z' };

describe(CredentialsAndroidGoogleServiceAccountKeyDelete, () => {
  const mockConfig = getMockOclifConfig();

  beforeEach(() => {
    jest.clearAllMocks();
    vol.reset();
    vol.fromJSON({ 'eas.json': JSON.stringify({ build: { production: {} } }) });
    jest.mocked(AppQuery.byIdAsync).mockResolvedValue(testAppQueryByIdResponse);
    jest.mocked(EnvironmentVariablesQuery.byAppIdWithSensitiveAsync).mockResolvedValue([]);
    jest
      .mocked(AndroidGraphqlClient.getGoogleServiceAccountKeysForAccountAsync)
      .mockResolvedValue([oldKey, otherKey, oldKeyAgain]);
  });

  function createCommand(argv: string[]): CredentialsAndroidGoogleServiceAccountKeyDelete {
    const command = new CredentialsAndroidGoogleServiceAccountKeyDelete(argv, mockConfig);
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

  it('deletes all keys with the private key ID without asking in non-interactive mode', async () => {
    const jsonKey = {
      projectIdentifier: 'sdf.sdf.sdf',
      clientEmail: 'quin@expo.io',
      clientIdentifier: 'test-client-identifier',
      privateKeyIdentifier: 'old-private-key-id',
    };

    await createCommand(['old-private-key-id', '--json']).runAsync();

    expect(jest.mocked(AndroidGraphqlClient.deleteGoogleServiceAccountKeyAsync).mock.calls).toEqual(
      [
        [{}, oldKey],
        [{}, oldKeyAgain],
      ]
    );
    expect(enableJsonOutput).toHaveBeenCalled();
    expect(printJsonOnlyOutput).toHaveBeenCalledWith(
      {
        deletedGoogleServiceAccountKeys: [
          { ...jsonKey, updatedAt: oldKey.updatedAt },
          { ...jsonKey, updatedAt: oldKeyAgain.updatedAt },
        ],
      },
      { preserveNulls: true }
    );
    expect(confirmAsync).not.toHaveBeenCalled();
  });

  it('fails and deletes nothing if the user does not confirm', async () => {
    jest.mocked(confirmAsync).mockResolvedValue(false);

    await expect(createCommand(['old-private-key-id']).runAsync()).rejects.toThrow(
      'Canceled deletion of the Google Service Account Key "old-private-key-id".'
    );
    expect(AndroidGraphqlClient.deleteGoogleServiceAccountKeyAsync).not.toHaveBeenCalled();
  });

  it('fails if the account has no key with the private key ID', async () => {
    await expect(createCommand(['unknown', '--non-interactive']).runAsync()).rejects.toThrow(
      'The account jester has no Google Service Account Key with the private key ID "unknown".'
    );
    expect(AndroidGraphqlClient.deleteGoogleServiceAccountKeyAsync).not.toHaveBeenCalled();
  });
});
