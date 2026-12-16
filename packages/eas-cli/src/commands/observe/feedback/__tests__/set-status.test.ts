import { CombinedError } from '@urql/core';
import { GraphQLError } from 'graphql';

import { ExpoGraphqlClient } from '../../../../commandUtils/context/contextUtils/createGraphqlClient';
import { getMockOclifConfig } from '../../../../__tests__/commands/utils';
import {
  AppObserveFeedbackReportFragment,
  AppObserveFeedbackReportStatus,
} from '../../../../graphql/generated';
import { ObserveFeedbackMutation } from '../../../../graphql/mutations/ObserveFeedbackMutation';
import {
  buildObserveFeedbackReportDetail,
  buildObserveFeedbackReportJson,
} from '../../../../observe/formatFeedback';
import { EAS_OBSERVE_FEATURE_NOT_AVAILABLE_IN_FREE_TIER_ERROR_CODE } from '../../../../observe/planGating';
import { enableJsonOutput, printJsonOnlyOutput } from '../../../../utils/json';
import ObserveFeedbackSetStatus from '../set-status';

jest.mock('../../../../graphql/mutations/ObserveFeedbackMutation');
jest.mock('../../../../observe/formatFeedback', () => ({
  buildObserveFeedbackReportDetail: jest.fn().mockReturnValue('report-detail'),
  buildObserveFeedbackReportJson: jest.fn().mockReturnValue({ id: 'report-json' }),
}));
jest.mock('../../../../log');
jest.mock('../../../../utils/json');

const mockSetReportStatusAsync = jest.mocked(ObserveFeedbackMutation.setReportStatusAsync);
const mockBuildReportDetail = jest.mocked(buildObserveFeedbackReportDetail);
const mockBuildReportJson = jest.mocked(buildObserveFeedbackReportJson);
const mockEnableJsonOutput = jest.mocked(enableJsonOutput);
const mockPrintJsonOnlyOutput = jest.mocked(printJsonOnlyOutput);

const REPORT_ID = '123e4567-e89b-42d3-a456-426614174000';

describe(ObserveFeedbackSetStatus, () => {
  const graphqlClient = {} as any as ExpoGraphqlClient;
  const mockConfig = getMockOclifConfig();
  const projectId = 'test-project-id';
  const report = { id: REPORT_ID } as AppObserveFeedbackReportFragment;

  beforeEach(() => {
    jest.clearAllMocks();
    mockSetReportStatusAsync.mockResolvedValue(report);
  });

  function createCommand(argv: string[]): ObserveFeedbackSetStatus {
    const command = new ObserveFeedbackSetStatus(argv, mockConfig);
    // @ts-expect-error
    jest.spyOn(command, 'getContextAsync').mockReturnValue({
      projectId,
      loggedIn: { graphqlClient },
    });
    return command;
  }

  it.each([
    ['new', AppObserveFeedbackReportStatus.New],
    ['reviewed', AppObserveFeedbackReportStatus.Reviewed],
    ['done', AppObserveFeedbackReportStatus.Done],
  ])('sets the %s status without notes', async (flagValue, status) => {
    await createCommand([REPORT_ID, flagValue]).runAsync();

    expect(mockSetReportStatusAsync).toHaveBeenCalledWith(graphqlClient, {
      appId: projectId,
      reportId: REPORT_ID,
      status,
    });
    expect(mockBuildReportDetail).toHaveBeenCalledWith(report);
  });

  it('passes notes, and an empty string to remove them', async () => {
    await createCommand([REPORT_ID, 'done', '--notes', 'Fixed in 1.2.1']).runAsync();
    expect(mockSetReportStatusAsync.mock.calls[0][1].notes).toBe('Fixed in 1.2.1');

    await createCommand([REPORT_ID, 'reviewed', '--notes', '']).runAsync();
    expect(mockSetReportStatusAsync.mock.calls[1][1]).toHaveProperty('notes', '');
  });

  it('prints the updated report as JSON with --json', async () => {
    await createCommand([REPORT_ID, 'done', '--json', '--non-interactive']).runAsync();

    expect(mockEnableJsonOutput).toHaveBeenCalled();
    expect(mockBuildReportJson).toHaveBeenCalledWith(report);
    expect(mockPrintJsonOnlyOutput).toHaveBeenCalledWith({ report: { id: 'report-json' } });
    expect(mockBuildReportDetail).not.toHaveBeenCalled();
  });

  it('rejects an ID that is not a UUID before any request', async () => {
    await expect(createCommand(['not-a-uuid', 'done']).runAsync()).rejects.toThrow(
      /"not-a-uuid" is not a valid feedback report ID/
    );
    expect(mockSetReportStatusAsync).not.toHaveBeenCalled();
  });

  it('rejects an unknown status', async () => {
    await expect(createCommand([REPORT_ID, 'closed']).runAsync()).rejects.toThrow(
      /Expected closed to be one of: new, reviewed, done/
    );
    expect(mockSetReportStatusAsync).not.toHaveBeenCalled();
  });

  it.each(['x', ''])('rejects notes %p with the new status before any request', async notes => {
    await expect(createCommand([REPORT_ID, 'new', '--notes', notes]).runAsync()).rejects.toThrow(
      /--notes cannot be used with the new status/
    );
    expect(mockSetReportStatusAsync).not.toHaveBeenCalled();
  });

  it('rejects notes over 2048 characters before any request', async () => {
    await createCommand([REPORT_ID, 'done', '--notes', 'x'.repeat(2048)]).runAsync();
    expect(mockSetReportStatusAsync).toHaveBeenCalledTimes(1);

    await expect(
      createCommand([REPORT_ID, 'done', '--notes', 'x'.repeat(2049)]).runAsync()
    ).rejects.toThrow('--notes can be at most 2048 characters, but got 2049.');
    expect(mockSetReportStatusAsync).toHaveBeenCalledTimes(1);
  });

  it('surfaces the plan-gate message', async () => {
    mockSetReportStatusAsync.mockRejectedValueOnce(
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
    await expect(createCommand([REPORT_ID, 'done']).runAsync()).rejects.toThrow(
      /Subscription to EAS is required/
    );
  });
});
