import { type bunyan } from '@expo/logger';
import spawn from '@expo/turtle-spawn';
import fs from 'node:fs';
import path from 'node:path';

import { Sentry } from '../../../sentry';
import { killProcessGroup } from '../../../utils/processes';
import { spawnDetached } from '../../utils/remoteDeviceRunSession';
import {
  startAgentDeviceDaemonAsync,
  stopAgentDeviceEventCollectionSafelyAsync,
} from '../startAgentDeviceRemoteSession';

jest.mock('../../utils/endDeviceApps');
jest.mock('../../../sentry');
jest.mock('../../../utils/processes');
jest.mock('@expo/turtle-spawn', () => ({ __esModule: true, default: jest.fn() }));
jest.mock('../../utils/remoteDeviceRunSession', () => ({
  ...jest.requireActual('../../utils/remoteDeviceRunSession'),
  spawnDetached: jest.fn(),
}));

const logger = { info: jest.fn(), warn: jest.fn() } as unknown as bunyan;

function mockInstall(version: string): void {
  jest
    .mocked(spawn)
    .mockImplementationOnce(
      (_command, _args, options) => writeDaemonEntry(options!.cwd as string, version) as never
    );
}

async function writeDaemonEntry(cwd: string, version = '1.2.3'): Promise<void> {
  const daemonPath = path.join(
    cwd,
    'node_modules',
    'agent-device',
    'dist',
    'src',
    'internal',
    'daemon.js'
  );
  await fs.promises.mkdir(path.dirname(daemonPath), { recursive: true });
  await fs.promises.writeFile(
    path.join(cwd, 'node_modules/agent-device/package.json'),
    JSON.stringify({ version })
  );
  await fs.promises.writeFile(daemonPath, '');
}

describe(stopAgentDeviceEventCollectionSafelyAsync, () => {
  beforeEach(() => {
    jest.clearAllMocks();
  });

  it('reports an unexpected stop failure without rejecting', async () => {
    const error = new Error('stop failed');

    await expect(
      stopAgentDeviceEventCollectionSafelyAsync({
        eventCollection: { stopAsync: jest.fn().mockRejectedValue(error) },
        deviceRunSessionId: 'session-id',
        logger,
      })
    ).resolves.toBeUndefined();

    expect(Sentry.capture).toHaveBeenCalledWith(
      'Could not finish agent-device session event collection',
      error,
      {
        level: 'warning',
        tags: { phase: 'agent-device-event-collection', operation: 'stop' },
        extras: { deviceRunSessionId: 'session-id' },
      }
    );
    expect(logger.warn).toHaveBeenCalledWith(
      { err: error },
      'Could not finish agent-device session event collection.'
    );
  });
});

describe(startAgentDeviceDaemonAsync, () => {
  const stopAsync = jest.fn().mockResolvedValue(undefined);

  beforeEach(() => {
    jest.clearAllMocks();
    stopAsync.mockResolvedValue(undefined);
    jest.mocked(spawnDetached).mockReturnValue({
      pid: 1234,
      getOutput: () => '',
      getExitError: () => undefined,
      stopAsync,
    });
    jest.mocked(spawn).mockImplementation((async (
      command: string,
      args: string[],
      options?: { cwd?: string }
    ) => {
      if (command === 'bun' && args[0] === '--version') {
        return { stdout: '1.3.11\n' };
      }
      if (typeof options?.cwd === 'string' && command !== 'git' && command !== 'node') {
        await writeDaemonEntry(options.cwd);
      }
      return { stdout: '' };
    }) as never);
  });

  it.each([false, true])(
    'shares the daemon secret list through git fallback=%s',
    async fallback => {
      if (fallback) {
        jest.mocked(spawn).mockResolvedValue({ stdout: '' } as never);
      }
      const secrets: string[] = [];
      const handle = await startAgentDeviceDaemonAsync({
        packageVersion: '1.2.3',
        env: {},
        logger,
        secrets,
      });
      const options = jest.mocked(spawnDetached).mock.calls[0][0];
      expect(options.command).toBe(fallback ? 'bun' : 'node');
      expect(options.secrets).toBe(secrets);
      secrets.push('learned-daemon-token');
      expect(options.secrets).toContain('learned-daemon-token');
      await handle.stopAsync();
    }
  );

  it('installs with bun add by default and launches the published daemon', async () => {
    const handle = await startAgentDeviceDaemonAsync({
      packageVersion: '1.2.3',
      env: {},
      logger,
    });

    expect(spawn).toHaveBeenCalledWith(
      'bun',
      ['add', 'agent-device@1.2.3'],
      expect.objectContaining({ cwd: expect.stringContaining('eas-agent-device-') })
    );
    const addCwd = jest.mocked(spawn).mock.calls[0][2]?.cwd as string;
    expect(spawnDetached).toHaveBeenCalledWith({
      command: 'node',
      logger,
      secrets: undefined,
      args: [path.join(addCwd, 'node_modules/agent-device/dist/src/internal/daemon.js')],
      env: expect.objectContaining({
        AGENT_DEVICE_DAEMON_SERVER_MODE: 'http',
        AGENT_DEVICE_DAEMON_IDLE_TIMEOUT_MS: '0',
        AGENT_DEVICE_IOS_RUNNER_IDLE_STOP_MS: '0',
        AGENT_DEVICE_SESSION_IDLE_TIMEOUT_MS: '0',
      }),
    });

    await handle.stopAsync();
    await expect(fs.promises.access(addCwd)).rejects.toThrow();
  });

  it('removes the install directory when the daemon cannot be stopped', async () => {
    const stopError = new Error('drain timed out');
    stopAsync.mockRejectedValueOnce(stopError);
    const handle = await startAgentDeviceDaemonAsync({
      packageVersion: '1.2.3',
      env: {},
      logger,
    });
    const addCwd = jest.mocked(spawn).mock.calls[0][2]?.cwd as string;

    await expect(handle.stopAsync()).rejects.toBe(stopError);
    await expect(fs.promises.access(addCwd)).rejects.toThrow();
  });

  it.each<[string | undefined, string]>([
    [undefined, '0.22.5'],
    ['latest', '0.22.4'],
    ['^0.22.0', '0.22.3'],
    ['v0.22.0', '0.22.0'],
    ['nightly', '0.22.5-nightly.20261216.478'],
  ])(
    'installs both plugins for the resolved release of %s before starting the daemon',
    async (packageVersion, version) => {
      const env = { AGENT_DEVICE_HOME: '/unrelated', AGENT_DEVICE_STATE_DIR: '/state' };
      mockInstall(version);
      const handle = await startAgentDeviceDaemonAsync({ packageVersion, env, logger });
      const installDir = jest.mocked(spawn).mock.calls[0][2]!.cwd as string;
      const cli = path.join(installDir, 'node_modules/agent-device/bin/agent-device.mjs');
      const home = path.join(installDir, 'home');
      const pluginEnv = expect.objectContaining({ ...env, AGENT_DEVICE_HOME: home });
      expect(jest.mocked(spawn).mock.calls.slice(1)).toEqual(
        ['replay', 'maestro'].map(name => [
          'node',
          [cli, 'plugins', 'add', `@agent-device/${name}@${version}`, '--json'],
          expect.objectContaining({ cwd: installDir, env: pluginEnv, detached: true }),
        ])
      );
      expect(jest.mocked(spawn).mock.invocationCallOrder.at(-1)).toBeLessThan(
        jest.mocked(spawnDetached).mock.invocationCallOrder[0]
      );
      expect(spawnDetached).toHaveBeenCalledWith(expect.objectContaining({ env: pluginEnv }));
      expect(env.AGENT_DEVICE_HOME).toBe('/unrelated');
      await handle.stopAsync();
      await expect(fs.promises.access(installDir)).rejects.toThrow();
    }
  );

  it('leaves built-in replay and the existing home alone on 0.21', async () => {
    mockInstall('0.21.48');
    const handle = await startAgentDeviceDaemonAsync({ packageVersion: '0.21.x', env: {}, logger });
    expect(spawn).toHaveBeenCalledTimes(1);
    expect(jest.mocked(spawnDetached).mock.calls[0][0].env.AGENT_DEVICE_HOME).toBeUndefined();
    await handle.stopAsync();
  });

  it('keeps the published daemon and tries Maestro when native replay installation fails', async () => {
    mockInstall('0.22.5');
    jest.mocked(spawn).mockRejectedValueOnce(new Error('private registry output'));
    const handle = await startAgentDeviceDaemonAsync({
      packageVersion: undefined,
      env: {},
      logger,
    });
    expect(logger.warn).toHaveBeenCalledWith(
      expect.stringContaining('@agent-device/replay@0.22.5')
    );
    expect(JSON.stringify(jest.mocked(logger.warn).mock.calls)).not.toContain(
      'private registry output'
    );
    expect(spawn).toHaveBeenLastCalledWith(
      'node',
      expect.arrayContaining(['@agent-device/maestro@0.22.5']),
      expect.anything()
    );
    expect(spawnDetached).toHaveBeenCalledWith(expect.objectContaining({ command: 'node' }));
    expect(Sentry.capture).not.toHaveBeenCalled();
    await handle.stopAsync();
  });

  it('stops the plugin installer and npm on cancellation without launching or falling back', async () => {
    const controller = new AbortController();
    const child = { pid: 42 };
    const stopped = new Error('session stopped');
    mockInstall('0.22.5');
    jest.mocked(spawn).mockImplementationOnce(() => {
      const task = new Promise((_, reject) => {
        jest.mocked(killProcessGroup).mockImplementationOnce(() => reject(new Error('killed')));
        queueMicrotask(() => controller.abort(stopped));
      });
      return Object.assign(task, { child }) as never;
    });
    await expect(
      startAgentDeviceDaemonAsync({
        packageVersion: undefined,
        env: {},
        logger,
        signal: controller.signal,
      })
    ).rejects.toBe(stopped);
    expect(killProcessGroup).toHaveBeenCalledWith(child, 'SIGKILL');
    expect(spawn).toHaveBeenCalledTimes(2);
    expect(spawnDetached).not.toHaveBeenCalled();
    const installDir = jest.mocked(spawn).mock.calls[0][2]!.cwd as string;
    await expect(fs.promises.access(installDir)).rejects.toThrow();
  });

  it('installs with npm when EAS_OVERRIDE_PACKAGE_MANAGER is npm', async () => {
    await startAgentDeviceDaemonAsync({
      packageVersion: undefined,
      env: { EAS_OVERRIDE_PACKAGE_MANAGER: 'npm' },
      logger,
    });

    expect(spawn).toHaveBeenCalledWith(
      'npm',
      ['install', '--no-audit', 'agent-device@latest'],
      expect.objectContaining({ cwd: expect.stringContaining('eas-agent-device-') })
    );
  });

  it('kills the install and does not fall back to git when aborted', async () => {
    let installStarted!: () => void;
    const started = new Promise<void>(resolve => {
      installStarted = resolve;
    });
    jest.mocked(spawn).mockImplementation(
      ((_command: string, _args: string[], options?: { signal?: AbortSignal }) =>
        new Promise((_resolve, reject) => {
          options!.signal!.addEventListener('abort', () => reject(options!.signal!.reason));
          installStarted();
        })) as never
    );
    const controller = new AbortController();
    const failure = new Error('app install failed');

    const daemon = startAgentDeviceDaemonAsync({
      packageVersion: '1.2.3',
      env: {},
      logger,
      signal: controller.signal,
    });
    await started;
    controller.abort(failure);

    await expect(daemon).rejects.toBe(failure);
    expect(spawn).toHaveBeenCalledTimes(1);
    expect(spawn).toHaveBeenCalledWith(
      'bun',
      ['add', 'agent-device@1.2.3'],
      expect.objectContaining({ signal: controller.signal })
    );
    expect(spawnDetached).not.toHaveBeenCalled();
    expect(Sentry.capture).not.toHaveBeenCalled();
  });

  it('falls back to git clone when the published daemon is missing', async () => {
    jest.mocked(spawn).mockImplementation((async (command: string, args: string[]) => {
      if (command === 'bun' && args[0] === '--version') {
        return { stdout: '1.3.11\n' };
      }
      return { stdout: '' };
    }) as never);

    await startAgentDeviceDaemonAsync({
      packageVersion: '1.2.3',
      env: {},
      logger,
    });

    expect(spawn).toHaveBeenCalledWith(
      'git',
      [
        'clone',
        '--depth',
        '1',
        '--branch',
        'v1.2.3',
        'https://github.com/callstack/agent-device.git',
        '/tmp/agent-device-src',
      ],
      expect.objectContaining({ env: {}, logger })
    );
    expect(spawn).toHaveBeenCalledWith(
      'bun',
      ['install', '--production'],
      expect.objectContaining({ cwd: '/tmp/agent-device-src' })
    );
    expect(spawnDetached).toHaveBeenCalledWith({
      command: 'bun',
      logger,
      secrets: undefined,
      args: ['run', 'src/daemon.ts'],
      cwd: '/tmp/agent-device-src',
      env: expect.objectContaining({
        AGENT_DEVICE_DAEMON_SERVER_MODE: 'http',
        AGENT_DEVICE_DAEMON_IDLE_TIMEOUT_MS: '0',
        AGENT_DEVICE_IOS_RUNNER_IDLE_STOP_MS: '0',
        AGENT_DEVICE_SESSION_IDLE_TIMEOUT_MS: '0',
      }),
    });
    expect(Sentry.capture).toHaveBeenCalledWith(
      'Failed to start agent-device daemon from the configured package manager; falling back to git clone',
      expect.any(Error),
      expect.objectContaining({
        extras: expect.objectContaining({
          packageSpec: 'agent-device@1.2.3',
          packageManager: 'bun',
          bunVersion: '1.3.11',
        }),
      })
    );
  });

  it('clones latest and reports unknown bun when diagnostics fail', async () => {
    jest.mocked(spawn).mockImplementation((async (command: string, args: string[]) => {
      if (command === 'bun' && args[0] === '--version') {
        throw new Error('bun missing');
      }
      return { stdout: '' };
    }) as never);

    await startAgentDeviceDaemonAsync({
      packageVersion: undefined,
      env: { EAS_OVERRIDE_PACKAGE_MANAGER: 'npm' },
      logger,
    });

    expect(spawn).toHaveBeenCalledWith(
      'git',
      [
        'clone',
        '--depth',
        '1',
        'https://github.com/callstack/agent-device.git',
        '/tmp/agent-device-src',
      ],
      expect.objectContaining({ logger })
    );
    expect(spawn).toHaveBeenCalledWith(
      'npm',
      ['install', '--no-audit', '--omit=dev'],
      expect.objectContaining({ cwd: '/tmp/agent-device-src' })
    );
    expect(Sentry.capture).toHaveBeenCalledWith(
      'Failed to start agent-device daemon from the configured package manager; falling back to git clone',
      expect.any(Error),
      expect.objectContaining({
        extras: expect.objectContaining({
          packageVersion: 'latest',
          packageManager: 'npm',
          bunVersion: 'unknown',
        }),
      })
    );
  });
});
