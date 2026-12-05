import spawn from '@expo/turtle-spawn';

import { createMockLogger } from '../../../__tests__/utils/logger';
import { IosSimulatorUtils, type IosSimulatorUuid } from '../../../utils/IosSimulatorUtils';
import { waitForWarmSimulatorCleanupAsync } from '../../../utils/warmSimulatorCleanup';
import { findAvailablePortAsync, spawnDetached } from '../remoteDeviceRunSession';
import { bootIosSimulatorForJobAsync } from '../residentIosSimulator';
import { waitForServeSimControlAsync } from '../serveSimControl';
import {
  configureRequiredSimulatorProxyEnvironmentAsync,
  readLocalEgressHandoffAsync,
} from '../localEgress';
import { runServeSimActionWithResultAsync } from '../serveSimActions';

jest.mock('@expo/turtle-spawn');
jest.mock('../../../utils/IosSimulatorUtils');
jest.mock('../../../utils/warmSimulatorCleanup');
jest.mock('../serveSimControl');
jest.mock('../serveSimActions');
jest.mock('../localEgress', () => ({
  ...jest.requireActual('../localEgress'),
  readLocalEgressHandoffAsync: jest.fn(),
  configureRequiredSimulatorProxyEnvironmentAsync: jest.fn(),
}));
jest.mock('../remoteDeviceRunSession', () => ({
  findAvailablePortAsync: jest.fn(),
  spawnDetached: jest.fn(),
}));

const udid = '00000000-0000-4000-8000-0000000000AB' as IosSimulatorUuid;
const env = {
  SERVE_SIM_RESIDENT_EGRESS_VERSION: '0.20.0',
  SERVE_SIM_STATE_DIR: '/owned/state',
  TMPDIR: '/owned/tmp',
};
const handoff = { url: 'https://egress.example', token: 'secret', fingerprint: 'fp', port: 8090 };
const logger = createMockLogger();
const stopAsync = jest.fn();
const server = { pid: 10, getOutput: () => '', getExitError: () => undefined, stopAsync };

beforeEach(() => {
  jest.resetAllMocks();
  jest.mocked(waitForWarmSimulatorCleanupAsync).mockResolvedValue(undefined);
  jest.mocked(readLocalEgressHandoffAsync).mockResolvedValue(handoff);
  jest.mocked(spawn).mockResolvedValue({ stdout: 'resident-egress-v1\n' } as never);
  jest.mocked(findAvailablePortAsync).mockResolvedValue(4321);
  jest.mocked(spawnDetached).mockReturnValue(server);
  jest.mocked(waitForServeSimControlAsync).mockResolvedValue('private-token');
  jest
    .mocked(runServeSimActionWithResultAsync)
    .mockResolvedValue(JSON.stringify({ available: true, enabled: true }));
  stopAsync.mockResolvedValue(undefined);
});

it('admits one exact device through the pinned serve-sim and then releases only its server', async () => {
  await bootIosSimulatorForJobAsync({ udid, env, logger });
  expect(spawnDetached).toHaveBeenCalledWith(
    expect.objectContaining({
      args: expect.arrayContaining([
        '@expo/serve-sim@0.20.0',
        '--single-device',
        udid,
        '--enable',
        'egressGuard',
      ]),
      env: expect.objectContaining({ ...env, SIMCTL_CHILD_HTTP_PROXY: 'http://127.0.0.1:8090' }),
    })
  );
  expect(waitForServeSimControlAsync).toHaveBeenCalledWith(
    expect.objectContaining({
      device: udid,
      port: 4321,
      stateDir: '/owned/state',
      previewServer: server,
    })
  );
  expect(stopAsync).toHaveBeenCalledTimes(1);
  expect(runServeSimActionWithResultAsync).toHaveBeenCalledWith(
    expect.objectContaining({
      port: 4321,
      token: 'private-token',
      action: 'egress.status',
      params: { udid },
    })
  );
  expect(jest.mocked(waitForServeSimControlAsync).mock.invocationCallOrder[0]).toBeLessThan(
    stopAsync.mock.invocationCallOrder[0]!
  );
  expect(spawn).toHaveBeenCalledTimes(1);
  expect(spawn).toHaveBeenCalledWith(
    'npx',
    ['--yes', '@expo/serve-sim@0.20.0', '--egress-guard-support'],
    expect.objectContaining({ env: expect.objectContaining(env) })
  );
  expect(jest.mocked(spawn).mock.invocationCallOrder[0]).toBeLessThan(
    jest.mocked(spawnDetached).mock.invocationCallOrder[0]!
  );
  expect(IosSimulatorUtils.bootAsync).not.toHaveBeenCalled();
  expect(IosSimulatorUtils.startAsync).not.toHaveBeenCalled();
  const setupSignal = jest.mocked(IosSimulatorUtils.disableApsdAsync).mock.calls[0]![0].signal;
  expect(setupSignal).toBeInstanceOf(AbortSignal);
  expect(configureRequiredSimulatorProxyEnvironmentAsync).toHaveBeenCalledWith({
    udid,
    env,
    handoff,
    signal: setupSignal,
  });
  expect(IosSimulatorUtils.waitForReadyAsync).toHaveBeenCalledWith({
    udid,
    env,
    signal: setupSignal,
  });
  expect(
    jest.mocked(configureRequiredSimulatorProxyEnvironmentAsync).mock.invocationCallOrder[0]
  ).toBeLessThan(jest.mocked(IosSimulatorUtils.waitForReadyAsync).mock.invocationCallOrder[0]!);
  expect(jest.mocked(IosSimulatorUtils.waitForReadyAsync).mock.invocationCallOrder[0]).toBeLessThan(
    jest.mocked(runServeSimActionWithResultAsync).mock.invocationCallOrder[0]!
  );
});

it.each([null, { ...handoff, platform: 'android' as const }])(
  'keeps the direct Simulator startup path without an iOS handoff (%j)',
  async localHandoff => {
    const ordinaryEnv = { TMPDIR: '/owned/tmp' };
    jest.mocked(readLocalEgressHandoffAsync).mockResolvedValue(localHandoff);
    await bootIosSimulatorForJobAsync({ udid, env: ordinaryEnv, logger });
    expect(IosSimulatorUtils.bootAsync).toHaveBeenCalledWith({
      deviceIdentifier: udid,
      env: ordinaryEnv,
    });
    expect(IosSimulatorUtils.startAsync).toHaveBeenCalledWith({
      deviceIdentifier: udid,
      env: ordinaryEnv,
    });
    expect(IosSimulatorUtils.waitForReadyAsync).toHaveBeenCalledWith({ udid, env: ordinaryEnv });
    expect(spawn).not.toHaveBeenCalled();
    expect(spawnDetached).not.toHaveBeenCalled();
  }
);

it('requires an explicit serve-sim version before active resident startup', async () => {
  await expect(bootIosSimulatorForJobAsync({ udid, env: {}, logger })).rejects.toThrow(
    'Set SERVE_SIM_RESIDENT_EGRESS_VERSION'
  );
  expect(spawn).not.toHaveBeenCalled();
  expect(spawnDetached).not.toHaveBeenCalled();
  expect(IosSimulatorUtils.bootAsync).not.toHaveBeenCalled();
});

it('rejects an unsupported package before starting a device', async () => {
  jest.mocked(spawn).mockResolvedValue({ stdout: 'older-serve-sim' } as never);
  await expect(bootIosSimulatorForJobAsync({ udid, env, logger })).rejects.toThrow(
    'does not support resident egress'
  );
  expect(spawnDetached).not.toHaveBeenCalled();
  expect(IosSimulatorUtils.bootAsync).not.toHaveBeenCalled();
});

it('starts the exact retired resident device in pass-through without an iOS handoff', async () => {
  jest.mocked(readLocalEgressHandoffAsync).mockResolvedValue(null);
  jest.mocked(waitForWarmSimulatorCleanupAsync).mockResolvedValue({
    udid: udid.toLowerCase(),
    serveSimVersion: '0.20.0',
  });
  jest
    .mocked(runServeSimActionWithResultAsync)
    .mockResolvedValue(JSON.stringify({ available: true, enabled: false }));
  await bootIosSimulatorForJobAsync({ udid, env, logger });
  expect(spawnDetached).toHaveBeenCalledWith(
    expect.objectContaining({
      args: expect.arrayContaining([
        '@expo/serve-sim@0.20.0',
        '--single-device',
        udid,
        '--disable',
        'egressGuard',
      ]),
      env,
    })
  );
  expect(IosSimulatorUtils.bootAsync).not.toHaveBeenCalled();
  expect(IosSimulatorUtils.startAsync).not.toHaveBeenCalled();
  expect(configureRequiredSimulatorProxyEnvironmentAsync).not.toHaveBeenCalled();
  expect(runServeSimActionWithResultAsync).toHaveBeenCalledWith(
    expect.objectContaining({ action: 'egress.status', params: { udid } })
  );
  expect(stopAsync).toHaveBeenCalledTimes(1);
});

it('keeps the direct startup path for a device other than the retired resident', async () => {
  jest.mocked(readLocalEgressHandoffAsync).mockResolvedValue(null);
  jest.mocked(waitForWarmSimulatorCleanupAsync).mockResolvedValue({
    udid: '00000000-0000-4000-8000-000000000002',
    serveSimVersion: '0.20.0',
  });
  await bootIosSimulatorForJobAsync({ udid, env, logger });
  expect(IosSimulatorUtils.bootAsync).toHaveBeenCalledWith({ deviceIdentifier: udid, env });
  expect(spawn).not.toHaveBeenCalled();
  expect(spawnDetached).not.toHaveBeenCalled();
});

it.each([undefined, '0.19.0'])(
  'rejects retired resident startup before boot when the worker version is %s',
  async version => {
    jest.mocked(readLocalEgressHandoffAsync).mockResolvedValue(null);
    jest.mocked(waitForWarmSimulatorCleanupAsync).mockResolvedValue({
      udid,
      serveSimVersion: '0.20.0',
    });
    await expect(
      bootIosSimulatorForJobAsync({
        udid,
        env: { SERVE_SIM_RESIDENT_EGRESS_VERSION: version },
        logger,
      })
    ).rejects.toThrow('The launcher and worker do not share a resident serve-sim version.');
    expect(spawn).not.toHaveBeenCalled();
    expect(spawnDetached).not.toHaveBeenCalled();
    expect(IosSimulatorUtils.bootAsync).not.toHaveBeenCalled();
  }
);

it.each([{ available: false }, { available: true, enabled: false }])(
  'rejects a missing or mismatched policy acknowledgement: %j',
  async status => {
    jest.mocked(runServeSimActionWithResultAsync).mockResolvedValue(JSON.stringify(status));
    await expect(bootIosSimulatorForJobAsync({ udid, env, logger })).rejects.toThrow(
      'did not confirm'
    );
    expect(stopAsync).toHaveBeenCalledTimes(1);
  }
);

it('confirms warm cleanup before asking serve-sim to start the device', async () => {
  await bootIosSimulatorForJobAsync({ udid, env, logger });
  expect(jest.mocked(waitForWarmSimulatorCleanupAsync).mock.invocationCallOrder[0]).toBeLessThan(
    jest.mocked(spawnDetached).mock.invocationCallOrder[0]!
  );
});

it('does not start a server when warm cleanup fails', async () => {
  const error = new Error('cleanup unconfirmed');
  jest.mocked(waitForWarmSimulatorCleanupAsync).mockRejectedValue(error);
  await expect(bootIosSimulatorForJobAsync({ udid, env, logger })).rejects.toBe(error);
  expect(spawnDetached).not.toHaveBeenCalled();
});

it('stops the temporary server when admission fails', async () => {
  const error = new Error('native admission failed');
  jest.mocked(waitForServeSimControlAsync).mockRejectedValue(error);
  await expect(bootIosSimulatorForJobAsync({ udid, env, logger })).rejects.toBe(error);
  expect(stopAsync).toHaveBeenCalledTimes(1);
});

it('preserves admission and cleanup failures together', async () => {
  const admission = new Error('admission failed');
  const cleanup = new Error('server still running');
  jest.mocked(waitForServeSimControlAsync).mockRejectedValue(admission);
  stopAsync.mockRejectedValue(cleanup);
  await expect(bootIosSimulatorForJobAsync({ udid, env, logger })).rejects.toMatchObject({
    errors: [admission, cleanup],
  });
});

it('does not report success when temporary server cleanup fails', async () => {
  const cleanup = new Error('server still running');
  stopAsync.mockRejectedValue(cleanup);
  await expect(bootIosSimulatorForJobAsync({ udid, env, logger })).rejects.toBe(cleanup);
});

it('keeps the server until setup finishes and cleans up when readiness fails', async () => {
  const error = new Error('device disappeared during readiness');
  jest.mocked(IosSimulatorUtils.waitForReadyAsync).mockRejectedValue(error);
  await expect(bootIosSimulatorForJobAsync({ udid, env, logger })).rejects.toBe(error);
  expect(runServeSimActionWithResultAsync).not.toHaveBeenCalled();
  expect(stopAsync).toHaveBeenCalledTimes(1);
});

it('stops its server and skips readiness and policy readback when proxy setup fails', async () => {
  const error = new Error('launchctl setenv failed');
  jest.mocked(configureRequiredSimulatorProxyEnvironmentAsync).mockRejectedValue(error);
  await expect(bootIosSimulatorForJobAsync({ udid, env, logger })).rejects.toBe(error);
  expect(IosSimulatorUtils.disableApsdAsync).not.toHaveBeenCalled();
  expect(IosSimulatorUtils.waitForReadyAsync).not.toHaveBeenCalled();
  expect(runServeSimActionWithResultAsync).not.toHaveBeenCalled();
  expect(stopAsync).toHaveBeenCalledTimes(1);
});

it('does not resume setup when proxy setup completes after the inner deadline', async () => {
  jest.useFakeTimers();
  try {
    let completeProxySetup!: () => void;
    let startedProxySetup!: (signal: AbortSignal) => void;
    const started = new Promise<AbortSignal>(resolve => {
      startedProxySetup = resolve;
    });
    jest.mocked(configureRequiredSimulatorProxyEnvironmentAsync).mockImplementation(
      ({ signal }) =>
        new Promise(resolve => {
          completeProxySetup = resolve;
          startedProxySetup(signal!);
        })
    );
    const rejection = expect(bootIosSimulatorForJobAsync({ udid, env, logger })).rejects.toThrow(
      'Simulator setup timed out'
    );
    const setupSignal = await started;
    await jest.advanceTimersByTimeAsync(30 * 60_000);
    await rejection;
    expect(setupSignal.aborted).toBe(true);
    expect(stopAsync).toHaveBeenCalledTimes(1);
    completeProxySetup();
    await Promise.resolve();
    expect(IosSimulatorUtils.disableApsdAsync).not.toHaveBeenCalled();
    expect(runServeSimActionWithResultAsync).not.toHaveBeenCalled();
  } finally {
    jest.useRealTimers();
  }
});

it('cancels setup and stops its server without admitting a late result', async () => {
  const controller = new AbortController();
  const stopped = new Error('job stopped during setup');
  let rejectSetup!: (error: Error) => void;
  jest.mocked(IosSimulatorUtils.waitForReadyAsync).mockImplementation(
    () =>
      new Promise((_resolve, reject) => {
        rejectSetup = reject;
        controller.abort(stopped);
      })
  );
  await expect(
    bootIosSimulatorForJobAsync({ udid, env, logger, signal: controller.signal })
  ).rejects.toBe(stopped);
  expect(stopAsync).toHaveBeenCalledTimes(1);
  rejectSetup(new Error('late readiness failure'));
  await new Promise(resolve => setImmediate(resolve));
  expect(runServeSimActionWithResultAsync).not.toHaveBeenCalled();
});

it('releases the server when cancellation arrives after admission', async () => {
  const controller = new AbortController();
  const stopped = new Error('job stopped');
  jest.mocked(waitForServeSimControlAsync).mockImplementationOnce(async () => {
    controller.abort(stopped);
    return 'private-token';
  });
  await expect(
    bootIosSimulatorForJobAsync({ udid, env, logger, signal: controller.signal })
  ).rejects.toBe(stopped);
  expect(stopAsync).toHaveBeenCalledTimes(1);
});
