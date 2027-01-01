import { Platform, SystemError, UserError } from '@expo/eas-build-job';
import { Client, OperationResult } from '@urql/core';
import { graphql } from 'gql.tada';

import { describeError, findGraphqlErrorCode } from '../../../utils/networkErrors';
import { requestGraphqlDataWithRetriesAsync } from '../../../utils/retryOnNetworkFailure';

const LATEST_APP_VERSION_QUERY = graphql(`
  query LatestAppVersionQuery(
    $appId: String!
    $platform: AppPlatform!
    $applicationIdentifier: String!
  ) {
    app {
      byId(appId: $appId) {
        id
        latestAppVersionByPlatformAndApplicationIdentifier(
          platform: $platform
          applicationIdentifier: $applicationIdentifier
        ) {
          id
          buildVersion
        }
      }
    }
  }
`);

const CREATE_APP_VERSION_MUTATION = graphql(`
  mutation StoreRemoteBuildNumberMutation($appVersionInput: AppVersionInput!) {
    appVersion {
      createAppVersion(appVersionInput: $appVersionInput) {
        id
      }
    }
  }
`);

const APP_PLATFORM: Record<Platform, 'IOS' | 'ANDROID'> = {
  [Platform.IOS]: 'IOS',
  [Platform.ANDROID]: 'ANDROID',
};

const APP_VERSION_WHEN_UNKNOWN = '1.0.0';

export interface StoredBuildNumberKey {
  appId: string;
  platform: Platform;
  applicationIdentifier: string;
}

export async function readStoredBuildNumberAsync(
  graphqlClient: Client,
  key: StoredBuildNumberKey,
  { alternative }: { alternative: string }
): Promise<string | undefined> {
  const data = await requestAsync(
    () =>
      graphqlClient
        .query(LATEST_APP_VERSION_QUERY, { ...key, platform: APP_PLATFORM[key.platform] })
        .toPromise(),
    {
      operation: 'build_number.read',
      action: `read the build number that is stored for "${key.applicationIdentifier}"`,
      alternative,
    }
  );
  return (
    data.app.byId.latestAppVersionByPlatformAndApplicationIdentifier?.buildVersion ?? undefined
  );
}

export async function storeBuildNumberAsync(
  graphqlClient: Client,
  {
    buildNumber,
    appVersion = APP_VERSION_WHEN_UNKNOWN,
    ...key
  }: StoredBuildNumberKey & { buildNumber: string; appVersion?: string },
  { alternative }: { alternative: string }
): Promise<void> {
  await requestAsync(
    () =>
      graphqlClient
        .mutation(CREATE_APP_VERSION_MUTATION, {
          appVersionInput: {
            ...key,
            platform: APP_PLATFORM[key.platform],
            storeVersion: appVersion,
            buildVersion: buildNumber,
          },
        })
        .toPromise(),
    {
      operation: 'build_number.store',
      action: `store the build number ${buildNumber} for "${key.applicationIdentifier}"`,
      alternative,
    }
  );
}

async function requestAsync<TData>(
  attemptAsync: () => Promise<OperationResult<TData>>,
  { operation, action, alternative }: { operation: string; action: string; alternative: string }
): Promise<TData> {
  try {
    return await requestGraphqlDataWithRetriesAsync(attemptAsync, { operation });
  } catch (error) {
    const message = `EAS could not ${action}: ${describeError(error)}`;
    throw findGraphqlErrorCode(error) === 'UNAUTHORIZED_ERROR'
      ? new UserError(
          'BUILD_NUMBER_ACCESS_DENIED',
          `${message}\nThe build reads and stores the build number with the access token of the workflow job. Fix the cause that the server names above, or ${alternative} to build with the number of the project.`,
          { cause: error }
        )
      : new SystemError(message, { cause: error });
  }
}
