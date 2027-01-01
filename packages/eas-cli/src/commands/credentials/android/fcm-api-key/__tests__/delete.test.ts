import { vol } from 'memfs';

import { getMockOclifConfig } from '../../../../../__tests__/commands/utils';
import {
  testAndroidAppCredentialsFragment,
  testLegacyAndroidFcmFragment,
} from '../../../../../credentials/__tests__/fixtures-android';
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
import CredentialsAndroidFcmApiKeyDelete from '../delete';

jest.mock('fs');
jest.mock('../../../../../credentials/android/api/GraphqlClient');
jest.mock('../../../../../graphql/queries/AppQuery');
jest.mock('../../../../../graphql/queries/EnvironmentVariablesQuery');
jest.mock('../../../../../log');
jest.mock('../../../../../prompts');
jest.mock('../../../../../utils/json');

describe(CredentialsAndroidFcmApiKeyDelete, () => {
  const mockConfig = getMockOclifConfig();

  beforeEach(() => {
    jest.clearAllMocks();
    vol.reset();
    vol.fromJSON({ 'eas.json': JSON.stringify({ build: { production: {} } }) });
    jest.mocked(AppQuery.byIdAsync).mockResolvedValue(testAppQueryByIdResponse);
    jest.mocked(EnvironmentVariablesQuery.byAppIdWithSensitiveAsync).mockResolvedValue([]);
    jest
      .mocked(AndroidGraphqlClient.getAndroidAppCredentialsWithCommonFieldsAsync)
      .mockResolvedValue(testAndroidAppCredentialsFragment);
  });

  function createCommand(argv: string[]): CredentialsAndroidFcmApiKeyDelete {
    const command = new CredentialsAndroidFcmApiKeyDelete(argv, mockConfig);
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

  it('deletes the key without asking in non-interactive mode and prints it as JSON', async () => {
    await createCommand(['--json']).runAsync();

    expect(AndroidGraphqlClient.deleteFcmAsync).toHaveBeenCalledWith(
      {},
      testLegacyAndroidFcmFragment
    );
    expect(enableJsonOutput).toHaveBeenCalled();
    expect(printJsonOnlyOutput).toHaveBeenCalledWith(
      {
        deletedFcmApiKeys: [
          {
            version: 'LEGACY',
            firstFourCharacters: 'abcd',
            lastFourCharacters: 'efgh',
            updatedAt: testLegacyAndroidFcmFragment.updatedAt,
          },
        ],
      },
      { preserveNulls: true }
    );
    expect(confirmAsync).not.toHaveBeenCalled();
  });

  it('fails and deletes nothing if the user does not confirm', async () => {
    jest.mocked(confirmAsync).mockResolvedValue(false);

    await expect(createCommand([]).runAsync()).rejects.toThrow(
      'No FCM API Key was deleted for test.com.app.'
    );
    expect(AndroidGraphqlClient.deleteFcmAsync).not.toHaveBeenCalled();
  });

  it('fails if the app has no FCM API Key', async () => {
    jest
      .mocked(AndroidGraphqlClient.getAndroidAppCredentialsWithCommonFieldsAsync)
      .mockResolvedValue({ ...testAndroidAppCredentialsFragment, androidFcm: null });

    await expect(createCommand(['--non-interactive']).runAsync()).rejects.toThrow(
      'No FCM API Key was deleted for test.com.app.'
    );
    expect(AndroidGraphqlClient.deleteFcmAsync).not.toHaveBeenCalled();
  });
});
