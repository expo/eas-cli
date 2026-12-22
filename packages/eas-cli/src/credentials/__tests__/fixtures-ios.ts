import { UserRole } from '@expo/apple-utils';
import path from 'path';

import { getMockViewerUserPermission } from '../../__tests__/viewerUserPermission';
import { testProvisioningProfileBase64 } from './fixtures-base64-data';
import { testAppJson } from './fixtures-constants';
import {
  AppFragment,
  AppStoreConnectApiKeyFragment,
  AppStoreConnectUserRole,
  AppleAppIdentifierFragment,
  AppleDistributionCertificateFragment,
  AppleProvisioningProfileFragment,
  ApplePushKeyFragment,
  AppleTeamFragment,
  CommonIosAppCredentialsFragment,
  IosAppBuildCredentialsFragment,
  IosDistributionType,
  Role,
} from '../../graphql/generated';
import * as IosGraphqlClient from '../ios/api/GraphqlClient';
import {
  AscApiKey,
  DistributionCertificate,
  ProvisioningProfile,
} from '../ios/appstore/Credentials.types';
import { Target } from '../ios/types';

const now = new Date();

export const testAscApiKey: AscApiKey = {
  keyId: 'test-keyIdentifier',
  issuerId: 'test-issuer-id-from-apple',
  teamId: 'test-team-id',
  teamName: 'test-team-name',
  name: 'test-name',
  roles: [UserRole.ADMIN],
  isRevoked: false,
  keyP8: 'test-key-p8',
};

export const testProvisioningProfile: ProvisioningProfile = {
  provisioningProfileId: 'test-id',
  provisioningProfile: testProvisioningProfileBase64,
  teamId: 'id',
};

export const testAppleTeamFragment: AppleTeamFragment = {
  id: 'test-apple-team-id-1',
  appleTeamIdentifier: 'test-apple-team-identifier',
};

export const testAppleAppIdentifierFragment: AppleAppIdentifierFragment = {
  id: 'test-apple-app-identifier-id-1',
  bundleIdentifier: 'foo.bar.com',
};

export const testAppFragment: AppFragment = {
  id: 'test-app-id',
  fullName: '@testuser/testapp',
  name: 'testapp',
  slug: 'testapp',
  ownerAccount: {
    id: 'test-account-id',
    name: 'testuser',
    viewerUserPermission2: getMockViewerUserPermission(Role.Owner),
  },
};

export const testAscApiKeyFragment: AppStoreConnectApiKeyFragment = {
  id: 'test-asc-api-key-id',
  appleTeam: { ...testAppleTeamFragment },
  issuerIdentifier: 'test-issuerIdentifier',
  keyIdentifier: 'test-keyIdentifier',
  name: 'test-name',
  roles: [AppStoreConnectUserRole.Admin],
  updatedAt: now,
  createdAt: now,
};

export const testPushKey: ApplePushKeyFragment = {
  id: 'test-push-key-id',
  keyIdentifier: 'test-key-identifier',
  appleTeam: { ...testAppleTeamFragment },
  updatedAt: now,
  iosAppCredentialsList: [],
};

export const testTarget = {
  targetName: 'testapp',
  bundleIdentifier: 'foo.bar.com',
  entitlements: {},
};

export const testTargets: Target[] = [testTarget];

export const testProvisioningProfileFragment: AppleProvisioningProfileFragment = {
  id: 'test-prov-prof-id-1',
  expiration: now,
  developerPortalIdentifier: 'test-developer-identifier',
  provisioningProfile: testProvisioningProfileBase64,
  updatedAt: now,
  status: 'Active',
  appleTeam: { ...testAppleTeamFragment },
  appleDevices: [],
};

export const testDistCertFragmentNoDependencies: AppleDistributionCertificateFragment = {
  id: 'test-dist-cert-id-1',
  certificateP12: 'Y2VydHAxMg==',
  certificatePassword: 'test-password',
  serialNumber: 'test-serial',
  developerPortalIdentifier: 'test-developer-identifier',
  validityNotAfter: now,
  validityNotBefore: now,
  updatedAt: now,
  appleTeam: { ...testAppleTeamFragment },
  iosAppBuildCredentialsList: [],
};

export const testDistCertFragmentOneDependency: AppleDistributionCertificateFragment = {
  id: 'test-dist-cert-id-1',
  certificateP12: 'Y2VydHAxMg==',
  certificatePassword: 'test-password',
  serialNumber: 'test-serial',
  developerPortalIdentifier: 'test-developer-identifier',
  validityNotAfter: now,
  validityNotBefore: now,
  updatedAt: now,
  appleTeam: { ...testAppleTeamFragment },
  iosAppBuildCredentialsList: [
    {
      id: 'test-build-credentials-id',
      iosAppCredentials: {
        id: 'test-app-credentials-id',
        appleAppIdentifier: { ...testAppleAppIdentifierFragment },
        app: { ...testAppFragment },
      },
      provisioningProfile: {
        id: 'test-provisioning-profile-id',
        developerPortalIdentifier: 'test-developer-identifier',
      },
    },
  ],
};

export const testIosAppBuildCredentialsFragment: IosAppBuildCredentialsFragment = {
  id: 'test-ios-app-build-credentials-id',
  iosDistributionType: IosDistributionType.AppStore,
  distributionCertificate: testDistCertFragmentNoDependencies,
  provisioningProfile: testProvisioningProfileFragment,
};

export const testCommonIosAppCredentialsFragment: CommonIosAppCredentialsFragment = {
  id: 'test-common-ios-app-credentials-id',
  app: testAppFragment,
  appleTeam: testAppleTeamFragment,
  appleAppIdentifier: testAppleAppIdentifierFragment,
  pushKey: testPushKey,
  iosAppBuildCredentialsList: [testIosAppBuildCredentialsFragment],
  appStoreConnectApiKeyForSubmissions: testAscApiKeyFragment,
};

export const testAppleTeam = {
  id: 'test-team-id',
};

/** Each value contains `SECRET`, so a test can search for this word in the output. */
const secrets = {
  // The files are valid base64, so that a test can compare the file that the CLI saves.
  certificateP12: 'SECRET+DISTRIBUTION+CERTIFICATE+',
  certificatePassword: 'SECRET-CERTIFICATE-PASSWORD',
  provisioningProfile: 'SECRET+PROVISIONING+PROFILE+',
  // Stands for a secret that someone adds to a GraphQL fragment later.
  addedLater: 'SECRET-ADDED-LATER',
};
const dates = {
  updatedAt: '2024-01-01T00:00:00.000Z',
  validityNotAfter: '2030-01-01T00:00:00.000Z',
  expiration: '2030-01-01T00:00:00.000Z',
};

/** Creates build credentials with `SECRET` in each secret field. */
export function createIosBuildCredentials(
  iosDistributionType: IosDistributionType,
  overrides: Partial<IosAppBuildCredentialsFragment> = {}
): IosAppBuildCredentialsFragment {
  return {
    ...secrets,
    id: `${iosDistributionType}-id`,
    iosDistributionType,
    distributionCertificate: {
      ...testDistCertFragmentNoDependencies,
      ...secrets,
      ...dates,
      serialNumber: `${iosDistributionType}-serial`,
    },
    provisioningProfile: {
      ...testProvisioningProfileFragment,
      ...secrets,
      ...dates,
      developerPortalIdentifier: `${iosDistributionType}-profile`,
    },
    ...overrides,
  };
}

/** Creates app credentials with `SECRET` in each secret field. */
export function createIosAppCredentials(
  overrides: Partial<CommonIosAppCredentialsFragment> = {}
): CommonIosAppCredentialsFragment {
  return {
    ...testCommonIosAppCredentialsFragment,
    ...secrets,
    pushKey: { ...testPushKey, ...secrets, ...dates },
    appStoreConnectApiKeyForSubmissions: { ...testAscApiKeyFragment, ...secrets, ...dates },
    iosAppBuildCredentialsList: [createIosBuildCredentials(IosDistributionType.AppStore)],
    ...overrides,
  };
}

const testIosExtension = {
  targetName: 'NotificationServiceExtension',
  bundleIdentifier: 'test.com.app.notifications',
};

export const testAppJsonWithExtension = {
  ...testAppJson,
  extra: {
    eas: {
      ...testAppJson.extra.eas,
      build: { experimental: { ios: { appExtensions: [testIosExtension] } } },
    },
  },
};

/**
 * The files of an Xcode project with 2 schemes. The archive of `Alpha` has the bundle identifier
 * `com.example.alpha`, and the archive of `Zeta` has `com.example.zeta`.
 */
export function createXcodeProjectFiles(): Record<string, string> {
  const pbxproj: string = jest
    .requireActual('fs')
    .readFileSync(
      path.join(__dirname, '../../project/ios/__tests__/fixtures/pbxproj/project.pbxproj'),
      'utf8'
    );
  const createScheme = (buildConfiguration: string): string => `
    <Scheme>
      <BuildAction><BuildActionEntries><BuildActionEntry>
        <BuildableReference BuildableName="testproject.app" BlueprintName="testproject" />
      </BuildActionEntry></BuildActionEntries></BuildAction>
      <ArchiveAction buildConfiguration="${buildConfiguration}" />
    </Scheme>`;
  return {
    // The first bundle identifier is for `Debug`, and the second one is for `Release`.
    'ios/app.xcodeproj/project.pbxproj': pbxproj
      .replace('org.name.testproject', 'com.example.alpha')
      .replace('org.name.testproject', 'com.example.zeta'),
    'ios/app.xcodeproj/xcshareddata/xcschemes/Alpha.xcscheme': createScheme('Debug'),
    'ios/app.xcodeproj/xcshareddata/xcschemes/Zeta.xcscheme': createScheme('Release'),
  };
}

export function getNewIosApiMock(): { [key in keyof typeof IosGraphqlClient]?: any } {
  return {
    getIosAppCredentialsWithCommonFieldsAsync: jest.fn(),
    createOrGetIosAppCredentialsWithCommonFieldsAsync: jest.fn(),
    updateIosAppCredentialsAsync: jest.fn(),
    createOrUpdateIosAppBuildCredentialsAsync: jest.fn(),
    getIosAppCredentialsWithBuildCredentialsAsync: jest.fn(),
    createOrGetExistingAppleTeamAndUpdateNameIfChangedAsync: () => testAppleTeam,
    createOrGetExistingAppleAppIdentifierAsync: jest.fn(),
    getDevicesForAppleTeamAsync: jest.fn(),
    createProvisioningProfileAsync: jest.fn(),
    getProvisioningProfileAsync: jest.fn(),
    updateProvisioningProfileAsync: jest.fn(),
    deleteProvisioningProfilesAsync: jest.fn(),
    getDistributionCertificateForAppAsync: jest.fn(),
    getDistributionCertificatesForAccountAsync: jest.fn(),
    createDistributionCertificateAsync: jest.fn(),
    deleteDistributionCertificateAsync: jest.fn(),
    createPushKeyAsync: jest.fn(),
    getPushKeyForAppAsync: jest.fn(),
    deletePushKeyAsync: jest.fn(),
    createAscApiKeyAsync: jest.fn(),
    deleteAscApiKeyAsync: jest.fn(),
    getAscApiKeysForAccountAsync: jest.fn(() => []),
  };
}

export const testDistCert: DistributionCertificate = {
  certP12: 'Y2VydHAxMg==',
  certPassword: 'test-password',
  distCertSerialNumber: 'test-serial',
  teamId: 'test-team-id',
};
