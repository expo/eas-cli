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
  testCommonIosAppCredentialsFragment,
  testPushKey,
  testTarget,
} from '../../../../../credentials/__tests__/fixtures-ios';
import { IosAppCredentialsMutation } from '../../../../../credentials/ios/api/graphql/mutations/IosAppCredentialsMutation';
import { AppleAppIdentifierQuery } from '../../../../../credentials/ios/api/graphql/queries/AppleAppIdentifierQuery';
import { ApplePushKeyQuery } from '../../../../../credentials/ios/api/graphql/queries/ApplePushKeyQuery';
import { IosAppCredentialsQuery } from '../../../../../credentials/ios/api/graphql/queries/IosAppCredentialsQuery';
import { AppQuery } from '../../../../../graphql/queries/AppQuery';
import { EnvironmentVariablesQuery } from '../../../../../graphql/queries/EnvironmentVariablesQuery';
import Log from '../../../../../log';
import { resolveTargetsAsync } from '../../../../../project/ios/target';
import { promptAsync, selectAsync } from '../../../../../prompts';
import { enableJsonOutput, printJsonOnlyOutput } from '../../../../../utils/json';
import CredentialsIosPushKeySet from '../set';

jest.mock('fs');
jest.mock('../../../../../credentials/ios/api/graphql/mutations/IosAppCredentialsMutation');
jest.mock('../../../../../credentials/ios/api/graphql/queries/AppleAppIdentifierQuery');
jest.mock('../../../../../credentials/ios/api/graphql/queries/ApplePushKeyQuery');
jest.mock('../../../../../credentials/ios/api/graphql/queries/IosAppCredentialsQuery');
jest.mock('../../../../../graphql/queries/AppQuery');
jest.mock('../../../../../graphql/queries/EnvironmentVariablesQuery');
jest.mock('../../../../../log');
jest.mock('../../../../../project/ios/target');
jest.mock('../../../../../prompts');
jest.mock('../../../../../utils/json');

const testExtensionTarget = {
  targetName: 'NotificationServiceExtension',
  bundleIdentifier: 'foo.bar.com.extension',
  entitlements: {},
};

const newPushKey = { ...testPushKey, id: 'new-push-key-id', keyIdentifier: 'NEWKEY' };

describe(CredentialsIosPushKeySet, () => {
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
      .mocked(ApplePushKeyQuery.getAllForAccountAsync)
      .mockResolvedValue([testPushKey, newPushKey]);
  });

  function createCommand(argv: string[]): CredentialsIosPushKeySet {
    const command = new CredentialsIosPushKeySet(argv, mockConfig);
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

  it('assigns the push key to the app and prints it as JSON', async () => {
    await createCommand(['NEWKEY', '--json']).runAsync();

    expect(IosAppCredentialsMutation.setPushKeyAsync).toHaveBeenCalledWith(
      {},
      testCommonIosAppCredentialsFragment.id,
      'new-push-key-id'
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
  });

  it('uses the bundle identifier of the target from --target', async () => {
    jest.mocked(resolveTargetsAsync).mockResolvedValue([testTarget, testExtensionTarget]);

    await createCommand([
      'NEWKEY',
      '--target',
      'NotificationServiceExtension',
      '--non-interactive',
    ]).runAsync();

    expect(AppleAppIdentifierQuery.byBundleIdentifierAsync).toHaveBeenCalledWith(
      {},
      'jester',
      'foo.bar.com.extension'
    );
    expect(IosAppCredentialsMutation.setPushKeyAsync).toHaveBeenCalledTimes(1);
  });

  it('requires --target in non-interactive mode if the app has more than one target', async () => {
    jest.mocked(resolveTargetsAsync).mockResolvedValue([testTarget, testExtensionTarget]);

    await expect(createCommand(['NEWKEY', '--non-interactive']).runAsync()).rejects.toThrow(
      '--target is required in non-interactive mode if the app has more than one target. Available targets: testapp, NotificationServiceExtension.'
    );
    expect(selectAsync).not.toHaveBeenCalled();
  });

  it('fails if the account has no push key with the ID', async () => {
    await expect(createCommand(['UNKNOWN', '--non-interactive']).runAsync()).rejects.toThrow(
      'The account jester has no push key with the ID "UNKNOWN" on EAS. Available key IDs: test-key-identifier, NEWKEY.'
    );
    expect(IosAppCredentialsMutation.setPushKeyAsync).not.toHaveBeenCalled();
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

    expect(Log.log).toHaveBeenCalledWith('Push Key is already set up for testApp foo.bar.com');
    expect(promptAsync).not.toHaveBeenCalled();
  });
});
