import { vol } from 'memfs';

import { getMockOclifConfig } from '../../../__tests__/commands/utils';
import { testAndroidAppCredentialsFragment } from '../../../credentials/__tests__/fixtures-android';
import {
  jester,
  testAppJson,
  testAppQueryByIdResponse,
  testPackageName,
  testProjectId,
} from '../../../credentials/__tests__/fixtures-constants';
import {
  testAppleAppIdentifierFragment,
  testCommonIosAppCredentialsFragment,
  testTarget,
} from '../../../credentials/__tests__/fixtures-ios';
import { AndroidAppCredentialsQuery } from '../../../credentials/android/api/graphql/queries/AndroidAppCredentialsQuery';
import { AppleAppIdentifierQuery } from '../../../credentials/ios/api/graphql/queries/AppleAppIdentifierQuery';
import { IosAppCredentialsQuery } from '../../../credentials/ios/api/graphql/queries/IosAppCredentialsQuery';
import { AndroidActionType } from '../../../credentials/manager/Actions';
import { AppQuery } from '../../../graphql/queries/AppQuery';
import { EnvironmentVariablesQuery } from '../../../graphql/queries/EnvironmentVariablesQuery';
import Log from '../../../log';
import { resolveTargetsAsync } from '../../../project/ios/target';
import { promptAsync } from '../../../prompts';
import { enableJsonOutput, printJsonOnlyOutput } from '../../../utils/json';
import Credentials from '../index';

jest.mock('fs');
jest.mock('../../../credentials/android/api/graphql/queries/AndroidAppCredentialsQuery');
jest.mock('../../../credentials/ios/api/graphql/queries/AppleAppIdentifierQuery');
jest.mock('../../../credentials/ios/api/graphql/queries/IosAppCredentialsQuery');
jest.mock('../../../graphql/queries/AppQuery');
jest.mock('../../../graphql/queries/EnvironmentVariablesQuery');
jest.mock('../../../log');
jest.mock('../../../project/ios/target');
jest.mock('../../../prompts');
jest.mock('../../../utils/json');

describe(Credentials, () => {
  const mockConfig = getMockOclifConfig();

  beforeEach(() => {
    jest.clearAllMocks();
    vol.reset();
    vol.fromJSON({ 'eas.json': JSON.stringify({ build: { production: {} } }) });
    jest.mocked(AppQuery.byIdAsync).mockResolvedValue(testAppQueryByIdResponse);
    jest.mocked(EnvironmentVariablesQuery.byAppIdWithSensitiveAsync).mockResolvedValue([]);
    jest
      .mocked(AndroidAppCredentialsQuery.withCommonFieldsByApplicationIdentifierAsync)
      .mockResolvedValue(testAndroidAppCredentialsFragment);
    jest.mocked(resolveTargetsAsync).mockResolvedValue([testTarget]);
    jest
      .mocked(AppleAppIdentifierQuery.byBundleIdentifierAsync)
      .mockResolvedValue(testAppleAppIdentifierFragment);
    jest
      .mocked(IosAppCredentialsQuery.withCommonFieldsByAppIdentifierIdAsync)
      .mockResolvedValue(testCommonIosAppCredentialsFragment);
  });

  function createCommand(argv: string[]): Credentials {
    const command = new Credentials(argv, mockConfig);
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

  it('prints the credentials of both platforms as one JSON object', async () => {
    await createCommand(['--json']).runAsync();

    expect(enableJsonOutput).toHaveBeenCalled();
    expect(printJsonOnlyOutput).toHaveBeenCalledTimes(1);
    expect(printJsonOnlyOutput).toHaveBeenCalledWith(
      {
        android: expect.objectContaining({ applicationIdentifier: testPackageName }),
        ios: expect.objectContaining({
          targets: [expect.objectContaining({ bundleIdentifier: 'foo.bar.com' })],
        }),
      },
      { preserveNulls: true }
    );
  });

  it('prints the same JSON as credentials:android with --platform android', async () => {
    await createCommand(['--platform', 'android', '--json']).runAsync();

    expect(printJsonOnlyOutput).toHaveBeenCalledTimes(1);
    expect(printJsonOnlyOutput).toHaveBeenCalledWith(
      expect.objectContaining({ applicationIdentifier: testPackageName }),
      { preserveNulls: true }
    );
  });

  it('prints the credentials of both platforms as text in non-interactive mode', async () => {
    await createCommand(['--non-interactive']).runAsync();

    expect(Log.log).toHaveBeenCalledWith(expect.stringContaining('Android Credentials'));
    expect(Log.log).toHaveBeenCalledWith(expect.stringContaining('iOS Credentials'));
    expect(promptAsync).not.toHaveBeenCalled();
  });

  it('fails if the app does not have both platforms', async () => {
    jest
      .mocked(resolveTargetsAsync)
      .mockRejectedValue(new Error('Specify "ios.bundleIdentifier" in app.json.'));

    await expect(createCommand(['--json']).runAsync()).rejects.toThrow(
      'Specify "ios.bundleIdentifier" in app.json.'
    );
    expect(printJsonOnlyOutput).not.toHaveBeenCalled();
  });

  it('asks for the platform and opens the menu in a terminal', async () => {
    jest
      .mocked(promptAsync)
      .mockResolvedValueOnce({ resolvedPlatform: 'android' })
      .mockResolvedValueOnce({ action: AndroidActionType.Exit });

    await createCommand([]).runAsync();

    expect(promptAsync).toHaveBeenCalledWith(
      expect.objectContaining({ message: 'Select platform' })
    );
    expect(promptAsync).toHaveBeenCalledWith(
      expect.objectContaining({ message: 'What do you want to do?' })
    );
  });
});
