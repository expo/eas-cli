import { vol } from 'memfs';

import { getMockOclifConfig } from '../../../../__tests__/commands/utils';
import {
  jester,
  testAppJson,
  testAppQueryByIdResponse,
  testProjectId,
  testSlug,
} from '../../../../credentials/__tests__/fixtures-constants';
import {
  testAppleAppIdentifierFragment,
  testCommonIosAppCredentialsFragment,
  testTarget,
} from '../../../../credentials/__tests__/fixtures-ios';
import { AppleAppIdentifierQuery } from '../../../../credentials/ios/api/graphql/queries/AppleAppIdentifierQuery';
import { IosAppCredentialsQuery } from '../../../../credentials/ios/api/graphql/queries/IosAppCredentialsQuery';
import { IosActionType } from '../../../../credentials/manager/Actions';
import { AppQuery } from '../../../../graphql/queries/AppQuery';
import { EnvironmentVariablesQuery } from '../../../../graphql/queries/EnvironmentVariablesQuery';
import Log from '../../../../log';
import { resolveTargetsAsync } from '../../../../project/ios/target';
import { confirmAsync, promptAsync } from '../../../../prompts';
import { enableJsonOutput, printJsonOnlyOutput } from '../../../../utils/json';
import CredentialsIos from '../index';

jest.mock('fs');
jest.mock('../../../../credentials/ios/api/graphql/queries/AppleAppIdentifierQuery');
jest.mock('../../../../credentials/ios/api/graphql/queries/IosAppCredentialsQuery');
jest.mock('../../../../graphql/queries/AppQuery');
jest.mock('../../../../graphql/queries/EnvironmentVariablesQuery');
jest.mock('../../../../log');
jest.mock('../../../../project/ios/target');
jest.mock('../../../../prompts');
jest.mock('../../../../utils/json');

const testExtensionTarget = {
  targetName: 'NotificationServiceExtension',
  bundleIdentifier: 'foo.bar.com.extension',
  entitlements: {},
};

describe(CredentialsIos, () => {
  const mockConfig = getMockOclifConfig();

  beforeEach(() => {
    jest.clearAllMocks();
    vol.reset();
    vol.fromJSON({ 'eas.json': JSON.stringify({ build: { production: {} } }) });
    jest.mocked(AppQuery.byIdAsync).mockResolvedValue(testAppQueryByIdResponse);
    jest.mocked(EnvironmentVariablesQuery.byAppIdWithSensitiveAsync).mockResolvedValue([]);
    jest.mocked(resolveTargetsAsync).mockResolvedValue([testTarget, testExtensionTarget]);
    jest
      .mocked(AppleAppIdentifierQuery.byBundleIdentifierAsync)
      .mockResolvedValueOnce(testAppleAppIdentifierFragment)
      .mockResolvedValueOnce(null);
    jest
      .mocked(IosAppCredentialsQuery.withCommonFieldsByAppIdentifierIdAsync)
      .mockResolvedValue(testCommonIosAppCredentialsFragment);
  });

  function createCommand(argv: string[]): CredentialsIos {
    const command = new CredentialsIos(argv, mockConfig);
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

  it('prints the credentials of all targets as JSON without secrets', async () => {
    const { updatedAt } = testCommonIosAppCredentialsFragment.pushKey!;
    const appleTeam = { appleTeamIdentifier: 'test-apple-team-identifier' };

    await createCommand(['--json']).runAsync();

    expect(enableJsonOutput).toHaveBeenCalled();
    expect(printJsonOnlyOutput).toHaveBeenCalledWith(
      {
        projectName: testSlug,
        targets: [
          {
            targetName: 'testapp',
            bundleIdentifier: 'foo.bar.com',
            appleTeam,
            buildCredentials: [
              {
                distributionType: 'APP_STORE',
                distributionCertificate: {
                  serialNumber: 'test-serial',
                  validityNotAfter: updatedAt,
                  appleTeam,
                  updatedAt,
                },
                provisioningProfile: {
                  developerPortalIdentifier: 'test-developer-identifier',
                  status: 'Active',
                  expiration: updatedAt,
                  appleTeam,
                  appleDevices: [],
                  updatedAt,
                },
              },
            ],
            pushKey: { keyIdentifier: 'test-key-identifier', appleTeam, updatedAt },
            appStoreConnectApiKeyForSubmissions: {
              keyIdentifier: 'test-keyIdentifier',
              issuerIdentifier: 'test-issuerIdentifier',
              name: 'test-name',
              roles: ['ADMIN'],
              appleTeam,
              updatedAt,
            },
          },
          {
            targetName: 'NotificationServiceExtension',
            bundleIdentifier: 'foo.bar.com.extension',
            appleTeam: null,
            buildCredentials: [],
            pushKey: null,
            appStoreConnectApiKeyForSubmissions: null,
          },
        ],
      },
      { preserveNulls: true }
    );
  });

  it('prints the credentials as text and does not ask for an Apple login in non-interactive mode', async () => {
    await createCommand(['--non-interactive']).runAsync();

    expect(Log.log).toHaveBeenCalledWith(expect.stringContaining('test-key-identifier'));
    expect(confirmAsync).not.toHaveBeenCalled();
    expect(promptAsync).not.toHaveBeenCalled();
  });

  it('opens the iOS menu in a terminal', async () => {
    jest.mocked(promptAsync).mockResolvedValueOnce({ action: IosActionType.Exit });

    await createCommand([]).runAsync();

    expect(confirmAsync).toHaveBeenCalledWith({
      message: 'Do you want to log in to your Apple account?',
    });
    expect(promptAsync).toHaveBeenCalledWith(
      expect.objectContaining({ message: 'What do you want to do?' })
    );
  });
});
