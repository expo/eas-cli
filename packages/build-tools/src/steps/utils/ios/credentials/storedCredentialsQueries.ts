import { SystemError, UserError } from '@expo/eas-build-job';
import { Client, CombinedError, OperationResult } from '@urql/core';
import { graphql } from 'gql.tada';
import { z } from 'zod';

import {
  describeError,
  findErrorCode,
  findGraphqlErrorCode,
  isTransientGraphqlError,
} from '../../../../utils/networkErrors';
import { retryOnNetworkFailureAsync } from '../../../../utils/retryOnNetworkFailure';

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
  const data = await queryStoredCredentialsAsync(() =>
    graphqlClient.query(IOS_APP_CREDENTIALS_QUERY, { appId }).toPromise()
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
  const data = await queryStoredCredentialsAsync(() =>
    graphqlClient.query(IOS_BUILD_CREDENTIALS_QUERY, variables).toPromise()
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

async function queryStoredCredentialsAsync<TData>(
  queryAsync: () => Promise<OperationResult<TData>>
): Promise<TData> {
  try {
    return await retryOnNetworkFailureAsync(
      async () => {
        const { data, error } = await queryAsync();
        if (error) {
          throw error;
        }
        if (!data) {
          throw new Error('The response has no data.');
        }
        return data;
      },
      {
        operation: 'ios_credentials.read',
        isRetryable: error => error instanceof CombinedError && isTransientGraphqlError(error),
      }
    );
  } catch (error) {
    // urql puts the body of a response that it cannot parse into the message of the network error.
    const failedRequest = error instanceof CombinedError && error.networkError ? error : undefined;
    const message = `EAS could not read the credentials that are stored for the project: ${
      failedRequest ? describeFailedRequest(failedRequest) : describeError(error)
    }`;
    const options = failedRequest ? undefined : { cause: error };
    throw findGraphqlErrorCode(error) === 'UNAUTHORIZED_ERROR'
      ? new UserError(
          'IOS_CREDENTIALS_ACCESS_DENIED',
          `${message}\nThe build reads the credentials with the access token of the workflow job. Fix the cause that the server names above, then run the build again.`,
          options
        )
      : new SystemError(message, options);
  }
}

function describeFailedRequest(error: CombinedError): string {
  const details = [
    findErrorCode(error),
    error.response?.status && `HTTP status ${error.response.status}`,
  ].filter(Boolean);
  return `the request failed${details.length > 0 ? ` (${details.join(', ')})` : ''}`;
}
