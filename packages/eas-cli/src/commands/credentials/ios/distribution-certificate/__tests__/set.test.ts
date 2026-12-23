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
  testAppleAppIdentifierFragment,
  testAppleTeamFragment,
  testDistCertFragmentNoDependencies,
  testIosAppBuildCredentialsFragment,
  testProvisioningProfile,
  testProvisioningProfileFragment,
  testTarget,
} from '../../../../../credentials/__tests__/fixtures-ios';
import * as IosGraphqlClient from '../../../../../credentials/ios/api/GraphqlClient';
import { authenticateAsync } from '../../../../../credentials/ios/appstore/authenticate';
import {
  AppleTeamType,
  AuthenticationMode,
} from '../../../../../credentials/ios/appstore/authenticateTypes';
import { ApplePlatform } from '../../../../../credentials/ios/appstore/constants';
import { listDistributionCertificatesAsync } from '../../../../../credentials/ios/appstore/distributionCertificate';
import { createOrReuseAdhocProvisioningProfileAsync } from '../../../../../credentials/ios/appstore/provisioningProfileAdhoc';
import { AppleDeviceClass } from '../../../../../graphql/generated';
import { AppQuery } from '../../../../../graphql/queries/AppQuery';
import { EnvironmentVariablesQuery } from '../../../../../graphql/queries/EnvironmentVariablesQuery';
import Log from '../../../../../log';
import { getApplePlatformFromTarget, resolveTargetsAsync } from '../../../../../project/ios/target';
import { confirmAsync, promptAsync } from '../../../../../prompts';
import { enableJsonOutput, printJsonOnlyOutput } from '../../../../../utils/json';
import CredentialsIosDistributionCertificateSet from '../set';

jest.mock('fs');
jest.mock('../../../../../credentials/ios/actions/CreateProvisioningProfile');
jest.mock('../../../../../credentials/ios/api/GraphqlClient');
jest.mock('../../../../../credentials/ios/appstore/authenticate');
jest.mock('../../../../../credentials/ios/appstore/distributionCertificate');
jest.mock('../../../../../credentials/ios/appstore/provisioningProfileAdhoc');
jest.mock('../../../../../graphql/queries/AppQuery');
jest.mock('../../../../../graphql/queries/EnvironmentVariablesQuery');
jest.mock('../../../../../log');
jest.mock('../../../../../project/ios/target');
jest.mock('../../../../../prompts');
jest.mock('../../../../../utils/json');

const testDistCert = {
  ...testDistCertFragmentNoDependencies,
  id: 'new-dist-cert-id',
  serialNumber: 'NEW-SERIAL',
};
const testExtensionTarget = {
  targetName: 'NotificationServiceExtension',
  bundleIdentifier: 'foo.bar.com.extension',
  entitlements: {},
};

describe(CredentialsIosDistributionCertificateSet, () => {
  const mockConfig = getMockOclifConfig();

  beforeEach(() => {
    jest.clearAllMocks();
    vol.reset();
    vol.fromJSON({
      'eas.json': JSON.stringify({
        build: {
          production: {},
          internal: { distribution: 'internal' },
          preview: { distribution: 'internal', ios: { enterpriseProvisioning: 'adhoc' } },
        },
      }),
    });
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
      .mockResolvedValue([testDistCertFragmentNoDependencies, testDistCert]);
    jest
      .mocked(IosGraphqlClient.createOrGetExistingAppleTeamAndUpdateNameIfChangedAsync)
      .mockResolvedValue(testAppleTeamFragment);
    jest
      .mocked(IosGraphqlClient.createOrGetExistingAppleAppIdentifierAsync)
      .mockResolvedValue(testAppleAppIdentifierFragment);
    jest.mocked(IosGraphqlClient.createOrUpdateIosAppBuildCredentialsAsync).mockResolvedValue({
      ...testIosAppBuildCredentialsFragment,
      distributionCertificate: testDistCert,
    });
  });

  afterEach(() => {
    delete process.env.EXPO_ASC_API_KEY_PATH;
    delete process.env.EXPO_ASC_KEY_ID;
    delete process.env.EXPO_ASC_ISSUER_ID;
    delete process.env.EXPO_APPLE_TEAM_ID;
  });

  function createCommand(argv: string[]): CredentialsIosDistributionCertificateSet {
    const command = new CredentialsIosDistributionCertificateSet(argv, mockConfig);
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

  it('assigns the certificate and a new provisioning profile without asking', async () => {
    await createCommand(['NEW-SERIAL', '-e', 'production', '--non-interactive']).runAsync();

    expect(authenticateAsync).toHaveBeenCalledWith({
      mode: AuthenticationMode.API_KEY,
      teamType: AppleTeamType.COMPANY_OR_ORGANIZATION,
    });
    expect(IosGraphqlClient.createOrUpdateIosAppBuildCredentialsAsync).toHaveBeenCalledWith(
      {},
      expect.objectContaining({ bundleIdentifier: 'foo.bar.com' }),
      expect.objectContaining({
        appleDistributionCertificateId: 'new-dist-cert-id',
        appleProvisioningProfileId: testProvisioningProfileFragment.id,
        iosDistributionType: 'APP_STORE',
      })
    );
    expect(Log.succeed).toHaveBeenCalledWith(
      'testapp (foo.bar.com) now uses the distribution certificate NEW-SERIAL'
    );
    expect(confirmAsync).not.toHaveBeenCalled();
    expect(promptAsync).not.toHaveBeenCalled();
  });

  it('prints the new build credentials as JSON without secrets', async () => {
    const { updatedAt } = testDistCert;
    const appleTeam = { appleTeamIdentifier: 'test-apple-team-identifier' };

    await createCommand(['NEW-SERIAL', '-e', 'production', '--json']).runAsync();

    expect(enableJsonOutput).toHaveBeenCalled();
    expect(printJsonOnlyOutput).toHaveBeenCalledWith(
      {
        distributionType: 'APP_STORE',
        distributionCertificate: {
          serialNumber: 'NEW-SERIAL',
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
      { preserveNulls: true }
    );
  });

  it('puts all registered devices of the platform into an ad hoc profile without asking', async () => {
    jest.mocked(getApplePlatformFromTarget).mockReturnValue(ApplePlatform.IOS);
    jest.mocked(IosGraphqlClient.getDevicesForAppleTeamAsync).mockResolvedValue([
      { id: '1', identifier: 'iphone-udid', deviceClass: AppleDeviceClass.Iphone, createdAt: '' },
      { id: '2', identifier: 'mac-udid', deviceClass: AppleDeviceClass.Mac, createdAt: '' },
    ]);
    jest
      .mocked(createOrReuseAdhocProvisioningProfileAsync)
      .mockResolvedValue(testProvisioningProfile);
    jest
      .mocked(IosGraphqlClient.createProvisioningProfileAsync)
      .mockResolvedValue(testProvisioningProfileFragment);

    await createCommand(['NEW-SERIAL', '-e', 'preview', '--non-interactive']).runAsync();

    expect(createOrReuseAdhocProvisioningProfileAsync).toHaveBeenCalledWith(
      testAuthCtx,
      ['iphone-udid'],
      'foo.bar.com',
      'NEW-SERIAL',
      'IOS_APP_ADHOC'
    );
    expect(IosGraphqlClient.createOrUpdateIosAppBuildCredentialsAsync).toHaveBeenCalledWith(
      {},
      expect.objectContaining({ bundleIdentifier: 'foo.bar.com' }),
      expect.objectContaining({
        appleDistributionCertificateId: 'new-dist-cert-id',
        iosDistributionType: 'AD_HOC',
      })
    );
    expect(promptAsync).not.toHaveBeenCalled();
  });

  it('asks for one of the certificates that are valid on Apple in a terminal', async () => {
    jest.mocked(listDistributionCertificatesAsync).mockResolvedValue([
      {
        id: 'apple-id',
        name: 'Distribution',
        status: 'Issued',
        created: 0,
        expires: 9999999999,
        ownerName: 'Example Org',
        ownerId: 'TEAMID',
        serialNumber: 'NEW-SERIAL',
      },
    ]);
    jest.mocked(promptAsync).mockResolvedValueOnce({ chosenDistCert: testDistCert });

    await createCommand(['-e', 'production']).runAsync();

    expect(promptAsync).toHaveBeenCalledWith(
      expect.objectContaining({
        message: 'Select certificate from the list.',
        choices: [{ title: expect.stringContaining('NEW-SERIAL'), value: testDistCert }],
      })
    );
    expect(IosGraphqlClient.createOrUpdateIosAppBuildCredentialsAsync).toHaveBeenCalled();
  });

  it('fails in non-interactive mode without an App Store Connect API key', async () => {
    delete process.env.EXPO_ASC_KEY_ID;
    delete process.env.EXPO_APPLE_TEAM_ID;

    await expect(
      createCommand(['NEW-SERIAL', '-e', 'production', '--non-interactive']).runAsync()
    ).rejects.toThrow('Set these environment variables: EXPO_ASC_KEY_ID, EXPO_APPLE_TEAM_ID.');
    expect(authenticateAsync).not.toHaveBeenCalled();
  });

  it('fails in non-interactive mode without a serial number', async () => {
    await expect(createCommand(['--non-interactive']).runAsync()).rejects.toThrow(
      'The SERIAL-NUMBER argument is required in non-interactive mode.'
    );
  });

  it('fails if the account has no certificate with the serial number', async () => {
    await expect(
      createCommand(['UNKNOWN', '-e', 'production', '--json']).runAsync()
    ).rejects.toThrow(
      'has no distribution certificate with the serial number "UNKNOWN". Available serial numbers: test-serial, NEW-SERIAL.'
    );
    expect(enableJsonOutput).toHaveBeenCalled();
  });

  it('fails before it calls Apple if the certificate belongs to another team', async () => {
    jest.mocked(IosGraphqlClient.getDistributionCertificatesForAccountAsync).mockResolvedValue([
      {
        ...testDistCert,
        appleTeam: { ...testAppleTeamFragment, appleTeamIdentifier: 'OTHERTEAM' },
      },
    ]);

    await expect(
      createCommand(['NEW-SERIAL', '-e', 'production', '--non-interactive']).runAsync()
    ).rejects.toThrow(
      'The distribution certificate belongs to the Apple team OTHERTEAM, but you are logged in to the Apple team test-apple-team-identifier.'
    );
    expect(IosGraphqlClient.createOrUpdateIosAppBuildCredentialsAsync).not.toHaveBeenCalled();
  });

  it('does not create an ad hoc profile if the type of internal distribution is unknown', async () => {
    await expect(
      createCommand(['NEW-SERIAL', '-e', 'internal', '--non-interactive']).runAsync()
    ).rejects.toThrow('Set "enterpriseProvisioning" to "adhoc" or "universal"');
    expect(authenticateAsync).not.toHaveBeenCalled();
    expect(createOrReuseAdhocProvisioningProfileAsync).not.toHaveBeenCalled();
  });

  it('fails with an empty serial number', async () => {
    await expect(
      createCommand(['', '-e', 'production', '--non-interactive']).runAsync()
    ).rejects.toThrow('has no distribution certificate with the serial number ""');
    expect(IosGraphqlClient.createOrUpdateIosAppBuildCredentialsAsync).not.toHaveBeenCalled();
  });

  it('requires --target in non-interactive mode if the app has more than one target', async () => {
    jest.mocked(resolveTargetsAsync).mockResolvedValue([testTarget, testExtensionTarget]);

    await expect(
      createCommand(['NEW-SERIAL', '-e', 'production', '--json']).runAsync()
    ).rejects.toThrow(
      '--target is required in non-interactive mode if the app has more than one target. Available targets: testapp, NotificationServiceExtension.'
    );
    expect(enableJsonOutput).toHaveBeenCalled();
  });

  it('assigns the certificate to the target from the --target flag', async () => {
    jest.mocked(resolveTargetsAsync).mockResolvedValue([testTarget, testExtensionTarget]);

    await createCommand([
      'NEW-SERIAL',
      '-e',
      'production',
      '--target',
      'NotificationServiceExtension',
      '--json',
    ]).runAsync();

    expect(IosGraphqlClient.createOrUpdateIosAppBuildCredentialsAsync).toHaveBeenCalledWith(
      {},
      expect.objectContaining({ bundleIdentifier: 'foo.bar.com.extension' }),
      expect.objectContaining({ appleDistributionCertificateId: 'new-dist-cert-id' })
    );
    expect(enableJsonOutput).toHaveBeenCalled();
  });
});
