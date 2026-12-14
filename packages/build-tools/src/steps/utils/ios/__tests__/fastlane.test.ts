import spawn from '@expo/turtle-spawn';

import { createMockLogger } from '../../../../__tests__/utils/logger';
import { runFastlaneGym } from '../fastlane';

jest.mock('@expo/turtle-spawn', () => ({ __esModule: true, default: jest.fn() }));
jest.mock('../../../../common/xcpretty');

describe(runFastlaneGym, () => {
  const options = {
    workingDir: '/project',
    gymfileDirectory: '/build',
    logger: createMockLogger(),
    buildLogsDirectory: '/logs',
    env: {},
  };

  afterEach(() => {
    jest.mocked(spawn).mockReset();
  });

  it('runs gym in the directory of the Gymfile', async () => {
    await runFastlaneGym(options);

    expect(spawn).toHaveBeenCalledWith(
      'fastlane',
      ['gym'],
      expect.objectContaining({ cwd: '/build' })
    );
  });

  it('passes the gym arguments it is given', async () => {
    await runFastlaneGym({ ...options, gymArgs: ['--configuration', 'QA & Staging'] });

    expect(spawn).toHaveBeenCalledWith(
      'fastlane',
      ['gym', '--configuration', 'QA & Staging'],
      expect.anything()
    );
  });
});
