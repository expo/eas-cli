import { Config } from '@oclif/core';

import EasCommand from '../../../commandUtils/EasCommand';
import { AppQuery } from '../../../graphql/queries/AppQuery';
import WorkflowLogs from '../logs';
import WorkflowView from '../view';

jest.mock('../../../utils/json');
jest.mock('../../../graphql/queries/AppQuery');

describe('workflow selection errors with --json', () => {
  afterEach(() => {
    jest.restoreAllMocks();
  });

  it.each([
    [WorkflowLogs, ['--json', '--non-interactive'], 'No workflow job ID provided'],
    [WorkflowView, ['--json'], 'No workflow runs found'],
  ] as const)('rejects a failed selection for %p', async (Command, argv, diagnostic) => {
    // @ts-expect-error getContextAsync is protected
    jest.spyOn(EasCommand.prototype, 'getContextAsync').mockResolvedValue({
      projectId: 'project-id',
      loggedIn: { graphqlClient: {} },
    });
    jest.mocked(AppQuery.byIdWorkflowRunsFilteredByStatusAsync).mockResolvedValue([]);
    const config = new Config({ root: __dirname });
    config.runHook = async () => ({ failures: [], successes: [] });
    const command = new Command([...argv], config);
    await expect(command.runAsync()).rejects.toThrow(diagnostic);
  });
});
