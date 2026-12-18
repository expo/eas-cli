import { EAS_CLI_SCRIPT_PATH } from '@expo/steps';
import spawn from '@expo/turtle-spawn';

import { runEasCliCommand } from '../easCli';

jest.mock('@expo/turtle-spawn', () => ({
  __esModule: true,
  default: jest.fn(),
}));

describe(runEasCliCommand, () => {
  const originalEnvironment = process.env.ENVIRONMENT;
  const options = { cwd: '/tmp/project', env: { FOO: 'bar' } };

  beforeEach(() => {
    jest.mocked(spawn).mockReset();
  });

  afterEach(() => {
    process.env.ENVIRONMENT = originalEnvironment;
  });

  it('runs easd in development when easd --help succeeds', async () => {
    process.env.ENVIRONMENT = 'development';
    jest.mocked(spawn).mockResolvedValueOnce({ status: 0 } as any);

    await runEasCliCommand({ args: ['deploy', '--json'], options });

    expect(spawn).toHaveBeenNthCalledWith(
      1,
      'easd',
      ['--help'],
      expect.objectContaining({ stdio: ['ignore', 'pipe', 'pipe'] })
    );
    expect(spawn).toHaveBeenNthCalledWith(2, 'easd', ['deploy', '--json'], options);
  });

  it.each([
    ['easd --help fails', { status: 1 }],
    ['the easd probe throws', new Error('easd not installed')],
  ])('runs the eas-cli script in development when %s', async (_name, probeResult) => {
    process.env.ENVIRONMENT = 'development';
    if (probeResult instanceof Error) {
      jest.mocked(spawn).mockRejectedValueOnce(probeResult as any);
    } else {
      jest.mocked(spawn).mockResolvedValueOnce(probeResult as any);
    }

    await runEasCliCommand({ args: ['deploy', '--json'], options });

    expect(spawn).toHaveBeenLastCalledWith(EAS_CLI_SCRIPT_PATH, ['deploy', '--json'], options);
  });

  it.each(['staging', 'production'])(
    'runs the eas-cli script with the caller options in %s without probing easd',
    async environment => {
      process.env.ENVIRONMENT = environment;

      await runEasCliCommand({ args: ['deploy', '--json'], options });

      expect(spawn).toHaveBeenCalledTimes(1);
      expect(spawn).toHaveBeenCalledWith(EAS_CLI_SCRIPT_PATH, ['deploy', '--json'], options);
    }
  );
});
