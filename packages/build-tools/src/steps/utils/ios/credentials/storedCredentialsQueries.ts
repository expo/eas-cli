import { Client } from '@urql/core';
import { graphql } from 'gql.tada';
import { z } from 'zod';

import { queryStoredCredentialsAsync } from '../../storedCredentialsRequest';

const REQUEST = {
  operation: 'ios_credentials.read',
  accessDeniedErrorCode: 'IOS_CREDENTIALS_ACCESS_DENIED',
};

const IOS_APP_CREDENTIALS_QUERY = graphql(`
  query IosAppCredentialsQuery($appId: String!) {
    app {
      byId(appId: $appId) {
        id
        iosAppCredentials {
          id
          appleAppIdentifier {
            id
            bundleIdentifier
          }
          iosAppBuildCredentialsList {
            id
            iosDistributionType
          }
        }
      }
    }
  }
`);

const IOS_BUILD_CREDENTIALS_QUERY = graphql(`
  query IosBuildCredentialsQuery(
    $appId: String!
    $appleAppIdentifierId: String!
    $iosDistributionType: IosDistributionType!
  ) {
    app {
      byId(appId: $appId) {
        id
        iosAppCredentials(filter: { appleAppIdentifierId: $appleAppIdentifierId }) {
          id
          iosAppBuildCredentialsList(filter: { iosDistributionType: $iosDistributionType }) {
            id
            distributionCertificate {
              id
              certificateP12
              certificatePassword
              validityNotBefore
              validityNotAfter
            }
            provisioningProfile {
              id
              provisioningProfile
            }
          }
        }
      }
    }
  }
`);

export type IosDistributionType = 'APP_STORE' | 'AD_HOC' | 'ENTERPRISE' | 'DEVELOPMENT';

export interface StoredIosAppCredentials {
  appleAppIdentifierId: string;
  bundleIdentifier: string;
  iosDistributionTypes: IosDistributionType[];
}

export interface StoredIosBuildCredentials {
  distributionCertificate: {
    dataBase64: string | null;
    password: string | null;
    validityNotBefore: Date;
    validityNotAfter: Date;
  } | null;
  provisioningProfileBase64: string | null;
}

export async function readStoredIosAppCredentialsAsync(
  graphqlClient: Client,
  { appId }: { appId: string }
): Promise<StoredIosAppCredentials[]> {
  const data = await queryStoredCredentialsAsync(
    () => graphqlClient.query(IOS_APP_CREDENTIALS_QUERY, { appId }).toPromise(),
    REQUEST
  );
  const iosAppCredentialsList: {
    appleAppIdentifier: { id: string; bundleIdentifier: string };
    iosAppBuildCredentialsList: { iosDistributionType: IosDistributionType }[];
  }[] = data.app.byId.iosAppCredentials;
  return iosAppCredentialsList.map(({ appleAppIdentifier, iosAppBuildCredentialsList }) => ({
    appleAppIdentifierId: appleAppIdentifier.id,
    bundleIdentifier: appleAppIdentifier.bundleIdentifier,
    iosDistributionTypes: iosAppBuildCredentialsList.map(
      ({ iosDistributionType }) => iosDistributionType
    ),
  }));
}

export async function readStoredIosBuildCredentialsAsync(
  graphqlClient: Client,
  variables: {
    appId: string;
    appleAppIdentifierId: string;
    iosDistributionType: IosDistributionType;
  }
): Promise<StoredIosBuildCredentials> {
  const data = await queryStoredCredentialsAsync(
    () => graphqlClient.query(IOS_BUILD_CREDENTIALS_QUERY, variables).toPromise(),
    REQUEST
  );
  const buildCredentials = data.app.byId.iosAppCredentials.at(0)?.iosAppBuildCredentialsList.at(0);
  const distributionCertificate = buildCredentials?.distributionCertificate;
  return {
    distributionCertificate: distributionCertificate
      ? {
          dataBase64: distributionCertificate.certificateP12,
          password: distributionCertificate.certificatePassword,
          validityNotBefore: z.coerce.date().parse(distributionCertificate.validityNotBefore),
          validityNotAfter: z.coerce.date().parse(distributionCertificate.validityNotAfter),
        }
      : null,
    provisioningProfileBase64: buildCredentials?.provisioningProfile?.provisioningProfile ?? null,
  };
}
