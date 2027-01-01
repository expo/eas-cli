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
  testProvisioningProfileFragment,
  testTarget,
} from '../../../../../credentials/__tests__/fixtures-ios';
import * as IosGraphqlClient from '../../../../../credentials/ios/api/GraphqlClient';
import { AppQuery } from '../../../../../graphql/queries/AppQuery';
import { EnvironmentVariablesQuery } from '../../../../../graphql/queries/EnvironmentVariablesQuery';
import { resolveTargetsAsync } from '../../../../../project/ios/target';
import { confirmAsync } from '../../../../../prompts';
import { enableJsonOutput, printJsonOnlyOutput } from '../../../../../utils/json';
import CredentialsIosProvisioningProfileDelete from '../delete';

jest.mock('fs');
jest.mock('../../../../../credentials/ios/api/GraphqlClient');
jest.mock('../../../../../graphql/queries/AppQuery');
jest.mock('../../../../../graphql/queries/EnvironmentVariablesQuery');
jest.mock('../../../../../log');
jest.mock('../../../../../project/ios/target');
jest.mock('../../../../../prompts');
jest.mock('../../../../../utils/json');

describe(CredentialsIosProvisioningProfileDelete, () => {
  const mockConfig = getMockOclifConfig();

  beforeEach(() => {
    jest.clearAllMocks();
    vol.reset();
    vol.fromJSON({
      'eas.json': JSON.stringify({
        build: { production: {} },
      }),
    });
    jest.mocked(AppQuery.byIdAsync).mockResolvedValue(testAppQueryByIdResponse);
    jest.mocked(EnvironmentVariablesQuery.byAppIdWithSensitiveAsync).mockResolvedValue([]);
    jest.mocked(resolveTargetsAsync).mockResolvedValue([testTarget]);
    jest
      .mocked(IosGraphqlClient.getIosAppCredentialsWithBuildCredentialsAsync)
      .mockResolvedValue(testCommonIosAppCredentialsFragment);
  });

  function createCommand(argv: string[]): CredentialsIosProvisioningProfileDelete {
    const command = new CredentialsIosProvisioningProfileDelete(argv, mockConfig);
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

  it('deletes the provisioning profile of the target without asking', async () => {
    const { updatedAt } = testProvisioningProfileFragment;

    await createCommand(['--json']).runAsync();

    expect(IosGraphqlClient.deleteProvisioningProfilesAsync).toHaveBeenCalledWith({}, [
      testProvisioningProfileFragment.id,
    ]);
    expect(confirmAsync).not.toHaveBeenCalled();
    expect(enableJsonOutput).toHaveBeenCalled();
    expect(printJsonOnlyOutput).toHaveBeenCalledWith(
      {
        deletedProvisioningProfiles: [
          {
            developerPortalIdentifier: 'test-developer-identifier',
            status: 'Active',
            expiration: updatedAt,
            appleTeam: { appleTeamIdentifier: 'test-apple-team-identifier' },
            appleDevices: [],
            updatedAt,
          },
        ],
      },
      { preserveNulls: true }
    );
  });

  it('deletes nothing in a terminal if the user cancels', async () => {
    jest.mocked(confirmAsync).mockResolvedValueOnce(false);

    await expect(createCommand([]).runAsync()).rejects.toThrow(
      'Canceled deletion of the provisioning profile.'
    );

    expect(confirmAsync).toHaveBeenCalledWith({
      message:
        'Delete the provisioning profile associated with the APP_STORE configuration of foo.bar.com?',
    });
    expect(IosGraphqlClient.deleteProvisioningProfilesAsync).not.toHaveBeenCalled();
  });

  it('fails if the target has no provisioning profile', async () => {
    jest
      .mocked(IosGraphqlClient.getIosAppCredentialsWithBuildCredentialsAsync)
      .mockResolvedValue(null);

    await expect(createCommand(['--json']).runAsync()).rejects.toThrow(
      'No provisioning profile is associated with the APP_STORE configuration of foo.bar.com.'
    );
    expect(enableJsonOutput).toHaveBeenCalled();
  });
});
