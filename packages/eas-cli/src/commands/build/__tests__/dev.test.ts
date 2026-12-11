import { getMockOclifConfig } from '../../../__tests__/commands/utils';
import { waitForBuildEndAsync } from '../../../build/build';
import { evaluateConfigWithEnvVarsAsync } from '../../../build/evaluateConfigWithEnvVarsAsync';
import { downloadAndRunAsync, runBuildAndSubmitAsync } from '../../../build/runBuildAndSubmit';
import { createFingerprintAsync } from '../../../fingerprint/cli';
import { BuildFragment, BuildStatus } from '../../../graphql/generated';
import BuildDev from '../dev';

jest.mock('../../../build/build');
jest.mock('../../../build/configure');
jest.mock('../../../build/evaluateConfigWithEnvVarsAsync');
jest.mock('../../../build/runBuildAndSubmit');
jest.mock('../../../build/utils/repository');
jest.mock('../../../fingerprint/cli');
jest.mock('../../../project/workflow');
jest.mock('../../../log');

class TestBuildDev extends BuildDev {
  runCommandAsync(): Promise<void> {
    return this.runAsync();
  }
}

beforeEach(() => jest.clearAllMocks());

function setup(status: BuildStatus, ...flags: string[]) {
  const queued = {
    id: 'queued-build',
    status,
    app: { ownerAccount: { name: 'example' } },
  } as BuildFragment;
  const finished = {
    ...queued,
    status: BuildStatus.Finished,
    artifacts: { applicationArchiveUrl: 'https://example.com/build.apk' },
  };
  const graphqlClient = {
    query: jest.fn((_query, { filter }) => {
      const matches =
        filter.fingerprintHash === 'test-fingerprint' &&
        filter.buildProfile === 'development-simulator' &&
        filter.developmentClient &&
        (filter.status === queued.status || filter.statuses?.includes(queued.status));
      const builds = matches ? [status === BuildStatus.Finished ? finished : queued] : [];
      return {
        toPromise: async () => ({
          data: {
            app: { byId: { builds, buildsPaginated: { edges: builds.map(node => ({ node })) } } },
          },
        }),
      };
    }),
  };
  const command = new TestBuildDev(
    ['--platform', 'android', '--skip-bundler', ...flags],
    getMockOclifConfig()
  );
  jest.spyOn(command as any, 'getContextAsync').mockResolvedValue({
    loggedIn: { graphqlClient },
    projectId: 'test-project',
    projectDir: '/app',
    vcsClient: { ensureRepoExistsAsync: jest.fn() },
  });
  jest.spyOn(command as any, 'ensureValidBuildRunProfileExistsAsync').mockResolvedValue({
    profileName: 'development-simulator',
    profile: { developmentClient: true, distribution: 'internal' },
  });
  jest
    .mocked(evaluateConfigWithEnvVarsAsync)
    .mockResolvedValue({ projectId: 'test-project', env: {} });
  jest
    .mocked(createFingerprintAsync)
    .mockResolvedValue({ hash: 'test-fingerprint', sources: [], isDebugSource: false });
  jest.mocked(waitForBuildEndAsync).mockResolvedValue([finished]);

  return { command, queued, finished, graphqlClient };
}

it.each([BuildStatus.New, BuildStatus.InQueue, BuildStatus.InProgress])(
  'waits for a matching %s development build and installs it without requesting another',
  async status => {
    const { command, queued, finished, graphqlClient } = setup(status);
    await command.runCommandAsync();

    expect(runBuildAndSubmitAsync).not.toHaveBeenCalled();
    expect(waitForBuildEndAsync).toHaveBeenCalledWith(graphqlClient, {
      buildIds: [queued.id],
      accountName: 'example',
    });
    expect(downloadAndRunAsync).toHaveBeenCalledWith(finished, undefined);
  }
);

it('downloads a finished build immediately', async () => {
  const { command, finished } = setup(BuildStatus.Finished);
  await command.runCommandAsync();
  expect(downloadAndRunAsync).toHaveBeenCalledWith(finished, undefined);
  expect(waitForBuildEndAsync).not.toHaveBeenCalled();
  expect(runBuildAndSubmitAsync).not.toHaveBeenCalled();
});

it('skips an unfinished build when only a successful match was requested', async () => {
  const { command } = setup(BuildStatus.InQueue, '--skip-build-if-not-found');
  await command.runCommandAsync();
  expect(waitForBuildEndAsync).not.toHaveBeenCalled();
  expect(runBuildAndSubmitAsync).not.toHaveBeenCalled();
  expect(downloadAndRunAsync).not.toHaveBeenCalled();
});

it('creates a replacement when the previous match was canceled', async () => {
  const { command } = setup(BuildStatus.Canceled);
  await command.runCommandAsync();
  expect(runBuildAndSubmitAsync).toHaveBeenCalledTimes(1);
  expect(waitForBuildEndAsync).not.toHaveBeenCalled();
});

it('reports an unsuccessful build after waiting without submitting a replacement', async () => {
  const { command, queued } = setup(BuildStatus.InProgress);
  jest.mocked(waitForBuildEndAsync).mockResolvedValue([{ ...queued, status: BuildStatus.Errored }]);
  await expect(command.runCommandAsync()).rejects.toThrow(queued.id);
  expect(runBuildAndSubmitAsync).not.toHaveBeenCalled();
  expect(downloadAndRunAsync).not.toHaveBeenCalled();
});
