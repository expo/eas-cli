import {
  AppStoreConnectApiKeyFragment,
  AppleDistributionCertificateFragment,
  AppleProvisioningProfileFragment,
  ApplePushKeyFragment,
  AppleTeamFragment,
  IosAppBuildCredentialsFragment,
} from '../../../graphql/generated';
import { App, IosAppCredentialsMap, Target } from '../types';
import { sortBuildCredentialsByDistributionType } from './printCredentials';

/**
 * Converts the iOS credentials of all targets to the public `--json` output.
 *
 * The GraphQL fragments contain secrets (distribution certificate, its password, provisioning
 * profile). Each function in this file must list the fields that it returns. Never spread or return
 * a fragment.
 */
export function serializeIosCredentials(
  { projectName }: App,
  appCredentialsMap: IosAppCredentialsMap,
  targets: Target[]
): object {
  return {
    projectName,
    targets: targets.map(({ targetName, bundleIdentifier }) => {
      const appCredentials = appCredentialsMap[targetName];
      return {
        targetName,
        bundleIdentifier,
        appleTeam: serializeAppleTeam(appCredentials?.appleTeam),
        buildCredentials: sortBuildCredentialsByDistributionType([
          ...(appCredentials?.iosAppBuildCredentialsList ?? []),
        ]).map(serializeIosBuildCredentials),
        pushKey: serializePushKey(appCredentials?.pushKey),
        appStoreConnectApiKeyForSubmissions: serializeAscApiKey(
          appCredentials?.appStoreConnectApiKeyForSubmissions
        ),
      };
    }),
  };
}

function serializeIosBuildCredentials({
  iosDistributionType,
  distributionCertificate,
  provisioningProfile,
}: IosAppBuildCredentialsFragment): object {
  return {
    distributionType: iosDistributionType,
    distributionCertificate: serializeDistributionCertificate(distributionCertificate),
    provisioningProfile: serializeProvisioningProfile(provisioningProfile),
  };
}

function serializeDistributionCertificate(
  certificate: AppleDistributionCertificateFragment | null | undefined
): object | null {
  if (!certificate) {
    return null;
  }
  return {
    serialNumber: certificate.serialNumber,
    validityNotAfter: certificate.validityNotAfter,
    appleTeam: serializeAppleTeam(certificate.appleTeam),
    updatedAt: certificate.updatedAt,
  };
}

function serializeProvisioningProfile(
  profile: AppleProvisioningProfileFragment | null | undefined
): object | null {
  if (!profile) {
    return null;
  }
  return {
    developerPortalIdentifier: profile.developerPortalIdentifier ?? null,
    status: profile.status,
    expiration: profile.expiration,
    appleTeam: serializeAppleTeam(profile.appleTeam),
    appleDevices: profile.appleDevices.map(({ identifier, name, model, deviceClass }) => ({
      identifier,
      name: name ?? null,
      model: model ?? null,
      deviceClass: deviceClass ?? null,
    })),
    updatedAt: profile.updatedAt,
  };
}

function serializePushKey(pushKey: ApplePushKeyFragment | null | undefined): object | null {
  if (!pushKey) {
    return null;
  }
  return {
    keyIdentifier: pushKey.keyIdentifier,
    appleTeam: serializeAppleTeam(pushKey.appleTeam),
    updatedAt: pushKey.updatedAt,
  };
}

function serializeAscApiKey(
  ascApiKey: AppStoreConnectApiKeyFragment | null | undefined
): object | null {
  if (!ascApiKey) {
    return null;
  }
  return {
    keyIdentifier: ascApiKey.keyIdentifier,
    // An individual key has no issuer.
    issuerIdentifier: ascApiKey.issuerIdentifier ?? null,
    name: ascApiKey.name ?? null,
    // `null` means that EAS does not know the roles.
    roles: ascApiKey.roles ?? null,
    appleTeam: serializeAppleTeam(ascApiKey.appleTeam),
    updatedAt: ascApiKey.updatedAt,
  };
}

function serializeAppleTeam(appleTeam: AppleTeamFragment | null | undefined): object | null {
  if (!appleTeam) {
    return null;
  }
  return {
    appleTeamIdentifier: appleTeam.appleTeamIdentifier,
    appleTeamName: appleTeam.appleTeamName ?? null,
  };
}
