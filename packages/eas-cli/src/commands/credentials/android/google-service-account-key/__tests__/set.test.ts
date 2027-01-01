import { vol } from 'memfs';

import { getMockOclifConfig } from '../../../../../__tests__/commands/utils';
import {
  testAndroidAppCredentialsFragment,
  testGoogleServiceAccountKeyFragment,
  testLegacyAndroidAppCredentialsFragment,
  testLegacyAndroidFcmFragment,
} from '../../../../../credentials/__tests__/fixtures-android';
import {
  jester,
  testAppJson,
  testAppQueryByIdResponse,
  testProjectId,
} from '../../../../../credentials/__tests__/fixtures-constants';
import * as AndroidGraphqlClient from '../../../../../credentials/android/api/GraphqlClient';
import { AndroidFcmVersion } from '../../../../../graphql/generated';
import { AppQuery } from '../../../../../graphql/queries/AppQuery';
import { EnvironmentVariablesQuery } from '../../../../../graphql/queries/EnvironmentVariablesQuery';
import { promptAsync } from '../../../../../prompts';
import { enableJsonOutput, printJsonOnlyOutput } from '../../../../../utils/json';
import CredentialsAndroidGoogleServiceAccountKeySet from '../set';

jest.mock('fs');
jest.mock('../../../../../credentials/android/api/GraphqlClient');
jest.mock('../../../../../graphql/queries/AppQuery');
jest.mock('../../../../../graphql/queries/EnvironmentVariablesQuery');
jest.mock('../../../../../log');
jest.mock('../../../../../ora');
jest.mock('../../../../../prompts');
jest.mock('../../../../../utils/json');

const appCredentials = {
  ...testAndroidAppCredentialsFragment,
  googleServiceAccountKeyForSubmissions: null,
};
const newKey = {
  ...testGoogleServiceAccountKeyFragment,
  id: 'new-key-id',
  privateKeyIdentifier: 'new-private-key-id',
};

describe(CredentialsAndroidGoogleServiceAccountKeySet, () => {
  const mockConfig = getMockOclifConfig();

  beforeEach(() => {
    jest.clearAllMocks();
    vol.reset();
    vol.fromJSON({ 'eas.json': JSON.stringify({ build: { production: {} } }) });
    jest.mocked(AppQuery.byIdAsync).mockResolvedValue(testAppQueryByIdResponse);
    jest.mocked(EnvironmentVariablesQuery.byAppIdWithSensitiveAsync).mockResolvedValue([]);
    jest
      .mocked(AndroidGraphqlClient.getGoogleServiceAccountKeysForAccountAsync)
      .mockResolvedValue([testGoogleServiceAccountKeyFragment, newKey]);
    jest
      .mocked(AndroidGraphqlClient.getAndroidAppCredentialsWithCommonFieldsAsync)
      .mockResolvedValue(appCredentials);
    jest
      .mocked(
        AndroidGraphqlClient.createOrGetExistingAndroidAppCredentialsWithBuildCredentialsAsync
      )
      .mockResolvedValue(appCredentials);
  });

  function createCommand(argv: string[]): CredentialsAndroidGoogleServiceAccountKeySet {
    const command = new CredentialsAndroidGoogleServiceAccountKeySet(argv, mockConfig);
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

  it('sets the key for submissions by its private key ID without asking', async () => {
    await createCommand(['new-private-key-id', '--purpose', 'submissions']).runAsync();

    expect(AndroidGraphqlClient.updateAndroidAppCredentialsAsync).toHaveBeenCalledWith(
      {},
      appCredentials,
      { googleServiceAccountKeyForSubmissionsId: 'new-key-id' }
    );
    expect(promptAsync).not.toHaveBeenCalled();
  });

  it('sets the key for FCM V1 and prints it as JSON', async () => {
    await createCommand(['new-private-key-id', '--purpose', 'fcm-v1', '--json']).runAsync();

    expect(AndroidGraphqlClient.updateAndroidAppCredentialsAsync).toHaveBeenCalledWith(
      {},
      appCredentials,
      { googleServiceAccountKeyForFcmV1Id: 'new-key-id' }
    );
    expect(enableJsonOutput).toHaveBeenCalled();
    expect(printJsonOnlyOutput).toHaveBeenCalledWith(
      {
        projectIdentifier: 'sdf.sdf.sdf',
        clientEmail: 'quin@expo.io',
        clientIdentifier: 'test-client-identifier',
        privateKeyIdentifier: 'new-private-key-id',
        updatedAt: newKey.updatedAt,
      },
      { preserveNulls: true }
    );
  });

  it('copies the classic credentials if the app has no credentials on EAS', async () => {
    jest
      .mocked(AndroidGraphqlClient.getAndroidAppCredentialsWithCommonFieldsAsync)
      .mockResolvedValue(null);
    jest
      .mocked(AndroidGraphqlClient.getLegacyAndroidAppCredentialsWithCommonFieldsAsync)
      .mockResolvedValue(testLegacyAndroidAppCredentialsFragment);
    jest
      .mocked(AndroidGraphqlClient.createFcmAsync)
      .mockResolvedValue({ ...testLegacyAndroidFcmFragment, id: 'copied-fcm-id' });

    await createCommand(['new-private-key-id', '--purpose', 'submissions']).runAsync();

    expect(AndroidGraphqlClient.createFcmAsync).toHaveBeenCalledWith(
      {},
      jester.accounts[0],
      testLegacyAndroidFcmFragment.credential,
      AndroidFcmVersion.Legacy
    );
    expect(AndroidGraphqlClient.updateAndroidAppCredentialsAsync).toHaveBeenLastCalledWith(
      {},
      appCredentials,
      { googleServiceAccountKeyForSubmissionsId: 'new-key-id' }
    );
  });

  it('asks for the key if the private key ID is missing in interactive mode', async () => {
    jest
      .mocked(promptAsync)
      .mockResolvedValueOnce({ action: 'CHOOSE_EXISTING' })
      .mockResolvedValueOnce({ chosenKey: newKey });

    await createCommand(['--purpose', 'submissions']).runAsync();

    expect(AndroidGraphqlClient.updateAndroidAppCredentialsAsync).toHaveBeenCalledWith(
      {},
      appCredentials,
      { googleServiceAccountKeyForSubmissionsId: 'new-key-id' }
    );
  });

  it('requires the private key ID in non-interactive mode', async () => {
    await expect(
      createCommand(['--purpose', 'submissions', '--non-interactive']).runAsync()
    ).rejects.toThrow('The private key ID argument is required in non-interactive mode.');
  });

  it('fails if the account has no key with the private key ID', async () => {
    await expect(createCommand(['unknown', '--purpose', 'submissions']).runAsync()).rejects.toThrow(
      'The account jester has no Google Service Account Key with the private key ID "unknown". Available IDs: test-private-key-identifier, new-private-key-id.'
    );
    expect(AndroidGraphqlClient.updateAndroidAppCredentialsAsync).not.toHaveBeenCalled();
  });
});
