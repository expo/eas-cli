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
  testAppleTeamFragment,
  testCommonIosAppCredentialsFragment,
  testPushKey,
  testTarget,
} from '../../../../../credentials/__tests__/fixtures-ios';
import { ApplePushKeyMutation } from '../../../../../credentials/ios/api/graphql/mutations/ApplePushKeyMutation';
import { IosAppCredentialsMutation } from '../../../../../credentials/ios/api/graphql/mutations/IosAppCredentialsMutation';
import { AppleAppIdentifierQuery } from '../../../../../credentials/ios/api/graphql/queries/AppleAppIdentifierQuery';
import { ApplePushKeyQuery } from '../../../../../credentials/ios/api/graphql/queries/ApplePushKeyQuery';
import { AppleTeamQuery } from '../../../../../credentials/ios/api/graphql/queries/AppleTeamQuery';
import { IosAppCredentialsQuery } from '../../../../../credentials/ios/api/graphql/queries/IosAppCredentialsQuery';
import AppStoreApi from '../../../../../credentials/ios/appstore/AppStoreApi';
import { AppQuery } from '../../../../../graphql/queries/AppQuery';
import { EnvironmentVariablesQuery } from '../../../../../graphql/queries/EnvironmentVariablesQuery';
import { resolveTargetsAsync } from '../../../../../project/ios/target';
import { confirmAsync } from '../../../../../prompts';
import { enableJsonOutput, printJsonOnlyOutput } from '../../../../../utils/json';
import CredentialsIosPushKeyAdd from '../add';

jest.mock('fs');
jest.mock('../../../../../credentials/ios/api/graphql/mutations/ApplePushKeyMutation');
jest.mock('../../../../../credentials/ios/api/graphql/mutations/IosAppCredentialsMutation');
jest.mock('../../../../../credentials/ios/api/graphql/queries/AppleAppIdentifierQuery');
jest.mock('../../../../../credentials/ios/api/graphql/queries/ApplePushKeyQuery');
jest.mock('../../../../../credentials/ios/api/graphql/queries/IosAppCredentialsQuery');
jest.mock('../../../../../credentials/ios/appstore/AppStoreApi');
jest.mock('../../../../../graphql/queries/AppQuery');
jest.mock('../../../../../graphql/queries/EnvironmentVariablesQuery');
jest.mock('../../../../../log');
jest.mock('../../../../../project/ios/target');
jest.mock('../../../../../prompts');
jest.mock('../../../../../utils/json');

const newPushKey = { ...testPushKey, id: 'new-push-key-id', keyIdentifier: 'NEWKEY' };
const p8Flags = ['--p8-path', 'AuthKey.p8', '--key-id', 'NEWKEY', '--apple-team-id', 'TEAM'];

describe(CredentialsIosPushKeyAdd, () => {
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
      .spyOn(AppleTeamQuery, 'getByAppleTeamIdentifierAsync')
      .mockResolvedValue(testAppleTeamFragment);
    jest
      .mocked(AppleAppIdentifierQuery.byBundleIdentifierAsync)
      .mockResolvedValue(testAppleAppIdentifierFragment);
    jest
      .mocked(IosAppCredentialsQuery.withCommonFieldsByAppIdentifierIdAsync)
      .mockResolvedValue(testCommonIosAppCredentialsFragment);
    jest.mocked(ApplePushKeyQuery.getAllForAccountAsync).mockResolvedValue([testPushKey]);
    jest.mocked(ApplePushKeyMutation.createApplePushKeyAsync).mockResolvedValue(newPushKey);
  });

  function createCommand(argv: string[]): CredentialsIosPushKeyAdd {
    const command = new CredentialsIosPushKeyAdd(argv, mockConfig);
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

  it('uploads the push key and prints it as JSON', async () => {
    await createCommand([...p8Flags, '--json']).runAsync();

    expect(ApplePushKeyMutation.createApplePushKeyAsync).toHaveBeenCalledWith(
      {},
      {
        keyP8: 'content of the p8 file',
        keyIdentifier: 'NEWKEY',
        appleTeamId: testAppleTeamFragment.id,
      },
      jester.accounts[0].id
    );
    expect(enableJsonOutput).toHaveBeenCalled();
    expect(printJsonOnlyOutput).toHaveBeenCalledWith(
      {
        keyIdentifier: 'NEWKEY',
        appleTeam: { appleTeamIdentifier: 'test-apple-team-identifier' },
        updatedAt: newPushKey.updatedAt,
      },
      { preserveNulls: true }
    );
    expect(IosAppCredentialsMutation.setPushKeyAsync).not.toHaveBeenCalled();
  });

  it('assigns the new push key to the app with --set', async () => {
    await createCommand([...p8Flags, '--set', '--non-interactive']).runAsync();

    expect(IosAppCredentialsMutation.setPushKeyAsync).toHaveBeenCalledWith(
      {},
      testCommonIosAppCredentialsFragment.id,
      'new-push-key-id'
    );
  });

  it('fails before the upload if the key ID is already on EAS', async () => {
    jest.mocked(ApplePushKeyQuery.getAllForAccountAsync).mockResolvedValue([newPushKey]);

    await expect(createCommand([...p8Flags, '--non-interactive']).runAsync()).rejects.toThrow(
      'The account jester already has a push key with the ID "NEWKEY" on EAS. To use it, run eas credentials:ios:push-key:set NEWKEY'
    );
    expect(ApplePushKeyMutation.createApplePushKeyAsync).not.toHaveBeenCalled();
  });

  it('requires the key ID and the team ID with --p8-path', async () => {
    await expect(
      createCommand(['--p8-path', 'AuthKey.p8', '--non-interactive']).runAsync()
    ).rejects.toThrow(/--p8-path: --key-id, --apple-team-id/);
  });

  it('requires --p8-path in non-interactive mode', async () => {
    const command = createCommand(['--non-interactive']);

    await expect(command.runAsync()).rejects.toThrow(
      '--p8-path is required in non-interactive mode'
    );
    // @ts-expect-error getContextAsync is a protected method
    expect(command.getContextAsync).not.toHaveBeenCalled();
  });

  it('fails with an empty team ID', async () => {
    const argv = ['--p8-path', 'AuthKey.p8', '--key-id', 'NEWKEY', '--apple-team-id', ''];

    await expect(createCommand([...argv, '--non-interactive']).runAsync()).rejects.toThrow(
      '--key-id and --apple-team-id cannot be empty.'
    );
    expect(ApplePushKeyMutation.createApplePushKeyAsync).not.toHaveBeenCalled();
  });

  it('logs in and creates the push key on Apple without --p8-path in a terminal', async () => {
    // "Do you want to log in?", then "Generate a new push key?"
    jest.mocked(confirmAsync).mockResolvedValueOnce(true).mockResolvedValueOnce(true);
    jest.mocked(AppStoreApi.prototype.createPushKeyAsync).mockResolvedValueOnce({
      apnsKeyP8: 'content from Apple',
      apnsKeyId: 'NEWKEY',
      teamId: 'TEAM',
    });

    await createCommand([]).runAsync();

    expect(AppStoreApi.prototype.ensureAuthenticatedAsync).toHaveBeenCalled();

    expect(ApplePushKeyMutation.createApplePushKeyAsync).toHaveBeenCalledWith(
      {},
      expect.objectContaining({ keyP8: 'content from Apple', keyIdentifier: 'NEWKEY' }),
      jester.accounts[0].id
    );
  });
});
