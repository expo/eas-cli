import { print } from 'graphql';
import gql from 'graphql-tag';

import { ExpoGraphqlClient } from '../../commandUtils/context/contextUtils/createGraphqlClient';
import { withErrorHandlingAsync } from '../client';
import {
  BuildFragment,
  BuildWithFingerprintFragment,
  BuildWithSubmissionsFragment,
  BuildsByIdQuery,
  BuildsByIdQueryVariables,
  BuildsWithFingerprintByIdQuery,
  BuildsWithFingerprintByIdQueryVariables,
  BuildsWithSubmissionsByIdQuery,
  BuildsWithSubmissionsByIdQueryVariables,
  LatestBuildOnAppQuery,
  LatestBuildOnAppQueryVariables,
  ViewBuildsOnAppQuery,
  ViewBuildsOnAppQueryVariables,
} from '../generated';
import {
  BuildFragmentNode,
  BuildFragmentWithFingerprintNode,
  BuildFragmentWithSubmissionsNode,
} from '../types/Build';

type BuildSubmission =
  BuildWithSubmissionsFragment['submissionsPaginated']['edges'][number]['node'];

export type BuildWithSubmissions = Omit<BuildWithSubmissionsFragment, 'submissionsPaginated'> & {
  submissions: BuildSubmission[];
};

export const BuildQuery = {
  async byIdAsync(
    graphqlClient: ExpoGraphqlClient,
    buildId: string,
    { useCache = true }: { useCache?: boolean } = {}
  ): Promise<BuildFragment> {
    const data = await withErrorHandlingAsync(
      graphqlClient
        .query<BuildsByIdQuery, BuildsByIdQueryVariables>(
          gql`
            query BuildsByIdQuery($buildId: ID!) {
              builds {
                byId(buildId: $buildId) {
                  id
                  ...BuildFragment
                }
              }
            }
            ${print(BuildFragmentNode)}
          `,
          { buildId },
          {
            requestPolicy: useCache ? 'cache-first' : 'network-only',
            additionalTypenames: ['Build'],
          }
        )
        .toPromise()
    );

    return data.builds.byId;
  },
  async withSubmissionsByIdAsync(
    graphqlClient: ExpoGraphqlClient,
    buildId: string,
    { useCache = true }: { useCache?: boolean } = {}
  ): Promise<BuildWithSubmissions> {
    const data = await withErrorHandlingAsync(
      graphqlClient
        .query<BuildsWithSubmissionsByIdQuery, BuildsWithSubmissionsByIdQueryVariables>(
          gql`
            query BuildsWithSubmissionsByIdQuery($buildId: ID!) {
              builds {
                byId(buildId: $buildId) {
                  id
                  ...BuildWithSubmissionsFragment
                }
              }
            }
            ${print(BuildFragmentWithSubmissionsNode)}
          `,
          { buildId },
          {
            requestPolicy: useCache ? 'cache-first' : 'network-only',
            additionalTypenames: ['Build'],
          }
        )
        .toPromise()
    );

    const { submissionsPaginated, ...build } = data.builds.byId;
    // The connection lists the newest submissions first. `eas build --json` prints this list, so
    // keep the oldest-to-newest order that the deprecated `Build.submissions` field returned.
    return {
      ...build,
      submissions: submissionsPaginated.edges.map(edge => edge.node).reverse(),
    };
  },
  async withFingerprintByIdAsync(
    graphqlClient: ExpoGraphqlClient,
    buildId: string,
    { useCache = true }: { useCache?: boolean } = {}
  ): Promise<BuildWithFingerprintFragment> {
    const data = await withErrorHandlingAsync(
      graphqlClient
        .query<BuildsWithFingerprintByIdQuery, BuildsWithFingerprintByIdQueryVariables>(
          gql`
            query BuildsWithFingerprintByIdQuery($buildId: ID!) {
              builds {
                byId(buildId: $buildId) {
                  id
                  ...BuildWithFingerprintFragment
                }
              }
            }
            ${print(BuildFragmentWithFingerprintNode)}
          `,
          { buildId },
          {
            requestPolicy: useCache ? 'cache-first' : 'network-only',
            additionalTypenames: ['Build'],
          }
        )
        .toPromise()
    );

    return data.builds.byId;
  },
  /**
   * Returns the most recently created build on the app that matches the filter.
   */
  async latestBuildOnAppAsync(
    graphqlClient: ExpoGraphqlClient,
    variables: LatestBuildOnAppQueryVariables
  ): Promise<BuildFragment | undefined> {
    const data = await withErrorHandlingAsync(
      graphqlClient
        .query<LatestBuildOnAppQuery, LatestBuildOnAppQueryVariables>(
          gql`
            query LatestBuildOnApp($appId: String!, $filter: BuildFilterInput!) {
              app {
                byId(appId: $appId) {
                  id
                  buildsPaginated(first: 1, filter: $filter) {
                    edges {
                      node {
                        id
                        ...BuildFragment
                      }
                    }
                  }
                }
              }
            }
            ${print(BuildFragmentNode)}
          `,
          variables,
          { requestPolicy: 'network-only', additionalTypenames: ['Build'] }
        )
        .toPromise()
    );
    return data.app?.byId.buildsPaginated.edges[0]?.node;
  },
  async viewBuildsOnAppAsync(
    graphqlClient: ExpoGraphqlClient,
    { appId, limit, offset, filter }: ViewBuildsOnAppQueryVariables
  ): Promise<BuildFragment[]> {
    const data = await withErrorHandlingAsync(
      graphqlClient
        .query<ViewBuildsOnAppQuery, ViewBuildsOnAppQueryVariables>(
          // TODO: Change $appId: String! to ID! when fixed server-side schema
          gql`
            query ViewBuildsOnApp(
              $appId: String!
              $offset: Int!
              $limit: Int!
              $filter: BuildFilter
            ) {
              app {
                byId(appId: $appId) {
                  id
                  builds(offset: $offset, limit: $limit, filter: $filter) {
                    id
                    ...BuildFragment
                  }
                }
              }
            }
            ${print(BuildFragmentNode)}
          `,
          { appId, offset, limit, filter },
          {
            additionalTypenames: ['Build'],
          }
        )
        .toPromise()
    );

    return data.app?.byId.builds ?? [];
  },
};
