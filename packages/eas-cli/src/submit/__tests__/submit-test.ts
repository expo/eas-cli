import { ExpoGraphqlClient } from '../../commandUtils/context/contextUtils/createGraphqlClient';
import { AppPlatform, SubmissionFragment, SubmissionStatus } from '../../graphql/generated';
import { waitToCompleteAsync } from '../submit';
import { displayLogsAsync } from '../utils/logs';
import { waitForSubmissionsEndAsync } from '../utils/wait';

jest.mock('../../log');
jest.mock('../utils/logs');
jest.mock('../utils/wait');

async function getExitCodesDuringLogsAsync(
  finalStatuses: SubmissionStatus[]
): Promise<(typeof process.exitCode)[]> {
  const completedSubmissions = finalStatuses.map(
    status => ({ status, platform: AppPlatform.Ios }) as SubmissionFragment
  );
  jest.mocked(waitForSubmissionsEndAsync).mockResolvedValue(completedSubmissions);
  const exitCodes: (typeof process.exitCode)[] = [];
  jest.mocked(displayLogsAsync).mockImplementation(async () => {
    exitCodes.push(process.exitCode);
  });

  await waitToCompleteAsync({} as ExpoGraphqlClient, []);

  return exitCodes;
}

describe(waitToCompleteAsync, () => {
  const initialExitCode = process.exitCode;

  afterEach(() => {
    process.exitCode = initialExitCode;
  });

  it('sets a non-zero exit code before it loads the logs when a submission fails', async () => {
    expect(
      await getExitCodesDuringLogsAsync([SubmissionStatus.Finished, SubmissionStatus.Errored])
    ).toEqual([1, 1]);
  });

  it('sets a non-zero exit code before it loads the logs of a canceled submission', async () => {
    expect(await getExitCodesDuringLogsAsync([SubmissionStatus.Canceled])).toEqual([1]);
  });

  it('leaves the exit code unset when the submission finishes', async () => {
    expect(await getExitCodesDuringLogsAsync([SubmissionStatus.Finished])).toEqual([
      initialExitCode,
    ]);
  });
});
