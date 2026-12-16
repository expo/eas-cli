import { CombinedError } from '@urql/core';
import { GraphQLError } from 'graphql';

import { ExpoGraphqlClient } from '../../../../commandUtils/context/contextUtils/createGraphqlClient';
import { getMockOclifConfig } from '../../../../__tests__/commands/utils';
import { AppObserveFeedbackReportFragment } from '../../../../graphql/generated';
import { ObserveQuery } from '../../../../graphql/queries/ObserveQuery';
import {
  buildObserveFeedbackReportDetail,
  buildObserveFeedbackReportJson,
} from '../../../../observe/formatFeedback';
import { EAS_OBSERVE_FEATURE_NOT_AVAILABLE_IN_FREE_TIER_ERROR_CODE } from '../../../../observe/planGating';
import { enableJsonOutput, printJsonOnlyOutput } from '../../../../utils/json';
import ObserveFeedbackView from '../view';

jest.mock('../../../../graphql/queries/ObserveQuery', () => ({
  ObserveQuery: {
    feedbackReportByIdAsync: jest.fn(),
  },
}));
jest.mock('../../../../observe/formatFeedback', () => ({
  buildObserveFeedbackReportDetail: jest.fn().mockReturnValue('report-detail'),
  buildObserveFeedbackReportJson: jest.fn().mockReturnValue({ id: 'report-json' }),
}));
jest.mock('../../../../log');
jest.mock('../../../../utils/json');

const mockFeedbackReportByIdAsync = jest.mocked(ObserveQuery.feedbackReportByIdAsync);
const mockBuildReportDetail = jest.mocked(buildObserveFeedbackReportDetail);
const mockBuildReportJson = jest.mocked(buildObserveFeedbackReportJson);
const mockEnableJsonOutput = jest.mocked(enableJsonOutput);
const mockPrintJsonOnlyOutput = jest.mocked(printJsonOnlyOutput);

const REPORT_ID = '123e4567-e89b-42d3-a456-426614174000';

describe(ObserveFeedbackView, () => {
  const graphqlClient = {} as any as ExpoGraphqlClient;
  const mockConfig = getMockOclifConfig();
  const projectId = 'test-project-id';
  const report = { id: REPORT_ID } as AppObserveFeedbackReportFragment;

  beforeEach(() => {
    jest.clearAllMocks();
    mockFeedbackReportByIdAsync.mockResolvedValue(report);
  });

  function createCommand(argv: string[]): ObserveFeedbackView {
    const command = new ObserveFeedbackView(argv, mockConfig);
    // @ts-expect-error
    jest.spyOn(command, 'getContextAsync').mockReturnValue({
      projectId,
      loggedIn: { graphqlClient },
    });
    return command;
  }

  it('shows one report by ID', async () => {
    await createCommand([REPORT_ID]).runAsync();

    expect(mockFeedbackReportByIdAsync).toHaveBeenCalledWith(graphqlClient, {
      appId: projectId,
      id: REPORT_ID,
    });
    expect(mockBuildReportDetail).toHaveBeenCalledWith(report);
  });

  it('emits one report as JSON with --json', async () => {
    await createCommand([REPORT_ID, '--json', '--non-interactive']).runAsync();

    expect(mockEnableJsonOutput).toHaveBeenCalled();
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

  it('rejects the report list flags', async () => {
    await expect(createCommand([REPORT_ID, '--days', '7']).runAsync()).rejects.toThrow(
      /Nonexistent flag: --days/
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
    mockFeedbackReportByIdAsync.mockRejectedValueOnce(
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
    await expect(createCommand([REPORT_ID]).runAsync()).rejects.toThrow(
      /Subscription to EAS is required/
    );
  });
});
