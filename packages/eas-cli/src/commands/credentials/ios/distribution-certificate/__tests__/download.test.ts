import { vol } from 'memfs';
import path from 'path';

import { getMockOclifConfig } from '../../../../../__tests__/commands/utils';
import {
  jester,
  testAppJson,
  testAppQueryByIdResponse,
  testProjectId,
} from '../../../../../credentials/__tests__/fixtures-constants';
import {
  testCommonIosAppCredentialsFragment,
  testDistCertFragmentNoDependencies,
  testTarget,
} from '../../../../../credentials/__tests__/fixtures-ios';
import * as IosGraphqlClient from '../../../../../credentials/ios/api/GraphqlClient';
import { AppQuery } from '../../../../../graphql/queries/AppQuery';
import { EnvironmentVariablesQuery } from '../../../../../graphql/queries/EnvironmentVariablesQuery';
import Log from '../../../../../log';
import { resolveTargetsAsync } from '../../../../../project/ios/target';
import { confirmAsync } from '../../../../../prompts';
import { enableJsonOutput, printJsonOnlyOutput } from '../../../../../utils/json';
import CredentialsIosDistributionCertificateDownload from '../download';

jest.mock('fs');
jest.mock('../../../../../credentials/ios/api/GraphqlClient');
jest.mock('../../../../../graphql/queries/AppQuery');
jest.mock('../../../../../graphql/queries/EnvironmentVariablesQuery');
jest.mock('../../../../../log');
jest.mock('../../../../../project/ios/target');
jest.mock('../../../../../prompts');
jest.mock('../../../../../utils/json');

const { updatedAt } = testDistCertFragmentNoDependencies;
const testDistCertJson = {
  serialNumber: 'test-serial',
  validityNotAfter: updatedAt,
  appleTeam: { appleTeamIdentifier: 'test-apple-team-identifier' },
  updatedAt,
};

describe(CredentialsIosDistributionCertificateDownload, () => {
  const mockConfig = getMockOclifConfig();

  beforeEach(() => {
    jest.clearAllMocks();
    vol.reset();
    vol.fromJSON({ 'eas.json': JSON.stringify({ build: { production: {} } }) });
    jest.mocked(AppQuery.byIdAsync).mockResolvedValue(testAppQueryByIdResponse);
    jest.mocked(EnvironmentVariablesQuery.byAppIdWithSensitiveAsync).mockResolvedValue([]);
    jest.mocked(resolveTargetsAsync).mockResolvedValue([testTarget]);
    jest
      .mocked(IosGraphqlClient.getIosAppCredentialsWithBuildCredentialsAsync)
      .mockResolvedValue(testCommonIosAppCredentialsFragment);
    jest.mocked(IosGraphqlClient.getDistributionCertificatesForAccountAsync).mockResolvedValue([
      testDistCertFragmentNoDependencies,
      {
        ...testDistCertFragmentNoDependencies,
        serialNumber: 'other',
        certificateP12: 'b3RoZXI=',
      },
    ]);
  });

  function createCommand(argv: string[]): CredentialsIosDistributionCertificateDownload {
    const command = new CredentialsIosDistributionCertificateDownload(argv, mockConfig);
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

  it('saves the certificate of the target and prints JSON without the password', async () => {
    await createCommand(['--json']).runAsync();

    expect(vol.readFileSync('test-serial.p12', 'utf8')).toBe('certp12');
    expect(vol.statSync('test-serial.p12').mode & 0o777).toBe(0o600);
    expect(enableJsonOutput).toHaveBeenCalled();
    expect(printJsonOnlyOutput).toHaveBeenCalledWith(
      { outputPath: path.resolve('test-serial.p12'), distributionCertificate: testDistCertJson },
      { preserveNulls: true }
    );
    expect(confirmAsync).not.toHaveBeenCalled();
  });

  it('saves the certificate with the serial number to the --output path', async () => {
    vol.fromJSON({ 'certs/ios.p12': 'old' });

    await createCommand(['other', '--output', 'certs/ios.p12', '--non-interactive']).runAsync();

    expect(vol.readFileSync('certs/ios.p12', 'utf8')).toBe('other');
    expect(vol.readFileSync('certs/ios_OLD_1.p12', 'utf8')).toBe('old');
  });

  it('prints the password with --show-secrets', async () => {
    await createCommand(['--json', '--show-secrets']).runAsync();

    expect(enableJsonOutput).toHaveBeenCalled();
    expect(printJsonOnlyOutput).toHaveBeenCalledWith(
      {
        outputPath: path.resolve('test-serial.p12'),
        distributionCertificate: testDistCertJson,
        certificatePassword: 'test-password',
      },
      { preserveNulls: true }
    );
  });

  it('asks before it shows the password in a terminal', async () => {
    jest.mocked(confirmAsync).mockResolvedValueOnce(true);

    await createCommand([]).runAsync();

    expect(confirmAsync).toHaveBeenCalledWith({
      message: 'Do you want to display the password of the distribution certificate?',
    });
    expect(Log.log).toHaveBeenCalledWith('Certificate password: test-password');
  });

  it('fails if the target has no certificate', async () => {
    jest
      .mocked(IosGraphqlClient.getIosAppCredentialsWithBuildCredentialsAsync)
      .mockResolvedValue(null);

    await expect(createCommand(['--json']).runAsync()).rejects.toThrow(
      'No distribution certificate is associated with the APP_STORE configuration of foo.bar.com.'
    );
    expect(enableJsonOutput).toHaveBeenCalled();
  });

  it('fails if the account has no certificate with the serial number', async () => {
    await expect(createCommand(['unknown', '--json']).runAsync()).rejects.toThrow(
      'has no distribution certificate with the serial number "unknown". Available serial numbers: test-serial, other.'
    );
    expect(enableJsonOutput).toHaveBeenCalled();
  });
});
