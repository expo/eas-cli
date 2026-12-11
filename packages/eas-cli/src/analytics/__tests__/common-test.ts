import { BuildEvent } from '../AnalyticsManager';
import { withAnalyticsAsync } from '../common';

const events = {
  attemptEvent: BuildEvent.PROJECT_UPLOAD_ATTEMPT,
  successEvent: BuildEvent.PROJECT_UPLOAD_SUCCESS,
  failureEvent: BuildEvent.PROJECT_UPLOAD_FAIL,
  properties: { platform: 'android' },
};

async function getFailureReasonAsync(error: unknown): Promise<unknown> {
  const analytics = { logEvent: jest.fn() };
  await expect(
    withAnalyticsAsync(
      analytics,
      async () => {
        throw error;
      },
      events
    )
  ).rejects.toBe(error);
  expect(analytics.logEvent).toHaveBeenLastCalledWith(
    BuildEvent.PROJECT_UPLOAD_FAIL,
    expect.objectContaining({ platform: 'android' })
  );
  return analytics.logEvent.mock.lastCall?.[1].reason;
}

describe(withAnalyticsAsync, () => {
  it('logs the error message as the failure reason', async () => {
    await expect(getFailureReasonAsync(new Error('Request failed'))).resolves.toBe(
      'Request failed'
    );
  });

  it('logs analyticsReason instead of the message when the error sets it', async () => {
    const error = Object.assign(
      new Error('Request failed\nDetails for support: upload ID upload-id-123'),
      { analyticsReason: 'Request failed' }
    );

    await expect(getFailureReasonAsync(error)).resolves.toBe('Request failed');
  });

  it('logs the error message when analyticsReason is not a string', async () => {
    const error = Object.assign(new Error('Request failed'), { analyticsReason: 403 });

    await expect(getFailureReasonAsync(error)).resolves.toBe('Request failed');
  });
});
