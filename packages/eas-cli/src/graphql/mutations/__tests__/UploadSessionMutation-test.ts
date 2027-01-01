import { CombinedError } from '@urql/core';
import { GraphQLError } from 'graphql';

import { ExpoGraphqlClient } from '../../../commandUtils/context/contextUtils/createGraphqlClient';
import Log from '../../../log';
import { AppUploadSessionType } from '../../generated';
import { UploadSessionMutation } from '../UploadSessionMutation';

jest.mock('../../../log');

function makeGraphqlClient(result: { data?: unknown; error?: CombinedError }): ExpoGraphqlClient & {
  mutation: jest.Mock;
} {
  return {
    mutation: jest.fn().mockReturnValue({ toPromise: jest.fn().mockResolvedValue(result) }),
  } as unknown as ExpoGraphqlClient & { mutation: jest.Mock };
}

describe('UploadSessionMutation.createProfileImageUploadSessionWithAppIconFingerprintAsync', () => {
  const variables = { appID: 'project-123', appIconFingerprint: 'v1:abc' };

  it('returns the upload session', async () => {
    const signedUrl = { url: 'https://storage.example.com/upload', headers: {}, bucketKey: 'key' };
    const graphqlClient = makeGraphqlClient({
      data: { uploadSession: { createAppScopedUploadSession: signedUrl } },
    });

    await expect(
      UploadSessionMutation.createProfileImageUploadSessionWithAppIconFingerprintAsync(
        graphqlClient,
        variables
      )
    ).resolves.toEqual(signedUrl);
    const [document, sentVariables, context] = graphqlClient.mutation.mock.calls[0];
    expect(document).toContain('appIconFingerprint: $appIconFingerprint');
    expect(sentVariables).toEqual({ ...variables, type: AppUploadSessionType.ProfileImageUpload });
    expect(context).toEqual({ noRetry: true });
  });

  it('rejects without printing an error on a server without the argument', async () => {
    const error = new CombinedError({
      graphQLErrors: [
        new GraphQLError('Unknown argument "appIconFingerprint"', {
          extensions: { isTransient: true },
        }),
      ],
    });

    await expect(
      UploadSessionMutation.createProfileImageUploadSessionWithAppIconFingerprintAsync(
        makeGraphqlClient({ error }),
        variables
      )
    ).rejects.toBe(error);
    expect(Log.error).not.toHaveBeenCalled();
  });

  it('rejects when the server returns no data', async () => {
    await expect(
      UploadSessionMutation.createProfileImageUploadSessionWithAppIconFingerprintAsync(
        makeGraphqlClient({}),
        variables
      )
    ).rejects.toThrow('null');
  });
});
