import { SystemError, UserError } from '@expo/eas-build-job';
import { CombinedError, OperationResult } from '@urql/core';

import { describeError, findErrorCode, findGraphqlErrorCode } from '../../utils/networkErrors';
import { requestGraphqlDataWithRetriesAsync } from '../../utils/retryOnNetworkFailure';

export async function queryStoredCredentialsAsync<TData>(
  queryAsync: () => Promise<OperationResult<TData>>,
  { operation, accessDeniedErrorCode }: { operation: string; accessDeniedErrorCode: string }
): Promise<TData> {
  try {
    return await requestGraphqlDataWithRetriesAsync(queryAsync, { operation });
  } catch (error) {
    // urql puts the body of a response that it cannot parse into the message of the network error.
    const failedRequest = error instanceof CombinedError && error.networkError ? error : undefined;
    const message = `EAS could not read the credentials that are stored for the project: ${
      failedRequest ? describeFailedRequest(failedRequest) : describeError(error)
    }`;
    const options = failedRequest ? undefined : { cause: error };
    throw findGraphqlErrorCode(error) === 'UNAUTHORIZED_ERROR'
      ? new UserError(
          accessDeniedErrorCode,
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
