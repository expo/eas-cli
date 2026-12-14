import { ObserveQuery } from '../../../graphql/queries/ObserveQuery';
import { CombinedError } from '@urql/core';
import { GraphQLError } from 'graphql';

import { ExpoGraphqlClient } from '../../../commandUtils/context/contextUtils/createGraphqlClient';
import { getMockOclifConfig } from '../../../__tests__/commands/utils';
import { AppObserveErrorSeverity } from '../../../graphql/generated';
import {
  fetchObserveErrorGroupsAsync,
  fetchObserveErrorOccurrencesAsync,
} from '../../../observe/fetchErrors';
import {
  buildObserveErrorGroupsJson,
  buildObserveErrorGroupsTable,
  buildObserveErrorOccurrencesJson,
  buildObserveErrorOccurrencesTable,
} from '../../../observe/formatErrors';
import {
  EAS_OBSERVE_FEATURE_NOT_AVAILABLE_IN_FREE_TIER_ERROR_CODE,
  EAS_OBSERVE_PLAN_UPGRADE_REQUIRED_ERROR_CODE,
} from '../../../observe/planGating';
import { enableJsonOutput, printJsonOnlyOutput } from '../../../utils/json';
import ObserveErrors from '../errors';

jest.mock('../../../observe/fetchErrors');
jest.mock('../../../observe/formatErrors', () => ({
  buildObserveErrorGroupsTable: jest.fn().mockReturnValue('errors-table'),
  buildObserveErrorGroupsJson: jest.fn().mockReturnValue({ errors: [], isTruncated: false }),
  buildObserveErrorOccurrencesTable: jest.fn().mockReturnValue('occurrences-table'),
  buildObserveErrorOccurrencesJson: jest
    .fn()
    .mockReturnValue({ occurrences: [], pageInfo: { hasNextPage: false, endCursor: null } }),
}));
jest.mock('../../../log');
jest.mock('../../../utils/json');

const mockFetchErrorGroupsAsync = jest.mocked(fetchObserveErrorGroupsAsync);
const mockFetchErrorOccurrencesAsync = jest.mocked(fetchObserveErrorOccurrencesAsync);
const mockBuildTable = jest.mocked(buildObserveErrorGroupsTable);
const mockBuildJson = jest.mocked(buildObserveErrorGroupsJson);
const mockBuildOccurrencesTable = jest.mocked(buildObserveErrorOccurrencesTable);
const mockBuildOccurrencesJson = jest.mocked(buildObserveErrorOccurrencesJson);
const mockEnableJsonOutput = jest.mocked(enableJsonOutput);
const mockPrintJsonOnlyOutput = jest.mocked(printJsonOnlyOutput);

describe(ObserveErrors, () => {
  const graphqlClient = {} as any as ExpoGraphqlClient;
  const mockConfig = getMockOclifConfig();
  const projectId = 'test-project-id';

  beforeEach(() => {
    jest
      .spyOn(ObserveQuery, 'errorQueryAccessAsync')
      .mockResolvedValue({ maxLookbackDays: null, earliestAccessibleTime: null });
    jest.clearAllMocks();
    mockFetchErrorGroupsAsync.mockResolvedValue({ groups: [], isTruncated: false });
    mockFetchErrorOccurrencesAsync.mockResolvedValue({
      occurrences: [],
      pageInfo: { hasNextPage: false, hasPreviousPage: false, endCursor: null } as any,
    });
  });

  function createCommand(argv: string[]): ObserveErrors {
    const command = new ObserveErrors(argv, mockConfig);
    // @ts-expect-error
    jest.spyOn(command, 'getContextAsync').mockReturnValue({
      projectId,
      loggedIn: { graphqlClient },
    });
    return command;
  }

  it('fetches error groups and renders a table by default', async () => {
    await createCommand([]).runAsync();
    expect(mockFetchErrorGroupsAsync).toHaveBeenCalledTimes(1);
    expect(mockBuildTable).toHaveBeenCalledTimes(1);
    expect(mockEnableJsonOutput).not.toHaveBeenCalled();
  });

  it('emits JSON with --json', async () => {
    await createCommand(['--json', '--non-interactive']).runAsync();
    expect(mockEnableJsonOutput).toHaveBeenCalledTimes(1);
    expect(mockBuildJson).toHaveBeenCalledTimes(1);
    expect(mockPrintJsonOnlyOutput).toHaveBeenCalledWith({ errors: [], isTruncated: false });
  });

  it('maps the --severity flag to the AppObserveErrorSeverity enum', async () => {
    await createCommand(['--severity', 'fatal']).runAsync();
    const options = mockFetchErrorGroupsAsync.mock.calls[0][2];
    expect(options.severity).toBe(AppObserveErrorSeverity.Fatal);
  });

  it('fetches occurrences (not groups) and renders their table when --fingerprint is set', async () => {
    await createCommand(['--fingerprint', 'fp-1']).runAsync();
    expect(mockFetchErrorGroupsAsync).not.toHaveBeenCalled();
    expect(mockFetchErrorOccurrencesAsync).toHaveBeenCalledTimes(1);
    expect(mockFetchErrorOccurrencesAsync.mock.calls[0][2]).toMatchObject({ fingerprint: 'fp-1' });
    expect(mockBuildOccurrencesTable).toHaveBeenCalledTimes(1);
    expect(mockBuildTable).not.toHaveBeenCalled();
  });

  it('emits occurrences JSON with --fingerprint --json', async () => {
    await createCommand(['--fingerprint', 'fp-1', '--json', '--non-interactive']).runAsync();
    expect(mockEnableJsonOutput).toHaveBeenCalledTimes(1);
    expect(mockBuildOccurrencesJson).toHaveBeenCalledTimes(1);
    expect(mockPrintJsonOnlyOutput).toHaveBeenCalledWith({
      occurrences: [],
      pageInfo: { hasNextPage: false, endCursor: null },
    });
  });

  it('forwards --limit to the occurrences fetch when --fingerprint is set', async () => {
    await createCommand(['--fingerprint', 'fp-1', '--limit', '20']).runAsync();
    expect(mockFetchErrorOccurrencesAsync.mock.calls[0][2]).toMatchObject({
      fingerprint: 'fp-1',
      limit: 20,
    });
  });

  it('rejects --limit without --fingerprint', async () => {
    await expect(createCommand(['--limit', '20']).runAsync()).rejects.toThrow(
      /--after or --limit can only be used with --fingerprint or --attribute/
    );
    expect(mockFetchErrorGroupsAsync).not.toHaveBeenCalled();
    expect(mockFetchErrorOccurrencesAsync).not.toHaveBeenCalled();
  });

  it('rejects --after without --fingerprint', async () => {
    await expect(createCommand(['--after', 'cursor-1']).runAsync()).rejects.toThrow(
      /--after or --limit can only be used with --fingerprint or --attribute/
    );
    expect(mockFetchErrorGroupsAsync).not.toHaveBeenCalled();
  });

  it.each([
    ['groups', []],
    ['occurrences by fingerprint', ['--fingerprint', 'fp-1']],
    ['occurrences by attribute', ['--attribute', 'a=1']],
  ])(
    'preserves the billing link for an expired range when listing %s',
    async (_mode, filterFlags) => {
      jest.mocked(ObserveQuery.errorQueryAccessAsync).mockResolvedValue({
        maxLookbackDays: 3,
        earliestAccessibleTime: '2026-11-22T12:00:00.000Z',
      });
      const message =
        'Upgrade to access older retained errors: https://expo.dev/accounts/test/settings/billing?cart';
      const fetchErrors = filterFlags.length
        ? mockFetchErrorOccurrencesAsync
        : mockFetchErrorGroupsAsync;
      fetchErrors.mockRejectedValueOnce(
        new CombinedError({
          graphQLErrors: [
            new GraphQLError(message, {
              extensions: { errorCode: EAS_OBSERVE_PLAN_UPGRADE_REQUIRED_ERROR_CODE },
            }),
          ],
        })
      );
      await expect(
        createCommand(['--start', '2026-11-01', '--end', '2026-11-02', ...filterFlags]).runAsync()
      ).rejects.toThrow(message);
      expect(fetchErrors).toHaveBeenCalledWith(
        graphqlClient,
        projectId,
        expect.objectContaining({
          startTime: '2026-11-01',
          endTime: '2026-11-02',
        })
      );
    }
  );

  it('adds --attribute filters to the occurrences of a --fingerprint group', async () => {
    await createCommand([
      '--fingerprint',
      'fp-1',
      '--attribute',
      'analytics.session_id=abc',
      '--attribute',
      'token=a=b',
    ]).runAsync();

    expect(mockFetchErrorGroupsAsync).not.toHaveBeenCalled();
    expect(mockFetchErrorOccurrencesAsync.mock.calls[0][2]).toMatchObject({
      fingerprint: 'fp-1',
      attributeFilters: [
        { key: 'analytics.session_id', value: 'abc' },
        { key: 'token', value: 'a=b' },
      ],
    });
  });

  it('lists occurrences across all groups when --attribute is set without --fingerprint', async () => {
    await createCommand(['--attribute', 'analytics.session_id=abc']).runAsync();

    expect(mockFetchErrorGroupsAsync).not.toHaveBeenCalled();
    expect(mockFetchErrorOccurrencesAsync).toHaveBeenCalledTimes(1);
    const options = mockFetchErrorOccurrencesAsync.mock.calls[0][2];
    expect(options.fingerprint).toBeUndefined();
    expect(options.attributeFilters).toEqual([{ key: 'analytics.session_id', value: 'abc' }]);
    expect(options.limit).toBe(10);
    expect(mockBuildOccurrencesTable).toHaveBeenCalledTimes(1);
    expect(mockBuildOccurrencesTable.mock.calls[0][2].fingerprint).toBeUndefined();
  });

  it('allows --after and --limit with --attribute', async () => {
    await createCommand(['--attribute', 'a=1', '--after', 'cursor-1', '--limit', '20']).runAsync();

    expect(mockFetchErrorOccurrencesAsync.mock.calls[0][2]).toMatchObject({
      after: 'cursor-1',
      limit: 20,
    });
  });

  it('rejects --severity with --attribute', async () => {
    await expect(
      createCommand(['--attribute', 'a=1', '--severity', 'fatal']).runAsync()
    ).rejects.toThrow(/--severity cannot be used with --attribute/);
    expect(mockFetchErrorOccurrencesAsync).not.toHaveBeenCalled();
  });

  it('rejects --severity with --attribute even when --fingerprint is set', async () => {
    await expect(
      createCommand([
        '--fingerprint',
        'fp-1',
        '--attribute',
        'a=1',
        '--severity',
        'fatal',
      ]).runAsync()
    ).rejects.toThrow(/--severity cannot be used with --attribute/);
    expect(mockFetchErrorOccurrencesAsync).not.toHaveBeenCalled();
  });

  it.each([
    [['--attribute', 'novalue'], /Expected key=value/],
    [['--attribute', '=value'], /Expected key=value/],
    [['--attribute', 'key='], /value cannot be empty/],
    [['--attribute', 'a=1', '--attribute', 'a=2'], /--attribute key "a" is used more than once/],
    [
      ['a', 'b', 'c', 'd', 'e', 'f'].flatMap(key => ['--attribute', `${key}=1`]),
      /--attribute can be used up to 5 times, but got 6/,
    ],
  ])('rejects invalid --attribute input %j before any request', async (argv, message) => {
    const command = createCommand(argv);
    const getContextSpy = jest.spyOn(command as any, 'getContextAsync');
    await expect(command.runAsync()).rejects.toThrow(message);
    expect(getContextSpy).not.toHaveBeenCalled();
    expect(ObserveQuery.errorQueryAccessAsync).not.toHaveBeenCalled();
    expect(mockFetchErrorOccurrencesAsync).not.toHaveBeenCalled();
    expect(mockFetchErrorGroupsAsync).not.toHaveBeenCalled();
  });

  it('does not send attribute filters without --attribute', async () => {
    await createCommand(['--fingerprint', 'fp-1']).runAsync();
    expect(mockFetchErrorOccurrencesAsync.mock.calls[0][2].attributeFilters).toBeUndefined();
  });

  it('surfaces the plan-gate message when errors are not available on the plan', async () => {
    mockFetchErrorGroupsAsync.mockRejectedValueOnce(
      new CombinedError({
        graphQLErrors: [
          new GraphQLError(
            'Subscription to EAS is required for this feature.',
            null,
            null,
            null,
            null,
            null,
            {
              errorCode: EAS_OBSERVE_FEATURE_NOT_AVAILABLE_IN_FREE_TIER_ERROR_CODE,
            }
          ),
        ],
      })
    );
    await expect(createCommand([]).runAsync()).rejects.toThrow(/Subscription to EAS is required/);
  });
});
