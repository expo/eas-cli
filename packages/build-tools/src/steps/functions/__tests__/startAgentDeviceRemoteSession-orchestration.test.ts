import { BuildRuntimePlatform } from '@expo/steps';
import spawn from '@expo/turtle-spawn';
import fetch from 'node-fetch';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { Readable } from 'node:stream';

import { testAimArtifacts } from '../../../__tests__/utils/aimArtifacts';
import { createGlobalContextMock } from '../../../__tests__/utils/context';
import { type CustomBuildContext } from '../../../customBuildContext';
import { pollAgentDeviceArtifactsForUploadAsync } from '../../utils/agentDeviceArtifacts';
import { startAgentDeviceEventCollectionAsync } from '../../utils/agentDeviceEvents';
import { reserveAimAsync, startAimAsync } from '../../utils/aim/session';
import { uploadDeviceRunSessionArtifactAsync } from '../../utils/deviceRunSessionArtifacts';
import * as screenshotThumbnails from '../../utils/deviceRunSessionScreenshotThumbnails';
import { startDeviceSessionHostAsync } from '../../utils/deviceSessionHost';
import { endDeviceAppsAsync } from '../../utils/endDeviceApps';
import {
  DeviceRunSessionStoppedError,
  getDeviceRunSessionIdOrThrow,
  getNgrokAuthtokenOrThrow,
  getNgrokTunnelDomainOrThrow,
  spawnDetached,
  startNgrokTunnelAsync,
  uploadRemoteSessionConfigAsync,
  waitForDeviceRunSessionStoppedAsync,
  waitForFileAsync,
} from '../../utils/remoteDeviceRunSession';
import { createProcessOutput } from '../../utils/processOutput';
import { type StartupTasks, createStartupTasks } from '../../utils/startupTasks';
import { createWarmDeviceSessionServer } from '../../utils/warmDeviceSessionHost';
import { type WarmIosSession } from '../../utils/warmIosSession';
import { downloadBuildAsync } from '../downloadBuild';
import { installBuildAsync } from '../installBuild';
import { launchApplicationAsync } from '../launchApplication';
import { runAgentDeviceRemoteSessionAsync } from '../startAgentDeviceRemoteSession';
import { createStartAgentDeviceSessionBuildFunction } from '../startAgentDeviceSession';

// The daemon entry path and the state directory are resolved from the home directory when
// the module loads, so point it at a temp home we can populate.
jest.mock('../../utils/endDeviceApps');
jest.mock('../../utils/aim/session');
jest.mock('../../utils/localEgress', () => ({
  ...jest.requireActual('../../utils/localEgress'),
  readLocalEgressHandoffAsync: jest.fn().mockResolvedValue(null),
  stopLocalEgressResourcesAsync: jest.fn(),
}));
jest.mock('../downloadBuild', () => ({ downloadBuildAsync: jest.fn() }));
jest.mock('../installBuild', () => ({ installBuildAsync: jest.fn() }));
jest.mock('../launchApplication', () => ({
  ...jest.requireActual('../launchApplication'),
  launchApplicationAsync: jest.fn(),
}));
jest.mock('node:os', () => {
  const actual = jest.requireActual('node:os');
  const actualPath = jest.requireActual('node:path');
  return {
    ...actual,
    homedir: () => actualPath.join(actual.tmpdir(), 'eas-agent-device-orchestration-home'),
  };
});
jest.mock('@expo/turtle-spawn', () => ({ __esModule: true, default: jest.fn() }));
jest.mock('../../../sentry');
jest.mock('../../utils/agentDeviceArtifacts', () => ({
  pollAgentDeviceArtifactsForUploadAsync: jest.fn(),
}));
jest.mock('../../utils/deviceRunSessionArtifacts', () => ({
  uploadDeviceRunSessionArtifactAsync: jest.fn(),
}));
jest.mock('../../utils/agentDeviceEvents', () => ({
  startAgentDeviceEventCollectionAsync: jest.fn(),
}));
jest.mock('../../utils/deviceSessionHost');
jest.mock('../../utils/warmDeviceSessionHost');
jest.mock('../../utils/remoteDeviceRunSession', () => ({
  ...jest.requireActual('../../utils/remoteDeviceRunSession'),
  getDeviceRunSessionIdOrThrow: jest.fn(),
  getNgrokAuthtokenOrThrow: jest.fn(),
  getNgrokTunnelDomainOrThrow: jest.fn(),
  spawnDetached: jest.fn(),
  startNgrokTunnelAsync: jest.fn(),
  uploadRemoteSessionConfigAsync: jest.fn(),
  waitForDeviceRunSessionStoppedAsync: jest.fn(),
  waitForFileAsync: jest.fn(),
}));

const TEST_HOME = path.join(os.tmpdir(), 'eas-agent-device-orchestration-home');
const DAEMON_ENTRY_PATH = path.join(
  TEST_HOME,
  '.bun/install/global/node_modules/agent-device/dist/src/internal/daemon.js'
);

const ctx = {} as unknown as CustomBuildContext;
const mockPreviewStopAsync = jest.fn();
const mockTunnelStopAsync = jest.fn();
const mockDaemonStopAsync = jest.fn();
const mockEventCollectionStopAsync = jest.fn();

type CaptureInputs = Parameters<typeof runAgentDeviceRemoteSessionAsync>[1]['capture'];
const NO_CAPTURE: CaptureInputs = { networkCapture: false, networkCaptureFields: [] };

/** Runs an Android session that is ready, or an iOS session with no application preparation. */
async function runAsync(
  logger: { info: jest.Mock; warn: jest.Mock; child: jest.Mock },
  runtimePlatform: BuildRuntimePlatform,
  options: Partial<Parameters<typeof runAgentDeviceRemoteSessionAsync>[1]> = {}
): Promise<void> {
  await runAgentDeviceRemoteSessionAsync(ctx, {
    env: {},
    logger: logger as never,
    runtimePlatform,
    sessionEnv: {
      deviceRunSessionId: 'device-run-session-id',
      ngrokTunnelDomain: 'tunnel.example.com',
      ngrokAuthtoken: 'ngrok-token',
    },
    packageVersion: undefined,
    maxIdleTimeMinutes: undefined,
    maxDurationSeconds: undefined,
    capture: NO_CAPTURE,
    tasks: createStartupTasks(logger as never, options.signal),
    device:
      runtimePlatform === BuildRuntimePlatform.DARWIN
        ? { iosSimulatorUdid: 'selected-udid', application: Promise.resolve() }
        : { booted: Promise.resolve(), ready: Promise.resolve() },
    ...options,
  });
}

describe('runAgentDeviceRemoteSessionAsync orchestration', () => {
  it('cleans up a stopped startup without starting live-session polling', async () => {
    const logger = { info: jest.fn(), warn: jest.fn(), child: jest.fn().mockReturnThis() };
    jest.mocked(uploadRemoteSessionConfigAsync).mockResolvedValueOnce('stopped');
    await runAsync(logger, BuildRuntimePlatform.DARWIN);
    expect(waitForDeviceRunSessionStoppedAsync).not.toHaveBeenCalled();
    expect(pollAgentDeviceArtifactsForUploadAsync).not.toHaveBeenCalled();
    expect(startAgentDeviceEventCollectionAsync).not.toHaveBeenCalled();
    expect(mockDaemonStopAsync).toHaveBeenCalled();
    expect(mockTunnelStopAsync).toHaveBeenCalled();
    expect(mockPreviewStopAsync).toHaveBeenCalled();
  });

  beforeEach(async () => {
    jest.clearAllMocks();

    jest.mocked(spawn).mockResolvedValue(undefined as never);
    jest.mocked(pollAgentDeviceArtifactsForUploadAsync).mockResolvedValue(undefined);
    jest.mocked(startAgentDeviceEventCollectionAsync).mockResolvedValue({
      stopAsync: mockEventCollectionStopAsync,
      getLastEventObservedAt: () => undefined,
    });
    jest.mocked(getDeviceRunSessionIdOrThrow).mockReturnValue('device-run-session-id');
    jest.mocked(getNgrokTunnelDomainOrThrow).mockReturnValue('tunnel.example.com');
    jest.mocked(getNgrokAuthtokenOrThrow).mockReturnValue('ngrok-token');
    jest.mocked(spawnDetached).mockReturnValue({
      pid: 4242,
      getOutput: () => '',
      getExitError: () => undefined,
      stopAsync: mockDaemonStopAsync,
    });
    jest.mocked(waitForFileAsync).mockResolvedValue({ port: 5678, token: 'daemon-token' });
    jest.mocked(startNgrokTunnelAsync).mockResolvedValue({
      url: 'https://agent-device-abc.tunnel.example.com',
      subdomainId: 'agent-device-abc',
      stopAsync: mockTunnelStopAsync,
    });
    const host = {
      openPreviewAsync: jest.fn().mockResolvedValue({
        previewPageUrl: 'https://expo.dev/simulator-preview/preview-id',
        apiUrl: 'https://web-preview.tunnel.example.com',
        closeAsync: jest.fn(),
      }),
      getLastPreviewActivityAt: jest.fn(),
      finishAsync: mockPreviewStopAsync,
    };
    jest.mocked(startDeviceSessionHostAsync).mockImplementation(async (_ctx, options) => {
      try {
        await options.application;
        options.signal?.throwIfAborted();
      } catch (error) {
        await mockPreviewStopAsync();
        throw error;
      }
      return host;
    });
    jest.mocked(uploadRemoteSessionConfigAsync).mockResolvedValue('started');
    jest.mocked(waitForDeviceRunSessionStoppedAsync).mockResolvedValue(undefined);

    await fs.promises.mkdir(path.dirname(DAEMON_ENTRY_PATH), { recursive: true });
    await fs.promises.writeFile(DAEMON_ENTRY_PATH, '');
  });

  afterEach(async () => {
    await fs.promises.rm(TEST_HOME, { recursive: true, force: true });
  });

  it('shares one screenshot copy queue and closes it after both screenshot drains', async () => {
    const logger = { info: jest.fn(), warn: jest.fn(), child: jest.fn().mockReturnThis() };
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
    // The agent-device drain times out first. It must not close the queue that the manual drain uses.
    jest
      .mocked(pollAgentDeviceArtifactsForUploadAsync)
      .mockImplementation(async (_ctx, options) => {
        await new Promise(resolve => setTimeout(resolve, 20));
        options.thumbnails?.skipCloseWait();
        events.push('agent-device drain timed out');
      });
    mockPreviewStopAsync.mockImplementationOnce(async () => {
      await new Promise(resolve => setTimeout(resolve, 40));
      events.push('manual drain');
    });
    const job = new AbortController();

    await runAsync(logger, BuildRuntimePlatform.LINUX, { signal: job.signal });

    expect(createThumbnails).toHaveBeenCalledTimes(1);
    expect(createThumbnails).toHaveBeenCalledWith(
      ctx,
      expect.objectContaining({ runtimePlatform: BuildRuntimePlatform.LINUX, signal: job.signal })
    );
    expect(startDeviceSessionHostAsync).toHaveBeenCalledWith(
      ctx,
      expect.objectContaining({ thumbnails })
    );
    expect(pollAgentDeviceArtifactsForUploadAsync).toHaveBeenCalledWith(
      ctx,
      expect.objectContaining({ thumbnails })
    );
    expect(thumbnails.skipCloseWait).toHaveBeenCalledTimes(1);
    expect(thumbnails.closeAsync).toHaveBeenCalledTimes(1);
    expect(thumbnails.closeAsync).toHaveBeenCalledWith();
    expect(events).toEqual(['agent-device drain timed out', 'manual drain', 'close copies']);
    createThumbnails.mockRestore();
  });

  it('reports the preview URL and tears every resource down', async () => {
    const logger = { info: jest.fn(), warn: jest.fn(), child: jest.fn().mockReturnThis() };

    await runAsync(logger, BuildRuntimePlatform.LINUX);

    expect(startDeviceSessionHostAsync).toHaveBeenCalledWith(
      ctx,
      expect.objectContaining({ runtimePlatform: BuildRuntimePlatform.LINUX, timeoutMs: 60_000 })
    );
    expect(uploadRemoteSessionConfigAsync).toHaveBeenCalledWith(
      expect.objectContaining({
        remoteConfig: expect.objectContaining({
          agentDeviceRemoteSessionUrl: 'https://agent-device-abc.tunnel.example.com',
          agentDeviceRemoteSessionToken: 'daemon-token',
          webPreviewUrl: 'https://expo.dev/simulator-preview/preview-id',
          previewApiUrl: 'https://web-preview.tunnel.example.com',
        }),
      })
    );
    expect(mockPreviewStopAsync).toHaveBeenCalledTimes(1);
    expect(mockTunnelStopAsync).toHaveBeenCalledTimes(1);
    expect(mockEventCollectionStopAsync).toHaveBeenCalledTimes(1);
    expect(mockDaemonStopAsync).toHaveBeenCalledTimes(1);
  });

  it('does not fail a session when only the agent-device tunnel cannot stop', async () => {
    const logger = { info: jest.fn(), warn: jest.fn(), child: jest.fn().mockReturnThis() };
    const tunnelError = new Error('Ngrok tunnel stop timed out after 4000ms.');
    mockTunnelStopAsync.mockRejectedValueOnce(tunnelError);

    await expect(runAsync(logger, BuildRuntimePlatform.LINUX)).resolves.toBeUndefined();

    expect(mockPreviewStopAsync).toHaveBeenCalledTimes(1);
    expect(mockDaemonStopAsync).toHaveBeenCalledTimes(1);
    expect(logger.warn).toHaveBeenCalledWith(
      { err: tunnelError },
      'Could not stop the agent-device tunnel during remote session teardown.'
    );
  });

  it.each([
    [
      BuildRuntimePlatform.DARWIN,
      {
        iosSimulatorUdid: 'selected-udid',
        application: Promise.resolve({
          installAppPath: '/tmp/App.app',
          launchAppIdentifier: 'com.example.archive',
        }),
      },
    ],
    [
      BuildRuntimePlatform.LINUX,
      { booted: Promise.resolve(), ready: Promise.resolve('com.example.archive') },
    ],
  ])(
    'reports the identifier of the app the %s device launched',
    async (runtimePlatform, device) => {
      const logger = { info: jest.fn(), warn: jest.fn(), child: jest.fn().mockReturnThis() };

      await runAsync(logger, runtimePlatform, { device });

      expect(uploadRemoteSessionConfigAsync).toHaveBeenCalledWith(
        expect.objectContaining({
          remoteConfig: expect.objectContaining({ applicationIdentifier: 'com.example.archive' }),
        })
      );
    }
  );

  it('uses the warm daemon after adoption and starts no daemon of its own', async () => {
    const logger = { info: jest.fn(), warn: jest.fn(), child: jest.fn().mockReturnThis() };
    const warmServer = { port: 3200 } as never;
    jest.mocked(createWarmDeviceSessionServer).mockReturnValue(warmServer);
    const warm = {
      claimedAtMs: 1234,
      agentDeviceStateDir: '/warm/agent',
      tools: { pid: 20, port: 4310, token: 'warm-token' },
    } as WarmIosSession;
    await runAgentDeviceRemoteSessionAsync(ctx, {
      env: {},
      logger: logger as never,
      runtimePlatform: BuildRuntimePlatform.DARWIN,
      sessionEnv: {
        deviceRunSessionId: 'device-run-session-id',
        ngrokTunnelDomain: 'tunnel.example.com',
        ngrokAuthtoken: 'ngrok-token',
      },
      packageVersion: undefined,
      maxIdleTimeMinutes: undefined,
      maxDurationSeconds: undefined,
      capture: NO_CAPTURE,
      tasks: createStartupTasks(logger as never),
      warm,
      device: { iosSimulatorUdid: 'UDID', application: Promise.resolve() },
    });
    expect(spawnDetached).not.toHaveBeenCalled();
    expect(startDeviceSessionHostAsync).toHaveBeenCalledWith(ctx, expect.anything(), warmServer);
    expect(startNgrokTunnelAsync).toHaveBeenCalledWith(expect.objectContaining({ port: 4310 }));
    expect(uploadRemoteSessionConfigAsync).toHaveBeenCalledWith(
      expect.objectContaining({
        remoteConfig: expect.objectContaining({ agentDeviceRemoteSessionToken: 'warm-token' }),
      })
    );
    expect(startAgentDeviceEventCollectionAsync).toHaveBeenCalledWith(
      expect.objectContaining({ stateDir: '/warm/agent', sessionStartedAtMs: warm.claimedAtMs })
    );
    expect(mockEventCollectionStopAsync).toHaveBeenCalledTimes(1);
    expect(mockPreviewStopAsync).toHaveBeenCalledTimes(1);
  });

  it.each([false, true])(
    'finishes the final artifact upload before stopping its owner (warm=%s)',
    async warm => {
      const logger = { info: jest.fn(), warn: jest.fn(), child: jest.fn().mockReturnThis() };
      const { pollAgentDeviceArtifactsForUploadAsync: pollActual } = jest.requireActual<
        typeof import('../../utils/agentDeviceArtifacts')
      >('../../utils/agentDeviceArtifacts');
      jest.mocked(pollAgentDeviceArtifactsForUploadAsync).mockImplementation(pollActual);
      const { Response } = jest.requireActual<typeof import('node-fetch')>('node-fetch');
      const artifacts: { id: string; filename: string }[] = [];
      let releaseUpload = () => {};
      const pendingUpload = new Promise<void>(resolve => {
        releaseUpload = resolve;
      });
      let markUploadStarted = () => {};
      const uploadStarted = new Promise<void>(resolve => {
        markUploadStarted = resolve;
      });
      jest.mocked(uploadDeviceRunSessionArtifactAsync).mockImplementationOnce(async () => {
        markUploadStarted();
        await pendingUpload;
      });
      let inventories = 0;
      jest.mocked(fetch).mockImplementation(async url => {
        if (String(url).endsWith('/artifacts')) {
          inventories += 1;
          return new Response(JSON.stringify({ artifacts }));
        }
        return new Response(Readable.from([Buffer.from('screenshot')]));
      });
      jest.mocked(waitForDeviceRunSessionStoppedAsync).mockImplementation(async () => {
        while (inventories === 0) {
          await new Promise(resolve => setTimeout(resolve, 5));
        }
        // The next periodic inventory is 5 seconds away, so only the final one can see this file.
        artifacts.push({ id: 'late', filename: 'late.png' });
      });

      const running = runAsync(
        logger,
        warm ? BuildRuntimePlatform.DARWIN : BuildRuntimePlatform.LINUX,
        {
          warm: warm
            ? ({
                agentDeviceStateDir: '/warm/agent',
                tools: { port: 4310, token: 'warm-token' },
              } as WarmIosSession)
            : undefined,
        }
      );
      try {
        await uploadStarted;
        expect(mockDaemonStopAsync).not.toHaveBeenCalled();
        if (warm) {
          expect(mockPreviewStopAsync).not.toHaveBeenCalled();
        }
      } finally {
        releaseUpload();
        await running;
      }

      expect(uploadDeviceRunSessionArtifactAsync).toHaveBeenCalledWith(
        ctx,
        expect.objectContaining({ artifactId: 'late', filename: 'late.png' })
      );
      expect(inventories).toBe(2);
      expect(mockPreviewStopAsync).toHaveBeenCalledTimes(1);
      expect(mockDaemonStopAsync).toHaveBeenCalledTimes(warm ? 0 : 1);
    }
  );

  it('stops the daemon when the final artifact drain fails', async () => {
    const logger = { info: jest.fn(), warn: jest.fn(), child: jest.fn().mockReturnThis() };
    const failure = new Error('drain failed');
    jest.mocked(pollAgentDeviceArtifactsForUploadAsync).mockRejectedValue(failure);

    await expect(runAsync(logger, BuildRuntimePlatform.LINUX)).rejects.toBe(failure);

    expect(pollAgentDeviceArtifactsForUploadAsync).toHaveBeenCalledWith(
      ctx,
      expect.objectContaining({ stopPollingSignal: expect.any(AbortSignal) })
    );
    expect(mockDaemonStopAsync).toHaveBeenCalledTimes(1);
  });

  it.each([false, true])(
    'stops the warm host after a failed drain (collector startup fails=%s)',
    async startupFails => {
      const logger = { info: jest.fn(), warn: jest.fn(), child: jest.fn().mockReturnThis() };
      const drainFailure = new Error('drain failed');
      const startupFailure = new Error('event collector failed');
      jest.mocked(pollAgentDeviceArtifactsForUploadAsync).mockRejectedValueOnce(drainFailure);
      if (startupFails) {
        jest.mocked(startAgentDeviceEventCollectionAsync).mockRejectedValueOnce(startupFailure);
      }
      await expect(
        runAsync(logger, BuildRuntimePlatform.DARWIN, {
          warm: {
            agentDeviceStateDir: '/warm/agent',
            tools: { port: 4310, token: 'warm-token' },
          } as WarmIosSession,
        })
      ).rejects.toBe(startupFails ? startupFailure : drainFailure);
      expect(mockPreviewStopAsync).toHaveBeenCalledTimes(1);
      expect(mockTunnelStopAsync).toHaveBeenCalledTimes(1);
      expect(mockDaemonStopAsync).not.toHaveBeenCalled();
      expect(logger.warn).toHaveBeenCalledWith(
        { err: drainFailure },
        'Could not stop the agent-device daemon during remote session teardown.'
      );
    }
  );

  it('cancels a warm upload and drains its poller before stopping the host', async () => {
    const logger = { info: jest.fn(), warn: jest.fn(), child: jest.fn().mockReturnThis() };
    const controller = new AbortController();
    const cancellation = new Error('job cancelled');
    const { pollAgentDeviceArtifactsForUploadAsync: pollActual } = jest.requireActual<
      typeof import('../../utils/agentDeviceArtifacts')
    >('../../utils/agentDeviceArtifacts');
    const pollingFinished = jest.fn();
    jest
      .mocked(pollAgentDeviceArtifactsForUploadAsync)
      .mockImplementation((...args) => pollActual(...args).finally(pollingFinished));
    const { Response } = jest.requireActual<typeof import('node-fetch')>('node-fetch');
    jest
      .mocked(fetch)
      .mockImplementation(async url =>
        String(url).endsWith('/artifacts')
          ? new Response(JSON.stringify({ artifacts: [{ id: 'active', filename: 'active.png' }] }))
          : new Response(Readable.from(['png']))
      );
    let markUploadStarted = () => {};
    const uploadStarted = new Promise<void>(resolve => {
      markUploadStarted = resolve;
    });
    jest
      .mocked(uploadDeviceRunSessionArtifactAsync)
      .mockImplementationOnce(async (_ctx, { signal }) => {
        markUploadStarted();
        await new Promise<void>((_resolve, reject) => {
          signal?.addEventListener('abort', () => reject(signal.reason), { once: true });
        });
      });
    jest.mocked(waitForDeviceRunSessionStoppedAsync).mockImplementationOnce(async () => {
      await uploadStarted;
      controller.abort(cancellation);
      throw cancellation;
    });
    await expect(
      runAsync(logger, BuildRuntimePlatform.DARWIN, {
        signal: controller.signal,
        warm: {
          agentDeviceStateDir: '/warm/agent',
          tools: { port: 4310, token: 'warm-token' },
        } as WarmIosSession,
      })
    ).rejects.toBe(cancellation);
    expect(pollingFinished).toHaveBeenCalledTimes(1);
    expect(pollingFinished.mock.invocationCallOrder[0]).toBeLessThan(
      mockPreviewStopAsync.mock.invocationCallOrder[0]
    );
    expect(mockPreviewStopAsync).toHaveBeenCalledTimes(1);
    expect(mockTunnelStopAsync).toHaveBeenCalledTimes(1);
    expect(mockDaemonStopAsync).not.toHaveBeenCalled();
  });

  it('redacts learned daemon credentials in arbitrary output and retained diagnostics', async () => {
    const logger = { info: jest.fn(), warn: jest.fn(), child: jest.fn().mockReturnThis() };
    const token = 'daemon secret/+';
    jest.mocked(waitForFileAsync).mockResolvedValue({ port: 5678, token });
    jest.mocked(startNgrokTunnelAsync).mockImplementation(async () => {
      const options = jest.mocked(spawnDetached).mock.calls[0][0];
      expect(options.secrets).toContain(token);
      const output = createProcessOutput(options.logger, options.secrets);
      output.stdout.append('unrecognized value: daemon sec');
      output.stdout.append('ret/+\n');
      output.stderr.append(`escaped value: ${encodeURIComponent(token)}\n`);
      expect(output.getOutput()).toBe(
        'unrecognized value: [REDACTED]\nescaped value: [REDACTED]\n'
      );
      return { url: 'https://daemon.test', subdomainId: 'daemon', stopAsync: mockTunnelStopAsync };
    });
    await runAsync(logger, BuildRuntimePlatform.DARWIN);
    expect(JSON.stringify(logger.info.mock.calls)).not.toContain(token);
    expect(JSON.stringify(logger.info.mock.calls)).not.toContain(encodeURIComponent(token));
  });

  it('resets the idle timer on preview input from the session host', async () => {
    const previewInputAt = new Date('2026-10-19T12:00:00Z');
    const logger = { info: jest.fn(), warn: jest.fn(), child: jest.fn().mockReturnThis() };
    const host = await jest.mocked(startDeviceSessionHostAsync).getMockImplementation()!(ctx, {
      application: Promise.resolve(),
    } as never);
    jest.mocked(host.getLastPreviewActivityAt).mockReturnValue(previewInputAt);

    await runAsync(logger, BuildRuntimePlatform.LINUX, { maxIdleTimeMinutes: 5 });

    const { idleTimeout } = jest.mocked(waitForDeviceRunSessionStoppedAsync).mock.calls[0][0];
    expect(idleTimeout?.maxIdleTimeMinutes).toBe(5);
    expect(idleTimeout?.getLastPreviewActivityAt?.()).toBe(previewInputAt);
  });

  it('hands network capture to serve-sim', async () => {
    const logger = { info: jest.fn(), warn: jest.fn(), child: jest.fn().mockReturnThis() };

    await runAsync(logger, BuildRuntimePlatform.DARWIN, {
      capture: { networkCapture: true, networkCaptureFields: ['header'] },
    });

    expect(startDeviceSessionHostAsync).toHaveBeenCalledWith(
      ctx,
      expect.objectContaining({ networkCapture: true, networkCaptureFields: ['header'] })
    );
  });

  it('hands a private preview choice to the session host', async () => {
    const logger = { info: jest.fn(), warn: jest.fn(), child: jest.fn().mockReturnThis() };
    await runAsync(logger, BuildRuntimePlatform.DARWIN, {
      disableShare: true,
      privatePreviewUrl: 'https://expo.dev/private-preview',
    });
    expect(startDeviceSessionHostAsync).toHaveBeenCalledWith(
      ctx,
      expect.objectContaining({
        disableShare: true,
        privatePreviewUrl: 'https://expo.dev/private-preview',
      })
    );
  });

  it('starts the session host without waiting for the agent-device daemon', async () => {
    const logger = { info: jest.fn(), warn: jest.fn(), child: jest.fn().mockReturnThis() };
    const sessionHost = await jest.mocked(startDeviceSessionHostAsync).getMockImplementation()!(
      ctx,
      {} as never
    );
    let markHostStarted!: () => void;
    const hostStarted = new Promise<void>(resolve => {
      markHostStarted = resolve;
    });
    jest.mocked(startDeviceSessionHostAsync).mockImplementation(async () => {
      markHostStarted();
      return sessionHost;
    });
    // The daemon credentials only appear after the session host started. A sequential
    // startup would wait here forever.
    jest.mocked(waitForFileAsync).mockImplementation(async () => {
      await hostStarted;
      return { port: 5678, token: 'daemon-token' };
    });

    await runAsync(logger, BuildRuntimePlatform.DARWIN);

    expect(uploadRemoteSessionConfigAsync).toHaveBeenCalledWith(
      expect.objectContaining({
        remoteConfig: expect.objectContaining({
          agentDeviceRemoteSessionUrl: 'https://agent-device-abc.tunnel.example.com',
          agentDeviceRemoteSessionToken: 'daemon-token',
          webPreviewUrl: 'https://expo.dev/simulator-preview/preview-id',
        }),
      })
    );
  });

  it('stops the daemon and its tunnel when the session host fails to start', async () => {
    const logger = { info: jest.fn(), warn: jest.fn(), child: jest.fn().mockReturnThis() };
    jest
      .mocked(startDeviceSessionHostAsync)
      .mockRejectedValue(new Error('serve-sim did not start'));

    await expect(runAsync(logger, BuildRuntimePlatform.DARWIN)).rejects.toThrow(
      'serve-sim did not start'
    );

    expect(uploadRemoteSessionConfigAsync).not.toHaveBeenCalled();
    // The failure aborts the daemon task, which then may not start its daemon or tunnel.
    // Whatever started is stopped.
    expect(mockDaemonStopAsync).toHaveBeenCalledTimes(jest.mocked(spawnDetached).mock.calls.length);
    expect(mockTunnelStopAsync).toHaveBeenCalledTimes(
      jest.mocked(startNgrokTunnelAsync).mock.calls.length
    );
  });

  it('stops the session host and the daemon when the daemon credentials never appear', async () => {
    const logger = { info: jest.fn(), warn: jest.fn(), child: jest.fn().mockReturnThis() };
    jest.mocked(waitForFileAsync).mockRejectedValue(new Error('no daemon credentials'));

    await expect(runAsync(logger, BuildRuntimePlatform.DARWIN)).rejects.toThrow(
      'no daemon credentials'
    );

    expect(uploadRemoteSessionConfigAsync).not.toHaveBeenCalled();
    expect(startNgrokTunnelAsync).not.toHaveBeenCalled();
    expect(mockPreviewStopAsync).toHaveBeenCalledTimes(1);
    expect(mockDaemonStopAsync).toHaveBeenCalledTimes(1);
  });

  describe('runAgentDeviceRemoteSessionAsync with a device that is still starting', () => {
    function deferred<T = void>(): {
      promise: Promise<T>;
      resolve: (value: T) => void;
      reject: (e: Error) => void;
    } {
      let resolve!: (value: T) => void;
      let reject!: (e: Error) => void;
      const promise = new Promise<T>((res, rej) => {
        resolve = res;
        reject = rej;
      });
      promise.catch(() => {});
      return { promise, resolve, reject };
    }

    type Device = Parameters<typeof runAgentDeviceRemoteSessionAsync>[1]['device'];
    function startSession(
      device: Device | ((tasks: StartupTasks) => Device),
      signal?: AbortSignal,
      onStarted?: () => Promise<void>
    ) {
      const logger = {
        info: jest.fn(),
        warn: jest.fn(),
        child: jest.fn().mockReturnThis(),
      } as never;
      const tasks = createStartupTasks(logger, signal);
      const sessionDevice = typeof device === 'function' ? device(tasks) : device;
      return runAgentDeviceRemoteSessionAsync(ctx, {
        env: {},
        logger,
        signal,
        runtimePlatform:
          'iosSimulatorUdid' in sessionDevice
            ? BuildRuntimePlatform.DARWIN
            : BuildRuntimePlatform.LINUX,
        sessionEnv: {
          deviceRunSessionId: 'device-run-session-id',
          ngrokTunnelDomain: 'tunnel.example.com',
          ngrokAuthtoken: 'ngrok-token',
        },
        packageVersion: undefined,
        maxIdleTimeMinutes: undefined,
        maxDurationSeconds: undefined,
        capture: NO_CAPTURE,
        tasks,
        device: sessionDevice,
        onStarted,
      });
    }

    async function flushAsync(): Promise<void> {
      for (let i = 0; i < 20; i++) {
        await new Promise(resolve => setImmediate(resolve));
      }
    }

    it('aborts parallel startup before host failure cleanup finishes', async () => {
      const failure = new Error('guard refused startup');
      const cleanup = deferred();
      const notified = deferred();
      let startupTasks!: StartupTasks;
      jest.mocked(startDeviceSessionHostAsync).mockImplementation(async (_ctx, options) => {
        options.onStartupError?.(failure);
        notified.resolve();
        await cleanup.promise;
        throw failure;
      });
      const session = startSession(tasks => {
        startupTasks = tasks;
        return { iosSimulatorUdid: 'selected-udid' };
      });
      const rejected = expect(session).rejects.toBe(failure);
      await notified.promise;
      expect(startupTasks.signal.aborted).toBe(true);
      expect(startupTasks.signal.reason).toBe(failure);
      expect(uploadRemoteSessionConfigAsync).not.toHaveBeenCalled();
      cleanup.resolve();
      await rejected;
    });

    function startAimSession(withApp: boolean) {
      const boot = deferred();
      const stopped = deferred();
      const daemonStarted = deferred();
      const env = {
        ANDROID_HOME: '/sdk',
        ANDROID_SDK_ROOT: '/sdk',
        ANDROID_SERIAL: '127.0.0.1:5641',
        EAS_AIM_SERIAL: '127.0.0.1:5641',
        EAS_AIM_VIDEO_SOCKET: '/work/data.aimctl/display.h264',
        PATH: '/sdk/platform-tools:/sdk/cmdline-tools/latest/bin:/usr/bin',
      };
      jest
        .mocked(reserveAimAsync)
        .mockResolvedValueOnce({ env } as Awaited<ReturnType<typeof reserveAimAsync>>);
      jest.mocked(startAimAsync).mockReturnValueOnce(boot.promise);
      jest
        .mocked(waitForDeviceRunSessionStoppedAsync)
        .mockImplementationOnce(async ({ signal }) => {
          signal!.addEventListener('abort', () => stopped.resolve(), { once: true });
          await stopped.promise;
        });
      jest.mocked(waitForFileAsync).mockImplementationOnce(async () => {
        daemonStarted.resolve();
        return { port: 5678, token: 'daemon-token' };
      });
      const global = createGlobalContextMock({
        runtimePlatform: BuildRuntimePlatform.DARWIN,
        staticContextContent: { job: {} },
      });
      const step = createStartAgentDeviceSessionBuildFunction(ctx).createBuildStepFromFunctionCall(
        global,
        {
          callInputs: {
            use_aim: true,
            aim_artifacts: testAimArtifacts,
            log_sources: ['device-logcat'],
            ...(withApp ? { application_archive_url: 'https://example.test/app.apk' } : {}),
          },
          env: {
            DEVICE_RUN_SESSION_ID: 'device-run-session-id',
            NGROK_AUTHTOKEN: 'ngrok-token',
            PATH: '/usr/bin',
          },
        }
      );
      const result = step.executeAsync();
      result.catch(() => {});
      return { result, boot, stopped, daemonStarted, env };
    }

    it('starts the daemon and download during AIM boot, then gates preview, install and readiness', async () => {
      const download = deferred<{ artifactPath: string }>();
      const launch = deferred();
      jest.mocked(downloadBuildAsync).mockReturnValueOnce(download.promise);
      jest.mocked(installBuildAsync).mockResolvedValueOnce({
        applicationIdentifier: 'com.example.app',
        activityName: '.Main',
      });
      jest.mocked(launchApplicationAsync).mockReturnValueOnce(launch.promise);
      const { result, boot, daemonStarted, env } = startAimSession(true);
      await daemonStarted.promise;
      expect(waitForDeviceRunSessionStoppedAsync).toHaveBeenCalledTimes(1);
      expect(startAimAsync).toHaveBeenCalledTimes(1);
      const [, options] = jest.mocked(startAimAsync).mock.calls[0];
      expect(options.logCapture.sources).toEqual(['device-logcat']);
      expect(options.env).not.toHaveProperty('NGROK_AUTHTOKEN');
      expect(downloadBuildAsync).toHaveBeenCalledWith(
        expect.objectContaining({ extensions: ['apk'], signal: options.signal })
      );
      const daemonEnv = jest.mocked(spawnDetached).mock.calls[0][0].env;
      expect(daemonEnv).toMatchObject(env);
      expect(daemonEnv).not.toHaveProperty('NGROK_AUTHTOKEN');
      download.resolve({ artifactPath: '/tmp/App.apk' });
      await flushAsync();
      expect(startNgrokTunnelAsync).toHaveBeenCalledTimes(1);
      expect(installBuildAsync).not.toHaveBeenCalled();
      expect(startDeviceSessionHostAsync).not.toHaveBeenCalled();
      expect(uploadRemoteSessionConfigAsync).not.toHaveBeenCalled();

      boot.resolve();
      await flushAsync();
      const deviceOptions = expect.objectContaining({
        runtimePlatform: BuildRuntimePlatform.DARWIN,
        env: expect.objectContaining(env),
      });
      expect(startDeviceSessionHostAsync).toHaveBeenCalledWith(ctx, deviceOptions);
      expect(installBuildAsync).toHaveBeenCalledWith(deviceOptions);
      expect(launchApplicationAsync).toHaveBeenCalledWith(deviceOptions);
      expect(uploadRemoteSessionConfigAsync).not.toHaveBeenCalled();
      launch.resolve();
      await result;
      expect(uploadRemoteSessionConfigAsync).toHaveBeenCalledWith(
        expect.objectContaining({
          remoteConfig: expect.objectContaining({ applicationIdentifier: 'com.example.app' }),
        })
      );
      expect(waitForDeviceRunSessionStoppedAsync).toHaveBeenCalledTimes(2);
      expect(endDeviceAppsAsync).toHaveBeenCalledWith(deviceOptions);
    });

    it('fails the session and stops the running daemon and tunnel when AIM video is unavailable', async () => {
      const failure = new Error('AIM video socket timed out');
      jest.mocked(startDeviceSessionHostAsync).mockRejectedValueOnce(failure);
      const { result, boot, daemonStarted } = startAimSession(false);
      await daemonStarted.promise;
      await flushAsync();
      expect(startNgrokTunnelAsync).toHaveBeenCalledTimes(1);

      boot.resolve();
      await expect(result).rejects.toThrow(failure.message);
      expect(uploadRemoteSessionConfigAsync).not.toHaveBeenCalled();
      expect(mockDaemonStopAsync).toHaveBeenCalledTimes(1);
      expect(mockTunnelStopAsync).toHaveBeenCalledTimes(1);
    });

    it.each(['stop', 'boot failure'])(
      'drains AIM and the daemon after %s without touching the unverified guest',
      async reason => {
        const { result, boot, stopped, daemonStarted } = startAimSession(false);
        await daemonStarted.promise;
        await flushAsync();
        const [, { signal }] = jest.mocked(startAimAsync).mock.calls[0];
        if (reason === 'stop') {
          stopped.resolve();
          await flushAsync();
          expect(signal.aborted).toBe(true);
          boot.reject(signal.reason);
          await expect(result).resolves.toBeUndefined();
        } else {
          boot.reject(new Error('AIM failed to boot'));
          await expect(result).rejects.toThrow('AIM failed to boot');
        }
        expect(waitForDeviceRunSessionStoppedAsync).toHaveBeenCalledTimes(1);
        expect(mockDaemonStopAsync).toHaveBeenCalledTimes(1);
        expect(mockTunnelStopAsync).toHaveBeenCalledTimes(1);
        expect(endDeviceAppsAsync).not.toHaveBeenCalled();
        expect(startDeviceSessionHostAsync).not.toHaveBeenCalled();
        expect(uploadRemoteSessionConfigAsync).not.toHaveBeenCalled();
      }
    );

    it('starts the daemon during the Android boot and the session host after it', async () => {
      const booted = deferred();
      const session = startSession({ booted: booted.promise, ready: booted.promise });
      await flushAsync();

      expect(spawnDetached).toHaveBeenCalledTimes(1);
      expect(startNgrokTunnelAsync).toHaveBeenCalledTimes(1);
      expect(startDeviceSessionHostAsync).not.toHaveBeenCalled();

      booted.resolve();
      await session;
      expect(startDeviceSessionHostAsync).toHaveBeenCalledTimes(1);
      expect(startDeviceSessionHostAsync).toHaveBeenCalledWith(
        ctx,
        expect.objectContaining({
          runtimePlatform: BuildRuntimePlatform.LINUX,
          timeoutMs: 60_000,
          iosSimulatorUdid: undefined,
        })
      );
      expect(uploadRemoteSessionConfigAsync).toHaveBeenCalledTimes(1);
    });

    it('preserves a failed download when aborting daemon installation rejects first', async () => {
      const failure = new Error('download failed: build not found');
      const installStarted = deferred();
      jest.mocked(spawn).mockImplementation((async (_command, _args, options) => {
        return await new Promise((_resolve, reject) => {
          options!.signal!.addEventListener(
            'abort',
            () => {
              const error = new Error('The operation was aborted');
              error.name = 'AbortError';
              reject(error);
            },
            { once: true }
          );
          installStarted.resolve();
        });
      }) as typeof spawn);
      jest.mocked(startDeviceSessionHostAsync).mockImplementation(async (_ctx, { signal }) => {
        return await new Promise((_resolve, reject) => {
          signal!.addEventListener(
            'abort',
            () => {
              setTimeout(() => reject(signal!.reason), 20);
            },
            { once: true }
          );
        });
      });
      const applicationReady = Promise.resolve();
      const session = startSession(tasks => {
        void tasks.run('build download', async () => {
          await installStarted.promise;
          throw failure;
        });
        return { iosSimulatorUdid: 'selected-udid', application: applicationReady };
      });
      await expect(session).rejects.toBe(failure);
      expect(uploadRemoteSessionConfigAsync).not.toHaveBeenCalled();
    });

    it('boots the host during download and releases startup only after preparation', async () => {
      const hostReady = deferred();
      const application = deferred<{
        installAppPath: string;
        launchAppIdentifier: string;
        launchArgs: string[];
        openUrl: string;
      }>();
      const host = await jest.mocked(startDeviceSessionHostAsync).getMockImplementation()!(
        ctx,
        {} as never
      );
      const release = jest.fn();
      jest
        .mocked(startDeviceSessionHostAsync)
        .mockClear()
        .mockImplementation(async (_ctx, options) => {
          release(await options.application);
          await hostReady.promise;
          return host;
        });
      const applicationReady = application.promise;
      const session = startSession({
        iosSimulatorUdid: 'selected-udid',
        application: applicationReady,
      });
      await flushAsync();
      expect(startDeviceSessionHostAsync).toHaveBeenCalledTimes(1);
      expect(release).not.toHaveBeenCalled();
      expect(uploadRemoteSessionConfigAsync).not.toHaveBeenCalled();
      const startup = {
        installAppPath: '/tmp/App.app',
        launchAppIdentifier: 'dev.example.app',
        launchArgs: ['--flag'],
        openUrl: 'example://screen',
      };
      application.resolve(startup);
      await flushAsync();
      expect(startDeviceSessionHostAsync).toHaveBeenCalledWith(
        ctx,
        expect.objectContaining({
          application: applicationReady,
          iosSimulatorUdid: 'selected-udid',
          timeoutMs: 60_000,
          signal: expect.any(AbortSignal),
        })
      );
      expect(release).toHaveBeenCalledWith(startup);
      expect(host.openPreviewAsync).not.toHaveBeenCalled();
      hostReady.resolve();
      await session;
      expect(uploadRemoteSessionConfigAsync).toHaveBeenCalledTimes(1);
      expect(mockPreviewStopAsync).toHaveBeenCalledTimes(1);
    });

    it('passes the guard boot environment with the startup installation and launch', async () => {
      const startup = {
        installAppPath: '/tmp/App.app',
        launchAppIdentifier: 'dev.example.app',
        launchArgs: ['--flag'],
        openUrl: 'example://screen',
      };
      const bootEnv = {
        SERVE_SIM_ADDITIONAL_DYLIBS: '/w/bin/egress-guard.dylib',
        SIMCTL_CHILD_EAS_EGRESS_GUARD_MODE: 'block',
        SIMCTL_CHILD_EAS_EGRESS_GUARD_LOG: '/tmp/egress-guard.log',
        SIMCTL_CHILD_HTTP_PROXY: 'http://127.0.0.1:8899',
      };
      await startSession({
        iosSimulatorUdid: 'guarded-udid',
        bootEnv,
        application: Promise.resolve(startup),
      });
      expect(startDeviceSessionHostAsync).toHaveBeenCalledWith(
        ctx,
        expect.objectContaining({
          application: expect.any(Promise),
          bootEnv,
          iosSimulatorUdid: 'guarded-udid',
        })
      );
      const hostOptions = jest.mocked(startDeviceSessionHostAsync).mock.calls[0][1];
      expect(hostOptions.bootEnv).toBe(bootEnv);
      expect(hostOptions.bootEnv).not.toHaveProperty('DYLD_INSERT_LIBRARIES');
      expect(hostOptions.bootEnv).not.toHaveProperty('SIMCTL_CHILD_DYLD_INSERT_LIBRARIES');
    });

    it('cleans up a host returned after cancellation without configuring the device', async () => {
      const hostReady = deferred();
      const controller = new AbortController();
      const host = await jest.mocked(startDeviceSessionHostAsync).getMockImplementation()!(
        ctx,
        {} as never
      );
      jest.mocked(startDeviceSessionHostAsync).mockImplementation(async () => {
        await hostReady.promise;
        return host;
      });
      const applicationReady = Promise.resolve();
      const session = startSession(
        { iosSimulatorUdid: 'selected-udid', application: applicationReady },
        controller.signal
      );
      const failure = expect(session).rejects.toThrow('cancelled');
      await flushAsync();
      controller.abort(new Error('cancelled'));
      hostReady.resolve();

      await failure;
      expect(host.openPreviewAsync).not.toHaveBeenCalled();
      expect(mockPreviewStopAsync).toHaveBeenCalledTimes(1);
      expect(mockDaemonStopAsync).toHaveBeenCalledTimes(1);
      expect(mockTunnelStopAsync).toHaveBeenCalledTimes(1);
      expect(uploadRemoteSessionConfigAsync).not.toHaveBeenCalled();
    });

    it('drains in-flight application preparation and stops the waiting host after cancellation', async () => {
      const controller = new AbortController();
      const appReady = deferred();
      const session = startSession(
        { iosSimulatorUdid: 'selected-udid', application: appReady.promise },
        controller.signal
      );
      const failure = expect(session).rejects.toThrow('cancelled');
      await flushAsync();
      controller.abort(new Error('cancelled'));
      await flushAsync();
      expect(mockPreviewStopAsync).not.toHaveBeenCalled();

      appReady.resolve();
      await failure;
      expect(mockPreviewStopAsync).toHaveBeenCalledTimes(1);
      expect(uploadRemoteSessionConfigAsync).not.toHaveBeenCalled();
    });

    it('does not report readiness when cancellation arrives during preview startup', async () => {
      const controller = new AbortController();
      const previewReady = deferred();
      const host = await jest.mocked(startDeviceSessionHostAsync).getMockImplementation()!(
        ctx,
        {} as never
      );
      const preview = await host.openPreviewAsync();
      jest.mocked(host.openPreviewAsync).mockImplementation(async () => {
        await previewReady.promise;
        return preview;
      });
      const session = startSession(
        { iosSimulatorUdid: 'selected-udid', application: Promise.resolve() },
        controller.signal
      );
      const failure = expect(session).rejects.toThrow('cancelled');
      await flushAsync();
      controller.abort(new Error('cancelled'));
      previewReady.resolve();

      await failure;
      expect(mockPreviewStopAsync).toHaveBeenCalledTimes(1);
      expect(uploadRemoteSessionConfigAsync).not.toHaveBeenCalled();
    });

    it('does not start resources for an already cancelled session', async () => {
      const controller = new AbortController();
      controller.abort(new Error('cancelled'));
      const applicationReady = Promise.resolve();

      await expect(
        startSession(
          { iosSimulatorUdid: 'selected-udid', application: applicationReady },
          controller.signal
        )
      ).rejects.toThrow('cancelled');
      expect(spawn).not.toHaveBeenCalled();
      expect(startDeviceSessionHostAsync).not.toHaveBeenCalled();
    });

    it('reports late host cleanup failure after startup Stop', async () => {
      const stopped = new DeviceRunSessionStoppedError('stopped during startup');
      const failed = new AggregateError([stopped, new Error('host cleanup failed')]);
      let entered!: () => void;
      const starting = new Promise<void>(resolve => {
        entered = resolve;
      });
      jest.mocked(startDeviceSessionHostAsync).mockImplementationOnce(async (_ctx, options) => {
        entered();
        return await new Promise((_resolve, reject) => {
          options.signal!.addEventListener('abort', () => setImmediate(() => reject(failed)), {
            once: true,
          });
        });
      });
      let tasks!: StartupTasks;
      const running = startSession(startup => {
        tasks = startup;
        return { booted: Promise.resolve(), ready: Promise.resolve() };
      });
      running.catch(() => {});
      await starting;
      tasks.abort(stopped);
      await expect(running).rejects.toBe(failed);
      expect(uploadRemoteSessionConfigAsync).not.toHaveBeenCalled();
    });

    it('drains resources and preserves the explicit startup Stop reason', async () => {
      const stopped = new DeviceRunSessionStoppedError('stopped during startup');
      let tasks!: StartupTasks;
      const session = startSession(startup => {
        tasks = startup;
        return { booted: Promise.resolve(), ready: tasks.untilAborted(new Promise(() => {})) };
      });
      session.catch(() => {});
      await flushAsync();
      tasks.abort(stopped);
      await expect(session).rejects.toBe(stopped);
      expect(uploadRemoteSessionConfigAsync).not.toHaveBeenCalled();
      expect(mockPreviewStopAsync).toHaveBeenCalledTimes(1);
      expect(mockDaemonStopAsync).toHaveBeenCalledTimes(1);
    });

    it('does not hide a teardown failure after an explicit startup Stop', async () => {
      const stopped = new DeviceRunSessionStoppedError('stopped during startup');
      const failed = new Error('daemon teardown failed');
      let tasks!: StartupTasks;
      const session = startSession(startup => {
        tasks = startup;
        return { booted: Promise.resolve(), ready: tasks.untilAborted(new Promise(() => {})) };
      });
      session.catch(() => {});
      await flushAsync();
      mockDaemonStopAsync.mockRejectedValueOnce(failed);
      tasks.abort(stopped);
      await expect(session).rejects.toBe(failed);
    });

    it('reports a startup Stop when only the agent-device tunnel cannot stop', async () => {
      const stopped = new DeviceRunSessionStoppedError('stopped during startup');
      let tasks!: StartupTasks;
      const session = startSession(startup => {
        tasks = startup;
        return { booted: Promise.resolve(), ready: tasks.untilAborted(new Promise(() => {})) };
      });
      session.catch(() => {});
      await flushAsync();
      mockTunnelStopAsync.mockRejectedValueOnce(new Error('tunnel stop timed out'));
      tasks.abort(stopped);
      await expect(session).rejects.toBe(stopped);
      expect(mockTunnelStopAsync).toHaveBeenCalledTimes(1);
    });

    it('retires startup monitoring after reporting and before lifetime waiting', async () => {
      const retired = deferred();
      const retiring = jest.fn(() => retired.promise);
      const session = startSession(
        { booted: Promise.resolve(), ready: Promise.resolve() },
        undefined,
        retiring
      );
      await flushAsync();
      expect(uploadRemoteSessionConfigAsync).toHaveBeenCalledTimes(1);
      expect(retiring).toHaveBeenCalledTimes(1);
      expect(waitForDeviceRunSessionStoppedAsync).not.toHaveBeenCalled();
      retired.resolve();
      await session;
      expect(waitForDeviceRunSessionStoppedAsync).toHaveBeenCalledTimes(1);
    });

    it('aborts a pending ready report when startup is stopped', async () => {
      const stopped = new DeviceRunSessionStoppedError('stopped during startup');
      let tasks!: StartupTasks;
      jest.mocked(uploadRemoteSessionConfigAsync).mockImplementation(
        async ({ signal }) =>
          new Promise((_resolve, reject) => {
            signal!.addEventListener('abort', () => reject(new Error('request aborted')), {
              once: true,
            });
          })
      );
      const session = startSession(startup => {
        tasks = startup;
        return { booted: Promise.resolve(), ready: Promise.resolve() };
      });
      session.catch(() => {});
      await flushAsync();
      expect(uploadRemoteSessionConfigAsync).toHaveBeenCalledWith(
        expect.objectContaining({ signal: tasks.signal })
      );
      tasks.abort(stopped);
      await expect(session).rejects.toBe(stopped);
      expect(startAgentDeviceEventCollectionAsync).not.toHaveBeenCalled();
    });

    it('starts the Android host before application readiness and waits before reporting ready', async () => {
      const ready = deferred();
      const session = startSession({ booted: Promise.resolve(), ready: ready.promise });
      await flushAsync();

      expect(startDeviceSessionHostAsync).toHaveBeenCalledTimes(1);
      expect(uploadRemoteSessionConfigAsync).not.toHaveBeenCalled();

      ready.resolve();
      await session;
      expect(startDeviceSessionHostAsync).toHaveBeenCalledTimes(1);
      expect(uploadRemoteSessionConfigAsync).toHaveBeenCalledTimes(1);
    });

    it('stops waiting for the Android boot when the daemon fails', async () => {
      jest.mocked(waitForFileAsync).mockRejectedValue(new Error('no daemon credentials'));
      const neverBooted = new Promise<void>(() => {});

      // In the combined step, `ready` stops waiting for the boot on an abort, like this.
      await expect(
        startSession(tasks => ({ booted: neverBooted, ready: tasks.untilAborted(neverBooted) }))
      ).rejects.toThrow('no daemon credentials');

      expect(startDeviceSessionHostAsync).not.toHaveBeenCalled();
      expect(mockDaemonStopAsync).toHaveBeenCalledTimes(1);
      expect(uploadRemoteSessionConfigAsync).not.toHaveBeenCalled();
    });

    it('cancels daemon installation and stops the Android host when the download fails', async () => {
      jest.mocked(spawn).mockImplementation(((
        command: string,
        args: string[],
        options?: { signal?: AbortSignal }
      ) =>
        command === 'bun' && args[0] === 'add'
          ? new Promise((_resolve, reject) => {
              options!.signal!.addEventListener('abort', () => reject(options!.signal!.reason));
            })
          : Promise.resolve(undefined)) as never);
      const ready = deferred();
      const session = startSession({ booted: Promise.resolve(), ready: ready.promise });
      await flushAsync();
      expect(startDeviceSessionHostAsync).toHaveBeenCalledTimes(1);

      ready.reject(new Error('download failed'));

      await expect(session).rejects.toThrow('download failed');
      expect(mockPreviewStopAsync).toHaveBeenCalledTimes(1);
      expect(spawnDetached).not.toHaveBeenCalled();
      expect(uploadRemoteSessionConfigAsync).not.toHaveBeenCalled();
    });

    it('stops the Android host, daemon and tunnel when the download fails', async () => {
      const ready = deferred();
      const session = startSession({ booted: Promise.resolve(), ready: ready.promise });
      await flushAsync();
      expect(startDeviceSessionHostAsync).toHaveBeenCalledTimes(1);
      ready.reject(new Error('download failed'));

      await expect(session).rejects.toThrow('download failed');
      expect(uploadRemoteSessionConfigAsync).not.toHaveBeenCalled();
      expect(mockDaemonStopAsync).toHaveBeenCalledTimes(1);
      expect(mockTunnelStopAsync).toHaveBeenCalledTimes(1);
      expect(mockPreviewStopAsync).toHaveBeenCalledTimes(1);
    });
  });
});
