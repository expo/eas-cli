import gql from 'graphql-tag';

import { ExpoGraphqlClient } from '../../commandUtils/context/contextUtils/createGraphqlClient';
import { withErrorHandlingAsync } from '../client';
import {
  AccountUploadSessionType,
  AppUploadSessionType,
  CreateAccountScopedUploadSessionMutation,
  CreateAccountScopedUploadSessionMutationVariables,
  CreateAppScopedUploadSessionMutation,
  CreateAppScopedUploadSessionMutationVariables,
  CreateUploadSessionMutation,
  CreateUploadSessionMutationVariables,
  UploadSessionType,
} from '../generated';

export interface SignedUrl {
  url: string;
  headers: Record<string, string>;
  bucketKey: string;
}

/**
 * A plain string, not a `gql` document, so that GraphQL codegen does not check it against a
 * production schema that does not have `appIconFingerprint` yet.
 * TODO: add `appIconFingerprint` to CreateAppScopedUploadSessionMutation once it is in production.
 */
const CREATE_APP_SCOPED_UPLOAD_SESSION_WITH_APP_ICON_FINGERPRINT_MUTATION = `
  mutation CreateAppScopedUploadSessionWithAppIconFingerprintMutation(
    $appID: ID!
    $type: AppUploadSessionType!
    $appIconFingerprint: String!
  ) {
    uploadSession {
      createAppScopedUploadSession(
        appID: $appID
        type: $type
        appIconFingerprint: $appIconFingerprint
      )
    }
  }
`;

export const UploadSessionMutation = {
  async createUploadSessionAsync(
    graphqlClient: ExpoGraphqlClient,
    type: UploadSessionType,
    filename?: string
  ): Promise<SignedUrl> {
    const data = await withErrorHandlingAsync(
      graphqlClient
        .mutation<CreateUploadSessionMutation, CreateUploadSessionMutationVariables>(
          gql`
            mutation CreateUploadSessionMutation($type: UploadSessionType!, $filename: String) {
              uploadSession {
                createUploadSession(type: $type, filename: $filename)
              }
            }
          `,
          {
            type,
            filename,
          }
        )
        .toPromise()
    );
    return data.uploadSession.createUploadSession;
  },
  async createAccountScopedUploadSessionAsync(
    graphqlClient: ExpoGraphqlClient,
    {
      type,
      accountID,
    }: {
      type: AccountUploadSessionType;
      accountID: string;
    }
  ): Promise<SignedUrl> {
    const data = await withErrorHandlingAsync(
      graphqlClient
        .mutation<
          CreateAccountScopedUploadSessionMutation,
          CreateAccountScopedUploadSessionMutationVariables
        >(
          gql`
            mutation CreateAccountScopedUploadSessionMutation(
              $accountID: ID!
              $type: AccountUploadSessionType!
            ) {
              uploadSession {
                createAccountScopedUploadSession(accountID: $accountID, type: $type)
              }
            }
          `,
          {
            type,
            accountID,
          }
        )
        .toPromise()
    );
    return data.uploadSession.createAccountScopedUploadSession;
  },
  async createAppScopedUploadSessionAsync(
    graphqlClient: ExpoGraphqlClient,
    {
      type,
      appID,
    }: {
      type: AppUploadSessionType;
      appID: string;
    }
  ): Promise<SignedUrl> {
    const data = await withErrorHandlingAsync(
      graphqlClient
        .mutation<
          CreateAppScopedUploadSessionMutation,
          CreateAppScopedUploadSessionMutationVariables
        >(
          gql`
            mutation CreateAppScopedUploadSessionMutation($appID: ID!, $type: AppUploadSessionType!) {
              uploadSession {
                createAppScopedUploadSession(appID: $appID, type: $type)
              }
            }
          `,
          {
            type,
            appID,
          }
        )
        .toPromise()
    );
    return data.uploadSession.createAppScopedUploadSession;
  },
  /**
   * An upload session for the project icon that also stores the app icon's fingerprint, so that
   * builds know that the image shows that app icon. Throws on servers without the argument.
   */
  async createProfileImageUploadSessionWithAppIconFingerprintAsync(
    graphqlClient: ExpoGraphqlClient,
    { appID, appIconFingerprint }: { appID: string; appIconFingerprint: string }
  ): Promise<SignedUrl> {
    // Not withErrorHandlingAsync, which prints transient errors: the caller falls back.
    const { data, error } = await graphqlClient
      .mutation<{ uploadSession: { createAppScopedUploadSession: SignedUrl } }>(
        CREATE_APP_SCOPED_UPLOAD_SESSION_WITH_APP_ICON_FINGERPRINT_MUTATION,
        { appID, type: AppUploadSessionType.ProfileImageUpload, appIconFingerprint },
        { noRetry: true }
      )
      .toPromise();
    if (error) {
      throw error;
    }
    if (!data) {
      throw new Error('Returned query result data is null!');
    }
    return data.uploadSession.createAppScopedUploadSession;
  },
};
