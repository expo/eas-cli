import { print } from 'graphql';
import gql from 'graphql-tag';

import { ExpoGraphqlClient } from '../../commandUtils/context/contextUtils/createGraphqlClient';
import { withErrorHandlingAsync } from '../client';
import {
  AppDebugSymbolsUploadFragment,
  RegisterObserveDebugSymbolsUploadMutation,
  RegisterObserveDebugSymbolsUploadMutationVariables,
} from '../generated';
import { AppDebugSymbolsUploadFragmentNode } from '../types/Observe';

export const ObserveDebugSymbolsMutation = {
  async registerUploadAsync(
    graphqlClient: ExpoGraphqlClient,
    variables: RegisterObserveDebugSymbolsUploadMutationVariables
  ): Promise<AppDebugSymbolsUploadFragment> {
    const data = await withErrorHandlingAsync(
      graphqlClient
        .mutation<
          RegisterObserveDebugSymbolsUploadMutation,
          RegisterObserveDebugSymbolsUploadMutationVariables
        >(
          gql`
            mutation RegisterObserveDebugSymbolsUpload(
              $appId: ID!
              $input: RegisterObserveDebugSymbolsUploadInput!
            ) {
              observeDebugSymbols {
                registerObserveDebugSymbolsUpload(appId: $appId, input: $input) {
                  id
                  ...AppDebugSymbolsUploadFragment
                }
              }
            }
            ${print(AppDebugSymbolsUploadFragmentNode)}
          `,
          variables
        )
        .toPromise()
    );
    return data.observeDebugSymbols.registerObserveDebugSymbolsUpload;
  },
};
