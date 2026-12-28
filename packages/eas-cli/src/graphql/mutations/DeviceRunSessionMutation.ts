import gql from 'graphql-tag';

import { ExpoGraphqlClient } from '../../commandUtils/context/contextUtils/createGraphqlClient';
import { withErrorHandlingAsync } from '../client';
import {
  CreateDeviceRunSessionInput,
  CreateDeviceRunSessionMutation,
  CreateDeviceRunSessionMutationVariables,
  DeviceRunSessionClientStopReason,
  EnsureDeviceRunSessionStoppedMutation,
  EnsureDeviceRunSessionStoppedMutationVariables,
} from '../generated';

export const DeviceRunSessionMutation = {
  async createDeviceRunSessionAsync(
    graphqlClient: ExpoGraphqlClient,
    deviceRunSessionInput: CreateDeviceRunSessionInput
  ): Promise<CreateDeviceRunSessionMutation['deviceRunSession']['createDeviceRunSession']> {
    const data = await withErrorHandlingAsync(
      graphqlClient
        .mutation<CreateDeviceRunSessionMutation, CreateDeviceRunSessionMutationVariables>(
          gql`
            mutation CreateDeviceRunSessionMutation($deviceRunSessionInput: CreateDeviceRunSessionInput!) {
              deviceRunSession {
                createDeviceRunSession(deviceRunSessionInput: $deviceRunSessionInput) {
                  id
                  status
                  app {
                    id
                    slug
                    ownerAccount {
                      id
                      name
                    }
                  }
                  turtleJobRun {
                    id
                  }
                }
              }
            }
          `,
          { deviceRunSessionInput },
          { noRetry: true }
        )
        .toPromise()
    );
    return data.deviceRunSession.createDeviceRunSession;
  },
  async ensureDeviceRunSessionStoppedAsync(
    graphqlClient: ExpoGraphqlClient,
    deviceRunSessionId: string,
    reason: DeviceRunSessionClientStopReason | undefined
  ): Promise<
    EnsureDeviceRunSessionStoppedMutation['deviceRunSession']['ensureDeviceRunSessionStopped']
  > {
    const data = await withErrorHandlingAsync(
      graphqlClient
        .mutation<
          EnsureDeviceRunSessionStoppedMutation,
          EnsureDeviceRunSessionStoppedMutationVariables
        >(
          gql`
            mutation EnsureDeviceRunSessionStoppedMutation(
              $deviceRunSessionId: ID!
              $reason: DeviceRunSessionClientStopReason
            ) {
              deviceRunSession {
                ensureDeviceRunSessionStopped(deviceRunSessionId: $deviceRunSessionId, reason: $reason) {
                  id
                  status
                }
              }
            }
          `,
          { deviceRunSessionId, reason },
          { noRetry: true }
        )
        .toPromise()
    );
    return data.deviceRunSession.ensureDeviceRunSessionStopped;
  },
};
