import { print } from 'graphql';

import { ExpoGraphqlClient } from '../../../commandUtils/context/contextUtils/createGraphqlClient';
import { DeviceRunSessionClientStopReason, DeviceRunSessionStatus } from '../../generated';
import { DeviceRunSessionMutation } from '../DeviceRunSessionMutation';

describe('DeviceRunSessionMutation.ensureDeviceRunSessionStoppedAsync', () => {
  it('sends the client stop reason with the session ID', async () => {
    const stopped = { id: 'session-123', status: DeviceRunSessionStatus.Stopped };
    const graphqlClient = {
      mutation: jest.fn().mockReturnValue({
        toPromise: jest.fn().mockResolvedValue({
          data: { deviceRunSession: { ensureDeviceRunSessionStopped: stopped } },
        }),
      }),
    } as unknown as ExpoGraphqlClient & { mutation: jest.Mock };

    await expect(
      DeviceRunSessionMutation.ensureDeviceRunSessionStoppedAsync(
        graphqlClient,
        'session-123',
        DeviceRunSessionClientStopReason.ClientStartupTimeout
      )
    ).resolves.toEqual(stopped);

    const [document, variables, context] = graphqlClient.mutation.mock.calls[0];
    const printed = print(document);
    expect(printed).toContain('$reason: DeviceRunSessionClientStopReason');
    expect(printed).toContain('reason: $reason');
    expect(variables).toEqual({
      deviceRunSessionId: 'session-123',
      reason: DeviceRunSessionClientStopReason.ClientStartupTimeout,
    });
    expect(context).toEqual({ noRetry: true });
  });
});
