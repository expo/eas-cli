import { SystemError } from '@expo/eas-build-job';
import { BuildRuntimePlatform, type BuildStepContext } from '@expo/steps';
import spawn from '@expo/turtle-spawn';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

import { createGlobalContextMock } from '../../../__tests__/utils/context';
import { type CustomBuildContext } from '../../../customBuildContext';
import { Sentry } from '../../../sentry';
import { IosSimulatorUtils } from '../../../utils/IosSimulatorUtils';
import { startDeviceSessionHostAsync } from '../../utils/deviceSessionHost';
import { isProcessDescendantOfAsync, killProcessGroup } from '../../../utils/processes';
import { pollArgentArtifactsForUploadAsync } from '../../utils/argentArtifacts';
import { startArgentEventCollectionAsync } from '../../utils/argentEvents';
import * as screenshotThumbnails from '../../utils/deviceRunSessionScreenshotThumbnails';
import { createProcessOutput } from '../../utils/processOutput';
import {
  ensureFfmpegInstalledOnceAsync,
  getDeviceRunSessionIdOrThrow,
  getNgrokAuthtokenOrThrow,
  getNgrokTunnelDomainOrThrow,
  spawnDetached,
  startNgrokTunnelAsync,
  uploadRemoteSessionConfigAsync,
  waitForDeviceRunSessionStoppedAsync,
} from '../../utils/remoteDeviceRunSession';
import {
  createWarmDeviceSessionServer,
  runOnWarmIosSimulatorAsync,
} from '../../utils/warmDeviceSessionHost';
import { type WarmIosSession } from '../../utils/warmIosSession';
import { watchDeviceRunSessionStartup } from '../../utils/deviceRunSessionStartup';
import { createStartupWatchMock } from '../../../__tests__/utils/startupWatch';
import {
  createStartArgentRemoteSessionBuildFunction,
  installArgentAsync,
} from '../startArgentRemoteSession';
import { PackageManager } from '../../../utils/packageManager';
import { readIosApplicationIdentifierAsync } from '../../utils/iosAppArtifact';
import { resolveLocalEgressServeSimBootEnvironmentAsync } from '../../utils/localEgressGuard';
import * as localEgress from '../../utils/localEgress';
import * as warmSimulator from '../../../utils/warmSimulator';

jest.mock('../../utils/endDeviceApps');
// Redirect ~/.argent (where the tool-server writes its state file and event log) to a temp
// home so waitForArgentToolServerStateAsync — which lives in the module under test and cannot
// be mocked directly — can read a real state file we control.
jest.mock('node:os', () => {
  const actual = jest.requireActual('node:os');
  const actualPath = jest.requireActual('node:path');
  return {
    ...actual,
    homedir: () => actualPath.join(actual.tmpdir(), 'eas-argent-orchestration-home'),
  };
});
jest.mock('@expo/turtle-spawn', () => ({ __esModule: true, default: jest.fn() }));
jest.mock('../../../sentry');
jest.mock('../../../utils/processes', () => ({
  isProcessDescendantOfAsync: jest.fn(),
  killProcessGroup: jest.fn(),
}));
jest.mock('../../utils/argentArtifacts', () => ({ pollArgentArtifactsForUploadAsync: jest.fn() }));
jest.mock('../../utils/argentEvents', () => ({
  ...jest.requireActual('../../utils/argentEvents'),
  startArgentEventCollectionAsync: jest.fn(),
}));
jest.mock('../../utils/deviceSessionHost');
jest.mock('../../utils/warmDeviceSessionHost');
jest.mock('../../utils/iosAppArtifact', () => ({
  ...jest.requireActual('../../utils/iosAppArtifact'),
  readIosApplicationIdentifierAsync: jest.fn().mockResolvedValue('dev.example.app'),
}));
jest.mock('../../../utils/IosSimulatorUtils', () => ({
  IosSimulatorUtils: {
    resolveUdidAsync: jest.fn().mockResolvedValue('selected-ios-udid'),
    getAvailableDevicesAsync: jest
      .fn()
      .mockResolvedValue([{ name: 'iPhone 17', udid: 'selected-ios-udid' }]),
    getDeviceAsync: jest.fn().mockResolvedValue({ state: 'Shutdown' }),
  },
}));
jest.mock('../../utils/localEgressGuard', () => ({
  resolveLocalEgressServeSimBootEnvironmentAsync: jest.fn().mockResolvedValue(null),
  startLocalEgressGuardRelayAsync: jest.fn(),
  rebindLocalEgressGuardRelays: jest.fn(),
}));

jest.mock('../../utils/remoteDeviceRunSession', () => ({
  ...jest.requireActual('../../utils/remoteDeviceRunSession'),
  ensureFfmpegInstalledOnceAsync: jest.fn(),
  finishRemoteSessionAsync: jest.requireActual('../../utils/remoteDeviceRunSession')
    .finishRemoteSessionAsync,
  getDeviceRunSessionIdOrThrow: jest.fn(),
  getNgrokAuthtokenOrThrow: jest.fn(),
  getNgrokTunnelDomainOrThrow: jest.fn(),
  spawnDetached: jest.fn(),
  startNgrokTunnelAsync: jest.fn(),
  uploadRemoteSessionConfigAsync: jest.fn(),
  waitForDeviceRunSessionStoppedAsync: jest.fn(),
}));
jest.mock('../../utils/deviceRunSessionStartup', () => ({
  watchDeviceRunSessionStartup: jest.fn(),
}));

const TEST_HOME = path.join(os.tmpdir(), 'eas-argent-orchestration-home');
const ARGENT_STATE_DIR = path.join(TEST_HOME, '.argent');
const EXPECTED_EVENT_LOG_PATH = path.join(ARGENT_STATE_DIR, 'tool-server-events.jsonl');

const mockStopAsync = jest.fn();
const mockTunnelStopAsync = jest.fn();
const mockPreviewStopAsync = jest.fn();

describe('createStartArgentRemoteSessionBuildFunction orchestration', () => {
  beforeEach(async () => {
    jest.clearAllMocks();

    jest.mocked(spawn).mockResolvedValue(undefined as never);
    jest.mocked(isProcessDescendantOfAsync).mockResolvedValue(true);
    jest.mocked(pollArgentArtifactsForUploadAsync).mockResolvedValue(undefined);
    mockStopAsync.mockResolvedValue(undefined);
    mockTunnelStopAsync.mockResolvedValue(undefined);
    mockPreviewStopAsync.mockResolvedValue(undefined);
    jest.mocked(startArgentEventCollectionAsync).mockResolvedValue({
      stopAsync: mockStopAsync,
      getLastEventObservedAt: () => undefined,
    });

    jest.mocked(getDeviceRunSessionIdOrThrow).mockReturnValue('device-run-session-id');
    jest.mocked(getNgrokTunnelDomainOrThrow).mockReturnValue('tunnel.example.com');
    jest.mocked(getNgrokAuthtokenOrThrow).mockReturnValue('ngrok-token');
    jest.mocked(spawnDetached).mockReturnValue({
      pid: 4242,
      getOutput: () => '',
      getExitError: () => undefined,
      stopAsync: jest.fn(),
    });
    jest.mocked(startNgrokTunnelAsync).mockResolvedValue({
      url: 'https://argent-abc.tunnel.example.com',
      subdomainId: 'argent-abc',
      stopAsync: mockTunnelStopAsync,
    });
    jest.mocked(startDeviceSessionHostAsync).mockResolvedValue({
      openPreviewAsync: jest.fn().mockResolvedValue({
        previewPageUrl: 'https://expo.dev/simulator-preview/preview-id',
        apiUrl: 'https://web-preview.tunnel.example.com',
        closeAsync: jest.fn(),
      }),
      getLastPreviewActivityAt: jest.fn(),
      finishAsync: mockPreviewStopAsync,
    });
    jest.mocked(uploadRemoteSessionConfigAsync).mockResolvedValue('started');
    jest.mocked(waitForDeviceRunSessionStoppedAsync).mockResolvedValue(undefined);
    jest.mocked(watchDeviceRunSessionStartup).mockImplementation(createStartupWatchMock);

    // The (real) tool-server state wait reads this file from the redirected ~/.argent.
    await fs.promises.mkdir(ARGENT_STATE_DIR, { recursive: true });
    await fs.promises.writeFile(
      path.join(ARGENT_STATE_DIR, 'tool-server-orchestration.json'),
      JSON.stringify({ port: 5678, pid: 9999, token: 'tool-server-token' })
    );
  });

  afterEach(async () => {
    await fs.promises.rm(TEST_HOME, { recursive: true, force: true });
  });

  it.each([
    [BuildRuntimePlatform.DARWIN, false],
    [BuildRuntimePlatform.LINUX, false],
    [BuildRuntimePlatform.DARWIN, true],
  ])(
    'handles Stop during %s setup, keeping teardown failure=%s visible',
    async (runtimePlatform, teardownFails) => {
      let rejectSetup!: (error: Error) => void;
      const setup = Object.assign(
        new Promise<never>((_resolve, reject) => {
          rejectSetup = reject;
        }),
        { child: { pid: 12345 } }
      );
      jest.mocked(spawn).mockReturnValueOnce(setup as unknown as ReturnType<typeof spawn>);
      jest
        .mocked(killProcessGroup)
        .mockImplementationOnce(() => rejectSetup(new Error('setup killed')));
      const teardownError = new Error('host teardown failed');
      if (teardownFails) {
        mockPreviewStopAsync.mockRejectedValueOnce(teardownError);
      }
      const buildFunction = createStartArgentRemoteSessionBuildFunction({} as CustomBuildContext);
      const running = Promise.resolve(
        buildFunction.fn!(
          {
            logger: { info: jest.fn(), warn: jest.fn() },
            global: { runtimePlatform },
          } as unknown as BuildStepContext,
          {
            inputs: {
              package_version: { value: undefined },
              max_idle_time_minutes: { value: undefined },
              boot_simulator: {
                value: runtimePlatform === BuildRuntimePlatform.DARWIN ? true : undefined,
              },
            },
            outputs: {},
            env: {},
          } as never
        )
      );
      running.catch(() => {});
      try {
        for (let i = 0; i < 20 && !jest.mocked(spawn).mock.calls.length; i++) {
          await new Promise(resolve => setImmediate(resolve));
        }
        expect(spawn).toHaveBeenCalledTimes(1);
        const watch = jest.mocked(watchDeviceRunSessionStartup).mock.results[0].value;
        watch.stop();
        if (teardownFails) {
          await expect(running).rejects.toBe(teardownError);
        } else {
          await expect(running).resolves.toBeUndefined();
        }
        expect(killProcessGroup).toHaveBeenCalledTimes(1);
        expect(spawnDetached).not.toHaveBeenCalled();
        expect(uploadRemoteSessionConfigAsync).not.toHaveBeenCalled();
        expect(waitForDeviceRunSessionStoppedAsync).not.toHaveBeenCalled();
        expect(watch.finishAsync).toHaveBeenCalled();
      } finally {
        rejectSetup(new Error('test cleanup'));
        await running.catch(() => {});
      }
    }
  );

  it('does not allocate Argent or a host after parent cancellation before startup', async () => {
    const logger = { info: jest.fn(), warn: jest.fn() };
    const controller = new AbortController();
    const failure = new Error('parent step cancelled');
    controller.abort(failure);
    await expect(
      createStartArgentRemoteSessionBuildFunction({} as CustomBuildContext).fn!(
        {
          logger,
          global: { runtimePlatform: BuildRuntimePlatform.DARWIN },
        } as unknown as BuildStepContext,
        {
          inputs: {
            package_version: { value: undefined },
            max_idle_time_minutes: { value: undefined },
          },
          outputs: {},
          env: {},
          signal: controller.signal,
        } as never
      )
    ).rejects.toBe(failure);
    expect(spawnDetached).not.toHaveBeenCalled();
    expect(startDeviceSessionHostAsync).not.toHaveBeenCalled();
  });

  it('preserves an aggregate host startup failure', async () => {
    const logger = { info: jest.fn(), warn: jest.fn(), child: jest.fn().mockReturnThis() };
    const failure = new AggregateError([
      new Error('host failed'),
      new Error('host cleanup failed'),
    ]);
    jest.mocked(startDeviceSessionHostAsync).mockRejectedValueOnce(failure);
    await expect(
      createStartArgentRemoteSessionBuildFunction({} as CustomBuildContext).fn!(
        {
          logger,
          global: { runtimePlatform: BuildRuntimePlatform.DARWIN },
        } as unknown as BuildStepContext,
        {
          inputs: {
            package_version: { value: undefined },
            max_idle_time_minutes: { value: undefined },
            boot_simulator: { value: true },
          },
          outputs: {},
          env: {},
        } as never
      )
    ).rejects.toBe(failure);
    expect(uploadRemoteSessionConfigAsync).not.toHaveBeenCalled();
  });

  it('reports late host cleanup failure after startup Stop', async () => {
    const ctx = {} as CustomBuildContext;
    const logger = { info: jest.fn(), warn: jest.fn(), child: jest.fn().mockReturnThis() };
    let entered!: () => void;
    const starting = new Promise<void>(resolve => {
      entered = resolve;
    });
    let failed!: AggregateError;
    jest.mocked(startDeviceSessionHostAsync).mockImplementationOnce(async (_ctx, options) => {
      entered();
      return await new Promise((_resolve, reject) => {
        options.signal!.addEventListener(
          'abort',
          () => {
            failed = new AggregateError([options.signal!.reason, new Error('host cleanup failed')]);
            setImmediate(() => reject(failed));
          },
          { once: true }
        );
      });
    });
    const running = createStartArgentRemoteSessionBuildFunction(ctx).fn!(
      { logger, global: { runtimePlatform: BuildRuntimePlatform.DARWIN } } as never,
      {
        inputs: {
          boot_simulator: { value: true },
          device_identifier: { value: 'selected-ios-udid' },
          package_version: { value: undefined },
          max_idle_time_minutes: { value: undefined },
        },
        outputs: {},
        env: {},
      } as never
    ) as Promise<void>;
    running.catch(() => {});
    await starting;
    jest.mocked(watchDeviceRunSessionStartup).mock.results[0].value.stop();
    const failure = await running.then(
      () => undefined,
      error => error
    );
    expect(failure).toBe(failed);
    expect(uploadRemoteSessionConfigAsync).not.toHaveBeenCalled();
  });

  it('rejects an iOS Simulator UDID before it watches startup or claims a Simulator', async () => {
    await expect(
      createStartArgentRemoteSessionBuildFunction({} as CustomBuildContext, { warm: true }).fn!(
        {
          logger: { info: jest.fn(), warn: jest.fn(), child: jest.fn().mockReturnThis() },
          global: { runtimePlatform: BuildRuntimePlatform.DARWIN },
        } as never,
        {
          inputs: {
            package_version: { value: undefined },
            max_idle_time_minutes: { value: undefined },
            device_identifier: { value: '8272DEB1-42B5-4F78-AB2D-0BC5F320B822' },
          },
          outputs: {},
          env: {},
        } as never
      )
    ).rejects.toThrow('iOS Simulator UDIDs are not supported');
    expect(watchDeviceRunSessionStartup).not.toHaveBeenCalled();
    expect(runOnWarmIosSimulatorAsync).not.toHaveBeenCalled();
  });

  it('uses the resolved Argent version after a warm mismatch', async () => {
    jest
      .mocked(runOnWarmIosSimulatorAsync)
      .mockImplementation((_claim, run) => run(undefined, '999.1.0'));
    await createStartArgentRemoteSessionBuildFunction({} as CustomBuildContext, { warm: true }).fn!(
      {
        logger: { info: jest.fn(), warn: jest.fn(), child: jest.fn().mockReturnThis() },
        global: { runtimePlatform: BuildRuntimePlatform.DARWIN },
      } as never,
      {
        inputs: {
          package_version: { value: 'latest' },
          max_idle_time_minutes: { value: undefined },
        },
        outputs: {},
        env: {},
      } as never
    );
    expect(spawnDetached).toHaveBeenCalledWith(
      expect.objectContaining({ args: expect.arrayContaining(['@swmansion/argent@999.1.0']) })
    );
  });

  it('keeps watching startup when warm adoption retries cold', async () => {
    const ctx = {} as CustomBuildContext;
    const logger = { info: jest.fn(), warn: jest.fn(), child: jest.fn().mockReturnThis() };
    const adoption = new Error('warm adoption failed');
    jest.mocked(runOnWarmIosSimulatorAsync).mockImplementation(async (_claim, run) => {
      try {
        return await run({
          device: { udid: 'selected-ios-udid', name: 'iPhone 17' },
        } as WarmIosSession);
      } catch (error) {
        if (error !== adoption) {
          throw error;
        }
        return await run(undefined);
      }
    });
    jest.mocked(startDeviceSessionHostAsync).mockImplementationOnce(async (_ctx, options) => {
      options.onStartupError?.(adoption);
      throw adoption;
    });
    await expect(
      Promise.resolve(
        createStartArgentRemoteSessionBuildFunction(ctx, { warm: true }).fn!(
          { logger, global: { runtimePlatform: BuildRuntimePlatform.DARWIN } } as never,
          {
            inputs: {
              boot_simulator: { value: true },
              package_version: { value: undefined },
              max_idle_time_minutes: { value: undefined },
            },
            outputs: {},
            env: {},
          } as never
        )
      )
    ).resolves.toBeUndefined();
    expect(watchDeviceRunSessionStartup).toHaveBeenCalledTimes(1);
    expect(startDeviceSessionHostAsync).toHaveBeenCalledTimes(2);
  });

  it.each([false, true])(
    'observes Stop during warm claim and preserves cleanup failure=%s',
    async failCleanup => {
      const ctx = {} as CustomBuildContext;
      const logger = { info: jest.fn(), warn: jest.fn(), child: jest.fn().mockReturnThis() };
      let entered!: () => void;
      const claiming = new Promise<void>(resolve => {
        entered = resolve;
      });
      const cleanup = new Error('warm cleanup failed');
      jest.mocked(runOnWarmIosSimulatorAsync).mockImplementation(async claim => {
        entered();
        await new Promise<void>((_resolve, reject) => {
          claim.signal!.addEventListener(
            'abort',
            () =>
              reject(
                failCleanup
                  ? new AggregateError([claim.signal!.reason, cleanup])
                  : claim.signal!.reason
              ),
            { once: true }
          );
        });
      });
      const running = createStartArgentRemoteSessionBuildFunction(ctx, { warm: true }).fn!(
        { logger, global: { runtimePlatform: BuildRuntimePlatform.DARWIN } } as never,
        {
          inputs: {
            package_version: { value: undefined },
            max_idle_time_minutes: { value: undefined },
          },
          outputs: {},
          env: {},
        } as never
      ) as Promise<void>;
      running.catch(() => {});
      await claiming;
      jest.mocked(watchDeviceRunSessionStartup).mock.results[0].value.stop();
      if (failCleanup) {
        await expect(running).rejects.toMatchObject({ errors: expect.arrayContaining([cleanup]) });
      } else {
        await expect(running).resolves.toBeUndefined();
      }
      expect(startDeviceSessionHostAsync).not.toHaveBeenCalled();
    }
  );
  it('does not open the preview after Stop while the tools tunnel is opening', async () => {
    let tunnelEntered!: () => void;
    const entered = new Promise<void>(resolve => {
      tunnelEntered = resolve;
    });
    let finishTunnel!: () => void;
    const pendingTunnel = new Promise<void>(resolve => {
      finishTunnel = resolve;
    });
    jest.mocked(startNgrokTunnelAsync).mockImplementationOnce(async () => {
      tunnelEntered();
      await pendingTunnel;
      return {
        url: 'https://argent.example.com',
        subdomainId: 'argent',
        stopAsync: mockTunnelStopAsync,
      };
    });
    const openPreviewAsync = jest.fn();
    jest.mocked(startDeviceSessionHostAsync).mockResolvedValueOnce({
      openPreviewAsync,
      finishAsync: mockPreviewStopAsync,
      getLastPreviewActivityAt: jest.fn(),
    });
    const running = Promise.resolve(
      createStartArgentRemoteSessionBuildFunction({} as CustomBuildContext).fn!(
        {
          logger: { info: jest.fn(), warn: jest.fn() },
          global: { runtimePlatform: BuildRuntimePlatform.DARWIN },
        } as unknown as BuildStepContext,
        {
          inputs: {
            package_version: { value: undefined },
            max_idle_time_minutes: { value: undefined },
            boot_simulator: { value: true },
          },
          outputs: {},
          env: {},
        } as never
      )
    );
    running.catch(() => {});
    try {
      await entered;
      jest.mocked(watchDeviceRunSessionStartup).mock.results[0].value.stop();
    } finally {
      finishTunnel();
    }
    await expect(running).resolves.toBeUndefined();
    expect(openPreviewAsync).not.toHaveBeenCalled();
    expect(uploadRemoteSessionConfigAsync).not.toHaveBeenCalled();
    expect(mockTunnelStopAsync).toHaveBeenCalledTimes(1);
    expect(mockPreviewStopAsync).toHaveBeenCalledTimes(1);
  });

  it.each([BuildRuntimePlatform.DARWIN, BuildRuntimePlatform.LINUX])(
    'preserves an earlier prepared %s host failure when Stop arrives during cleanup',
    async runtimePlatform => {
      const failure = new Error('Host became ready without a session token');
      let cleanupEntered!: () => void;
      const entered = new Promise<void>(resolve => {
        cleanupEntered = resolve;
      });
      let finishCleanup!: () => void;
      const cleanup = new Promise<void>(resolve => {
        finishCleanup = resolve;
      });
      jest.mocked(startDeviceSessionHostAsync).mockImplementationOnce(async (_ctx, options) => {
        options.onStartupError?.(failure);
        cleanupEntered();
        await cleanup;
        throw failure;
      });
      const running = Promise.resolve(
        createStartArgentRemoteSessionBuildFunction({} as CustomBuildContext).fn!(
          {
            logger: { info: jest.fn(), warn: jest.fn() },
            global: { runtimePlatform },
          } as unknown as BuildStepContext,
          {
            inputs: {
              package_version: { value: undefined },
              max_idle_time_minutes: { value: undefined },
            },
            outputs: {},
            env: {},
          } as never
        )
      );
      running.catch(() => {});
      try {
        await entered;
        jest.mocked(watchDeviceRunSessionStartup).mock.results[0].value.stop();
      } finally {
        finishCleanup();
      }
      await expect(running).rejects.toBe(failure);
      expect(uploadRemoteSessionConfigAsync).not.toHaveBeenCalled();
      expect(waitForDeviceRunSessionStoppedAsync).not.toHaveBeenCalled();
      expect(mockTunnelStopAsync).toHaveBeenCalledTimes(1);
    }
  );

  it('reports an early exit with output and stops Argent before opening tunnels', async () => {
    const stopError = new Error('drain timed out');
    const stopServer = jest.fn().mockRejectedValue(stopError);
    jest.mocked(spawnDetached).mockReturnValue({
      pid: 4242,
      getOutput: () => 'could not bind server port',
      getExitError: () => new Error('process exited with code 1'),
      stopAsync: stopServer,
    });
    const logger = { info: jest.fn(), warn: jest.fn() };
    const buildFunction = createStartArgentRemoteSessionBuildFunction({} as CustomBuildContext);
    await expect(
      buildFunction.fn!(
        {
          logger,
          global: { runtimePlatform: BuildRuntimePlatform.LINUX },
        } as unknown as BuildStepContext,
        {
          inputs: {
            package_version: { value: undefined },
            max_idle_time_minutes: { value: undefined },
          },
          outputs: {},
          env: {},
        } as never
      )
    ).rejects.toThrow(
      'Argent exited before becoming ready: process exited with code 1\nArgent tool-server output:\ncould not bind server port'
    );
    expect(stopServer).toHaveBeenCalledTimes(1);
    expect(logger.warn).toHaveBeenCalledWith(
      { err: stopError },
      'Could not stop the Argent tool-server during remote session teardown.'
    );
    expect(pollArgentArtifactsForUploadAsync).not.toHaveBeenCalled();
    expect(startNgrokTunnelAsync).not.toHaveBeenCalled();
    expect(uploadRemoteSessionConfigAsync).not.toHaveBeenCalled();
    expect(startArgentEventCollectionAsync).not.toHaveBeenCalled();
  });

  it('drains artifact polling and stops the tool-server when event collection cannot start', async () => {
    const collectionError = new Error('event collection failed');
    const stopError = new Error('drain timed out');
    let pollingFinished = false;
    jest
      .mocked(pollArgentArtifactsForUploadAsync)
      .mockImplementationOnce(async (_ctx, { signal }) => {
        await new Promise(resolve => signal.addEventListener('abort', resolve, { once: true }));
        pollingFinished = true;
      });
    jest.mocked(startArgentEventCollectionAsync).mockRejectedValueOnce(collectionError);
    const stopServer = jest.fn(async () => {
      expect(pollingFinished).toBe(true);
      throw stopError;
    });
    jest.mocked(spawnDetached).mockReturnValueOnce({
      pid: 4242,
      getOutput: () => '',
      getExitError: () => undefined,
      stopAsync: stopServer,
    });
    const logger = { info: jest.fn(), warn: jest.fn() };
    const buildFunction = createStartArgentRemoteSessionBuildFunction({} as CustomBuildContext);
    await expect(
      buildFunction.fn!(
        {
          logger,
          global: { runtimePlatform: BuildRuntimePlatform.LINUX },
        } as unknown as BuildStepContext,
        {
          inputs: {
            package_version: { value: undefined },
            max_idle_time_minutes: { value: undefined },
          },
          outputs: {},
          env: {},
        } as never
      )
    ).rejects.toBe(collectionError);
    expect(pollingFinished).toBe(true);
    expect(stopServer).toHaveBeenCalledTimes(1);
    expect(logger.warn).toHaveBeenCalledWith(
      { err: stopError },
      'Could not stop the Argent tool-server during remote session teardown.'
    );
    expect(startNgrokTunnelAsync).not.toHaveBeenCalled();
    expect(startDeviceSessionHostAsync).not.toHaveBeenCalled();
  });

  it.each(['preview', 'config', 'wait'])(
    'finishes the host and tools after %s fails',
    async phase => {
      const error = new Error(`${phase} failed`);
      if (phase === 'preview') {
        jest.mocked(startDeviceSessionHostAsync).mockResolvedValueOnce({
          openPreviewAsync: jest.fn().mockRejectedValue(error),
          getLastPreviewActivityAt: jest.fn(),
          finishAsync: mockPreviewStopAsync,
        });
      } else if (phase === 'config') {
        jest.mocked(uploadRemoteSessionConfigAsync).mockRejectedValueOnce(error);
      } else {
        jest.mocked(waitForDeviceRunSessionStoppedAsync).mockRejectedValueOnce(error);
      }
      const buildFunction = createStartArgentRemoteSessionBuildFunction({} as CustomBuildContext);
      await expect(
        buildFunction.fn!(
          {
            logger: { info: jest.fn(), warn: jest.fn() },
            global: { runtimePlatform: BuildRuntimePlatform.LINUX },
          } as unknown as BuildStepContext,
          {
            inputs: {
              package_version: { value: undefined },
              max_idle_time_minutes: { value: undefined },
            },
            outputs: {},
            env: {},
          } as never
        )
      ).rejects.toBe(error);
      expect(mockPreviewStopAsync).toHaveBeenCalledTimes(1);
      expect(mockTunnelStopAsync).toHaveBeenCalledTimes(1);
      expect(mockStopAsync).toHaveBeenCalledTimes(1);
      expect(jest.mocked(spawnDetached).mock.results[0].value.stopAsync).toHaveBeenCalledTimes(1);
    }
  );

  it.each([
    ['succeeded', false],
    ['failed', true],
  ])(
    'stops the host and tools when the tools tunnel cannot close and the session %s',
    async (_description, sessionFails) => {
      const closeError = new Error('ngrok close failed');
      const sessionError = new Error('session failed');
      mockTunnelStopAsync.mockRejectedValueOnce(closeError);
      if (sessionFails) {
        jest.mocked(waitForDeviceRunSessionStoppedAsync).mockRejectedValueOnce(sessionError);
      }
      const logger = { info: jest.fn(), warn: jest.fn() };
      const buildFunction = createStartArgentRemoteSessionBuildFunction({} as CustomBuildContext);
      // A stopped tunnel's proxy drops every connection, so its failure does not fail a session.
      const running = buildFunction.fn!(
        {
          logger,
          global: { runtimePlatform: BuildRuntimePlatform.LINUX },
        } as unknown as BuildStepContext,
        {
          inputs: {
            package_version: { value: undefined },
            max_idle_time_minutes: { value: undefined },
          },
          outputs: {},
          env: {},
        } as never
      );
      if (sessionFails) {
        await expect(running).rejects.toBe(sessionError);
      } else {
        await expect(running).resolves.toBeUndefined();
      }
      expect(mockTunnelStopAsync).toHaveBeenCalledTimes(1);
      expect(mockPreviewStopAsync).toHaveBeenCalledTimes(1);
      expect(mockStopAsync).toHaveBeenCalledTimes(1);
      expect(jest.mocked(spawnDetached).mock.results[0].value.stopAsync).toHaveBeenCalledTimes(1);
      expect(logger.warn).toHaveBeenCalledWith(
        { err: closeError },
        'Could not stop the Argent tunnel during remote session teardown.'
      );
      expect(jest.mocked(Sentry.capture).mock.calls).toEqual([
        [
          `Could not stop the Argent tunnel after the remote session ${sessionFails ? 'failed' : 'ended'}`,
          closeError,
          { level: 'warning' },
        ],
      ]);
    }
  );

  it('enables the event log flag, disables the video watermark, shares one path, and starts/stops the collector', async () => {
    const ctx = {} as unknown as CustomBuildContext;
    const buildFunction = createStartArgentRemoteSessionBuildFunction(ctx);

    await buildFunction.fn!(
      {
        logger: { info: jest.fn(), warn: jest.fn() },
        global: { runtimePlatform: BuildRuntimePlatform.LINUX },
      } as unknown as BuildStepContext,
      {
        inputs: {
          package_version: { value: undefined },
          max_idle_time_minutes: { value: undefined },
        },
        outputs: {},
        env: { EXISTING: 'value' },
      } as never
    );

    // (1) FFmpeg setup starts in the background before Argent setup.
    expect(ensureFfmpegInstalledOnceAsync).toHaveBeenCalledWith({
      runtimePlatform: BuildRuntimePlatform.LINUX,
      env: { EXISTING: 'value' },
      logger: expect.anything(),
    });
    expect(jest.mocked(ensureFfmpegInstalledOnceAsync).mock.invocationCallOrder[0]).toBeLessThan(
      jest.mocked(spawn).mock.invocationCallOrder[0]
    );

    // (2) The event log flag is enabled, before the tool-server is launched.
    const spawnCalls = jest.mocked(spawn).mock.calls;
    const enableEventLogIndex = spawnCalls.findIndex(
      ([command, args]) =>
        command === 'bun' &&
        Array.isArray(args) &&
        args[0] === 'x' &&
        args.includes('tool-server-event-log')
    );
    expect(enableEventLogIndex).toBeGreaterThanOrEqual(0);
    expect(jest.mocked(spawn).mock.invocationCallOrder[enableEventLogIndex]).toBeLessThan(
      jest.mocked(spawnDetached).mock.invocationCallOrder[0]
    );

    // (2b) The video watermark flag is disabled, before the tool-server is launched.
    const disableWatermarkIndex = spawnCalls.findIndex(
      ([command, args]) =>
        command === 'bun' &&
        Array.isArray(args) &&
        args[0] === 'x' &&
        args.includes('disable') &&
        args.includes('video-watermark')
    );
    expect(disableWatermarkIndex).toBeGreaterThanOrEqual(0);
    expect(jest.mocked(spawn).mock.invocationCallOrder[disableWatermarkIndex]).toBeLessThan(
      jest.mocked(spawnDetached).mock.invocationCallOrder[0]
    );

    // (3) The tool-server and the collector are pinned to the exact same event log path.
    const serverEnv = jest.mocked(spawnDetached).mock.calls[0][0].env;
    expect(serverEnv.ARGENT_EVENT_LOG).toBe(EXPECTED_EVENT_LOG_PATH);
    expect(serverEnv.ARGENT_EMULATOR_NO_WINDOW).toBe('1');
    expect(serverEnv.EXISTING).toBe('value');
    expect(jest.mocked(startArgentEventCollectionAsync).mock.calls[0][0]).toMatchObject({
      deviceRunSessionId: 'device-run-session-id',
      eventLogPath: EXPECTED_EVENT_LOG_PATH,
    });

    // (4) Collection starts (before we wait for the session to stop) and (5) is torn down
    // afterwards, exactly once.
    expect(startArgentEventCollectionAsync).toHaveBeenCalledTimes(1);
    expect(mockStopAsync).toHaveBeenCalledTimes(1);
    expect(jest.mocked(startArgentEventCollectionAsync).mock.invocationCallOrder[0]).toBeLessThan(
      jest.mocked(waitForDeviceRunSessionStoppedAsync).mock.invocationCallOrder[0]
    );
    expect(mockStopAsync.mock.invocationCallOrder[0]).toBeGreaterThan(
      jest.mocked(waitForDeviceRunSessionStoppedAsync).mock.invocationCallOrder[0]
    );
    expect(mockTunnelStopAsync).toHaveBeenCalledTimes(1);
    expect(startDeviceSessionHostAsync).toHaveBeenCalledWith(
      ctx,
      expect.objectContaining({ runtimePlatform: BuildRuntimePlatform.LINUX, disableShare: false })
    );
    expect(uploadRemoteSessionConfigAsync).toHaveBeenCalledWith(
      expect.objectContaining({
        remoteConfig: expect.objectContaining({
          webPreviewUrl: 'https://expo.dev/simulator-preview/preview-id',
          previewApiUrl: 'https://web-preview.tunnel.example.com',
        }),
      })
    );
    expect(mockPreviewStopAsync).toHaveBeenCalledTimes(1);
  });

  it('shares one screenshot copy queue, closed after both drains, that the job cancellation stops', async () => {
    const ctx = {} as CustomBuildContext;
    const events: string[] = [];
    const thumbnails = {
      addAsync: jest.fn(),
      skipCloseWait: jest.fn(),
      closeAsync: jest.fn(async () => {
        events.push('close copies');
      }),
    };
    const createThumbnails = jest
      .spyOn(screenshotThumbnails, 'createScreenshotThumbnails')
      .mockReturnValue(thumbnails);
    // The Argent drain times out first. It must not close the queue that the manual drain uses.
    jest.mocked(pollArgentArtifactsForUploadAsync).mockImplementationOnce(async (_ctx, options) => {
      await new Promise(resolve => setTimeout(resolve, 20));
      options.thumbnails?.skipCloseWait();
      events.push('Argent drain timed out');
    });
    mockPreviewStopAsync.mockImplementationOnce(async () => {
      await new Promise(resolve => setTimeout(resolve, 40));
      events.push('manual drain');
    });
    const job = new AbortController();
    await createStartArgentRemoteSessionBuildFunction(ctx).fn!(
      {
        logger: { info: jest.fn(), warn: jest.fn() },
        global: { runtimePlatform: BuildRuntimePlatform.LINUX },
      } as unknown as BuildStepContext,
      {
        inputs: {
          package_version: { value: undefined },
          max_idle_time_minutes: { value: undefined },
        },
        outputs: {},
        env: {},
        signal: job.signal,
      } as never
    );

    expect(createThumbnails).toHaveBeenCalledTimes(1);
    // The queue gets the job cancellation itself, not the signal that also ends normal polling.
    expect(createThumbnails).toHaveBeenCalledWith(
      ctx,
      expect.objectContaining({ runtimePlatform: BuildRuntimePlatform.LINUX, signal: job.signal })
    );
    expect(startDeviceSessionHostAsync).toHaveBeenCalledWith(
      ctx,
      expect.objectContaining({ thumbnails })
    );
    expect(pollArgentArtifactsForUploadAsync).toHaveBeenCalledWith(
      ctx,
      expect.objectContaining({ thumbnails })
    );
    expect(thumbnails.skipCloseWait).toHaveBeenCalledTimes(1);
    expect(thumbnails.closeAsync).toHaveBeenCalledTimes(1);
    expect(thumbnails.closeAsync).toHaveBeenCalledWith();
    expect(events).toEqual(['Argent drain timed out', 'manual drain', 'close copies']);
    createThumbnails.mockRestore();
  });

  it('passes public_preview=false to the session host', async () => {
    const ctx = {} as CustomBuildContext;
    const buildFunction = createStartArgentRemoteSessionBuildFunction(ctx);
    await buildFunction.fn!(
      {
        logger: { info: jest.fn(), warn: jest.fn() },
        global: { runtimePlatform: BuildRuntimePlatform.LINUX },
      } as unknown as BuildStepContext,
      {
        inputs: {
          package_version: { value: undefined },
          max_idle_time_minutes: { value: undefined },
          public_preview: { value: false },
          private_preview_url: { value: 'https://expo.dev/private-preview' },
        },
        outputs: {},
        env: {},
      } as never
    );
    expect(startDeviceSessionHostAsync).toHaveBeenCalledWith(
      ctx,
      expect.objectContaining({
        disableShare: true,
        privatePreviewUrl: 'https://expo.dev/private-preview',
      })
    );
  });

  it('passes frame_ancestors to the session host', async () => {
    const ctx = {} as CustomBuildContext;
    const buildFunction = createStartArgentRemoteSessionBuildFunction(ctx);
    await buildFunction.fn!(
      {
        logger: { info: jest.fn(), warn: jest.fn() },
        global: { runtimePlatform: BuildRuntimePlatform.LINUX },
      } as unknown as BuildStepContext,
      {
        inputs: {
          package_version: { value: undefined },
          max_idle_time_minutes: { value: undefined },
          frame_ancestors: { value: ['https://embed.example.test'] },
        },
        outputs: {},
        env: {},
      } as never
    );
    expect(startDeviceSessionHostAsync).toHaveBeenCalledWith(
      ctx,
      expect.objectContaining({ frameAncestors: ['https://embed.example.test'] })
    );
  });

  it('passes cors_origins to the session host', async () => {
    const ctx = {} as CustomBuildContext;
    const buildFunction = createStartArgentRemoteSessionBuildFunction(ctx);
    await buildFunction.fn!(
      {
        logger: { info: jest.fn(), warn: jest.fn() },
        global: { runtimePlatform: BuildRuntimePlatform.LINUX },
      } as unknown as BuildStepContext,
      {
        inputs: {
          package_version: { value: undefined },
          max_idle_time_minutes: { value: undefined },
          cors_origins: { value: ['https://app.example.test'] },
        },
        outputs: {},
        env: {},
      } as never
    );
    expect(startDeviceSessionHostAsync).toHaveBeenCalledWith(
      ctx,
      expect.objectContaining({ corsOrigins: ['https://app.example.test'] })
    );
  });

  it('continues the session when disabling the video watermark fails', async () => {
    const error = new Error('bun x failed');
    jest
      .mocked(spawn)
      .mockImplementation(
        (_command, args) =>
          (args.includes('video-watermark')
            ? Promise.reject(error)
            : Promise.resolve(undefined)) as never
      );
    const logger = { info: jest.fn(), warn: jest.fn() };
    const buildFunction = createStartArgentRemoteSessionBuildFunction({} as CustomBuildContext);

    await buildFunction.fn!(
      {
        logger,
        global: { runtimePlatform: BuildRuntimePlatform.LINUX },
      } as unknown as BuildStepContext,
      {
        inputs: {
          package_version: { value: undefined },
          max_idle_time_minutes: { value: undefined },
        },
        outputs: {},
        env: {},
      } as never
    );

    expect(logger.warn).toHaveBeenCalledWith(
      { err: error },
      expect.stringContaining('Could not disable the Argent video watermark')
    );
    expect(spawnDetached).toHaveBeenCalledTimes(1);
    expect(uploadRemoteSessionConfigAsync).toHaveBeenCalledTimes(1);
    expect(waitForDeviceRunSessionStoppedAsync).toHaveBeenCalledTimes(1);
  });

  it('resets the idle timer on preview input from the session host', async () => {
    const previewInputAt = new Date('2026-10-19T12:00:00Z');
    const host = await jest.mocked(startDeviceSessionHostAsync).getMockImplementation()!(
      {} as never,
      {} as never
    );
    jest.mocked(host.getLastPreviewActivityAt).mockReturnValue(previewInputAt);
    const buildFunction = createStartArgentRemoteSessionBuildFunction({} as CustomBuildContext);

    await buildFunction.fn!(
      {
        logger: { info: jest.fn(), warn: jest.fn() },
        global: { runtimePlatform: BuildRuntimePlatform.LINUX },
      } as unknown as BuildStepContext,
      {
        inputs: {
          package_version: { value: undefined },
          max_idle_time_minutes: { value: 5 },
        },
        outputs: {},
        env: {},
      } as never
    );

    const { idleTimeout } = jest.mocked(waitForDeviceRunSessionStoppedAsync).mock.calls[0][0];
    expect(idleTimeout?.maxIdleTimeMinutes).toBe(5);
    expect(idleTimeout?.getLastPreviewActivityAt?.()).toBe(previewInputAt);
  });

  it('redacts startup credentials and registers the state token for later output', async () => {
    const token = 'tool/server "secret"';
    await fs.promises.writeFile(
      path.join(ARGENT_STATE_DIR, 'tool-server-orchestration.json'),
      JSON.stringify({ port: 5678, pid: 9999, token })
    );
    const logger = { info: jest.fn(), warn: jest.fn() };
    jest.mocked(spawnDetached).mockImplementationOnce(options => {
      const output = createProcessOutput(options.logger, options.secrets);
      output.stdout.append(`argent link argent://${encodeURIComponent(token)}@127.0.0.1:5678\n`);
      return {
        pid: 4242,
        getOutput: output.getOutput,
        getExitError: () => undefined,
        stopAsync: async () => {
          output.stderr.append(`opaque ${token}\nencoded ${encodeURIComponent(token)}\n`);
          output.stderr.append(`escaped ${JSON.stringify(token).slice(1, -1)}\n`);
          output.finish();
        },
      };
    });
    const buildFunction = createStartArgentRemoteSessionBuildFunction({} as CustomBuildContext);
    await buildFunction.fn!(
      {
        logger,
        global: { runtimePlatform: BuildRuntimePlatform.LINUX },
      } as unknown as BuildStepContext,
      {
        inputs: {
          package_version: { value: undefined },
          max_idle_time_minutes: { value: undefined },
        },
        outputs: {},
        env: {},
      } as never
    );
    expect(logger.info).toHaveBeenCalledWith(
      { source: 'stdout' },
      'argent link argent://[REDACTED]@127.0.0.1:5678'
    );
    for (const label of ['opaque', 'encoded', 'escaped']) {
      expect(logger.info).toHaveBeenCalledWith({ source: 'stderr' }, `${label} [REDACTED]`);
    }
    expect(JSON.stringify(logger.info.mock.calls)).not.toContain('secret');
  });

  it('uses the warm Argent server and drains its artifacts before stopping the host', async () => {
    const ctx = {} as unknown as CustomBuildContext;
    const warmServer = { port: 3200 } as never;
    const warm = {
      device: { udid: 'WARM-UDID', name: 'iPhone 17' },
      claimedAtMs: 1234,
      argentEventLogPath: '/warm/argent-events',
      tools: { pid: 30, port: 3201, token: 'warm-token' },
    } as WarmIosSession;
    jest.mocked(createWarmDeviceSessionServer).mockReturnValue(warmServer);
    jest.mocked(runOnWarmIosSimulatorAsync).mockImplementation((_claim, run) => run(warm));
    let releaseArtifacts = () => {};
    const artifactsDrained = new Promise<void>(resolve => {
      releaseArtifacts = resolve;
    });
    let pollingStarted = () => {};
    const polling = new Promise<void>(resolve => {
      pollingStarted = resolve;
    });
    jest.mocked(pollArgentArtifactsForUploadAsync).mockImplementationOnce(async () => {
      pollingStarted();
      await artifactsDrained;
    });
    const buildFunction = createStartArgentRemoteSessionBuildFunction(ctx, { warm: true });
    expect(buildFunction.id).toBe('start_warm_argent_remote_session');
    if (!buildFunction.fn) {
      throw new Error('Expected the Argent session function.');
    }
    const running = buildFunction.fn(
      {
        logger: { info: jest.fn(), warn: jest.fn() },
        global: { runtimePlatform: BuildRuntimePlatform.DARWIN },
      } as unknown as BuildStepContext,
      {
        inputs: {
          package_version: { value: undefined },
          max_idle_time_minutes: { value: undefined },
          max_duration_seconds: { value: undefined },
        },
        outputs: {},
        env: {},
      } as never
    );
    try {
      await polling;
      await new Promise<void>(resolve => setImmediate(resolve));
      expect(waitForDeviceRunSessionStoppedAsync).toHaveBeenCalled();
      expect(mockPreviewStopAsync).not.toHaveBeenCalled();
    } finally {
      releaseArtifacts();
      await running;
    }
    expect(spawn).not.toHaveBeenCalled();
    expect(spawnDetached).not.toHaveBeenCalled();
    expect(startDeviceSessionHostAsync).toHaveBeenCalledWith(ctx, expect.anything(), warmServer);
    expect(startNgrokTunnelAsync).toHaveBeenCalledWith(expect.objectContaining({ port: 3201 }));
    expect(uploadRemoteSessionConfigAsync).toHaveBeenCalledWith(
      expect.objectContaining({
        remoteConfig: expect.objectContaining({ toolsAuthToken: 'warm-token' }),
      })
    );
    expect(startArgentEventCollectionAsync).toHaveBeenCalledWith(
      expect.objectContaining({
        eventLogPath: '/warm/argent-events',
        sessionStartedAtMs: warm.claimedAtMs,
      })
    );
    expect(mockPreviewStopAsync).toHaveBeenCalledTimes(1);
  });

  it('hands the launch inputs to serve-sim and announces them on an iOS session', async () => {
    const ctx = {} as unknown as CustomBuildContext;
    const logger = { info: jest.fn(), warn: jest.fn() };
    const buildFunction = createStartArgentRemoteSessionBuildFunction(ctx);

    await buildFunction.fn!(
      {
        logger,
        global: { runtimePlatform: BuildRuntimePlatform.DARWIN },
      } as unknown as BuildStepContext,
      {
        inputs: {
          package_version: { value: undefined },
          max_idle_time_minutes: { value: undefined },
          max_duration_seconds: { value: undefined },
          launch_app_identifier: { value: 'host.exp.Exponent' },
          launch_args: { value: ['-EXDevMenuIsOnboardingFinished', '1'] },
          open_url: { value: 'exp://127.0.0.1:8081' },
        },
        outputs: {},
        env: { EXISTING: 'value' },
      } as never
    );

    expect(startDeviceSessionHostAsync).toHaveBeenCalledWith(
      ctx,
      expect.objectContaining({
        runtimePlatform: BuildRuntimePlatform.DARWIN,
        launchAppIdentifier: 'host.exp.Exponent',
        launchArgs: ['-EXDevMenuIsOnboardingFinished', '1'],
        openUrl: 'exp://127.0.0.1:8081',
      })
    );
    expect(logger.info).toHaveBeenCalledWith(
      'serve-sim will launch host.exp.Exponent with arguments ' +
        '["-EXDevMenuIsOnboardingFinished","1"], then open exp://127.0.0.1:8081.'
    );
  });

  it('boots and prepares the downloaded app while Argent installation is pending, and closes the host if installation fails', async () => {
    let rejectInstall!: (error: Error) => void;
    let enteredInstall!: () => void;
    const installEntered = new Promise<void>(resolve => {
      enteredInstall = resolve;
    });
    jest.mocked(spawn).mockImplementationOnce(() => {
      enteredInstall();
      return new Promise((_resolve, reject) => {
        rejectInstall = reject;
      }) as never;
    });
    const buildFunction = createStartArgentRemoteSessionBuildFunction({} as CustomBuildContext);
    const running = buildFunction.fn!(
      {
        logger: { info: jest.fn(), warn: jest.fn() },
        global: { runtimePlatform: BuildRuntimePlatform.DARWIN },
      } as unknown as BuildStepContext,
      {
        inputs: {
          package_version: { value: undefined },
          max_idle_time_minutes: { value: undefined },
          device_identifier: { value: 'chosen-device' },
          install_app_path: { value: '/tmp/App.app' },
          launch_args: { value: ['--literal'] },
        },
        outputs: {},
        env: {},
      } as never
    );
    await installEntered;
    expect(readIosApplicationIdentifierAsync).toHaveBeenCalledWith({
      artifactPath: '/tmp/App.app',
      env: {},
    });
    expect(startDeviceSessionHostAsync).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({
        iosSimulatorUdid: 'SELECTED-IOS-UDID',
        installAppPath: '/tmp/App.app',
        launchAppIdentifier: 'dev.example.app',
        launchArgs: ['--literal'],
      })
    );
    const error = new Error('Argent install failed');
    rejectInstall(error);
    await expect(running).rejects.toBe(error);
    expect(mockPreviewStopAsync).toHaveBeenCalledTimes(1);
    expect(uploadRemoteSessionConfigAsync).not.toHaveBeenCalled();
  });

  it.each(['artifacts-list-endpoint', 'tool-server-event-log', 'video-watermark'])(
    'stops and drains the pending %s command when the concurrent host fails',
    async flag => {
      const hostError = new Error('serve-sim startup failed');
      const commandError = new Error('Argent command exited after cancellation');
      let failHost!: (error: Error) => void;
      let finishHostCleanup!: () => void;
      jest.mocked(startDeviceSessionHostAsync).mockImplementationOnce(
        async (_ctx, options) =>
          await new Promise((_resolve, reject) => {
            failHost = error => {
              options.onStartupError?.(error);
              finishHostCleanup = () => reject(error);
            };
          })
      );
      let failCommand!: (error: Error) => void;
      let commandStarted!: () => void;
      const commandEntered = new Promise<void>(resolve => {
        commandStarted = resolve;
      });
      const child = { pid: 4242, kill: jest.fn() };
      jest.mocked(spawn).mockImplementation((_command, args) => {
        if (!args.includes(flag)) {
          return Promise.resolve(undefined) as never;
        }
        const pending = new Promise((_resolve, reject) => {
          failCommand = reject;
        });
        commandStarted();
        return Object.assign(pending, { child }) as never;
      });
      const buildFunction = createStartArgentRemoteSessionBuildFunction({} as CustomBuildContext);
      const running = Promise.resolve(
        buildFunction.fn!(
          {
            logger: { info: jest.fn(), warn: jest.fn() },
            global: { runtimePlatform: BuildRuntimePlatform.DARWIN },
          } as unknown as BuildStepContext,
          {
            inputs: {
              package_version: { value: undefined },
              max_idle_time_minutes: { value: undefined },
              boot_simulator: { value: true },
            },
            outputs: {},
            env: {},
          } as never
        )
      );
      let settled = false;
      void running
        .finally(() => {
          settled = true;
        })
        .catch(() => {});
      try {
        await commandEntered;
        failHost(hostError);
        await new Promise(resolve => setImmediate(resolve));
        expect(killProcessGroup).toHaveBeenCalledWith(child, 'SIGKILL');
        expect(settled).toBe(false);
        expect(spawnDetached).not.toHaveBeenCalled();
        failCommand(commandError);
        await new Promise(resolve => setImmediate(resolve));
        expect(settled).toBe(false);
        finishHostCleanup();
        await expect(running).rejects.toBe(hostError);
        expect(spawnDetached).not.toHaveBeenCalled();
        expect(startNgrokTunnelAsync).not.toHaveBeenCalled();
        expect(uploadRemoteSessionConfigAsync).not.toHaveBeenCalled();
      } finally {
        failCommand?.(commandError);
        finishHostCleanup?.();
        await running.catch(() => {});
      }
    }
  );

  it('interrupts tool-server state polling and retains the original host error', async () => {
    await fs.promises.rm(path.join(ARGENT_STATE_DIR, 'tool-server-orchestration.json'));
    const hostError = new Error('serve-sim startup failed');
    let failHost!: (error: Error) => void;
    jest.mocked(startDeviceSessionHostAsync).mockImplementationOnce(
      async () =>
        await new Promise((_resolve, reject) => {
          failHost = reject;
        })
    );
    let pollingStarted!: () => void;
    const pollingEntered = new Promise<void>(resolve => {
      pollingStarted = resolve;
    });
    const getExitError = jest.fn<Error | undefined, []>(() => {
      pollingStarted();
      return undefined;
    });
    const stopServer = jest.fn().mockResolvedValue(undefined);
    jest.mocked(spawnDetached).mockReturnValueOnce({
      pid: 4242,
      getOutput: () => 'later controller diagnostic',
      getExitError,
      stopAsync: stopServer,
    });
    const buildFunction = createStartArgentRemoteSessionBuildFunction({} as CustomBuildContext);
    const running = Promise.resolve(
      buildFunction.fn!(
        {
          logger: { info: jest.fn(), warn: jest.fn() },
          global: { runtimePlatform: BuildRuntimePlatform.DARWIN },
        } as unknown as BuildStepContext,
        {
          inputs: {
            package_version: { value: undefined },
            max_idle_time_minutes: { value: undefined },
            boot_simulator: { value: true },
          },
          outputs: {},
          env: {},
        } as never
      )
    );
    void running.catch(() => {});
    try {
      await pollingEntered;
      failHost(hostError);
      await new Promise(resolve => setImmediate(resolve));
      const options = jest.mocked(startDeviceSessionHostAsync).mock.calls[0][1];
      expect(options.signal?.aborted).toBe(true);
      getExitError.mockReturnValue(new Error('later Argent exit'));
      await expect(running).rejects.toBe(hostError);
      expect(stopServer).toHaveBeenCalledTimes(1);
      expect(startArgentEventCollectionAsync).not.toHaveBeenCalled();
      expect(startNgrokTunnelAsync).not.toHaveBeenCalled();
      expect(uploadRemoteSessionConfigAsync).not.toHaveBeenCalled();
    } finally {
      getExitError.mockReturnValue(new Error('stop pending state poll'));
      await running.catch(() => {});
    }
  });

  it('keeps Argent setup concurrent but waits for the iOS host before opening tools', async () => {
    const host = await jest.mocked(startDeviceSessionHostAsync).getMockImplementation()!(
      {} as CustomBuildContext,
      {} as never
    );
    let releaseHost!: () => void;
    jest.mocked(startDeviceSessionHostAsync).mockReturnValueOnce(
      new Promise(resolve => {
        releaseHost = () => resolve(host);
      })
    );
    let stateReady!: () => void;
    const stateRead = new Promise<void>(resolve => {
      stateReady = resolve;
    });
    jest.mocked(isProcessDescendantOfAsync).mockImplementationOnce(async () => {
      stateReady();
      return true;
    });
    const buildFunction = createStartArgentRemoteSessionBuildFunction({} as CustomBuildContext);
    const running = Promise.resolve(
      buildFunction.fn!(
        {
          logger: { info: jest.fn(), warn: jest.fn() },
          global: { runtimePlatform: BuildRuntimePlatform.DARWIN },
        } as unknown as BuildStepContext,
        {
          inputs: {
            package_version: { value: undefined },
            max_idle_time_minutes: { value: undefined },
            boot_simulator: { value: true },
          },
          outputs: {},
          env: {},
        } as never
      )
    );
    try {
      await stateRead;
      await new Promise(resolve => setImmediate(resolve));
      expect(spawnDetached).toHaveBeenCalledTimes(1);
      expect(startArgentEventCollectionAsync).not.toHaveBeenCalled();
      expect(startNgrokTunnelAsync).not.toHaveBeenCalled();
      expect(uploadRemoteSessionConfigAsync).not.toHaveBeenCalled();
    } finally {
      releaseHost();
      await running;
    }
    expect(uploadRemoteSessionConfigAsync).toHaveBeenCalledTimes(1);
    expect(mockPreviewStopAsync).toHaveBeenCalledTimes(1);
  });

  it.each([BuildRuntimePlatform.DARWIN, BuildRuntimePlatform.LINUX])(
    'makes %s prepared setup commands cancellable',
    async runtimePlatform => {
      const buildFunction = createStartArgentRemoteSessionBuildFunction({} as CustomBuildContext);
      await buildFunction.fn!(
        {
          logger: { info: jest.fn(), warn: jest.fn() },
          global: { runtimePlatform },
        } as unknown as BuildStepContext,
        {
          inputs: {
            package_version: { value: undefined },
            max_idle_time_minutes: { value: undefined },
          },
          outputs: {},
          env: {},
        } as never
      );
      expect(spawn).toHaveBeenCalledTimes(3);
      for (const [, , options] of jest.mocked(spawn).mock.calls) {
        expect(options).toHaveProperty('detached', true);
        expect(options).not.toHaveProperty('signal');
      }
      expect(killProcessGroup).not.toHaveBeenCalled();
    }
  );

  it('fails before starting anything when a launch is asked for on Android', async () => {
    const ctx = {} as unknown as CustomBuildContext;
    const logger = { info: jest.fn(), warn: jest.fn() };
    const buildFunction = createStartArgentRemoteSessionBuildFunction(ctx);

    await expect(
      buildFunction.fn!(
        {
          logger,
          global: { runtimePlatform: BuildRuntimePlatform.LINUX },
        } as unknown as BuildStepContext,
        {
          inputs: {
            package_version: { value: undefined },
            max_idle_time_minutes: { value: undefined },
            max_duration_seconds: { value: undefined },
            launch_app_identifier: { value: 'host.exp.Exponent' },
          },
          outputs: {},
          env: {},
        } as never
      )
    ).rejects.toThrow('runs on linux');
    expect(spawn).not.toHaveBeenCalled();
  });

  it('declares the launch inputs', () => {
    const ctx = {} as unknown as CustomBuildContext;
    const buildFunction = createStartArgentRemoteSessionBuildFunction(ctx);
    const globalCtx = createGlobalContextMock();

    expect(
      buildFunction.inputProviders?.map(provider => provider(globalCtx, 'Test step').id)
    ).toEqual(
      expect.arrayContaining([
        'launch_app_identifier',
        'launch_args',
        'open_url',
        'public_preview',
        'private_preview_url',
      ])
    );
  });

  it('stops automation without waiting for recording upload', async () => {
    let release!: () => void;
    let stopped!: () => void;
    const pendingFinish = new Promise<void>(resolve => {
      release = resolve;
    });
    const toolStopped = new Promise<void>(resolve => {
      stopped = resolve;
    });
    mockPreviewStopAsync.mockReturnValueOnce(pendingFinish);
    const stopServer = jest.fn(async () => {
      stopped();
    });
    jest.mocked(spawnDetached).mockReturnValueOnce({
      pid: 4242,
      getOutput: () => '',
      getExitError: () => undefined,
      stopAsync: stopServer,
    });
    const buildFunction = createStartArgentRemoteSessionBuildFunction({} as CustomBuildContext);
    const running = buildFunction.fn!(
      {
        logger: { info: jest.fn(), warn: jest.fn() },
        global: { runtimePlatform: BuildRuntimePlatform.LINUX },
      } as unknown as BuildStepContext,
      {
        inputs: {
          package_version: { value: undefined },
          max_idle_time_minutes: { value: undefined },
        },
        outputs: {},
        env: {},
      } as never
    );
    try {
      await toolStopped;
      expect(mockTunnelStopAsync).toHaveBeenCalledTimes(1);
      expect(mockPreviewStopAsync).toHaveBeenCalledTimes(1);
      expect(stopServer).toHaveBeenCalledTimes(1);
    } finally {
      release();
      await running;
    }
  });

  it.each([false, true])(
    'inserts the Argent bootstrap and reuses its install for local egress (warm fallback: %s)',
    async warmFallback => {
      const readHandoff = jest.spyOn(localEgress, 'readLocalEgressHandoffAsync');
      const monitorEgress = jest
        .spyOn(localEgress, 'monitorLocalEgressAsync')
        .mockResolvedValue(undefined);
      const stopWarm = jest.spyOn(warmSimulator, 'stopWarmSimulatorAsync');
      if (warmFallback) {
        readHandoff.mockResolvedValue({
          port: 8899,
          url: 'https://proxy.example',
          token: 'test',
          fingerprint: 'test',
        });
        stopWarm.mockResolvedValue(undefined);
        jest
          .mocked(runOnWarmIosSimulatorAsync)
          .mockImplementationOnce(
            jest.requireActual('../../utils/warmDeviceSessionHost').runOnWarmIosSimulatorAsync
          );
      }
      const guardPath = '/w/bin/egress-guard.dylib';
      jest
        .mocked(resolveLocalEgressServeSimBootEnvironmentAsync)
        .mockResolvedValueOnce({ SERVE_SIM_ADDITIONAL_DYLIBS: guardPath });
      let installDir: string | undefined;
      jest.mocked(spawn).mockImplementation((async (
        command: string,
        args: string[],
        options: { cwd?: string }
      ) => {
        if (command === 'bun' && args[0] === 'add') {
          installDir = options.cwd!;
          const modules = path.join(installDir, 'node_modules');
          const dylibs = path.join(modules, '@swmansion', 'argent', 'dylibs');
          await fs.promises.mkdir(path.join(modules, '.bin'), { recursive: true });
          await fs.promises.mkdir(dylibs, { recursive: true });
          await fs.promises.writeFile(path.join(modules, '.bin', 'argent'), '');
          await fs.promises.writeFile(path.join(dylibs, 'libArgentInjectionBootstrap.dylib'), '');
        }
      }) as never);
      try {
        await createStartArgentRemoteSessionBuildFunction({} as CustomBuildContext, {
          warm: warmFallback,
        }).fn!(
          {
            logger: { info: jest.fn(), warn: jest.fn(), child: jest.fn().mockReturnThis() },
            global: { runtimePlatform: BuildRuntimePlatform.DARWIN },
          } as unknown as BuildStepContext,
          {
            inputs: {
              package_version: { value: '0.34.0' },
              max_idle_time_minutes: { value: undefined },
              ...(warmFallback ? {} : { boot_simulator: { value: true } }),
            },
            outputs: {},
            env: warmFallback ? { EAS_USE_WARM_SIMULATOR: '1' } : {},
          } as never
        );

        if (warmFallback) {
          expect(stopWarm).toHaveBeenCalledTimes(1);
        }
        expect(spawn).toHaveBeenCalledWith(
          'bun',
          ['add', '@swmansion/argent@0.34.0'],
          expect.objectContaining({ cwd: installDir })
        );
        const argentBin = path.join(installDir!, 'node_modules', '.bin', 'argent');
        const bootstrap = path.join(
          installDir!,
          'node_modules',
          '@swmansion',
          'argent',
          'dylibs',
          'libArgentInjectionBootstrap.dylib'
        );
        expect(startDeviceSessionHostAsync).toHaveBeenCalledWith(
          expect.anything(),
          expect.objectContaining({
            iosSimulatorUdid: 'SELECTED-IOS-UDID',
            bootEnv: { SERVE_SIM_ADDITIONAL_DYLIBS: `${guardPath}:${bootstrap}` },
          })
        );
        expect(spawn).toHaveBeenCalledWith(
          argentBin,
          ['enable', 'artifacts-list-endpoint'],
          expect.anything()
        );
        expect(spawnDetached).toHaveBeenCalledWith(
          expect.objectContaining({
            command: argentBin,
            args: ['server', 'start', '--port', '0', '--idle-timeout', '0', '--force'],
          })
        );
        expect(
          jest
            .mocked(spawn)
            .mock.calls.filter(([command]) => command === 'bun' || command === 'npx')
        ).toHaveLength(1);
      } finally {
        readHandoff.mockRestore();
        monitorEgress.mockRestore();
        stopWarm.mockRestore();
        if (installDir) {
          await fs.promises.rm(installDir, { recursive: true, force: true });
        }
      }
    }
  );

  it('reports Stop, not the killed install, when the session stops during the Argent install', async () => {
    jest
      .mocked(resolveLocalEgressServeSimBootEnvironmentAsync)
      .mockResolvedValueOnce({ SERVE_SIM_ADDITIONAL_DYLIBS: '/w/bin/egress-guard.dylib' });
    let installDir: string | undefined;
    let rejectInstall!: (error: Error) => void;
    let installStarted!: () => void;
    const installStartedPromise = new Promise<void>(resolve => {
      installStarted = resolve;
    });
    jest.mocked(spawn).mockImplementationOnce(((
      _command: string,
      _args: string[],
      options: { cwd?: string }
    ) => {
      installDir = options.cwd;
      installStarted();
      return Object.assign(
        new Promise<never>((_resolve, reject) => {
          rejectInstall = reject;
        }),
        { child: { pid: 12345 } }
      );
    }) as never);
    jest
      .mocked(killProcessGroup)
      .mockImplementationOnce(() => rejectInstall(new Error('exited with signal: SIGKILL')));
    const running = Promise.resolve(
      createStartArgentRemoteSessionBuildFunction({} as CustomBuildContext).fn!(
        {
          logger: { info: jest.fn(), warn: jest.fn() },
          global: { runtimePlatform: BuildRuntimePlatform.DARWIN },
        } as unknown as BuildStepContext,
        {
          inputs: {
            package_version: { value: undefined },
            max_idle_time_minutes: { value: undefined },
            boot_simulator: { value: true },
          },
          outputs: {},
          env: {},
        } as never
      )
    );
    running.catch(() => {});
    await installStartedPromise;
    expect(spawn).toHaveBeenCalledWith(
      'bun',
      ['add', '@swmansion/argent@latest'],
      expect.anything()
    );
    jest.mocked(watchDeviceRunSessionStartup).mock.results[0].value.stop();
    await expect(running).resolves.toBeUndefined();
    expect(killProcessGroup).toHaveBeenCalledTimes(1);
    expect(fs.existsSync(installDir!)).toBe(false);
    expect(startDeviceSessionHostAsync).not.toHaveBeenCalled();
    expect(spawnDetached).not.toHaveBeenCalled();
  });

  it('removes a failed Argent install and reports it as a SystemError', async () => {
    let installDir: string | undefined;
    const failure = new Error('exited with code 23');
    jest.mocked(spawn).mockImplementationOnce((async (
      _command: string,
      _args: string[],
      options: { cwd?: string }
    ) => {
      installDir = options.cwd;
      throw failure;
    }) as never);
    const error = await installArgentAsync({
      packageSpec: '@swmansion/argent@0.34.0',
      packageManager: PackageManager.BUN,
      env: {},
      logger: { info: jest.fn() } as never,
    }).catch(err => err);
    expect(error).toBeInstanceOf(SystemError);
    expect(error.message).toBe(
      'Could not install @swmansion/argent@0.34.0 with bun: exited with code 23'
    );
    expect(error.cause).toBe(failure);
    expect(fs.existsSync(installDir!)).toBe(false);
  });

  it('keeps the guard-only boot list and warns when Argent has no bootstrap library', async () => {
    const guardPath = '/w/bin/egress-guard.dylib';
    jest
      .mocked(resolveLocalEgressServeSimBootEnvironmentAsync)
      .mockResolvedValueOnce({ SERVE_SIM_ADDITIONAL_DYLIBS: guardPath });
    let installDir: string | undefined;
    jest.mocked(spawn).mockImplementationOnce((async (
      _command: string,
      _args: string[],
      options: { cwd?: string }
    ) => {
      installDir = options.cwd!;
      await fs.promises.mkdir(path.join(installDir, 'node_modules', '.bin'), { recursive: true });
      await fs.promises.writeFile(path.join(installDir, 'node_modules', '.bin', 'argent'), '');
    }) as never);
    const logger = { info: jest.fn(), warn: jest.fn(), child: jest.fn().mockReturnThis() };
    try {
      await createStartArgentRemoteSessionBuildFunction({} as CustomBuildContext).fn!(
        { logger, global: { runtimePlatform: BuildRuntimePlatform.DARWIN } } as never,
        {
          inputs: {
            package_version: { value: '0.34.0' },
            max_idle_time_minutes: { value: undefined },
            boot_simulator: { value: true },
          },
          outputs: {},
          env: {},
        } as never
      );
      expect(startDeviceSessionHostAsync).toHaveBeenCalledWith(
        expect.anything(),
        expect.objectContaining({ bootEnv: { SERVE_SIM_ADDITIONAL_DYLIBS: guardPath } })
      );
      expect(logger.warn).toHaveBeenCalledWith(
        expect.stringContaining('has no native devtools bootstrap library')
      );
      expect(spawnDetached).toHaveBeenCalledWith(
        expect.objectContaining({
          command: path.join(installDir!, 'node_modules', '.bin', 'argent'),
        })
      );
    } finally {
      await fs.promises.rm(installDir!, { recursive: true, force: true });
    }
  });

  it('installs Argent with a node_modules layout when Yarn is configured', async () => {
    let installDir: string | undefined;
    jest.mocked(spawn).mockImplementationOnce((async (
      _command: string,
      _args: string[],
      options: { cwd?: string }
    ) => {
      installDir = options.cwd!;
      await fs.promises.mkdir(path.join(installDir, 'node_modules', '.bin'), { recursive: true });
      await fs.promises.writeFile(path.join(installDir, 'node_modules', '.bin', 'argent'), '');
    }) as never);
    try {
      const install = await installArgentAsync({
        packageSpec: '@swmansion/argent@0.34.0',
        packageManager: PackageManager.YARN,
        env: { PATH: '/usr/bin' },
        logger: { info: jest.fn() } as never,
      });
      expect(spawn).toHaveBeenCalledWith(
        'yarn',
        ['add', '@swmansion/argent@0.34.0'],
        expect.objectContaining({ env: { PATH: '/usr/bin', YARN_NODE_LINKER: 'node-modules' } })
      );
      expect(install).toEqual({
        binPath: path.join(installDir!, 'node_modules', '.bin', 'argent'),
        bootstrapPath: undefined,
      });
    } finally {
      await fs.promises.rm(installDir!, { recursive: true, force: true });
    }
  });
});
