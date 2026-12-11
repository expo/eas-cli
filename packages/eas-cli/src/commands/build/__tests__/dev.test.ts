import { getMockOclifConfig } from '../../../__tests__/commands/utils';
import { evaluateConfigWithEnvVarsAsync } from '../../../build/evaluateConfigWithEnvVarsAsync';
import { runBuildAndSubmitAsync } from '../../../build/runBuildAndSubmit';
import { createFingerprintAsync } from '../../../fingerprint/cli';
import { BuildFragment, BuildStatus } from '../../../graphql/generated';
import { BuildQuery } from '../../../graphql/queries/BuildQuery';
import { expoCommandAsync } from '../../../utils/expoCli';
import BuildDev from '../dev';

jest.mock('../../../build/configure');
jest.mock('../../../build/evaluateConfigWithEnvVarsAsync');
jest.mock('../../../build/runBuildAndSubmit');
jest.mock('../../../build/utils/repository');
jest.mock('../../../fingerprint/cli');
jest.mock('../../../project/workflow');
jest.mock('../../../utils/expoCli');
jest.mock('../../../log');

it.each([
  [BuildStatus.Errored, 0],
  [BuildStatus.Finished, 1],
] as const)('starts Metro only for a finished development build (%s)', async (status, calls) => {
  jest.clearAllMocks();
  const command = new BuildDev(['--platform', 'android'], getMockOclifConfig());
  jest.spyOn(command as any, 'getContextAsync').mockResolvedValue({
    loggedIn: {},
    projectDir: '/project',
    vcsClient: { ensureRepoExistsAsync: jest.fn() },
  });
  jest.spyOn(command as any, 'ensureValidBuildRunProfileExistsAsync').mockResolvedValue({
    profile: {},
    profileName: 'development',
  });
  jest.mocked(evaluateConfigWithEnvVarsAsync).mockResolvedValue({ projectId: 'example', env: {} });
  jest
    .mocked(createFingerprintAsync)
    .mockResolvedValue({ hash: 'fixture', sources: [], isDebugSource: false });
  jest.spyOn(BuildQuery, 'viewBuildsOnAppAsync').mockResolvedValue([]);
  jest.mocked(runBuildAndSubmitAsync).mockResolvedValue({
    buildIds: ['example'],
    builds: [{ status } as BuildFragment],
  });
  await command['runAsync']();
  expect(runBuildAndSubmitAsync).toHaveBeenCalledTimes(1);
  expect(expoCommandAsync).toHaveBeenCalledTimes(calls);
});
