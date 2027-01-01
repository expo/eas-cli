import { vol } from 'memfs';

import { getMockOclifConfig } from '../../../../../__tests__/commands/utils';
import { testAuthCtx } from '../../../../../credentials/__tests__/fixtures-appstore';
import {
  jester,
  testAppJson,
  testAppQueryByIdResponse,
  testProjectId,
} from '../../../../../credentials/__tests__/fixtures-constants';
import {
  testDistCertFragmentNoDependencies,
  testDistCertFragmentOneDependency,
  testTarget,
} from '../../../../../credentials/__tests__/fixtures-ios';
import * as IosGraphqlClient from '../../../../../credentials/ios/api/GraphqlClient';
import { authenticateAsync } from '../../../../../credentials/ios/appstore/authenticate';
import {
  listDistributionCertificatesAsync,
  revokeDistributionCertificateAsync,
} from '../../../../../credentials/ios/appstore/distributionCertificate';
import { AppQuery } from '../../../../../graphql/queries/AppQuery';
import { EnvironmentVariablesQuery } from '../../../../../graphql/queries/EnvironmentVariablesQuery';
import { resolveTargetsAsync } from '../../../../../project/ios/target';
import { confirmAsync } from '../../../../../prompts';
import { enableJsonOutput, printJsonOnlyOutput } from '../../../../../utils/json';
import CredentialsIosDistributionCertificateDelete from '../delete';

jest.mock('fs');
jest.mock('../../../../../credentials/ios/api/GraphqlClient');
jest.mock('../../../../../credentials/ios/appstore/authenticate');
jest.mock('../../../../../credentials/ios/appstore/distributionCertificate');
jest.mock('../../../../../graphql/queries/AppQuery');
jest.mock('../../../../../graphql/queries/EnvironmentVariablesQuery');
jest.mock('../../../../../log');
jest.mock('../../../../../project/ios/target');
jest.mock('../../../../../prompts');
jest.mock('../../../../../utils/json');

const testCertificateFromApple = {
  id: 'apple-certificate-id',
  name: 'Distribution',
  status: 'Issued',
  created: 0,
  expires: 9999999999,
  ownerName: 'Example Org',
  ownerId: 'TEAMID',
  serialNumber: 'test-serial',
};

describe(CredentialsIosDistributionCertificateDelete, () => {
  const mockConfig = getMockOclifConfig();

  beforeEach(() => {
    jest.clearAllMocks();
    vol.reset();
    vol.fromJSON({ 'eas.json': JSON.stringify({ build: { production: {} } }) });
    process.env.EXPO_ASC_API_KEY_PATH = './AuthKey.p8';
    process.env.EXPO_ASC_KEY_ID = 'KEYID';
    process.env.EXPO_ASC_ISSUER_ID = 'issuer-id';
    process.env.EXPO_APPLE_TEAM_ID = 'TEAMID';
    jest.mocked(AppQuery.byIdAsync).mockResolvedValue(testAppQueryByIdResponse);
    jest.mocked(EnvironmentVariablesQuery.byAppIdWithSensitiveAsync).mockResolvedValue([]);
    jest.mocked(resolveTargetsAsync).mockResolvedValue([testTarget]);
    jest.mocked(authenticateAsync).mockResolvedValue(testAuthCtx);
    jest
      .mocked(IosGraphqlClient.getDistributionCertificatesForAccountAsync)
      .mockResolvedValue([
        testDistCertFragmentOneDependency,
        { ...testDistCertFragmentNoDependencies, id: 'same-certificate-id' },
        { ...testDistCertFragmentNoDependencies, id: 'other-id', serialNumber: 'other' },
      ]);
  });

  afterEach(() => {
    delete process.env.EXPO_ASC_API_KEY_PATH;
    delete process.env.EXPO_ASC_KEY_ID;
    delete process.env.EXPO_ASC_ISSUER_ID;
    delete process.env.EXPO_APPLE_TEAM_ID;
  });

  function createCommand(argv: string[]): CredentialsIosDistributionCertificateDelete {
    const command = new CredentialsIosDistributionCertificateDelete(argv, mockConfig);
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

  it('deletes all certificates with the serial number and their profiles without asking', async () => {
    const { updatedAt } = testDistCertFragmentOneDependency;
    const certificateJson = {
      serialNumber: 'test-serial',
      validityNotAfter: updatedAt,
      appleTeam: { appleTeamIdentifier: 'test-apple-team-identifier' },
      updatedAt,
    };

    await createCommand(['test-serial', '--json']).runAsync();

    expect(jest.mocked(IosGraphqlClient.deleteDistributionCertificateAsync).mock.calls).toEqual([
      [{}, 'test-dist-cert-id-1'],
      [{}, 'same-certificate-id'],
    ]);
    expect(IosGraphqlClient.deleteProvisioningProfilesAsync).toHaveBeenCalledWith({}, [
      'test-provisioning-profile-id',
    ]);
    expect(enableJsonOutput).toHaveBeenCalled();
    expect(printJsonOnlyOutput).toHaveBeenCalledWith(
      {
        deletedDistributionCertificates: [certificateJson, certificateJson],
      },
      { preserveNulls: true }
    );
    expect(confirmAsync).not.toHaveBeenCalled();
    expect(authenticateAsync).not.toHaveBeenCalled();
  });

  it('deletes nothing in a terminal if the user cancels', async () => {
    jest.mocked(confirmAsync).mockResolvedValueOnce(false);

    await expect(createCommand(['test-serial', '--revoke']).runAsync()).rejects.toThrow(
      'Canceled deletion of the distribution certificate test-serial.'
    );

    expect(confirmAsync).toHaveBeenCalledWith({
      message: 'You are removing certificate used by @testuser/testapp. Do you want to continue?',
    });
    expect(revokeDistributionCertificateAsync).not.toHaveBeenCalled();
    expect(IosGraphqlClient.deleteDistributionCertificateAsync).not.toHaveBeenCalled();
  });

  it('changes nothing for an unused certificate with --revoke if the user cancels', async () => {
    jest.mocked(confirmAsync).mockResolvedValueOnce(false);
    jest.mocked(listDistributionCertificatesAsync).mockResolvedValue([testCertificateFromApple]);
    jest
      .mocked(IosGraphqlClient.getDistributionCertificatesForAccountAsync)
      .mockResolvedValue([testDistCertFragmentNoDependencies]);

    await expect(createCommand(['test-serial', '--revoke']).runAsync()).rejects.toThrow(
      'Canceled deletion of the distribution certificate test-serial.'
    );

    expect(confirmAsync).toHaveBeenCalledWith({
      message: 'Delete the distribution certificate test-serial?',
    });
    expect(revokeDistributionCertificateAsync).not.toHaveBeenCalled();
    expect(IosGraphqlClient.deleteDistributionCertificateAsync).not.toHaveBeenCalled();
  });

  it('revokes the certificate on Apple with --revoke', async () => {
    jest.mocked(listDistributionCertificatesAsync).mockResolvedValue([testCertificateFromApple]);

    await createCommand(['test-serial', '--revoke', '--non-interactive']).runAsync();

    expect(revokeDistributionCertificateAsync).toHaveBeenCalledTimes(1);
    expect(revokeDistributionCertificateAsync).toHaveBeenCalledWith(testAuthCtx, [
      'apple-certificate-id',
    ]);
    expect(IosGraphqlClient.deleteDistributionCertificateAsync).toHaveBeenCalledTimes(2);
  });

  it('changes nothing with --revoke if the Apple team does not have the certificate', async () => {
    jest
      .mocked(listDistributionCertificatesAsync)
      .mockResolvedValue([{ ...testCertificateFromApple, serialNumber: 'other' }]);

    await expect(
      createCommand(['test-serial', '--revoke', '--non-interactive']).runAsync()
    ).rejects.toThrow(
      'The Apple team test-apple-team-identifier has no distribution certificate with the serial number "test-serial". Nothing was deleted.'
    );
    expect(revokeDistributionCertificateAsync).not.toHaveBeenCalled();
    expect(IosGraphqlClient.deleteDistributionCertificateAsync).not.toHaveBeenCalled();
  });

  it('changes nothing with --revoke in non-interactive mode without an App Store Connect API key', async () => {
    delete process.env.EXPO_ASC_API_KEY_PATH;

    await expect(
      createCommand(['test-serial', '--revoke', '--non-interactive']).runAsync()
    ).rejects.toThrow('Set these environment variables: EXPO_ASC_API_KEY_PATH.');
    expect(IosGraphqlClient.deleteDistributionCertificateAsync).not.toHaveBeenCalled();
  });
});
