import {
  AppObserveErrorOccurrencesOrderByField,
  AppObserveOrderDirection,
} from '../../graphql/generated';
import { ObserveQuery } from '../../graphql/queries/ObserveQuery';
import { fetchObserveErrorOccurrencesAsync } from '../fetchErrors';

jest.mock('../../graphql/queries/ObserveQuery');

describe(fetchObserveErrorOccurrencesAsync, () => {
  const mockErrorOccurrencesAsync = jest.mocked(ObserveQuery.errorOccurrencesAsync);
  const mockGraphqlClient = {} as any;
  const timeRange = {
    startTime: '2025-01-01T00:00:00.000Z',
    endTime: '2025-03-01T00:00:00.000Z',
  };

  beforeEach(() => {
    mockErrorOccurrencesAsync.mockReset();
    mockErrorOccurrencesAsync.mockResolvedValue({
      occurrences: [],
      pageInfo: { hasNextPage: false, hasPreviousPage: false },
    });
  });

  it('sends attributeFilters together with the fingerprint', async () => {
    await fetchObserveErrorOccurrencesAsync(mockGraphqlClient, 'project-123', {
      ...timeRange,
      fingerprint: 'fp-1',
      attributeFilters: [{ key: 'analytics.session_id', value: 'abc=' }],
      limit: 10,
    });

    expect(mockErrorOccurrencesAsync).toHaveBeenCalledWith(mockGraphqlClient, {
      appId: 'project-123',
      filter: {
        ...timeRange,
        fingerprint: 'fp-1',
        attributeFilters: [{ key: 'analytics.session_id', value: 'abc=' }],
      },
      first: 10,
      orderBy: {
        field: AppObserveErrorOccurrencesOrderByField.Timestamp,
        direction: AppObserveOrderDirection.Desc,
      },
    });
  });

  it('omits the fingerprint when only attributeFilters are given', async () => {
    await fetchObserveErrorOccurrencesAsync(mockGraphqlClient, 'project-123', {
      ...timeRange,
      attributeFilters: [{ key: 'a', value: '1' }],
      limit: 10,
      after: 'cursor-1',
    });

    const variables = mockErrorOccurrencesAsync.mock.calls[0][1];
    expect(variables.filter).toEqual({
      ...timeRange,
      attributeFilters: [{ key: 'a', value: '1' }],
    });
    expect(variables.after).toBe('cursor-1');
  });

  it('does not send attributeFilters when none are given', async () => {
    await fetchObserveErrorOccurrencesAsync(mockGraphqlClient, 'project-123', {
      ...timeRange,
      fingerprint: 'fp-1',
      attributeFilters: [],
      limit: 10,
    });

    expect(mockErrorOccurrencesAsync.mock.calls[0][1].filter).toEqual({
      ...timeRange,
      fingerprint: 'fp-1',
    });
  });
});
