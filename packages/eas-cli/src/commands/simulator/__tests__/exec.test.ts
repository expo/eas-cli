import spawnAsync from '@expo/spawn-async';
import { Config } from '@oclif/core';

import { loadSimulatorExecEnvAsync } from '../../../simulator/env';
import SimulatorExec from '../exec';

jest.mock('@expo/spawn-async');
jest.mock('../../../simulator/env', () => ({
  ...jest.requireActual('../../../simulator/env'),
  loadSimulatorExecEnvAsync: jest.fn(),
}));

function getMockOclifConfig(): Config {
  const config = new Config({ root: __dirname });
  config.runHook = async () => ({
    failures: [],
    successes: [],
  });
  return config;
}

describe(SimulatorExec, () => {
  const mockConfig = getMockOclifConfig();
  const projectDir = '/test/project';

  beforeEach(() => {
    jest.clearAllMocks();
    jest.mocked(loadSimulatorExecEnvAsync).mockResolvedValue();
    jest.mocked(spawnAsync).mockResolvedValue({} as never);
  });

  function createCommand(argv: string[]): {
    command: SimulatorExec;
    getContextAsync: jest.SpyInstance;
  } {
    const command = new SimulatorExec(argv, mockConfig);
    // @ts-expect-error getContextAsync is protected
    const getContextAsync = jest.spyOn(command, 'getContextAsync').mockResolvedValue({
      projectDir,
    });
    return { command, getContextAsync };
  }

  it('loads the session env and spawns the supplied command with inherited stdio', async () => {
    const { command, getContextAsync } = createCommand(['agent-device', 'touch', '@e2']);

    await command.runAsync();

    expect(getContextAsync).toHaveBeenCalledWith(SimulatorExec, {
      nonInteractive: true,
    });
    expect(loadSimulatorExecEnvAsync).toHaveBeenCalledWith(projectDir);
    expect(spawnAsync).toHaveBeenCalledWith(
      'agent-device',
      ['touch', '@e2'],
      expect.objectContaining({
        stdio: 'inherit',
        env: process.env,
      })
    );
  });

  it('passes through command flags as args', async () => {
    const { command } = createCommand([
      'agent-device',
      'screenshot',
      '/test/path.png',
      '--format',
      'png',
    ]);

    await command.runAsync();

    expect(spawnAsync).toHaveBeenCalledWith(
      'agent-device',
      ['screenshot', '/test/path.png', '--format', 'png'],
      expect.objectContaining({
        stdio: 'inherit',
        env: process.env,
      })
    );
  });

  it('does not emit an oclif unparsed arguments warning', async () => {
    const { command } = createCommand(['echo', '"test"']);
    const emitWarningSpy = jest.spyOn(process, 'emitWarning').mockImplementation();
    jest.spyOn(command, 'run').mockImplementation(async () => {
      await command.runAsync();
    });
    jest.spyOn(command, 'finally').mockResolvedValue(undefined);

    try {
      // @ts-expect-error _run is internal to oclif, but it is where the unparsed warning is emitted.
      await command._run();

      const emittedUnparsedCommandWarning = emitWarningSpy.mock.calls.some(([warning, options]) => {
        return (
          typeof warning === 'string' &&
          warning.includes('did not parse its arguments') &&
          typeof options === 'object' &&
          options !== null &&
          'code' in options &&
          options.code === 'UnparsedCommand'
        );
      });
      expect(emittedUnparsedCommandWarning).toBe(false);
    } finally {
      emitWarningSpy.mockRestore();
    }
  });

  it('throws a helpful error when no command is provided', async () => {
    const { command, getContextAsync } = createCommand([]);

    await expect(command.runAsync()).rejects.toThrow(
      'No command provided. Run `eas simulator:exec <command> [args...]`.'
    );
    expect(getContextAsync).not.toHaveBeenCalled();
    expect(loadSimulatorExecEnvAsync).not.toHaveBeenCalled();
    expect(spawnAsync).not.toHaveBeenCalled();
  });

  it('does not spawn the command when there is no ready session', async () => {
    jest
      .mocked(loadSimulatorExecEnvAsync)
      .mockRejectedValue(
        new Error('No simulator session found in /test/project/.env.eas-simulator.')
      );
    const { command } = createCommand(['npx', 'agent-device', 'apps']);

    await expect(command.runAsync()).rejects.toThrow(
      'No simulator session found in /test/project/.env.eas-simulator.'
    );
    expect(spawnAsync).not.toHaveBeenCalled();
  });

  it('disables telemetry on EasCommand', () => {
    expect(SimulatorExec.skipTelemetry).toBe(true);
  });

  it('strips a leading -- separator before spawning the command', async () => {
    const { command } = createCommand(['--', 'agent-device', '--help']);

    await command.runAsync();

    expect(spawnAsync).toHaveBeenCalledWith(
      'agent-device',
      ['--help'],
      expect.objectContaining({
        stdio: 'inherit',
        env: process.env,
      })
    );
  });
});
