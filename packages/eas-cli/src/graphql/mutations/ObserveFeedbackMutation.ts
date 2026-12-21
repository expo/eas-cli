import { print } from 'graphql';
import gql from 'graphql-tag';

import { ExpoGraphqlClient } from '../../commandUtils/context/contextUtils/createGraphqlClient';
import { withErrorHandlingAsync } from '../client';
import {
  AppObserveFeedbackReportFragment,
  SetObserveFeedbackReportStatusMutation,
  SetObserveFeedbackReportStatusMutationVariables,
} from '../generated';
import { AppObserveFeedbackReportFragmentNode } from '../types/Observe';

export const ObserveFeedbackMutation = {
  async setReportStatusAsync(
    graphqlClient: ExpoGraphqlClient,
    variables: SetObserveFeedbackReportStatusMutationVariables
  ): Promise<AppObserveFeedbackReportFragment> {
    const data = await withErrorHandlingAsync(
      graphqlClient
        .mutation<
          SetObserveFeedbackReportStatusMutation,
          SetObserveFeedbackReportStatusMutationVariables
        >(
          gql`
            mutation SetObserveFeedbackReportStatus(
              $appId: ID!
              $reportId: ID!
              $status: AppObserveFeedbackReportStatus!
              $notes: String
            ) {
              observeFeedback {
                setReportStatus(
                  appId: $appId
                  reportId: $reportId
                  status: $status
                  notes: $notes
                ) {
                  id
                  ...AppObserveFeedbackReportFragment
                }
              }
            }
            ${print(AppObserveFeedbackReportFragmentNode)}
          `,
          variables
        )
        .toPromise()
    );
    return data.observeFeedback.setReportStatus;
  },
};
