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
import Log from '../../../../../log';
import { confirmAsync, promptAsync } from '../../../../../prompts';
import { enableJsonOutput, printJsonOnlyOutput } from '../../../../../utils/json';
import CredentialsAndroidGoogleServiceAccountKeyAdd from '../add';

jest.mock('fs');
jest.mock('../../../../../credentials/android/api/GraphqlClient');
jest.mock('../../../../../graphql/queries/AppQuery');
jest.mock('../../../../../graphql/queries/EnvironmentVariablesQuery');
jest.mock('../../../../../log');
jest.mock('../../../../../ora');
jest.mock('../../../../../prompts');
jest.mock('../../../../../utils/json');

const keyFile = {
  type: 'service_account',
  private_key: 'super secret',
  client_email: 'quin@expo.io',
};

describe(CredentialsAndroidGoogleServiceAccountKeyAdd, () => {
  const mockConfig = getMockOclifConfig();

  beforeEach(() => {
    jest.clearAllMocks();
    vol.reset();
    vol.fromJSON({
      'eas.json': JSON.stringify({ build: { production: {} } }),
      'key.json': JSON.stringify(keyFile),
      'invalid.json': '{ "private_key": "super secret"',
    });
    jest.mocked(AppQuery.byIdAsync).mockResolvedValue(testAppQueryByIdResponse);
    jest.mocked(EnvironmentVariablesQuery.byAppIdWithSensitiveAsync).mockResolvedValue([]);
    jest
      .mocked(AndroidGraphqlClient.createGoogleServiceAccountKeyAsync)
      .mockResolvedValue({ ...testGoogleServiceAccountKeyFragment, id: 'new-key-id' });
    jest
      .mocked(AndroidGraphqlClient.getAndroidAppCredentialsWithCommonFieldsAsync)
      .mockResolvedValue(testAndroidAppCredentialsFragment);
    jest
      .mocked(
        AndroidGraphqlClient.createOrGetExistingAndroidAppCredentialsWithBuildCredentialsAsync
      )
      .mockResolvedValue(testAndroidAppCredentialsFragment);
  });

  function createCommand(argv: string[]): CredentialsAndroidGoogleServiceAccountKeyAdd {
    const command = new CredentialsAndroidGoogleServiceAccountKeyAdd(argv, mockConfig);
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

  it('uploads the key from the file without asking', async () => {
    await createCommand(['--json-key-path', 'key.json']).runAsync();

    expect(AndroidGraphqlClient.createGoogleServiceAccountKeyAsync).toHaveBeenCalledWith(
      {},
      jester.accounts[0],
      keyFile
    );
    expect(Log.log).toHaveBeenCalledWith('Private key ID: test-private-key-identifier');
    expect(AndroidGraphqlClient.updateAndroidAppCredentialsAsync).not.toHaveBeenCalled();
    expect(promptAsync).not.toHaveBeenCalled();
    expect(confirmAsync).not.toHaveBeenCalled();
  });

  it('sets the new key for the app with --set and prints it as JSON', async () => {
    await createCommand([
      '--json-key-path',
      'key.json',
      '--set',
      '--purpose',
      'fcm-v1',
      '--json',
    ]).runAsync();

    expect(AndroidGraphqlClient.updateAndroidAppCredentialsAsync).toHaveBeenCalledWith(
      {},
      testAndroidAppCredentialsFragment,
      { googleServiceAccountKeyForFcmV1Id: 'new-key-id' }
    );
    expect(enableJsonOutput).toHaveBeenCalled();
    expect(printJsonOnlyOutput).toHaveBeenCalledWith(
      {
        projectIdentifier: 'sdf.sdf.sdf',
        clientEmail: 'quin@expo.io',
        clientIdentifier: 'test-client-identifier',
        privateKeyIdentifier: 'test-private-key-identifier',
        updatedAt: testGoogleServiceAccountKeyFragment.updatedAt,
      },
      { preserveNulls: true }
    );
  });

  it('copies the classic credentials with --set if the app has no credentials on EAS', async () => {
    jest
      .mocked(AndroidGraphqlClient.getAndroidAppCredentialsWithCommonFieldsAsync)
      .mockResolvedValue(null);
    jest
      .mocked(AndroidGraphqlClient.getLegacyAndroidAppCredentialsWithCommonFieldsAsync)
      .mockResolvedValue(testLegacyAndroidAppCredentialsFragment);
    jest
      .mocked(AndroidGraphqlClient.createFcmAsync)
      .mockResolvedValue({ ...testLegacyAndroidFcmFragment, id: 'copied-fcm-id' });

    await createCommand([
      '--json-key-path',
      'key.json',
      '--set',
      '--purpose',
      'submissions',
    ]).runAsync();

    expect(AndroidGraphqlClient.createFcmAsync).toHaveBeenCalledWith(
      {},
      jester.accounts[0],
      testLegacyAndroidFcmFragment.credential,
      AndroidFcmVersion.Legacy
    );
    expect(AndroidGraphqlClient.updateAndroidAppCredentialsAsync).toHaveBeenLastCalledWith(
      {},
      testAndroidAppCredentialsFragment,
      { googleServiceAccountKeyForSubmissionsId: 'new-key-id' }
    );
  });

  it('requires --purpose with --set', async () => {
    await expect(
      createCommand(['--json-key-path', 'key.json', '--set']).runAsync()
    ).rejects.toThrow('--purpose');
    expect(AndroidGraphqlClient.createGoogleServiceAccountKeyAsync).not.toHaveBeenCalled();
  });

  it('fails if the file does not exist', async () => {
    await expect(createCommand(['--json-key-path', 'missing.json']).runAsync()).rejects.toThrow(
      "Can't read JSON file: missing.json"
    );
  });

  it('fails without the content of the file in the error if the JSON is invalid', async () => {
    await expect(createCommand(['--json-key-path', 'invalid.json']).runAsync()).rejects.toThrow(
      new Error('Found invalid JSON in Google Service Account JSON Key: invalid.json')
    );
  });
});
