import { type bunyan } from '@expo/logger';
import spawn from '@expo/turtle-spawn';

import { type CustomBuildContext } from '../../../customBuildContext';
import { IosSimulatorUtils } from '../../../utils/IosSimulatorUtils';
import { resolveSimulatorPackageVersionAsync } from '../../../utils/simulatorPackageVersion';
import { stopWarmSimulatorAsync } from '../../../utils/warmSimulator';
import { IosSimulatorRecordingUtils } from '../IosSimulatorRecordingUtils';
import { fetchWebPreviewTurnArgsAsync } from '../remoteDeviceRunSession';
import {
  WarmSessionAdoptionError,
  createWarmDeviceSessionServer,
  runOnWarmIosSimulatorAsync,
} from '../warmDeviceSessionHost';
import { type WarmIosSession, tryClaimWarmIosSessionAsync } from '../warmIosSession';

jest.mock('@expo/turtle-spawn');
jest.mock('../../../utils/simulatorPackageVersion');
jest.mock('../../../utils/IosSimulatorUtils');
jest.mock('../../../utils/warmSimulator');
jest.mock('../IosSimulatorRecordingUtils');
jest.mock('../warmIosSession');
jest.mock('../remoteDeviceRunSession', () => ({
  ...jest.requireActual('../remoteDeviceRunSession'),
  fetchWebPreviewTurnArgsAsync: jest.fn(),
}));

const ctx = {} as CustomBuildContext;
const logger = { warn: jest.fn() } as unknown as bunyan;
let warm: WarmIosSession;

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

it.each([true, false])(
  'passes an explicit policy only for local egress (%s)',
  async localEgress => {
    warm.serveSimVersion = '0.20.0';
    if (localEgress) {
      warm.localEgress = {
        port: 8899,
        url: 'https://tunnel.example',
        token: 'test',
        fingerprint: 'test',
      };
    }
    await createWarmDeviceSessionServer(ctx, logger, warm).startAsync(launch());
    const args = jest.mocked(spawn).mock.calls[0][1];
    if (localEgress) {
      expect(args.slice(-3)).toEqual(['--quiet', '--enable', 'egressGuard']);
      const setup = jest.mocked(IosSimulatorUtils.setLaunchdEnvironmentAsync);
      expect(setup).toHaveBeenCalledWith(
        expect.objectContaining({
          variables: expect.objectContaining({ HTTP_PROXY: 'http://127.0.0.1:8899' }),
        })
      );
      expect(setup.mock.invocationCallOrder[0]).toBeLessThan(
        jest.mocked(warm.prepareToolsAsync).mock.invocationCallOrder[0]!
      );
    } else {
      expect(args).not.toContain('egressGuard');
      expect(IosSimulatorUtils.setLaunchdEnvironmentAsync).not.toHaveBeenCalled();
    }
  }
);

it.each([
  [
    'adoption',
    () => jest.mocked(spawn).mockRejectedValue(new Error('adopt --turn creds failed')),
    'Could not connect to the warm iOS Simulator. Retry the job.',
  ],
  [
    'tool preparation',
    () => jest.mocked(warm.prepareToolsAsync).mockRejectedValue(new Error('no tool')),
    'Could not start the controller for the warm iOS Simulator. Retry the job.',
  ],
] as const)(
  'describes a %s failure without exposing command details',
  async (_name, setup, message) => {
    setup();
    const error = await createWarmDeviceSessionServer(ctx, logger, warm)
      .startAsync(launch())
      .catch(error => error);
    expect(error).toBeInstanceOf(WarmSessionAdoptionError);
    expect(error.message).toBe(message);
    expect(error.cause).toBeUndefined();
  }
);

it('reports a local proxy failure before starting the controller', async () => {
  warm.localEgress = {
    port: 8899,
    url: 'https://tunnel.example',
    token: 'test',
    fingerprint: 'test',
  };
  jest
    .mocked(IosSimulatorUtils.setLaunchdEnvironmentAsync)
    .mockRejectedValue(new Error('launchctl failed'));
  await expect(
    createWarmDeviceSessionServer(ctx, logger, warm).startAsync(launch())
  ).rejects.toThrow('Could not set the local egress proxy on the iOS Simulator. Retry the job.');
  expect(warm.prepareToolsAsync).not.toHaveBeenCalled();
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

  it('stops warmup and runs cold after an ordinary adoption failure', async () => {
    jest.mocked(tryClaimWarmIosSessionAsync).mockResolvedValue(warm);
    const run = jest
      .fn()
      .mockRejectedValueOnce(new WarmSessionAdoptionError())
      .mockResolvedValueOnce('cold');
    await expect(runOnWarmIosSimulatorAsync(claim, run)).resolves.toBe('cold');
    expect(warm.process.stopAsync).toHaveBeenCalledTimes(1);
    expect(run).toHaveBeenLastCalledWith(undefined, undefined);
  });

  it.each([
    [1, '{"error":"No compatible resident egress enrollment; use a cold start"}\n', true],
    [1, '{"error":"Prepared serve-sim rejected adoption: session_configuration_failed"}\n', false],
    [1, '{"error":"Simulator boot changed since orphan warmup; use a cold start"}', true],
    [
      1,
      '{"error":"No compatible resident egress enrollment for this Simulator boot; use a cold start"}',
      true,
    ],
    [
      1,
      '{"error":"Prepared serve-sim identity or startup environment is incompatible; use a cold start"}',
      true,
    ],
    [1, '{"error":"session_configuration_failed"}', false],
    [1, '{"error":"Refused; use a cold start","claimed":true}', false],
    [1, 'use a cold start', false],
    [1, '{"error":null}', false],
    [1, 'missing or invalid CLI output', false],
    [null, '{"error":"No compatible resident egress enrollment; use a cold start"}\n', false],
  ])(
    'retries local egress only for the preclaim refusal (status=%s, output=%s)',
    async (status, stdout, retry) => {
      warm.localEgress = {
        port: 8899,
        url: 'https://egress.example',
        token: 'test',
        fingerprint: 'test',
      };
      jest.mocked(tryClaimWarmIosSessionAsync).mockResolvedValue(warm);
      jest
        .mocked(spawn)
        .mockRejectedValue(Object.assign(new Error('private argv'), { status, stdout }));
      const run = jest.fn(async (session?: WarmIosSession) => {
        if (!session) {
          expect(warm.process.stopAsync).toHaveBeenCalledTimes(1);
          return;
        }
        await createWarmDeviceSessionServer(ctx, logger, session).startAsync(launch());
      });
      const result = runOnWarmIosSimulatorAsync(claim, run);
      if (retry) {
        await expect(result).resolves.toBeUndefined();
        expect(run).toHaveBeenLastCalledWith(undefined, undefined);
      } else {
        await expect(result).rejects.toThrow('Could not connect to the warm iOS Simulator.');
      }
      expect(run).toHaveBeenCalledTimes(retry ? 2 : 1);
      expect(warm.process.stopAsync).toHaveBeenCalledTimes(1);
      expect(IosSimulatorUtils.setLaunchdEnvironmentAsync).not.toHaveBeenCalled();
      expect(warm.prepareToolsAsync).not.toHaveBeenCalled();
    }
  );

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
