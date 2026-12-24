import assert from 'assert';
import gql from 'graphql-tag';

import { ExpoGraphqlClient } from '../../commandUtils/context/contextUtils/createGraphqlClient';
import { withErrorHandlingAsync } from '../client';
import {
  BackgroundJobReceiptDataFragment,
  CreateAppMutation,
  CreateAppMutationVariables,
  ScheduleAppDeletionMutation,
  ScheduleAppDeletionMutationVariables,
} from '../generated';
import { BackgroundJobReceiptNode } from '../types/BackgroundJobReceipt';
import { SignedUrl } from './UploadSessionMutation';

/**
 * A plain string, not a `gql` document, so that GraphQL codegen does not check it against a
 * production schema that does not have `requestAppIconSync` yet.
 * TODO: use `gql` and the generated types once `requestAppIconSync` is in production.
 */
const REQUEST_APP_ICON_SYNC_MUTATION = `
  mutation RequestAppIconSyncMutation(
    $appId: ID!
    $fingerprint: String!
    $sourceFiles: [AppIconSourceFileInput!]!
  ) {
    app {
      requestAppIconSync(appId: $appId, fingerprint: $fingerprint, sourceFiles: $sourceFiles) {
        needed
        skipReason
        uploadSession
      }
    }
  }
`;

export interface AppIconSyncResult {
  needed: boolean;
  /** AUTO_UPDATE_OFF, UP_TO_DATE, or TEMPLATE_ICON when `needed` is false. */
  skipReason: string | null;
  /** Where to upload the icon image when `needed` is true. */
  uploadSession: SignedUrl | null;
}

export const AppMutation = {
  /**
   * Ask expo.dev whether the project icon should be set from this app icon. expo.dev decides: the
   * project's "Automatically update avatar" setting, whether the icon changed since it was last
   * set, and whether it is a template icon.
   */
  async requestAppIconSyncAsync(
    graphqlClient: ExpoGraphqlClient,
    variables: {
      appId: string;
      fingerprint: string;
      sourceFiles: { role: string; sha256: string }[];
    }
  ): Promise<AppIconSyncResult> {
    // Not withErrorHandlingAsync, which prints transient errors: the user did not ask for this.
    const { data, error } = await graphqlClient
      .mutation<{ app: { requestAppIconSync: AppIconSyncResult } }>(
        REQUEST_APP_ICON_SYNC_MUTATION,
        variables,
        // A retry would hold the build up for longer.
        { noRetry: true }
      )
      .toPromise();
    if (error) {
      throw error;
    }
    if (!data) {
      throw new Error('Returned query result data is null!');
    }
    return data.app.requestAppIconSync;
  },

  async createAppAsync(
    graphqlClient: ExpoGraphqlClient,
    appInput: {
      accountId: string;
      projectName: string;
    }
  ): Promise<string> {
    const data = await withErrorHandlingAsync(
      graphqlClient
        .mutation<CreateAppMutation, CreateAppMutationVariables>(
          gql`
            mutation CreateAppMutation($appInput: AppInput!) {
              app {
                createApp(appInput: $appInput) {
                  id
                }
              }
            }
          `,
          {
            appInput,
          }
        )
        .toPromise()
    );
    const appId = data.app?.createApp.id;
    assert(appId, 'App ID must be defined');
    return appId;
  },
  async scheduleAppDeletionAsync(
    graphqlClient: ExpoGraphqlClient,
    appId: string
  ): Promise<BackgroundJobReceiptDataFragment> {
    const result = await withErrorHandlingAsync(
      graphqlClient
        .mutation<ScheduleAppDeletionMutation, ScheduleAppDeletionMutationVariables>(
          gql`
            mutation ScheduleAppDeletion($appId: ID!) {
              app {
                scheduleAppDeletion(appId: $appId) {
                  id
                  ...BackgroundJobReceiptData
                }
              }
            }
            ${BackgroundJobReceiptNode}
          `,
          { appId }
        )
        .toPromise()
    );
    const receipt = result.app?.scheduleAppDeletion;
    assert(receipt, 'Background job receipt must be defined');
    return receipt;
  },
};
