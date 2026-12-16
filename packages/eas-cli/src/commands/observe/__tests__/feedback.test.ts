import { CombinedError } from '@urql/core';
import { GraphQLError } from 'graphql';

import { ExpoGraphqlClient } from '../../../commandUtils/context/contextUtils/createGraphqlClient';
import { getMockOclifConfig } from '../../../__tests__/commands/utils';
import {
  AppObserveFeedbackReportFragment,
  AppObserveFeedbackReportStatus,
  AppObservePlatform,
} from '../../../graphql/generated';
import { ObserveQuery } from '../../../graphql/queries/ObserveQuery';
import {
  fetchObserveFeedbackReportsAsync,
  fetchObserveFeedbackSummaryAsync,
} from '../../../observe/fetchFeedback';
import {
  buildObserveFeedbackReportDetail,
  buildObserveFeedbackReportJson,
  buildObserveFeedbackReportsJson,
  buildObserveFeedbackReportsTable,
  buildObserveFeedbackSummaryJson,
  buildObserveFeedbackSummaryTable,
} from '../../../observe/formatFeedback';
import { EAS_OBSERVE_FEATURE_NOT_AVAILABLE_IN_FREE_TIER_ERROR_CODE } from '../../../observe/planGating';
import { enableJsonOutput, printJsonOnlyOutput } from '../../../utils/json';
import ObserveFeedback from '../feedback';

jest.mock('../../../observe/fetchFeedback');
jest.mock('../../../observe/formatFeedback', () => ({
  buildObserveFeedbackSummaryTable: jest.fn().mockReturnValue('summary-table'),
  buildObserveFeedbackSummaryJson: jest.fn().mockReturnValue({ groups: [] }),
  buildObserveFeedbackReportsTable: jest.fn().mockReturnValue('reports-table'),
  buildObserveFeedbackReportsJson: jest.fn().mockReturnValue({ reports: [] }),
  buildObserveFeedbackReportDetail: jest.fn().mockReturnValue('report-detail'),
  buildObserveFeedbackReportJson: jest.fn().mockReturnValue({ id: 'report-json' }),
}));
jest.mock('../../../graphql/queries/ObserveQuery', () => ({
  ObserveQuery: {
    feedbackReportByIdAsync: jest.fn(),
  },
}));
jest.mock('../../../log');
jest.mock('../../../utils/json');

const mockFetchSummaryAsync = jest.mocked(fetchObserveFeedbackSummaryAsync);
const mockFetchReportsAsync = jest.mocked(fetchObserveFeedbackReportsAsync);
const mockFeedbackReportByIdAsync = jest.mocked(ObserveQuery.feedbackReportByIdAsync);
const mockBuildSummaryTable = jest.mocked(buildObserveFeedbackSummaryTable);
const mockBuildSummaryJson = jest.mocked(buildObserveFeedbackSummaryJson);
const mockBuildReportsTable = jest.mocked(buildObserveFeedbackReportsTable);
const mockBuildReportsJson = jest.mocked(buildObserveFeedbackReportsJson);
const mockBuildReportDetail = jest.mocked(buildObserveFeedbackReportDetail);
const mockBuildReportJson = jest.mocked(buildObserveFeedbackReportJson);
const mockEnableJsonOutput = jest.mocked(enableJsonOutput);
const mockPrintJsonOnlyOutput = jest.mocked(printJsonOnlyOutput);

const REPORT_ID = '123e4567-e89b-42d3-a456-426614174000';

describe(ObserveFeedback, () => {
  const graphqlClient = {} as any as ExpoGraphqlClient;
  const mockConfig = getMockOclifConfig();
  const projectId = 'test-project-id';

  beforeEach(() => {
    jest.clearAllMocks();
    mockFetchSummaryAsync.mockResolvedValue({
      groups: [],
      isTruncated: false,
      totalGroupCount: 0,
      totalReportCount: 0,
    });
    mockFetchReportsAsync.mockResolvedValue({
      reports: [],
      pageInfo: { hasNextPage: false, hasPreviousPage: false },
    });
  });

  function createCommand(argv: string[]): ObserveFeedback {
    const command = new ObserveFeedback(argv, mockConfig);
    // @ts-expect-error
    jest.spyOn(command, 'getContextAsync').mockReturnValue({
      projectId,
      loggedIn: { graphqlClient },
    });
    return command;
  }

  function planGateError(): CombinedError {
    const serverMessage =
      'Subscription to EAS is required for this feature. ' +
      'Subscribe: https://expo.dev/accounts/acme/settings/billing';
    return new CombinedError({
      graphQLErrors: [
        new GraphQLError(serverMessage, null, null, null, null, null, {
          errorCode: EAS_OBSERVE_FEATURE_NOT_AVAILABLE_IN_FREE_TIER_ERROR_CODE,
        }),
      ],
    });
  }

  describe('summary', () => {
    it('shows the summary when no report filter is given', async () => {
      await createCommand([
        '--days',
        '7',
        '--platform',
        'ios',
        '--environment',
        'production',
        '--app-version',
        '1.2.0',
        '--build-number',
        '42',
        '--update-id',
        'update-1',
      ]).runAsync();

      expect(mockFetchSummaryAsync).toHaveBeenCalledTimes(1);
      const [, appId, options] = mockFetchSummaryAsync.mock.calls[0];
      expect(appId).toBe(projectId);
      expect(options).toMatchObject({
        platforms: [AppObservePlatform.Ios],
        environment: 'production',
        appVersion: '1.2.0',
        buildNumber: '42',
        updateId: 'update-1',
      });
      expect(options.startTime).toBeDefined();
      expect(options.endTime).toBeDefined();
      expect(mockFetchReportsAsync).not.toHaveBeenCalled();
      expect(mockBuildSummaryTable).toHaveBeenCalledWith(
        expect.anything(),
        expect.objectContaining({ daysBack: 7 })
      );
    });

    it('emits the summary as JSON with --json', async () => {
      await createCommand(['--json', '--non-interactive']).runAsync();

      expect(mockEnableJsonOutput).toHaveBeenCalled();
      expect(mockBuildSummaryJson).toHaveBeenCalled();
      expect(mockPrintJsonOnlyOutput).toHaveBeenCalledWith({ groups: [] });
      expect(mockBuildSummaryTable).not.toHaveBeenCalled();
    });

    it('surfaces the plan-gate message', async () => {
      mockFetchSummaryAsync.mockRejectedValueOnce(planGateError());
      await expect(createCommand([]).runAsync()).rejects.toThrow(/Subscription to EAS is required/);
    });
  });

  describe('report list', () => {
    it.each([
      [['--all-reports']],
      [['--feedback-id', 'checkout']],
      [['--has-message']],
      [['--no-has-message']],
      [['--has-rating']],
      [['--rating', '0']],
      [['--rating-scale', '1-5']],
      [['--status', 'new']],
      [['--session-id', 'session-1']],
      [['--attribute', 'screen=cart']],
    ])('lists reports with %p', async argv => {
      await createCommand(argv).runAsync();

      expect(mockFetchSummaryAsync).not.toHaveBeenCalled();
      expect(mockFetchReportsAsync).toHaveBeenCalledTimes(1);
      expect(mockBuildReportsTable).toHaveBeenCalled();
    });

    it('passes every report filter to the fetch', async () => {
      await createCommand([
        '--feedback-id',
        'checkout',
        '--no-has-message',
        '--has-rating',
        '--rating',
        '4',
        '--rating-scale',
        '1-5',
        '--status',
        'reviewed',
        '--session-id',
        'session-1',
        '--attribute',
        'screen=cart',
        '--limit',
        '50',
        '--after',
        'cursor-1',
      ]).runAsync();

      expect(mockFetchReportsAsync.mock.calls[0][2]).toMatchObject({
        limit: 50,
        after: 'cursor-1',
        feedbackId: 'checkout',
        hasMessage: false,
        hasRating: true,
        rating: 4,
        ratingScale: { min: 1, max: 5 },
        status: AppObserveFeedbackReportStatus.Reviewed,
        sessionId: 'session-1',
        attributeFilters: [{ key: 'screen', value: 'cart' }],
      });
      expect(mockBuildReportsTable).toHaveBeenCalledWith(
        [],
        expect.anything(),
        expect.objectContaining({ feedbackId: 'checkout' })
      );
    });

    it('leaves the message and rating filters out when not given, and defaults the limit to 20', async () => {
      await createCommand(['--all-reports']).runAsync();

      const options = mockFetchReportsAsync.mock.calls[0][2];
      expect(options.limit).toBe(20);
      expect(options.hasMessage).toBeUndefined();
      expect(options.hasRating).toBeUndefined();
      expect(options.status).toBeUndefined();
    });

    it('emits the reports as JSON with --json', async () => {
      await createCommand(['--all-reports', '--json', '--non-interactive']).runAsync();

      expect(mockBuildReportsJson).toHaveBeenCalled();
      expect(mockPrintJsonOnlyOutput).toHaveBeenCalledWith({ reports: [] });
      expect(mockBuildReportsTable).not.toHaveBeenCalled();
    });

    it('passes --limit and --after with --all-reports', async () => {
      await createCommand(['--all-reports', '--limit', '1', '--after', 'cursor']).runAsync();

      expect(mockFetchSummaryAsync).not.toHaveBeenCalled();
      expect(mockFetchReportsAsync.mock.calls[0][2]).toMatchObject({ limit: 1, after: 'cursor' });
    });

    it.each([[['--limit', '1']], [['--after', 'cursor']]])(
      'rejects %p without --all-reports or a report filter',
      async argv => {
        await expect(createCommand(argv).runAsync()).rejects.toThrow(
          '--after or --limit can only be used with --all-reports or a report filter.'
        );
        expect(mockFetchSummaryAsync).not.toHaveBeenCalled();
        expect(mockFetchReportsAsync).not.toHaveBeenCalled();
      }
    );

    it.each([
      [['--feedback-id', ''], /--feedback-id cannot be empty/],
      [['--session-id', ' '], /--session-id cannot be empty/],
      [['--rating-scale', ''], /Invalid --rating-scale ""/],
    ])('rejects the empty value in %p before any request', async (argv, message) => {
      await expect(createCommand(argv).runAsync()).rejects.toThrow(message);
      expect(mockFetchSummaryAsync).not.toHaveBeenCalled();
      expect(mockFetchReportsAsync).not.toHaveBeenCalled();
    });

    it('rejects an invalid rating scale before any request', async () => {
      await expect(createCommand(['--rating-scale', '5-1']).runAsync()).rejects.toThrow(
        /Invalid --rating-scale "5-1"/
      );
      expect(mockFetchReportsAsync).not.toHaveBeenCalled();
    });

    it('rejects a rating outside the rating scale before any request', async () => {
      await expect(
        createCommand(['--rating', '0', '--rating-scale', '1-5']).runAsync()
      ).rejects.toThrow('--rating 0 is outside --rating-scale 1-5.');
      expect(mockFetchReportsAsync).not.toHaveBeenCalled();
    });

    it('allows only 4 attributes with --feedback-id, since the API counts it as one', async () => {
      const attributes = ['a=1', 'b=2', 'c=3', 'd=4', 'e=5'].flatMap(a => ['--attribute', a]);
      await expect(
        createCommand(['--feedback-id', 'checkout', ...attributes]).runAsync()
      ).rejects.toThrow(/up to 4 times with --feedback-id, but got 5/);

      await createCommand(['--feedback-id', 'checkout', ...attributes.slice(0, 8)]).runAsync();
      expect(mockFetchReportsAsync).toHaveBeenCalledTimes(1);
    });

    it('surfaces the plan-gate message', async () => {
      mockFetchReportsAsync.mockRejectedValueOnce(planGateError());
      await expect(createCommand(['--all-reports']).runAsync()).rejects.toThrow(
        /Subscription to EAS is required/
      );
    });
  });

  describe('one report', () => {
    const report = { id: REPORT_ID } as AppObserveFeedbackReportFragment;

    it('shows one report by ID', async () => {
      mockFeedbackReportByIdAsync.mockResolvedValue(report);
      await createCommand([REPORT_ID]).runAsync();

      expect(mockFeedbackReportByIdAsync).toHaveBeenCalledWith(graphqlClient, {
        appId: projectId,
        id: REPORT_ID,
      });
      expect(mockBuildReportDetail).toHaveBeenCalledWith(report);
      expect(mockFetchSummaryAsync).not.toHaveBeenCalled();
      expect(mockFetchReportsAsync).not.toHaveBeenCalled();
    });

    it('emits one report as JSON with --json', async () => {
      mockFeedbackReportByIdAsync.mockResolvedValue(report);
      await createCommand([REPORT_ID, '--json', '--non-interactive']).runAsync();

      expect(mockBuildReportJson).toHaveBeenCalledWith(report);
      expect(mockPrintJsonOnlyOutput).toHaveBeenCalledWith({ report: { id: 'report-json' } });
      expect(mockBuildReportDetail).not.toHaveBeenCalled();
    });

    it('rejects an ID that is not a UUID before any request', async () => {
      await expect(createCommand(['not-a-uuid']).runAsync()).rejects.toThrow(
        /"not-a-uuid" is not a valid feedback report ID/
      );
      expect(mockFeedbackReportByIdAsync).not.toHaveBeenCalled();
    });

    it.each([
      [['--days', '7']],
      [['--feedback-id', 'checkout']],
      [['--no-has-message']],
      [['--all-reports']],
      [['--limit', '5']],
    ])('rejects a report ID combined with %p', async argv => {
      await expect(createCommand([REPORT_ID, ...argv]).runAsync()).rejects.toThrow(
        /cannot be combined with a report ID/
      );
      expect(mockFeedbackReportByIdAsync).not.toHaveBeenCalled();
    });

    it('throws not-found when the report does not exist', async () => {
      mockFeedbackReportByIdAsync.mockResolvedValue(null);
      await expect(createCommand([REPORT_ID]).runAsync()).rejects.toThrow(
        new RegExp(`No feedback report found with ID "${REPORT_ID}".*age out of retention`)
      );
    });

    it('surfaces the plan-gate message', async () => {
      mockFeedbackReportByIdAsync.mockRejectedValueOnce(planGateError());
      await expect(createCommand([REPORT_ID]).runAsync()).rejects.toThrow(
        /Subscription to EAS is required/
      );
    });
  });
});
