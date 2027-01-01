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
 * The fragments contain secrets (distribution certificate and its password, provisioning profile),
 * so the functions in this file list each field that they return. Never return or spread a fragment.
 */
export function buildIosAppCredentialsJson(
  { projectName }: App,
  appCredentialsMap: IosAppCredentialsMap,
  targets: Target[]
): object {
  return {
    projectName,
    targets: targets.map(({ targetName, bundleIdentifier }) => {
      const appCredentials = appCredentialsMap[targetName];
      const pushKey = appCredentials?.pushKey;
      const ascApiKey = appCredentials?.appStoreConnectApiKeyForSubmissions;
      return {
        targetName,
        bundleIdentifier,
        appleTeam: buildAppleTeamJson(appCredentials?.appleTeam),
        buildCredentials: sortBuildCredentialsByDistributionType(
          appCredentials?.iosAppBuildCredentialsList ?? []
        ).map(buildIosBuildCredentialsJson),
        pushKey: pushKey ? buildPushKeyJson(pushKey) : null,
        appStoreConnectApiKeyForSubmissions: ascApiKey ? buildAscApiKeyJson(ascApiKey) : null,
      };
    }),
  };
}

export function buildIosBuildCredentialsJson({
  iosDistributionType,
  distributionCertificate,
  provisioningProfile,
}: IosAppBuildCredentialsFragment): object {
  return {
    distributionType: iosDistributionType,
    distributionCertificate: distributionCertificate
      ? buildDistributionCertificateJson(distributionCertificate)
      : null,
    provisioningProfile: provisioningProfile
      ? buildProvisioningProfileJson(provisioningProfile)
      : null,
  };
}

export function buildDistributionCertificateJson({
  serialNumber,
  validityNotAfter,
  appleTeam,
  updatedAt,
}: AppleDistributionCertificateFragment): object {
  return {
    serialNumber,
    validityNotAfter,
    appleTeam: buildAppleTeamJson(appleTeam),
    updatedAt,
  };
}

export function buildProvisioningProfileJson({
  developerPortalIdentifier,
  status,
  expiration,
  appleTeam,
  appleDevices,
  updatedAt,
}: AppleProvisioningProfileFragment): object {
  return {
    developerPortalIdentifier,
    status,
    expiration,
    appleTeam: buildAppleTeamJson(appleTeam),
    appleDevices: appleDevices.map(({ identifier, name, model, deviceClass }) => ({
      identifier,
      name,
      model,
      deviceClass,
    })),
    updatedAt,
  };
}

export function buildPushKeyJson({
  keyIdentifier,
  appleTeam,
  updatedAt,
}: ApplePushKeyFragment): object {
  return {
    keyIdentifier,
    appleTeam: buildAppleTeamJson(appleTeam),
    updatedAt,
  };
}

export function buildAscApiKeyJson({
  keyIdentifier,
  issuerIdentifier,
  name,
  roles,
  appleTeam,
  updatedAt,
}: AppStoreConnectApiKeyFragment): object {
  return {
    keyIdentifier,
    issuerIdentifier,
    name,
    roles,
    appleTeam: buildAppleTeamJson(appleTeam),
    updatedAt,
  };
}

function buildAppleTeamJson(appleTeam: AppleTeamFragment | null | undefined): object | null {
  if (!appleTeam) {
    return null;
  }
  const { appleTeamIdentifier, appleTeamName } = appleTeam;
  return { appleTeamIdentifier, appleTeamName };
}
