import { vol } from 'memfs';
import path from 'path';

import { getMockOclifConfig } from '../../../../../__tests__/commands/utils';
import { testProvisioningProfileBase64 } from '../../../../../credentials/__tests__/fixtures-base64-data';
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
import { enableJsonOutput, printJsonOnlyOutput } from '../../../../../utils/json';
import CredentialsIosProvisioningProfileDownload from '../download';

jest.mock('fs');
jest.mock('../../../../../credentials/ios/api/GraphqlClient');
jest.mock('../../../../../graphql/queries/AppQuery');
jest.mock('../../../../../graphql/queries/EnvironmentVariablesQuery');
jest.mock('../../../../../log');
jest.mock('../../../../../project/ios/target');
jest.mock('../../../../../prompts');
jest.mock('../../../../../utils/json');

describe(CredentialsIosProvisioningProfileDownload, () => {
  const mockConfig = getMockOclifConfig();

  beforeEach(() => {
    jest.clearAllMocks();
    vol.reset();
    vol.fromJSON({
      'eas.json': JSON.stringify({
        build: { production: {}, preview: { distribution: 'internal' } },
      }),
    });
    jest.mocked(AppQuery.byIdAsync).mockResolvedValue(testAppQueryByIdResponse);
    jest.mocked(EnvironmentVariablesQuery.byAppIdWithSensitiveAsync).mockResolvedValue([]);
    jest.mocked(resolveTargetsAsync).mockResolvedValue([testTarget]);
    jest
      .mocked(IosGraphqlClient.getIosAppCredentialsWithBuildCredentialsAsync)
      .mockResolvedValue(testCommonIosAppCredentialsFragment);
  });

  function createCommand(argv: string[]): CredentialsIosProvisioningProfileDownload {
    const command = new CredentialsIosProvisioningProfileDownload(argv, mockConfig);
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

  it('saves the provisioning profile of the target', async () => {
    const { updatedAt } = testProvisioningProfileFragment;

    await createCommand(['-e', 'production', '--json']).runAsync();

    const filename = 'foo.bar.com_APP_STORE.mobileprovision';
    expect(vol.readFileSync(filename, 'base64')).toBe(testProvisioningProfileBase64);
    expect(vol.statSync(filename).mode & 0o777).toBe(0o600);
    expect(enableJsonOutput).toHaveBeenCalled();
    expect(printJsonOnlyOutput).toHaveBeenCalledWith(
      {
        outputPath: path.resolve(filename),
        provisioningProfile: {
          developerPortalIdentifier: 'test-developer-identifier',
          status: 'Active',
          expiration: updatedAt,
          appleTeam: { appleTeamIdentifier: 'test-apple-team-identifier' },
          appleDevices: [],
          updatedAt,
        },
      },
      { preserveNulls: true }
    );
  });

  it('fails if the target has no provisioning profile', async () => {
    jest
      .mocked(IosGraphqlClient.getIosAppCredentialsWithBuildCredentialsAsync)
      .mockResolvedValue(null);

    await expect(createCommand(['-e', 'production', '--json']).runAsync()).rejects.toThrow(
      'No provisioning profile is associated with the APP_STORE configuration of foo.bar.com.'
    );
    expect(enableJsonOutput).toHaveBeenCalled();
  });

  it('fails in non-interactive mode if the type of internal distribution is unknown', async () => {
    await expect(createCommand(['-e', 'preview', '--json']).runAsync()).rejects.toThrow(
      'Set "enterpriseProvisioning" to "adhoc" or "universal" in the build profile in eas.json.'
    );
    expect(enableJsonOutput).toHaveBeenCalled();
  });
});
