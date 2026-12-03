import { type bunyan } from '@expo/logger';
import spawn from '@expo/turtle-spawn';

import { type CustomBuildContext } from '../../../customBuildContext';
import { resolveSimulatorPackageVersionAsync } from '../../../utils/simulatorPackageVersion';
import { stopWarmSimulatorAsync } from '../../../utils/warmSimulator';
import { IosSimulatorRecordingUtils } from '../IosSimulatorRecordingUtils';
import { fetchWebPreviewTurnArgsAsync } from '../remoteDeviceRunSession';
import {
  WarmSessionAdoptionError,
  createWarmDeviceSessionServer,
  runOnWarmIosSimulatorAsync,
} from '../warmDeviceSessionHost';
import { configureRequiredSimulatorProxyEnvironmentAsync } from '../localEgress';
import { type WarmIosSession, tryClaimWarmIosSessionAsync } from '../warmIosSession';

jest.mock('@expo/turtle-spawn');
jest.mock('../../../utils/simulatorPackageVersion');
jest.mock('../../../utils/warmSimulator');
jest.mock('../IosSimulatorRecordingUtils');
jest.mock('../warmIosSession');
jest.mock('../localEgress');
jest.mock('../remoteDeviceRunSession', () => ({
  ...jest.requireActual('../remoteDeviceRunSession'),
  fetchWebPreviewTurnArgsAsync: jest.fn(),
}));

const ctx = {} as CustomBuildContext;
const logger = { warn: jest.fn() } as unknown as bunyan;
let warm: WarmIosSession;
const handoff = {
  port: 8899,
  url: 'https://tunnel.example',
  token: 'secret',
  fingerprint: 'fingerprint',
};

function launch(signal?: AbortSignal) {
  return {
    command: 'bunx',
    args: ['serve-sim', '--port', '3200'],
    env: {},
    logger,
    signal,
    secrets: [],
    stopGracePeriodMs: 1_000,
  };
}

beforeEach(() => {
  jest.resetAllMocks();
  jest.mocked(fetchWebPreviewTurnArgsAsync).mockResolvedValue(['--turn', 'creds']);
  jest.mocked(spawn).mockResolvedValue({ stdout: '' } as never);
  jest
    .mocked(IosSimulatorRecordingUtils.prepareAdoptedRecordingAsync)
    .mockResolvedValue({ output: '/recordings/id', recordingId: 'id' });
  warm = {
    device: { udid: 'UDID', name: 'iPhone 17' },
    claimedAtMs: 1234,
    server: { pid: 10, port: 3200, token: 'serve-token' },
    agentDeviceStateDir: '/agent',
    argentEventLogPath: '/argent/events',
    preinstalledExpoGo: {
      bundleIdentifier: 'host.exp.Exponent',
      shortVersion: '2.0',
      version: '1',
    },
    prepareToolsAsync: jest.fn().mockResolvedValue(undefined),
    process: {
      pid: 10,
      getOutput: () => '',
      getExitError: () => undefined,
      stopAsync: jest.fn().mockResolvedValue(undefined),
    },
  };
});

it('sets proxy environment on the exact adopted Simulator before preparing tools', async () => {
  warm.residentEgress = true;
  const controller = new AbortController();
  const server = createWarmDeviceSessionServer(ctx, logger, warm);
  await server.startAsync({ ...launch(controller.signal), localEgress: handoff });
  expect(configureRequiredSimulatorProxyEnvironmentAsync).toHaveBeenCalledWith({
    udid: 'UDID',
    env: {},
    handoff,
    signal: controller.signal,
  });
  expect(jest.mocked(spawn).mock.invocationCallOrder[0]).toBeLessThan(
    jest.mocked(configureRequiredSimulatorProxyEnvironmentAsync).mock.invocationCallOrder[0]!
  );
  expect(
    jest.mocked(configureRequiredSimulatorProxyEnvironmentAsync).mock.invocationCallOrder[0]
  ).toBeLessThan(jest.mocked(warm.prepareToolsAsync).mock.invocationCallOrder[0]!);
});

it('adopts the warm device on the warm port with its recording, then prepares tools', async () => {
  warm.serveSimVersion = '0.13.3';
  const server = createWarmDeviceSessionServer(ctx, logger, warm);
  expect(server).toMatchObject({
    port: 3200,
    serveSimVersion: '0.13.3',
    requiresPreviewRetirement: true,
    preinstalledApp: warm.preinstalledExpoGo,
  });
  const handle = await server.startAsync(launch());
  expect(spawn).toHaveBeenCalledWith(
    'bunx',
    [
      'serve-sim',
      '--port',
      '3200',
      '--single-device',
      'UDID',
      '--adopt',
      '--recording-output',
      '/recordings/id',
      '--recording-id',
      'id',
    ],
    expect.objectContaining({ stdio: 'pipe' })
  );
  expect(warm.prepareToolsAsync).toHaveBeenCalled();
  expect(handle.pid).toBe(10);
  await handle.stopAsync();
  expect(warm.process.stopAsync).toHaveBeenCalledTimes(1);
});

it.each([
  ['adoption', () => jest.mocked(spawn).mockRejectedValue(new Error('adopt --turn creds failed'))],
  [
    'tool preparation',
    () => jest.mocked(warm.prepareToolsAsync).mockRejectedValue(new Error('no tool')),
  ],
])('reports a %s failure as an adoption error without its details', async (_name, setup) => {
  setup();
  const error = await createWarmDeviceSessionServer(ctx, logger, warm)
    .startAsync(launch())
    .catch(error => error);
  expect(error).toBeInstanceOf(WarmSessionAdoptionError);
  expect(String(error)).not.toContain('creds');
});

it('reports a cancellation as a cancellation', async () => {
  const controller = new AbortController();
  jest.mocked(spawn).mockImplementation((() => {
    controller.abort(new Error('cancelled'));
    return Promise.reject(new Error('killed'));
  }) as never);
  await expect(
    createWarmDeviceSessionServer(ctx, logger, warm).startAsync(launch(controller.signal))
  ).rejects.toThrow('cancelled');
});

describe(runOnWarmIosSimulatorAsync, () => {
  const claim = { engine: 'serve-sim' as const, env: {}, logger };

  it('runs cold when there is no warm Simulator to claim', async () => {
    jest.mocked(tryClaimWarmIosSessionAsync).mockResolvedValue(undefined);
    const run = jest.fn().mockResolvedValue('cold');
    await expect(runOnWarmIosSimulatorAsync(claim, run)).resolves.toBe('cold');
    expect(run).toHaveBeenCalledWith(undefined, undefined);
  });

  it('runs on the claimed warm Simulator', async () => {
    jest.mocked(tryClaimWarmIosSessionAsync).mockResolvedValue(warm);
    const run = jest.fn().mockResolvedValue('warm');
    await expect(runOnWarmIosSimulatorAsync(claim, run)).resolves.toBe('warm');
    expect(run).toHaveBeenCalledTimes(1);
    expect(run).toHaveBeenCalledWith(warm, undefined);
  });

  it('stops warmup and runs cold after an adoption failure', async () => {
    jest.mocked(tryClaimWarmIosSessionAsync).mockResolvedValue(warm);
    const run = jest
      .fn()
      .mockRejectedValueOnce(new WarmSessionAdoptionError())
      .mockResolvedValueOnce('cold');
    await expect(runOnWarmIosSimulatorAsync(claim, run)).resolves.toBe('cold');
    expect(warm.process.stopAsync).toHaveBeenCalledTimes(1);
    expect(run).toHaveBeenLastCalledWith(undefined, undefined);
  });

  it.each([true, false])(
    'uses the resolved request for claim and setup (warm: %s)',
    async reuse => {
      jest.mocked(resolveSimulatorPackageVersionAsync).mockResolvedValue('0.14.0');
      jest.mocked(tryClaimWarmIosSessionAsync).mockResolvedValue(reuse ? warm : undefined);
      const request = { ...claim, env: { EAS_USE_WARM_SIMULATOR: '1' }, packageVersion: 'latest' };
      const run = jest.fn().mockResolvedValue('done');
      await expect(runOnWarmIosSimulatorAsync(request, run)).resolves.toBe('done');
      expect(tryClaimWarmIosSessionAsync).toHaveBeenCalledWith({
        ...request,
        packageVersion: '0.14.0',
      });
      expect(run).toHaveBeenCalledWith(reuse ? warm : undefined, '0.14.0');
    }
  );

  it('keeps the resolved version through an adoption failure', async () => {
    jest.mocked(resolveSimulatorPackageVersionAsync).mockResolvedValue('0.14.0');
    jest.mocked(tryClaimWarmIosSessionAsync).mockResolvedValue(warm);
    const run = jest
      .fn()
      .mockRejectedValueOnce(new WarmSessionAdoptionError())
      .mockResolvedValue('cold');
    await runOnWarmIosSimulatorAsync(
      { ...claim, env: { EAS_USE_WARM_SIMULATOR: '1' }, packageVersion: 'latest' },
      run
    );
    expect(resolveSimulatorPackageVersionAsync).toHaveBeenCalledTimes(1);
    expect(run.mock.calls).toEqual([
      [warm, '0.14.0'],
      [undefined, '0.14.0'],
    ]);
  });

  it('stops warmup and fails when an explicit request cannot be resolved', async () => {
    const error = new Error('lookup failed');
    jest.mocked(resolveSimulatorPackageVersionAsync).mockRejectedValue(error);
    const run = jest.fn();
    await expect(
      runOnWarmIosSimulatorAsync(
        { ...claim, env: { EAS_USE_WARM_SIMULATOR: '1' }, packageVersion: 'latest' },
        run
      )
    ).rejects.toBe(error);
    expect(stopWarmSimulatorAsync).toHaveBeenCalledTimes(1);
    expect(tryClaimWarmIosSessionAsync).not.toHaveBeenCalled();
    expect(run).not.toHaveBeenCalled();
  });

  it('preserves lookup and cleanup failures without starting a session', async () => {
    const lookup = new Error('lookup failed');
    const cleanup = new Error('cleanup failed');
    jest.mocked(resolveSimulatorPackageVersionAsync).mockRejectedValue(lookup);
    jest.mocked(stopWarmSimulatorAsync).mockRejectedValue(cleanup);
    const run = jest.fn();
    await expect(
      runOnWarmIosSimulatorAsync(
        { ...claim, env: { EAS_USE_WARM_SIMULATOR: '1' }, packageVersion: 'latest' },
        run
      )
    ).rejects.toMatchObject({ errors: [lookup, cleanup] });
    expect(run).not.toHaveBeenCalled();
  });

  it('does not run cold after a failure during the session', async () => {
    jest.mocked(tryClaimWarmIosSessionAsync).mockResolvedValue(warm);
    const error = new Error('session failed');
    const run = jest.fn().mockRejectedValue(error);
    await expect(runOnWarmIosSimulatorAsync(claim, run)).rejects.toBe(error);
    expect(warm.process.stopAsync).toHaveBeenCalledTimes(1);
    expect(run).toHaveBeenCalledTimes(1);
  });

  it.each([new Error('session failed'), new WarmSessionAdoptionError()])(
    'preserves both errors and does not run cold when cleanup fails (%s)',
    async error => {
      jest.mocked(tryClaimWarmIosSessionAsync).mockResolvedValue(warm);
      const cleanupError = new Error('cleanup failed');
      jest.mocked(warm.process.stopAsync).mockRejectedValue(cleanupError);
      const run = jest.fn().mockRejectedValue(error);
      await expect(runOnWarmIosSimulatorAsync(claim, run)).rejects.toMatchObject({
        errors: [error, cleanupError],
      });
      expect(run).toHaveBeenCalledTimes(1);
    }
  );

  it.each([false, true])(
    'waits for cleanup before settling (adoption failure: %s)',
    async adoption => {
      jest.mocked(tryClaimWarmIosSessionAsync).mockResolvedValue(warm);
      const error = adoption ? new WarmSessionAdoptionError() : new Error('session failed');
      let releaseCleanup = () => {};
      let cleanupStarted = () => {};
      const started = new Promise<void>(resolve => {
        cleanupStarted = resolve;
      });
      jest.mocked(warm.process.stopAsync).mockImplementation(() => {
        cleanupStarted();
        return new Promise<void>(resolve => {
          releaseCleanup = resolve;
        });
      });
      const run = jest.fn().mockRejectedValueOnce(error).mockResolvedValue('cold');
      const running = runOnWarmIosSimulatorAsync(claim, run);
      let settled = false;
      const result = running.then(
        value => {
          settled = true;
          return value;
        },
        error => {
          settled = true;
          return error;
        }
      );
      await started;
      await Promise.resolve();
      expect(settled).toBe(false);
      expect(run).toHaveBeenCalledTimes(1);
      releaseCleanup();
      expect(await result).toBe(adoption ? 'cold' : error);
      expect(run).toHaveBeenCalledTimes(adoption ? 2 : 1);
    }
  );

  it('does not retry cold when cancellation occurs during cleanup', async () => {
    jest.mocked(tryClaimWarmIosSessionAsync).mockResolvedValue(warm);
    const controller = new AbortController();
    const cancellation = new Error('cancelled');
    jest.mocked(warm.process.stopAsync).mockImplementation(async () => {
      controller.abort(cancellation);
    });
    const run = jest.fn().mockRejectedValue(new WarmSessionAdoptionError());
    await expect(
      runOnWarmIosSimulatorAsync({ ...claim, signal: controller.signal }, run)
    ).rejects.toBe(cancellation);
    expect(run).toHaveBeenCalledTimes(1);
  });
});

it('attaches warm server output to the existing preview step logger', async () => {
  const previewLogger = { info: jest.fn(), warn: jest.fn() } as unknown as bunyan;
  warm.forwardServerLogs = jest.fn();
  warm.redactLogs = jest.fn();
  await createWarmDeviceSessionServer(ctx, logger, warm).startAsync({
    ...launch(),
    logger: previewLogger,
    secrets: ['adoption-secret'],
  });
  expect(warm.forwardServerLogs).toHaveBeenCalledWith(previewLogger);
  expect(warm.redactLogs).toHaveBeenCalledWith(['adoption-secret']);
});

it('enables the resident guard for a local egress adoption and retains the proxy argument', async () => {
  warm.residentEgress = true;
  const options = launch();
  options.args.push('--network-capture-proxy', 'http://127.0.0.1:8899');
  await createWarmDeviceSessionServer(ctx, logger, warm).startAsync({
    ...options,
    localEgress: handoff,
  });
  expect(spawn).toHaveBeenCalledWith(
    'bunx',
    expect.arrayContaining([
      '--network-capture-proxy',
      'http://127.0.0.1:8899',
      '--adopt',
      '--enable',
      'egressGuard',
    ]),
    expect.anything()
  );
});

it('does not prepare tools after resident policy admission rejects', async () => {
  warm.residentEgress = true;
  jest.mocked(spawn).mockRejectedValue(new Error('Resident egress enforcement is unavailable'));
  await expect(
    createWarmDeviceSessionServer(ctx, logger, warm).startAsync({
      ...launch(),
      localEgress: handoff,
    })
  ).rejects.toBeInstanceOf(WarmSessionAdoptionError);
  expect(warm.prepareToolsAsync).not.toHaveBeenCalled();
});

it('does not prepare tools after proxy setup fails', async () => {
  warm.residentEgress = true;
  jest
    .mocked(configureRequiredSimulatorProxyEnvironmentAsync)
    .mockRejectedValueOnce(new Error('proxy setup failed'));
  await expect(
    createWarmDeviceSessionServer(ctx, logger, warm).startAsync({
      ...launch(),
      localEgress: handoff,
    })
  ).rejects.toBeInstanceOf(WarmSessionAdoptionError);
  expect(warm.prepareToolsAsync).not.toHaveBeenCalled();
});

it('selects pass-through on a resident warm Simulator for an ordinary job', async () => {
  warm.residentEgress = true;
  await createWarmDeviceSessionServer(ctx, logger, warm).startAsync(launch());
  expect(jest.mocked(spawn).mock.calls[0][1]).toEqual(
    expect.arrayContaining(['--adopt', '--disable', 'egressGuard'])
  );
  expect(configureRequiredSimulatorProxyEnvironmentAsync).not.toHaveBeenCalled();
});
