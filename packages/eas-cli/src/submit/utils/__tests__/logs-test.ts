import { FetchError, Response } from 'node-fetch';

import { ExpoGraphqlClient } from '../../../commandUtils/context/contextUtils/createGraphqlClient';
import fetch from '../../../fetch';
import { AppPlatform, SubmissionFragment, SubmissionStatus } from '../../../graphql/generated';
import { SubmissionQuery } from '../../../graphql/queries/SubmissionQuery';
import Log, { link } from '../../../log';
import { displayLogsAsync } from '../logs';

jest.mock('../../../fetch');
jest.mock('../../../graphql/queries/SubmissionQuery');
jest.mock('../../../log');

const graphqlClient = {} as ExpoGraphqlClient;
const logFileUrl = 'https://storage.example.com/logs?signature=secret';

const finishedSubmission: SubmissionFragment = {
  id: 'submission-id',
  status: SubmissionStatus.Finished,
  platform: AppPlatform.Ios,
  app: {
    id: 'app-id',
    name: 'my-app',
    slug: 'my-app',
    ownerAccount: { id: 'account-id', name: 'example' },
  },
  logFiles: [],
};

function erroredSubmission(errorCode: string): SubmissionFragment {
  return {
    ...finishedSubmission,
    status: SubmissionStatus.Errored,
    error: { errorCode, message: 'Something failed' },
  };
}

describe(displayLogsAsync, () => {
  beforeEach(() => {
    jest.resetAllMocks();
    jest.mocked(SubmissionQuery.jobRunLogFileUrlsByIdAsync).mockResolvedValue([logFileUrl]);
    jest.mocked(fetch).mockImplementation(
      async () =>
        new Response(
          [
            { level: 30, msg: 'Uploading' },
            { level: 40, msg: 'Slow upload' },
            { level: 50, msg: 'Upload failed' },
          ]
            .map(line => JSON.stringify(line))
            .join('\n')
        )
    );
  });

  it('prints the job run logs with verbose', async () => {
    await displayLogsAsync(graphqlClient, finishedSubmission, { verbose: true });

    expect(SubmissionQuery.jobRunLogFileUrlsByIdAsync).toHaveBeenCalledWith(
      graphqlClient,
      'submission-id'
    );
    expect(fetch).toHaveBeenCalledWith(logFileUrl, { timeout: expect.any(Number) });
    expect(Log.log).toHaveBeenCalledWith(expect.stringContaining('Uploading'));
    expect(Log.warn).toHaveBeenCalledWith(expect.stringContaining('Slow upload'));
    expect(Log.error).toHaveBeenCalledWith(expect.stringContaining('Upload failed'));
  });

  it('prints the job run logs without verbose when the cause is unknown', async () => {
    await displayLogsAsync(graphqlClient, erroredSubmission('UNKNOWN_ERROR'));

    expect(Log.error).toHaveBeenCalledWith('Something failed');
    expect(Log.error).toHaveBeenCalledWith(expect.stringContaining('Upload failed'));
  });

  it.each([
    ['a finished submission', finishedSubmission],
    ['a known error', erroredSubmission('KNOWN_ERROR')],
  ])('does not load the logs without verbose for %s', async (_name, submission) => {
    await displayLogsAsync(graphqlClient, submission);

    expect(SubmissionQuery.jobRunLogFileUrlsByIdAsync).not.toHaveBeenCalled();
  });

  it('prints nothing when the submission has no logs', async () => {
    jest.mocked(SubmissionQuery.jobRunLogFileUrlsByIdAsync).mockResolvedValue([]);

    await displayLogsAsync(graphqlClient, finishedSubmission, { verbose: true });

    expect(Log.log).not.toHaveBeenCalled();
    expect(Log.warn).not.toHaveBeenCalled();
    expect(Log.error).not.toHaveBeenCalled();
  });

  it('links to the submission page and hides the signed URL when the download fails', async () => {
    jest.mocked(link).mockImplementation(url => url);
    jest.mocked(fetch).mockRejectedValue(
      new FetchError(`request to ${logFileUrl} failed`, 'system', {
        code: 'ECONNRESET',
      } as any)
    );

    await displayLogsAsync(graphqlClient, finishedSubmission, { verbose: true });

    expect(Log.warn).toHaveBeenCalledWith(
      expect.stringContaining('/accounts/example/projects/my-app/submissions/submission-id')
    );
    expect(jest.mocked(Log.debug).mock.calls).toEqual([
      ['Failed to load submission logs: ECONNRESET'],
    ]);
    for (const print of [Log.log, Log.warn, Log.error]) {
      expect(print).not.toHaveBeenCalledWith(expect.stringContaining(logFileUrl));
    }
  });
});
