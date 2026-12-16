import {
  AppObserveFeedbackListOrderByField,
  AppObserveFeedbackReportStatus,
  AppObserveOrderDirection,
  AppObservePlatform,
} from '../../graphql/generated';
import { ObserveQuery } from '../../graphql/queries/ObserveQuery';
import {
  fetchObserveFeedbackReportsAsync,
  fetchObserveFeedbackSummaryAsync,
} from '../fetchFeedback';

jest.mock('../../graphql/queries/ObserveQuery');

const mockGraphqlClient = {} as any;
const timeRange = {
  startTime: '2025-01-01T00:00:00.000Z',
  endTime: '2025-03-01T00:00:00.000Z',
};

describe(fetchObserveFeedbackSummaryAsync, () => {
  const mockFeedbackSummaryAsync = jest.mocked(ObserveQuery.feedbackSummaryAsync);

  beforeEach(() => {
    mockFeedbackSummaryAsync.mockReset();
    mockFeedbackSummaryAsync.mockResolvedValue({
      groups: [],
      isTruncated: false,
      totalGroupCount: 0,
      totalReportCount: 0,
    });
  });

  it('passes only the time range when no other filter is set', async () => {
    await fetchObserveFeedbackSummaryAsync(mockGraphqlClient, 'project-123', timeRange);

    expect(mockFeedbackSummaryAsync).toHaveBeenCalledWith(mockGraphqlClient, {
      appId: 'project-123',
      input: timeRange,
    });
  });

  it('maps the release, platform, and environment filters', async () => {
    await fetchObserveFeedbackSummaryAsync(mockGraphqlClient, 'project-123', {
      ...timeRange,
      platforms: [AppObservePlatform.Ios],
      appVersion: '1.2.0',
      buildNumber: '42',
      updateId: 'update-1',
      environment: 'production',
    });

    expect(mockFeedbackSummaryAsync.mock.calls[0][1].input).toEqual({
      ...timeRange,
      platforms: [AppObservePlatform.Ios],
      appVersion: '1.2.0',
      appBuildNumber: '42',
      appUpdateId: 'update-1',
      environment: 'production',
    });
  });
});

describe(fetchObserveFeedbackReportsAsync, () => {
  const mockFeedbackListAsync = jest.mocked(ObserveQuery.feedbackListAsync);

  beforeEach(() => {
    mockFeedbackListAsync.mockReset();
    mockFeedbackListAsync.mockResolvedValue({
      reports: [],
      pageInfo: { hasNextPage: false, hasPreviousPage: false },
    });
  });

  it('asks for the newest reports first with the limit and no cursor', async () => {
    await fetchObserveFeedbackReportsAsync(mockGraphqlClient, 'project-123', {
      ...timeRange,
      limit: 20,
    });

    const variables = mockFeedbackListAsync.mock.calls[0][1];
    expect(variables.appId).toBe('project-123');
    expect(variables.first).toBe(20);
    expect(variables.after).toBeUndefined();
    expect(variables.orderBy).toEqual({
      field: AppObserveFeedbackListOrderByField.Timestamp,
      direction: AppObserveOrderDirection.Desc,
    });
    expect(variables.filter).toEqual(timeRange);
  });

  it('maps each report filter to its filter key', async () => {
    await fetchObserveFeedbackReportsAsync(mockGraphqlClient, 'project-123', {
      ...timeRange,
      limit: 10,
      after: 'cursor-1',
      feedbackId: 'checkout',
      hasMessage: true,
      hasRating: false,
      rating: 4,
      ratingScale: { min: 1, max: 5 },
      status: AppObserveFeedbackReportStatus.Reviewed,
      sessionId: 'session-1',
      attributeFilters: [{ key: 'screen', value: 'cart' }],
    });

    const variables = mockFeedbackListAsync.mock.calls[0][1];
    expect(variables.after).toBe('cursor-1');
    expect(variables.filter).toEqual({
      ...timeRange,
      feedbackId: 'checkout',
      hasMessage: true,
      hasRating: false,
      rating: 4,
      ratingScale: { min: 1, max: 5 },
      status: AppObserveFeedbackReportStatus.Reviewed,
      sessionId: 'session-1',
      propertyFilters: [{ key: 'screen', value: 'cart' }],
    });
  });

  it('passes a rating of 0 and false message and rating filters', async () => {
    await fetchObserveFeedbackReportsAsync(mockGraphqlClient, 'project-123', {
      ...timeRange,
      limit: 10,
      hasMessage: false,
      rating: 0,
    });

    const { filter } = mockFeedbackListAsync.mock.calls[0][1];
    expect(filter.hasMessage).toBe(false);
    expect(filter.rating).toBe(0);
    expect(filter).not.toHaveProperty('hasRating');
  });
});
