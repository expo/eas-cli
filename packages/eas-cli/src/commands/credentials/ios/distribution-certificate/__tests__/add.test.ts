import { vol } from 'memfs';

import { getMockOclifConfig } from '../../../../../__tests__/commands/utils';
import { testPKCS12Keystore } from '../../../../../credentials/__tests__/fixtures-android';
import { testAuthCtx } from '../../../../../credentials/__tests__/fixtures-appstore';
import {
  jester,
  testAppJson,
  testAppQueryByIdResponse,
  testProjectId,
} from '../../../../../credentials/__tests__/fixtures-constants';
import {
  testAppleAppIdentifierFragment,
  testAppleTeamFragment,
  testDistCert,
  testDistCertFragmentNoDependencies,
  testIosAppBuildCredentialsFragment,
  testProvisioningProfileFragment,
  testTarget,
} from '../../../../../credentials/__tests__/fixtures-ios';
import * as IosGraphqlClient from '../../../../../credentials/ios/api/GraphqlClient';
import { authenticateAsync } from '../../../../../credentials/ios/appstore/authenticate';
import { createDistributionCertificateAsync } from '../../../../../credentials/ios/appstore/distributionCertificate';
import { AppQuery } from '../../../../../graphql/queries/AppQuery';
import { EnvironmentVariablesQuery } from '../../../../../graphql/queries/EnvironmentVariablesQuery';
import Log from '../../../../../log';
import { resolveTargetsAsync } from '../../../../../project/ios/target';
import { confirmAsync, promptAsync } from '../../../../../prompts';
import { enableJsonOutput, printJsonOnlyOutput } from '../../../../../utils/json';
import CredentialsIosDistributionCertificateAdd from '../add';

jest.mock('fs');
jest.mock('../../../../../credentials/ios/actions/CreateProvisioningProfile');
jest.mock('../../../../../credentials/ios/api/GraphqlClient');
jest.mock('../../../../../credentials/ios/appstore/authenticate');
jest.mock('../../../../../credentials/ios/appstore/distributionCertificate');
jest.mock('../../../../../graphql/queries/AppQuery');
jest.mock('../../../../../graphql/queries/EnvironmentVariablesQuery');
jest.mock('../../../../../log');
jest.mock('../../../../../project/ios/target');
jest.mock('../../../../../prompts');
jest.mock('../../../../../utils/json');

const uploadArgv = [
  '--p12-path',
  'ios.p12',
  '--apple-team-id',
  testAuthCtx.team.id,
  '--non-interactive',
];
const testP12SerialNumber = '5726228F';
const testAddedDistCert = {
  ...testDistCertFragmentNoDependencies,
  id: 'added-dist-cert-id',
  serialNumber: testP12SerialNumber,
};

describe(CredentialsIosDistributionCertificateAdd, () => {
  const mockConfig = getMockOclifConfig();

  beforeEach(() => {
    jest.clearAllMocks();
    vol.reset();
    vol.fromJSON({ 'eas.json': JSON.stringify({ build: { production: {} } }) });
    // A PKCS#12 file with one certificate, as in the .p12 file of a distribution certificate
    vol.writeFileSync('ios.p12', Buffer.from(testPKCS12Keystore.keystore, 'base64'));
    process.env.EXPO_APPLE_P12_PASSWORD = testPKCS12Keystore.keystorePassword;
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
      .mockResolvedValue([testDistCertFragmentNoDependencies]);
    jest
      .mocked(IosGraphqlClient.createDistributionCertificateAsync)
      .mockResolvedValue(testAddedDistCert);
    jest
      .mocked(IosGraphqlClient.createOrGetExistingAppleTeamAndUpdateNameIfChangedAsync)
      .mockResolvedValue(testAppleTeamFragment);
    jest
      .mocked(IosGraphqlClient.createOrGetExistingAppleAppIdentifierAsync)
      .mockResolvedValue(testAppleAppIdentifierFragment);
    jest
      .mocked(IosGraphqlClient.createOrUpdateIosAppBuildCredentialsAsync)
      .mockResolvedValue(testIosAppBuildCredentialsFragment);
  });

  afterEach(() => {
    delete process.env.EXPO_APPLE_P12_PASSWORD;
    delete process.env.EXPO_ASC_API_KEY_PATH;
    delete process.env.EXPO_ASC_KEY_ID;
    delete process.env.EXPO_ASC_ISSUER_ID;
    delete process.env.EXPO_APPLE_TEAM_ID;
  });

  function createCommand(argv: string[]): CredentialsIosDistributionCertificateAdd {
    const command = new CredentialsIosDistributionCertificateAdd(argv, mockConfig);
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

  it('uploads the certificate of the file without a login to Apple', async () => {
    const { updatedAt } = testAddedDistCert;

    await createCommand([...uploadArgv, '--json']).runAsync();

    expect(IosGraphqlClient.createDistributionCertificateAsync).toHaveBeenCalledWith(
      {},
      expect.objectContaining({ name: jester.accounts[0].name }),
      {
        certP12: testPKCS12Keystore.keystore,
        certPassword: testPKCS12Keystore.keystorePassword,
        distCertSerialNumber: testP12SerialNumber,
        teamId: testAuthCtx.team.id,
      }
    );
    expect(enableJsonOutput).toHaveBeenCalled();
    expect(printJsonOnlyOutput).toHaveBeenCalledWith(
      {
        serialNumber: testP12SerialNumber,
        validityNotAfter: updatedAt,
        appleTeam: { appleTeamIdentifier: 'test-apple-team-identifier' },
        updatedAt,
      },
      { preserveNulls: true }
    );
    expect(authenticateAsync).not.toHaveBeenCalled();
    expect(IosGraphqlClient.createOrUpdateIosAppBuildCredentialsAsync).not.toHaveBeenCalled();
  });

  it('creates a certificate on Apple without asking if there is no --p12-path', async () => {
    jest.mocked(createDistributionCertificateAsync).mockResolvedValue(testDistCert);

    await createCommand(['--non-interactive']).runAsync();

    expect(IosGraphqlClient.createDistributionCertificateAsync).toHaveBeenCalledWith(
      {},
      expect.anything(),
      testDistCert
    );
    expect(confirmAsync).not.toHaveBeenCalled();
    expect(promptAsync).not.toHaveBeenCalled();
  });

  it('assigns the certificate and a new provisioning profile to the target with --set', async () => {
    await createCommand([...uploadArgv, '--set']).runAsync();

    expect(IosGraphqlClient.createOrUpdateIosAppBuildCredentialsAsync).toHaveBeenCalledWith(
      {},
      expect.objectContaining({ bundleIdentifier: 'foo.bar.com' }),
      expect.objectContaining({
        appleDistributionCertificateId: 'added-dist-cert-id',
        appleProvisioningProfileId: testProvisioningProfileFragment.id,
      })
    );
    expect(Log.succeed).toHaveBeenCalledWith(
      `testapp (foo.bar.com) now uses the distribution certificate ${testP12SerialNumber}`
    );
  });

  it('uploads nothing with --set if there is no App Store Connect API key', async () => {
    delete process.env.EXPO_ASC_KEY_ID;

    await expect(createCommand([...uploadArgv, '--set']).runAsync()).rejects.toThrow(
      'Set these environment variables: EXPO_ASC_KEY_ID.'
    );
    expect(IosGraphqlClient.createDistributionCertificateAsync).not.toHaveBeenCalled();
  });

  it('uploads nothing with --set if the certificate belongs to another team', async () => {
    const argv = ['--p12-path', 'ios.p12', '--apple-team-id', 'OTHERTEAM', '--set'];

    await expect(createCommand([...argv, '--non-interactive']).runAsync()).rejects.toThrow(
      'The distribution certificate belongs to the Apple team OTHERTEAM'
    );
    expect(IosGraphqlClient.createDistributionCertificateAsync).not.toHaveBeenCalled();
  });

  it('creates nothing on Apple if --apple-team-id is empty', async () => {
    const argv = ['--p12-path', 'ios.p12', '--apple-team-id', '', '--non-interactive'];

    await expect(createCommand(argv).runAsync()).rejects.toThrow(
      '--apple-team-id cannot be empty.'
    );
    expect(createDistributionCertificateAsync).not.toHaveBeenCalled();
    expect(IosGraphqlClient.createDistributionCertificateAsync).not.toHaveBeenCalled();
  });

  it('fails if the password is empty', async () => {
    process.env.EXPO_APPLE_P12_PASSWORD = '';

    await expect(createCommand(uploadArgv).runAsync()).rejects.toThrow(
      'it cannot be empty. Set the environment variable EXPO_APPLE_P12_PASSWORD.'
    );
  });

  it('fails before the upload if the password is wrong', async () => {
    process.env.EXPO_APPLE_P12_PASSWORD = 'wrong';

    await expect(createCommand(uploadArgv).runAsync()).rejects.toThrow(
      'Check that your password is correct.'
    );
    expect(IosGraphqlClient.createDistributionCertificateAsync).not.toHaveBeenCalled();
  });

  it('fails if EAS already has the certificate', async () => {
    jest
      .mocked(IosGraphqlClient.getDistributionCertificatesForAccountAsync)
      .mockResolvedValue([testAddedDistCert]);

    await expect(createCommand(uploadArgv).runAsync()).rejects.toThrow(
      'To use it, run eas credentials:ios:distribution-certificate:set 5726228F'
    );
    expect(IosGraphqlClient.createDistributionCertificateAsync).not.toHaveBeenCalled();
  });
});
