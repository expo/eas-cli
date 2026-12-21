import { ExpoGraphqlClient } from '../../commandUtils/context/contextUtils/createGraphqlClient';
import { ObserveQuery } from '../../graphql/queries/ObserveQuery';
import Log from '../../log';
import { resolveObserveErrorTimeRangeAsync, resolveTimeRange } from '../startAndEndTime';

describe(resolveTimeRange, () => {
  const now = new Date('2026-09-08T12:00:00.000Z');

  beforeEach(() => {
    jest.useFakeTimers({ now });
  });

  afterEach(() => {
    jest.useRealTimers();
  });

  it('defaults to the last 60 days', () => {
    expect(resolveTimeRange({})).toEqual({
      daysBack: 60,
      startTime: '2026-07-10T12:00:00.000Z',
      endTime: '2026-09-08T12:00:00.000Z',
    });
  });

  it('uses --start and --end when both are given', () => {
    expect(
      resolveTimeRange({ start: '2026-08-01T00:00:00.000Z', end: '2026-08-02T00:00:00.000Z' })
    ).toEqual({
      daysBack: undefined,
      startTime: '2026-08-01T00:00:00.000Z',
      endTime: '2026-08-02T00:00:00.000Z',
    });
  });

  it('rejects --end without --start instead of silently ignoring it', () => {
    expect(() => resolveTimeRange({ end: '2026-08-02T00:00:00.000Z' })).toThrow(
      /--end requires --start/
    );
  });

  it('rejects an invalid --start date', () => {
    expect(() => resolveTimeRange({ start: 'yesterday' })).toThrow(/Invalid --start date/);
  });

  it('rejects a range that ends before it starts', () => {
    expect(() =>
      resolveTimeRange({ start: '2026-08-02T00:00:00.000Z', end: '2026-08-01T00:00:00.000Z' })
    ).toThrow(/requested time range is empty/);
  });

  it('rejects a zero-length range', () => {
    expect(() =>
      resolveTimeRange({ start: '2026-08-01T00:00:00.000Z', end: '2026-08-01T00:00:00.000Z' })
    ).toThrow(/requested time range is empty/);
  });
});

describe('Observe query window', () => {
  const graphqlClient = {} as ExpoGraphqlClient;
  const cutoff = '2026-11-22T12:00:00.000Z';

  beforeEach(() => {
    jest.useFakeTimers({ now: new Date('2026-11-25T12:00:00.000Z') });
    jest
      .spyOn(ObserveQuery, 'errorQueryAccessAsync')
      .mockResolvedValue({ maxLookbackDays: 3, earliestAccessibleTime: cutoff });
    jest.spyOn(Log, 'warnToStderr').mockImplementation(() => {});
  });
  afterEach(() => {
    jest.useRealTimers();
    jest.restoreAllMocks();
  });

  it('uses the server cutoff for default ranges and warns on stderr', async () => {
    expect(await resolveObserveErrorTimeRangeAsync(graphqlClient, 'app', {})).toEqual({
      startTime: cutoff,
      endTime: '2026-11-25T12:00:00.000Z',
      daysBack: undefined,
    });
    expect(Log.warnToStderr).toHaveBeenCalledWith(expect.stringContaining('last 3 days'));
  });

  it.each(['2026-11-02', cutoff])(
    'leaves ranges ending at %s unchanged for the server to reject',
    async end => {
      const flags = { start: '2026-11-01', end };
      expect(await resolveObserveErrorTimeRangeAsync(graphqlClient, 'app', flags)).toEqual(
        resolveTimeRange(flags)
      );
      expect(Log.warnToStderr).not.toHaveBeenCalled();
    }
  );

  it('clamps --days 3 without warning when request latency advances the cutoff', async () => {
    const delayedCutoff = '2026-11-22T12:00:00.500Z';
    jest.mocked(ObserveQuery.errorQueryAccessAsync).mockImplementation(async () => {
      jest.advanceTimersByTime(500);
      return { maxLookbackDays: 3, earliestAccessibleTime: delayedCutoff };
    });

    expect(await resolveObserveErrorTimeRangeAsync(graphqlClient, 'app', { days: 3 })).toEqual({
      startTime: delayedCutoff,
      endTime: '2026-11-25T12:00:00.000Z',
      daysBack: undefined,
    });
    expect(Log.warnToStderr).not.toHaveBeenCalled();
  });

  it('warns when an explicit date range overlaps the cutoff', async () => {
    const range = await resolveObserveErrorTimeRangeAsync(graphqlClient, 'app', {
      start: '2026-11-20',
      end: '2026-11-24',
    });
    expect(range.startTime).toBe(cutoff);
    expect(range.endTime).toBe('2026-11-24');
    expect(Log.warnToStderr).toHaveBeenCalledWith(expect.stringContaining('last 3 days'));
  });

  it('leaves allowed and paid ranges unchanged', async () => {
    expect(await resolveObserveErrorTimeRangeAsync(graphqlClient, 'app', { days: 1 })).toEqual(
      resolveTimeRange({ days: 1 })
    );
    expect(Log.warnToStderr).not.toHaveBeenCalled();
    jest
      .mocked(ObserveQuery.errorQueryAccessAsync)
      .mockResolvedValue({ maxLookbackDays: null, earliestAccessibleTime: null });
    expect(await resolveObserveErrorTimeRangeAsync(graphqlClient, 'app', {})).toEqual(
      resolveTimeRange({})
    );
  });

  it('does not treat a failed access lookup as unrestricted', async () => {
    jest.mocked(ObserveQuery.errorQueryAccessAsync).mockRejectedValue(new Error('offline'));
    await expect(resolveObserveErrorTimeRangeAsync(graphqlClient, 'app', {})).rejects.toThrow(
      'offline'
    );
  });
});
