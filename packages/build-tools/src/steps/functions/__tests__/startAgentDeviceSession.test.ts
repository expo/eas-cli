import { BuildRuntimePlatform, type BuildStepContext } from '@expo/steps';
import { UserError } from '@expo/eas-build-job';
import spawn from '@expo/turtle-spawn';

import { testAimArtifacts } from '../../../__tests__/utils/aimArtifacts';
import { createGlobalContextMock } from '../../../__tests__/utils/context';
import { type CustomBuildContext } from '../../../customBuildContext';
import { AndroidEmulatorLogRing } from '../../../utils/androidEmulatorLogCapture';
import { reserveAimAsync, startAimAsync } from '../../utils/aim/session';
import { watchUnexpectedAndroidEmulatorExit } from '../../utils/androidEmulatorExits';
import { getAndroidEmulatorLogCapture } from '../../utils/androidEmulatorLogs';
import { installEmulatorCaptureAsync } from '../../utils/emulatorCapture';
import { IosSimulatorUtils } from '../../../utils/IosSimulatorUtils';
import {
  readLocalEgressHandoffAsync,
  stopLocalEgressResourcesAsync,
} from '../../utils/localEgress';
import {
  resolveLocalEgressServeSimBootEnvironmentAsync,
  startLocalEgressGuardRelayAsync,
} from '../../utils/localEgressGuard';
import { waitForDeviceRunSessionStoppedAsync } from '../../utils/remoteDeviceRunSession';
import { downloadBuildAsync } from '../downloadBuild';
import { installBuildAsync } from '../installBuild';
import { readIosApplicationIdentifierAsync } from '../../utils/iosAppArtifact';
import { launchApplicationAsync } from '../launchApplication';
import {
  getAgentDeviceRemoteSessionEnvOrThrow,
  runAgentDeviceRemoteSessionAsync,
} from '../startAgentDeviceRemoteSession';
import { runOnWarmIosSimulatorAsync } from '../../utils/warmDeviceSessionHost';
import { createStartAgentDeviceSessionBuildFunction } from '../startAgentDeviceSession';
import { startAndroidEmulatorAsync } from '../startAndroidEmulator';
import { bootIosSimulatorAsync } from '../startIosSimulator';

jest.mock('../../utils/aim/session');
jest.mock('../../utils/endDeviceApps');
jest.mock('../../utils/localEgress', () => ({
  stopLocalEgressResourcesAsync: jest.fn().mockResolvedValue(undefined),
  readLocalEgressHandoffAsync: jest.fn().mockResolvedValue(null),
}));
jest.mock('../../utils/localEgressGuard', () => ({
  resolveLocalEgressServeSimBootEnvironmentAsync: jest.fn(),
  startLocalEgressGuardRelayAsync: jest.fn(),
}));
jest.mock('@expo/turtle-spawn');
jest.mock('../../utils/androidEmulatorLogs');
jest.mock('../../utils/emulatorCapture', () => ({
  ...jest.requireActual('../../utils/emulatorCapture'),
  installEmulatorCaptureAsync: jest.fn(),
}));
jest.mock('../../../utils/IosSimulatorUtils');
jest.mock('../../utils/remoteDeviceRunSession', () => ({
  ...jest.requireActual('../../utils/remoteDeviceRunSession'),
  waitForDeviceRunSessionStoppedAsync: jest.fn(),
}));
jest.mock('../startIosSimulator', () => ({
  ...jest.requireActual('../startIosSimulator'),
  bootIosSimulatorAsync: jest.fn(),
}));
jest.mock('../startAndroidEmulator', () => ({ startAndroidEmulatorAsync: jest.fn() }));
jest.mock('../../utils/warmDeviceSessionHost');
jest.mock('../downloadBuild', () => ({ downloadBuildAsync: jest.fn() }));
jest.mock('../installBuild', () => ({ installBuildAsync: jest.fn() }));
jest.mock('../../utils/iosAppArtifact', () => ({
  ...jest.requireActual('../../utils/iosAppArtifact'),
  readIosApplicationIdentifierAsync: jest.fn(),
}));
jest.mock('../launchApplication', () => ({
  ...jest.requireActual('../launchApplication'),
  launchApplicationAsync: jest.fn(),
}));
jest.mock('../startAgentDeviceRemoteSession', () => ({
  getAgentDeviceRemoteSessionEnvOrThrow: jest.fn(),
  runAgentDeviceRemoteSessionAsync: jest.fn(),
}));

const graphqlClient = { query: jest.fn() };
const ctx = { graphqlClient } as unknown as CustomBuildContext;
const sessionEnv = {
  deviceRunSessionId: 'device-run-session-id',
  ngrokTunnelDomain: 'tunnel.example.com',
  ngrokAuthtoken: 'ngrok-token',
};

type Device = Parameters<typeof runAgentDeviceRemoteSessionAsync>[1]['device'];
let deviceLaunch: unknown;

function runDevicePreparationAsync(device: Device): Promise<unknown> {
  return (
    'iosSimulatorUdid' in device ? (device.application ?? Promise.resolve()) : device.ready
  ).then(async launch => {
    deviceLaunch = launch;
    return launch;
  });
}

function deferred<T = void>(): {
  promise: Promise<T>;
  resolve: (value: T) => void;
  reject: (err: Error) => void;
} {
  let resolve!: (value: T) => void;
  let reject!: (err: Error) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  promise.catch(() => {});
  return { promise, resolve, reject };
}

async function flushAsync(): Promise<void> {
  for (let i = 0; i < 20; i++) {
    await new Promise(resolve => setImmediate(resolve));
  }
}

function runStep(
  runtimePlatform: BuildRuntimePlatform,
  inputValues: Record<string, unknown> = {},
  signal?: AbortSignal,
  stepCtx: CustomBuildContext = ctx,
  warm = false,
  env: NodeJS.ProcessEnv = {},
  logger = { info: jest.fn(), warn: jest.fn(), child: jest.fn().mockReturnThis() }
): Promise<void> {
  const buildFunction = createStartAgentDeviceSessionBuildFunction(stepCtx, { warm });
  const global = createGlobalContextMock({
    runtimePlatform,
    staticContextContent: { job: { secrets: { robotAccessToken: 'robot-token' } } },
  });
  const inputs = Object.fromEntries(
    (buildFunction.inputProviders ?? []).map(provider => {
      const input = provider(global, 'test');
      input.set(inputValues[input.id]);
      return [input.id, { value: input.rawValue }];
    })
  );
  return buildFunction.fn!(
    {
      logger,
      global,
    } as unknown as BuildStepContext,
    { inputs, outputs: {}, env, signal } as never
  ) as Promise<void>;
}

function sessionDevice(): Device {
  return jest.mocked(runAgentDeviceRemoteSessionAsync).mock.calls[0][1].device;
}

describe(createStartAgentDeviceSessionBuildFunction, () => {
  function mockStalledDownload(): { aborted: () => boolean; settled: () => boolean } {
    let aborted = false;
    let settled = false;
    jest.mocked(downloadBuildAsync).mockImplementation(
      ({ signal }) =>
        new Promise((_resolve, reject) => {
          signal!.addEventListener('abort', () => {
            aborted = true;
            // Settles a bit later, like a request that winds down.
            setImmediate(() => {
              settled = true;
              reject(new Error('The user aborted a request.'));
            });
          });
        })
    );
    return { aborted: () => aborted, settled: () => settled };
  }

  beforeEach(() => {
    jest
      .mocked(getAndroidEmulatorLogCapture)
      .mockImplementation(
        jest.requireActual('../../utils/androidEmulatorLogs').getAndroidEmulatorLogCapture
      );
    deviceLaunch = undefined;
    jest.clearAllMocks();
    jest.mocked(resolveLocalEgressServeSimBootEnvironmentAsync).mockResolvedValue(null);
    jest.mocked(startLocalEgressGuardRelayAsync).mockResolvedValue(undefined);
    jest.mocked(IosSimulatorUtils.getDeviceAsync).mockResolvedValue({ state: 'Shutdown' } as never);
    jest.mocked(spawn).mockResolvedValue({ stdout: '' } as never);
    jest.mocked(IosSimulatorUtils.resolveUdidAsync).mockResolvedValue('selected-udid' as never);
    jest
      .mocked(IosSimulatorUtils.getAvailableDevicesAsync)
      .mockResolvedValue([{ name: 'iPhone 17', udid: 'SELECTED-UDID' }] as never);
    jest.mocked(getAgentDeviceRemoteSessionEnvOrThrow).mockReturnValue(sessionEnv);
    jest.mocked(waitForDeviceRunSessionStoppedAsync).mockImplementation(async ({ signal }) => {
      if (!signal?.aborted) {
        await new Promise<void>(resolve =>
          signal?.addEventListener('abort', () => resolve(), { once: true })
        );
      }
    });
    jest
      .mocked(runAgentDeviceRemoteSessionAsync)
      .mockImplementation(async (_ctx, { device, tasks }) => {
        await tasks.untilAborted(runDevicePreparationAsync(device));
      });
    jest.mocked(bootIosSimulatorAsync).mockResolvedValue({
      deviceIdentifier: 'iPhone 17' as never,
      udid: 'udid' as never,
      displayName: 'iPhone 17',
    });
    jest.mocked(startAndroidEmulatorAsync).mockResolvedValue({
      serialId: 'emulator-5554' as never,
      emulatorPromise: Promise.resolve(),
      shouldAdjustAnimationScale: true,
    });
    jest
      .mocked(installBuildAsync)
      .mockResolvedValue({ applicationIdentifier: 'dev.example.app', activityName: '.Main' });
    jest.mocked(launchApplicationAsync).mockResolvedValue(undefined);
    jest.mocked(readIosApplicationIdentifierAsync).mockResolvedValue('dev.example.app');
  });

  it.each([false, true])(
    'observes Stop during warm claim and preserves cleanup failure=%s',
    async failCleanup => {
      const stopped = deferred();
      jest.mocked(waitForDeviceRunSessionStoppedAsync).mockReturnValue(stopped.promise);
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
      const running = runStep(BuildRuntimePlatform.DARWIN, {}, undefined, ctx, true);
      running.catch(() => {});
      await claiming;
      stopped.resolve();
      if (failCleanup) {
        await expect(running).rejects.toMatchObject({ errors: expect.arrayContaining([cleanup]) });
      } else {
        await expect(running).resolves.toBeUndefined();
      }
      expect(runAgentDeviceRemoteSessionAsync).not.toHaveBeenCalled();
    }
  );

  it('reserves and boots its own AIM target even with an inherited serial', async () => {
    const env = { EAS_AIM_SERIAL: '127.0.0.1:5641', ANDROID_SERIAL: '127.0.0.1:5641' };
    const reservation = { env } as Awaited<ReturnType<typeof reserveAimAsync>>;
    jest.mocked(reserveAimAsync).mockResolvedValueOnce(reservation);
    const boot = deferred();
    jest.mocked(startAimAsync).mockReturnValueOnce(boot.promise);
    const step = runStep(
      BuildRuntimePlatform.DARWIN,
      { use_aim: true, aim_artifacts: testAimArtifacts, install_app_path: '/tmp/App.apk' },
      undefined,
      ctx,
      false,
      { EAS_AIM_SERIAL: '127.0.0.1:5000', ANDROID_SERIAL: '127.0.0.1:5000' }
    );
    await flushAsync();
    expect(startAimAsync).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({ reservation, artifacts: testAimArtifacts })
    );
    expect(installBuildAsync).not.toHaveBeenCalled();
    expect(startAndroidEmulatorAsync).not.toHaveBeenCalled();
    expect(IosSimulatorUtils.resolveUdidAsync).not.toHaveBeenCalled();
    boot.resolve();
    await step;
    expect(installBuildAsync).toHaveBeenCalledWith(
      expect.objectContaining({ artifactPath: '/tmp/App.apk', env: expect.objectContaining(env) })
    );
  });

  it('requires the AIM downloads before reserving a device or starting the daemon', async () => {
    await expect(runStep(BuildRuntimePlatform.DARWIN, { use_aim: true })).rejects.toThrow(
      'aim_artifacts'
    );
    expect(reserveAimAsync).not.toHaveBeenCalled();
    expect(runAgentDeviceRemoteSessionAsync).not.toHaveBeenCalled();
  });

  it('rejects AIM on Linux, in warm sessions and with local egress before starting any work', async () => {
    const inputs = { use_aim: true, build_id: 'build-id' };
    await expect(runStep(BuildRuntimePlatform.LINUX, inputs)).rejects.toThrow(
      'Apple Silicon macOS worker'
    );
    await expect(
      runStep(BuildRuntimePlatform.DARWIN, inputs, undefined, ctx, true)
    ).rejects.toThrow('Warm sessions require');
    jest.mocked(readLocalEgressHandoffAsync).mockResolvedValueOnce({
      url: 'https://example.test',
      token: 'fixture',
      fingerprint: 'fixture',
      port: 1234,
    });
    await expect(runStep(BuildRuntimePlatform.DARWIN, inputs)).rejects.toThrow(
      'Local egress requires'
    );
    expect(reserveAimAsync).not.toHaveBeenCalled();
    expect(runOnWarmIosSimulatorAsync).not.toHaveBeenCalled();
    expect(runAgentDeviceRemoteSessionAsync).not.toHaveBeenCalled();
    expect(downloadBuildAsync).not.toHaveBeenCalled();
  });

  it('hands guarded iOS boot to serve-sim and starts reporting before host startup', async () => {
    const bootEnv = {
      SERVE_SIM_ADDITIONAL_DYLIBS: '/w/bin/egress-guard.dylib',
      SIMCTL_CHILD_EAS_EGRESS_GUARD_MODE: 'block',
      SIMCTL_CHILD_http_proxy: 'http://127.0.0.1:8899',
    };
    jest.mocked(resolveLocalEgressServeSimBootEnvironmentAsync).mockResolvedValue(bootEnv);
    await runStep(BuildRuntimePlatform.DARWIN, {
      install_app_path: '/tmp/App.app',
      launch_args: ['-flag'],
      open_url: 'exp://example.test',
    });
    expect(startLocalEgressGuardRelayAsync).toHaveBeenCalledTimes(1);
    expect(jest.mocked(startLocalEgressGuardRelayAsync).mock.invocationCallOrder[0]).toBeLessThan(
      jest.mocked(runAgentDeviceRemoteSessionAsync).mock.invocationCallOrder[0]
    );
    expect(bootIosSimulatorAsync).not.toHaveBeenCalled();

    expect(runAgentDeviceRemoteSessionAsync).toHaveBeenCalledTimes(1);
    const device = sessionDevice();
    expect(device).toEqual({
      iosSimulatorUdid: 'SELECTED-UDID',
      bootEnv,
      application: expect.any(Promise),
    });
    expect(spawn).not.toHaveBeenCalled();
    expect(readIosApplicationIdentifierAsync).toHaveBeenCalledWith({
      artifactPath: '/tmp/App.app',
      env: {},
    });
    expect(installBuildAsync).not.toHaveBeenCalled();
    expect(launchApplicationAsync).not.toHaveBeenCalled();
    expect(deviceLaunch).toEqual({
      installAppPath: '/tmp/App.app',
      launchAppIdentifier: 'dev.example.app',
      launchArgs: ['-flag'],
      openUrl: 'exp://example.test',
    });
  });

  it('shuts down only the selected guarded Booted device before host startup', async () => {
    jest.mocked(resolveLocalEgressServeSimBootEnvironmentAsync).mockResolvedValue({
      SERVE_SIM_ADDITIONAL_DYLIBS: '/w/bin/egress-guard.dylib',
    });
    jest.mocked(IosSimulatorUtils.getDeviceAsync).mockResolvedValue({ state: 'Booted' } as never);
    await runStep(BuildRuntimePlatform.DARWIN);
    expect(IosSimulatorUtils.getDeviceAsync).toHaveBeenCalledWith({
      udid: 'SELECTED-UDID',
      env: {},
    });
    expect(spawn).toHaveBeenCalledTimes(1);
    expect(spawn).toHaveBeenCalledWith('xcrun', ['simctl', 'shutdown', 'SELECTED-UDID'], {
      env: {},
      logger: expect.any(Object),
      signal: expect.any(AbortSignal),
    });
    expect(jest.mocked(spawn).mock.invocationCallOrder[0]).toBeLessThan(
      jest.mocked(runAgentDeviceRemoteSessionAsync).mock.invocationCallOrder[0]
    );
  });

  it('fails before app installation or host startup when guarded device shutdown fails', async () => {
    jest.mocked(resolveLocalEgressServeSimBootEnvironmentAsync).mockResolvedValue({
      SERVE_SIM_ADDITIONAL_DYLIBS: '/w/bin/egress-guard.dylib',
    });
    jest.mocked(IosSimulatorUtils.getDeviceAsync).mockResolvedValue({ state: 'Booted' } as never);
    jest.mocked(spawn).mockRejectedValue(new Error('shutdown failed'));
    await expect(
      runStep(BuildRuntimePlatform.DARWIN, { install_app_path: '/tmp/App.app' })
    ).rejects.toThrow('shutdown failed');

    expect(runAgentDeviceRemoteSessionAsync).not.toHaveBeenCalled();
    expect(stopLocalEgressResourcesAsync).toHaveBeenCalledTimes(1);
  });

  it('treats Stop during guarded device shutdown as normal cancellation', async () => {
    const stopped = deferred();
    jest.mocked(waitForDeviceRunSessionStoppedAsync).mockReturnValue(stopped.promise);
    jest.mocked(resolveLocalEgressServeSimBootEnvironmentAsync).mockResolvedValue({
      SERVE_SIM_ADDITIONAL_DYLIBS: '/w/bin/egress-guard.dylib',
    });
    jest.mocked(IosSimulatorUtils.getDeviceAsync).mockResolvedValue({ state: 'Booted' } as never);
    jest.mocked(spawn).mockImplementation(
      (_command, _args, options) =>
        new Promise((_resolve, reject) => {
          options!.signal!.addEventListener('abort', () => reject(new Error('shutdown aborted')), {
            once: true,
          });
        }) as ReturnType<typeof spawn>
    );
    const step = runStep(BuildRuntimePlatform.DARWIN, { build_id: 'build-id' });
    step.catch(() => {});
    await flushAsync();
    expect(spawn).toHaveBeenCalled();
    stopped.resolve();
    await expect(step).resolves.toBeUndefined();
    expect(downloadBuildAsync).not.toHaveBeenCalled();
    expect(runAgentDeviceRemoteSessionAsync).not.toHaveBeenCalled();
    expect(startLocalEgressGuardRelayAsync).not.toHaveBeenCalled();
    expect(stopLocalEgressResourcesAsync).toHaveBeenCalledTimes(1);
  });

  it('provides Simulator preparation and local app startup options to the remote session', async () => {
    const hostReady = deferred();
    jest.mocked(resolveLocalEgressServeSimBootEnvironmentAsync).mockResolvedValue({
      SERVE_SIM_ADDITIONAL_DYLIBS: '/w/bin/egress-guard.dylib',
    });
    jest.mocked(runAgentDeviceRemoteSessionAsync).mockImplementation(async (_ctx, { device }) => {
      expect('iosSimulatorUdid' in device).toBe(true);
      if (!('iosSimulatorUdid' in device)) {
        return;
      }
      await hostReady.promise;
      deviceLaunch = await device.application;
    });
    const step = runStep(BuildRuntimePlatform.DARWIN, {
      device_identifier: 'iPhone 17',
      install_app_path: '/tmp/App.app',
      launch_args: ['-flag'],
      open_url: 'exp://example.test',
    });
    await flushAsync();
    expect(IosSimulatorUtils.resolveUdidAsync).toHaveBeenCalledWith({
      deviceIdentifier: 'iPhone 17',
      env: {},
    });
    expect(bootIosSimulatorAsync).not.toHaveBeenCalled();

    expect(readIosApplicationIdentifierAsync).toHaveBeenCalledWith({
      artifactPath: '/tmp/App.app',
      env: {},
    });
    expect(installBuildAsync).not.toHaveBeenCalled();
    expect(launchApplicationAsync).not.toHaveBeenCalled();
    expect(deviceLaunch).toBeUndefined();
    hostReady.resolve();
    await step;
    expect(deviceLaunch).toEqual({
      installAppPath: '/tmp/App.app',
      launchAppIdentifier: 'dev.example.app',
      launchArgs: ['-flag'],
      openUrl: 'exp://example.test',
    });
  });

  it('fails a guarded session before app installation or host startup if its boot files are missing', async () => {
    jest
      .mocked(resolveLocalEgressServeSimBootEnvironmentAsync)
      .mockRejectedValue(new Error('missing bin/egress-guard-check'));
    await expect(
      runStep(BuildRuntimePlatform.DARWIN, { install_app_path: '/tmp/App.app' })
    ).rejects.toThrow('missing bin/egress-guard-check');
    expect(startLocalEgressGuardRelayAsync).not.toHaveBeenCalled();

    expect(bootIosSimulatorAsync).not.toHaveBeenCalled();
    expect(IosSimulatorUtils.getDeviceAsync).not.toHaveBeenCalled();
    expect(spawn).not.toHaveBeenCalled();
    expect(runAgentDeviceRemoteSessionAsync).not.toHaveBeenCalled();
    expect(stopLocalEgressResourcesAsync).toHaveBeenCalledTimes(1);
  });

  it('releases guard reporting and egress resources when host startup fails', async () => {
    jest.mocked(resolveLocalEgressServeSimBootEnvironmentAsync).mockResolvedValue({
      SERVE_SIM_ADDITIONAL_DYLIBS: '/w/bin/egress-guard.dylib',
    });
    jest
      .mocked(runAgentDeviceRemoteSessionAsync)
      .mockRejectedValueOnce(new Error('guard check failed'));
    await expect(
      runStep(BuildRuntimePlatform.DARWIN, { install_app_path: '/tmp/App.app' })
    ).rejects.toThrow('guard check failed');
    expect(startLocalEgressGuardRelayAsync).toHaveBeenCalledTimes(1);
    expect(stopLocalEgressResourcesAsync).toHaveBeenCalledTimes(1);
    expect(installBuildAsync).not.toHaveBeenCalled();
    expect(launchApplicationAsync).not.toHaveBeenCalled();
  });

  it('passes the selected Simulator to the host even when there is no app', async () => {
    await runStep(BuildRuntimePlatform.DARWIN);

    expect(reserveAimAsync).not.toHaveBeenCalled();
    expect(startAimAsync).not.toHaveBeenCalled();
    expect(installBuildAsync).not.toHaveBeenCalled();
    expect(launchApplicationAsync).not.toHaveBeenCalled();
    expect(getAndroidEmulatorLogCapture).not.toHaveBeenCalled();
    expect(sessionDevice()).toEqual({
      iosSimulatorUdid: 'SELECTED-UDID',
      bootEnv: undefined,
      application: undefined,
    });
  });

  it('defaults an omitted session log input to emulator output through the step boundary', async () => {
    const buildFunction = createStartAgentDeviceSessionBuildFunction(ctx);
    const global = createGlobalContextMock({ runtimePlatform: BuildRuntimePlatform.LINUX });
    const step = buildFunction.createBuildStepFromFunctionCall(global, {
      callInputs: {},
      env: { DEVICE_RUN_SESSION_ID: 'session' },
    });
    await step.executeAsync();
    expect(reserveAimAsync).not.toHaveBeenCalled();
    expect(startAimAsync).not.toHaveBeenCalled();
    expect(startAndroidEmulatorAsync).toHaveBeenCalledWith(
      expect.objectContaining({
        logCapture: expect.objectContaining({ sources: ['emulator-output'] }),
      })
    );
  });

  it('passes an explicit empty source list and the workflow capture to Android boot', async () => {
    const capture = new AndroidEmulatorLogRing({ sources: [] });
    jest.mocked(getAndroidEmulatorLogCapture).mockReturnValue(capture);
    const env = { DEVICE_RUN_SESSION_ID: 'session' };
    await runStep(BuildRuntimePlatform.LINUX, { log_sources: [] }, undefined, ctx, false, env);
    expect(getAndroidEmulatorLogCapture).toHaveBeenCalledWith(expect.anything(), env, []);
    expect(startAndroidEmulatorAsync).toHaveBeenCalledWith(
      expect.objectContaining({ logCapture: capture })
    );
  });

  it('ends the session when the Android Emulator that it booted exits unexpectedly', async () => {
    // A new job, so the recorded exit does not reach other tests.
    const jobCtx = { graphqlClient } as unknown as CustomBuildContext;
    const sessionErrors: Error[] = [];
    watchUnexpectedAndroidEmulatorExit(jobCtx, error => sessionErrors.push(error));
    await runStep(BuildRuntimePlatform.LINUX, {}, undefined, jobCtx, false, {
      DEVICE_RUN_SESSION_ID: 'session',
    });
    const [{ onUnexpectedExit }] = jest.mocked(startAndroidEmulatorAsync).mock.calls[0];

    onUnexpectedExit!({
      emulator: 'emulator-5554',
      code: null,
      signal: 'SIGKILL',
      exitedAt: new Date(),
    });

    expect(sessionErrors).toEqual([
      expect.objectContaining({ trackingCode: 'EAS_ANDROID_EMULATOR_EXITED_UNEXPECTEDLY' }),
    ]);
  });

  it('rejects invalid Android log sources before boot or downloading', async () => {
    await expect(
      runStep(BuildRuntimePlatform.LINUX, {
        log_sources: ['unknown'],
        build_id: 'build-id',
      })
    ).rejects.toThrow();
    expect(startAndroidEmulatorAsync).not.toHaveBeenCalled();
    expect(downloadBuildAsync).not.toHaveBeenCalled();
  });

  it('rejects Android log sources on an iOS session before boot or downloading', async () => {
    await expect(
      runStep(BuildRuntimePlatform.DARWIN, {
        log_sources: ['device-logcat'],
        build_id: 'build-id',
      })
    ).rejects.toThrow('Input "log_sources" selects Android emulator logs');
    expect(runAgentDeviceRemoteSessionAsync).not.toHaveBeenCalled();
    expect(IosSimulatorUtils.resolveUdidAsync).not.toHaveBeenCalled();
    expect(downloadBuildAsync).not.toHaveBeenCalled();
  });

  it('boots an iOS session with an explicit empty source list', async () => {
    await runStep(BuildRuntimePlatform.DARWIN, { log_sources: [] });
    expect(runAgentDeviceRemoteSessionAsync).toHaveBeenCalled();
    expect(startAndroidEmulatorAsync).not.toHaveBeenCalled();
  });

  it('boots the Android Emulator with the device inputs', async () => {
    await runStep(BuildRuntimePlatform.LINUX, {
      device_identifier: 'pixel_7',
      system_image_package: 'system-images;android-35-ext15;google_apis_playstore;x86_64',
      lcd_width: 720,
      lcd_height: 1600,
      lcd_density: 300,
      install_app_path: '/tmp/App.app',
    });

    expect(startAndroidEmulatorAsync).toHaveBeenCalledWith(
      expect.objectContaining({
        deviceIdentifier: 'pixel_7',
        systemImagePackage: 'system-images;android-35-ext15;google_apis_playstore;x86_64',
        lcdWidth: 720,
        lcdHeight: 1600,
        lcdDensity: 300,
      })
    );

    expect(launchApplicationAsync).toHaveBeenCalledWith(
      expect.objectContaining({ applicationIdentifier: 'dev.example.app', activityName: '.Main' })
    );
    // The remote session reports it so clients can attach to an archive session's app.
    await expect((sessionDevice() as { ready: Promise<unknown> }).ready).resolves.toBe(
      'dev.example.app'
    );
  });

  it('stops the download and waits for it when Android boot fails', async () => {
    const download = mockStalledDownload();
    jest.mocked(startAndroidEmulatorAsync).mockRejectedValue(new Error('boot failed'));

    await expect(
      runStep(BuildRuntimePlatform.LINUX, { build_id: 'build-id' }, undefined, ctx, false, {
        DEVICE_RUN_SESSION_ID: 'session',
      })
    ).rejects.toThrow('boot failed');

    expect(download.aborted()).toBe(true);
    // The step returned only after the download stopped.
    expect(download.settled()).toBe(true);
    expect(installBuildAsync).not.toHaveBeenCalled();
  });

  it('does not start work for an already cancelled step', async () => {
    const controller = new AbortController();
    controller.abort(new Error('cancelled'));

    await expect(
      runStep(BuildRuntimePlatform.DARWIN, { install_app_path: '/tmp/App.app' }, controller.signal)
    ).rejects.toThrow('cancelled');

    expect(runAgentDeviceRemoteSessionAsync).not.toHaveBeenCalled();
  });

  it.each([BuildRuntimePlatform.DARWIN, BuildRuntimePlatform.LINUX])(
    'observes Stop during a held download on %s and drains startup normally',
    async runtimePlatform => {
      const download = mockStalledDownload();
      const stopped = deferred();
      const controller = new AbortController();
      jest.mocked(waitForDeviceRunSessionStoppedAsync).mockReturnValue(stopped.promise);
      const step = runStep(runtimePlatform, { build_id: 'build-id' }, controller.signal);
      step.catch(() => {});
      try {
        await flushAsync();
        expect(waitForDeviceRunSessionStoppedAsync).toHaveBeenCalledWith(
          expect.objectContaining({
            deviceRunSessionId: sessionEnv.deviceRunSessionId,
            signal: expect.any(AbortSignal),
          })
        );
        stopped.resolve();
        await expect(step).resolves.toBeUndefined();
        expect(download.aborted()).toBe(true);
        expect(download.settled()).toBe(true);
        expect(installBuildAsync).not.toHaveBeenCalled();
        expect(launchApplicationAsync).not.toHaveBeenCalled();
        expect(readIosApplicationIdentifierAsync).not.toHaveBeenCalled();
      } finally {
        controller.abort(new Error('test cleanup'));
        stopped.resolve();
        await step.catch(() => {});
      }
    }
  );

  it('waits for an in-flight Android boot after Stop without installing or launching', async () => {
    const boot = deferred<Awaited<ReturnType<typeof startAndroidEmulatorAsync>>>();
    const stopped = deferred();
    jest.mocked(startAndroidEmulatorAsync).mockReturnValue(boot.promise);
    jest.mocked(waitForDeviceRunSessionStoppedAsync).mockReturnValue(stopped.promise);
    let settled = false;
    const step = runStep(BuildRuntimePlatform.LINUX, { build_id: 'build-id' });
    void step
      .finally(() => {
        settled = true;
      })
      .catch(() => {});
    try {
      await flushAsync();
      expect(startAndroidEmulatorAsync).toHaveBeenCalled();
      stopped.resolve();
      await flushAsync();
      expect(settled).toBe(false);
    } finally {
      boot.resolve({} as Awaited<ReturnType<typeof startAndroidEmulatorAsync>>);
      stopped.resolve();
      await step;
    }
    expect(installBuildAsync).not.toHaveBeenCalled();
    expect(launchApplicationAsync).not.toHaveBeenCalled();
  });

  it('retires the startup watch without treating its abort as user Stop', async () => {
    jest
      .mocked(runAgentDeviceRemoteSessionAsync)
      .mockImplementation(async (_ctx, { onStarted, tasks }) => {
        await onStarted!();
        expect(tasks.signal.aborted).toBe(false);
      });
    await expect(runStep(BuildRuntimePlatform.DARWIN)).resolves.toBeUndefined();
    const options = jest.mocked(waitForDeviceRunSessionStoppedAsync).mock.calls[0][0];
    expect(options.maxDurationSeconds).toBeUndefined();
    expect(options.idleTimeout).toBeUndefined();
    expect(options.signal!.aborted).toBe(true);
  });

  it('preserves a download failure that wins before Stop', async () => {
    const failed = new Error('download failed first');
    const stopped = deferred();
    jest.mocked(waitForDeviceRunSessionStoppedAsync).mockReturnValue(stopped.promise);
    jest.mocked(downloadBuildAsync).mockRejectedValue(failed);
    const step = runStep(BuildRuntimePlatform.DARWIN, { build_id: 'build-id' });
    step.catch(() => {});
    await flushAsync();
    stopped.resolve();
    await expect(step).rejects.toBe(failed);
  });

  it('fails when the startup status watch rejects', async () => {
    const failed = new Error('session errored');
    jest.mocked(waitForDeviceRunSessionStoppedAsync).mockRejectedValue(failed);
    await expect(runStep(BuildRuntimePlatform.DARWIN)).rejects.toBe(failed);
    expect(downloadBuildAsync).not.toHaveBeenCalled();
    expect(runAgentDeviceRemoteSessionAsync).not.toHaveBeenCalled();
  });

  it('cancels and drains a pending download through the external signal', async () => {
    const controller = new AbortController();
    const download = mockStalledDownload();
    const step = runStep(BuildRuntimePlatform.DARWIN, { build_id: 'build-id' }, controller.signal);
    const failure = expect(step).rejects.toThrow('cancelled');
    await flushAsync();
    controller.abort(new Error('cancelled'));

    await failure;
    expect(download.aborted()).toBe(true);
    expect(download.settled()).toBe(true);
    expect(installBuildAsync).not.toHaveBeenCalled();
  });

  it('does not start device or app work after cancellation before startup', async () => {
    const controller = new AbortController();
    controller.abort(new Error('cancelled'));
    const step = runStep(
      BuildRuntimePlatform.DARWIN,
      { install_app_path: '/tmp/App.app' },
      controller.signal
    );

    await expect(step).rejects.toThrow('cancelled');
    expect(IosSimulatorUtils.resolveUdidAsync).not.toHaveBeenCalled();
    expect(bootIosSimulatorAsync).not.toHaveBeenCalled();

    expect(runAgentDeviceRemoteSessionAsync).not.toHaveBeenCalled();
  });

  it('declares the step inputs', () => {
    const buildFunction = createStartAgentDeviceSessionBuildFunction(ctx);
    const globalCtx = createGlobalContextMock();

    expect(
      buildFunction.inputProviders?.map(provider => provider(globalCtx, 'Test step').id)
    ).toEqual([
      'log_sources',
      'use_aim',
      'aim_artifacts',
      'device_identifier',
      'system_image_package',
      'lcd_width',
      'lcd_height',
      'lcd_density',
      'experimental_emulator_capture_version',
      'experimental_emulator_capture_backend',
      'install_app_path',
      'build_id',
      'application_archive_url',
      'launch_app_identifier',
      'launch_args',
      'open_url',
      'network_capture',
      'network_capture_fields',
      'public_preview',
      'private_preview_url',
      'frame_ancestors',
      'cors_origins',
      'package_version',
      'max_idle_time_minutes',
      'max_duration_seconds',
    ]);
  });

  it.each([undefined, true, false])(
    'passes public_preview=%s to the iOS session host',
    async publicPreview => {
      await runStep(BuildRuntimePlatform.DARWIN, {
        public_preview: publicPreview,
        private_preview_url: 'https://expo.dev/private-preview',
      });
      expect(runAgentDeviceRemoteSessionAsync).toHaveBeenCalledWith(
        ctx,
        expect.objectContaining({
          disableShare: publicPreview === false,
          privatePreviewUrl: 'https://expo.dev/private-preview',
        })
      );
    }
  );

  it('passes frame_ancestors to the session host', async () => {
    await runStep(BuildRuntimePlatform.DARWIN, {
      frame_ancestors: ['https://embed.example.test'],
    });
    expect(runAgentDeviceRemoteSessionAsync).toHaveBeenCalledWith(
      ctx,
      expect.objectContaining({ frameAncestors: ['https://embed.example.test'] })
    );
  });

  it('passes cors_origins to the session host', async () => {
    await runStep(BuildRuntimePlatform.DARWIN, {
      cors_origins: ['https://app.example.test'],
    });
    expect(runAgentDeviceRemoteSessionAsync).toHaveBeenCalledWith(
      ctx,
      expect.objectContaining({ corsOrigins: ['https://app.example.test'] })
    );
  });

  it.each([
    ['argument count', { launch_args: Array(257).fill('a') }],
    ['argument length', { launch_args: ['a'.repeat(9000)] }],
    ['NUL argument', { launch_args: ['a\u0000b'] }],
    ['total UTF-8 bytes', { launch_args: Array(8).fill('😃'.repeat(4096)) }],
    ['NUL URL', { open_url: 'example:\u0000screen' }],
    ['URL length', { open_url: `example://${'a'.repeat(8192)}` }],
  ])('rejects iOS launch %s before startup work', async (_name, inputs) => {
    const step = runStep(BuildRuntimePlatform.DARWIN, {
      install_app_path: '/tmp/App.app',
      ...inputs,
    });
    await expect(step).rejects.toBeInstanceOf(UserError);
    expect(IosSimulatorUtils.resolveUdidAsync).not.toHaveBeenCalled();
    expect(bootIosSimulatorAsync).not.toHaveBeenCalled();

    expect(runAgentDeviceRemoteSessionAsync).not.toHaveBeenCalled();
  });

  it.each([
    ['NUL argument', { launch_args: ['a\u0000b'] }],
    ['command length', { launch_args: ['--es', 'quotes', "'".repeat(20_000)] }],
    ['invalid am start option', { launch_args: ['-EXDevMenuIsOnboardingFinished', 'YES'] }],
    ['NUL URL', { open_url: 'example:\u0000screen' }],
  ])('rejects Android launch %s before startup work', async (_name, inputs) => {
    const step = runStep(BuildRuntimePlatform.LINUX, {
      install_app_path: '/tmp/App.app',
      ...inputs,
    });
    await expect(step).rejects.toMatchObject({ errorCode: 'EAS_LAUNCH_APPLICATION_INVALID_INPUT' });
    expect(startAndroidEmulatorAsync).not.toHaveBeenCalled();

    expect(runAgentDeviceRemoteSessionAsync).not.toHaveBeenCalled();
  });

  it('keeps Android launch inputs on its existing direct path', async () => {
    const launchArgs = ['--es', 'payload', 'a'.repeat(9000)];
    await runStep(BuildRuntimePlatform.LINUX, {
      install_app_path: '/tmp/App.app',
      launch_args: launchArgs,
    });
    expect(launchApplicationAsync).toHaveBeenCalledWith(
      expect.objectContaining({ runtimePlatform: BuildRuntimePlatform.LINUX, launchArgs })
    );
  });

  it('resolves the Android launcher for the --user from launch_args and launches it as a launcher activity', async () => {
    const launchArgs = [
      '--task-display-area-feature-id',
      '1',
      '--user',
      '10',
      '--es',
      'env',
      'work',
    ];
    await runStep(BuildRuntimePlatform.LINUX, {
      install_app_path: '/tmp/App.apk',
      launch_args: launchArgs,
    });
    expect(installBuildAsync).toHaveBeenCalledWith(
      expect.objectContaining({
        artifactPath: '/tmp/App.apk',
        androidUser: '10',
      })
    );
    expect(launchApplicationAsync).toHaveBeenCalledWith(
      expect.objectContaining({
        applicationIdentifier: 'dev.example.app',
        activityName: '.Main',
        isLauncherActivity: true,
        launchArgs,
      })
    );
  });

  it('passes network capture to the session', async () => {
    await runStep(BuildRuntimePlatform.DARWIN, {
      network_capture: true,
      network_capture_fields: ['header', 'response-body'],
    });

    expect(runAgentDeviceRemoteSessionAsync).toHaveBeenCalledWith(
      ctx,
      expect.objectContaining({
        capture: { networkCapture: true, networkCaptureFields: ['header', 'response-body'] },
      })
    );
  });

  it('rejects network capture on Android before it boots anything', async () => {
    await expect(
      runStep(BuildRuntimePlatform.LINUX, { network_capture: true, system_image_package: 'x' })
    ).rejects.toThrow('records traffic through serve-sim on an iOS simulator');
    expect(startAndroidEmulatorAsync).not.toHaveBeenCalled();
    expect(runAgentDeviceRemoteSessionAsync).not.toHaveBeenCalled();
  });
  it('requires an application for launch options before starting the device', async () => {
    await expect(
      runStep(BuildRuntimePlatform.DARWIN, { open_url: 'fixture://route' })
    ).rejects.toThrow('pass install_app_path or launch_app_identifier');
    expect(runAgentDeviceRemoteSessionAsync).not.toHaveBeenCalled();
  });

  it('launches an installed iOS application without reading an app artifact', async () => {
    await runStep(BuildRuntimePlatform.DARWIN, {
      launch_app_identifier: 'dev.installed.app',
      launch_args: ['--test'],
      open_url: 'fixture://route',
    });
    expect(readIosApplicationIdentifierAsync).not.toHaveBeenCalled();
    expect(deviceLaunch).toEqual({
      installAppPath: undefined,
      launchAppIdentifier: 'dev.installed.app',
      launchArgs: ['--test'],
      openUrl: 'fixture://route',
    });
  });

  it('keeps explicit application identifier launch iOS-only', async () => {
    await expect(
      runStep(BuildRuntimePlatform.LINUX, { launch_app_identifier: 'dev.app' })
    ).rejects.toThrow('Pass install_app_path for Android');
    expect(startAndroidEmulatorAsync).not.toHaveBeenCalled();
  });

  it('still downloads a build_id app and launches it on iOS', async () => {
    jest.mocked(downloadBuildAsync).mockResolvedValue({ artifactPath: '/tmp/Downloaded.app' });
    await runStep(BuildRuntimePlatform.DARWIN, { build_id: 'build-id', launch_args: ['-flag'] });
    expect(downloadBuildAsync).toHaveBeenCalledWith(
      expect.objectContaining({ buildId: 'build-id', extensions: ['app'] })
    );
    expect(deviceLaunch).toEqual({
      installAppPath: '/tmp/Downloaded.app',
      launchAppIdentifier: 'dev.example.app',
      launchArgs: ['-flag'],
      openUrl: undefined,
    });
  });

  it('still downloads an application_archive_url app and installs it on Android', async () => {
    jest.mocked(downloadBuildAsync).mockResolvedValue({ artifactPath: '/tmp/Downloaded.apk' });
    await runStep(BuildRuntimePlatform.LINUX, {
      application_archive_url: 'https://example.test/app.tar.gz',
    });
    expect(downloadBuildAsync).toHaveBeenCalledWith(
      expect.objectContaining({
        applicationArchiveUrl: 'https://example.test/app.tar.gz',
        extensions: ['apk'],
      })
    );
    expect(installBuildAsync).toHaveBeenCalledWith(
      expect.objectContaining({ artifactPath: '/tmp/Downloaded.apk' })
    );
    expect(launchApplicationAsync).toHaveBeenCalledTimes(1);
  });

  it('rejects an iOS Simulator UDID before it claims or boots a Simulator', async () => {
    const step = runStep(
      BuildRuntimePlatform.DARWIN,
      {
        install_app_path: '/tmp/App.app',
        device_identifier: '8272DEB1-42B5-4F78-AB2D-0BC5F320B822',
      },
      undefined,
      ctx,
      true
    );
    await expect(step).rejects.toThrow('iOS Simulator UDIDs are not supported');
    expect(runOnWarmIosSimulatorAsync).not.toHaveBeenCalled();
    expect(IosSimulatorUtils.resolveUdidAsync).not.toHaveBeenCalled();
    expect(runAgentDeviceRemoteSessionAsync).not.toHaveBeenCalled();
  });

  it('runs the warm step on the warm Simulator for a local app only', async () => {
    jest.mocked(runOnWarmIosSimulatorAsync).mockImplementation((_claim, run) => run());
    const runWarm = (inputs: Record<string, unknown>) =>
      runStep(BuildRuntimePlatform.DARWIN, inputs, undefined, ctx, true);
    await runWarm({ install_app_path: '/tmp/App.app', device_identifier: 'iPhone 17' });
    expect(runOnWarmIosSimulatorAsync).toHaveBeenCalledWith(
      expect.objectContaining({ engine: 'agent-device', requestedDevice: 'iPhone 17' }),
      expect.any(Function)
    );
    jest.mocked(runOnWarmIosSimulatorAsync).mockClear();
    jest.mocked(downloadBuildAsync).mockResolvedValue({ artifactPath: '/tmp/Downloaded.app' });
    await runWarm({ build_id: 'build-id' });
    expect(runOnWarmIosSimulatorAsync).not.toHaveBeenCalled();
    expect(runAgentDeviceRemoteSessionAsync).toHaveBeenCalledTimes(2);
  });

  it('passes the resolved version to agent-device after a warm version mismatch', async () => {
    jest
      .mocked(runOnWarmIosSimulatorAsync)
      .mockImplementation((_claim, run) => run(undefined, '999.1.0'));
    await runStep(BuildRuntimePlatform.DARWIN, { package_version: 'latest' }, undefined, ctx, true);
    expect(runAgentDeviceRemoteSessionAsync).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({ packageVersion: '999.1.0' })
    );
  });

  it('accepts only one application source', async () => {
    await expect(
      runStep(BuildRuntimePlatform.DARWIN, { install_app_path: '/tmp/App.app', build_id: 'id' })
    ).rejects.toThrow('Pass only one of install_app_path, build_id or application_archive_url.');
    expect(runAgentDeviceRemoteSessionAsync).not.toHaveBeenCalled();
  });

  it('waits for Android boot before installing the supplied local APK', async () => {
    const boot = deferred<Awaited<ReturnType<typeof startAndroidEmulatorAsync>>>();
    jest.mocked(startAndroidEmulatorAsync).mockReturnValue(boot.promise);
    const step = runStep(BuildRuntimePlatform.LINUX, { install_app_path: '/tmp/App.apk' });
    await flushAsync();
    expect(installBuildAsync).not.toHaveBeenCalled();
    boot.resolve({
      serialId: 'emulator-5554' as never,
      emulatorPromise: Promise.resolve(),
      shouldAdjustAnimationScale: true,
    });
    await step;
    expect(installBuildAsync).toHaveBeenCalledWith(
      expect.objectContaining({ artifactPath: '/tmp/App.apk' })
    );
    expect(launchApplicationAsync).toHaveBeenCalledTimes(1);
  });

  it('drains an in-flight Android install on cancellation and never launches it', async () => {
    const controller = new AbortController();
    const installation = deferred<{ applicationIdentifier: string; activityName: string }>();
    jest.mocked(installBuildAsync).mockReturnValue(installation.promise);
    const step = runStep(
      BuildRuntimePlatform.LINUX,
      { install_app_path: '/tmp/App.apk' },
      controller.signal
    );
    let settled = false;
    void step.then(
      () => (settled = true),
      () => (settled = true)
    );
    const failure = expect(step).rejects.toThrow('cancelled');
    await flushAsync();
    expect(installBuildAsync).toHaveBeenCalledTimes(1);
    controller.abort(new Error('cancelled'));
    await flushAsync();
    expect(settled).toBe(false);
    installation.resolve({ applicationIdentifier: 'dev.app', activityName: '.Main' });
    await failure;
    expect(launchApplicationAsync).not.toHaveBeenCalled();
  });

  it('drains an in-flight Android install when session startup fails', async () => {
    const entered = deferred();
    const installation = deferred<{ applicationIdentifier: string; activityName: string }>();
    jest.mocked(installBuildAsync).mockImplementation(() => {
      entered.resolve();
      return installation.promise;
    });
    jest.mocked(runAgentDeviceRemoteSessionAsync).mockImplementation(async () => {
      await entered.promise;
      throw new Error('session startup failed');
    });
    const step = runStep(BuildRuntimePlatform.LINUX, { install_app_path: '/tmp/App.apk' });
    let settled = false;
    void step.then(
      () => (settled = true),
      () => (settled = true)
    );
    const failure = expect(step).rejects.toThrow('session startup failed');
    await entered.promise;
    await flushAsync();
    expect(settled).toBe(false);
    installation.resolve({ applicationIdentifier: 'dev.app', activityName: '.Main' });
    await failure;
    expect(launchApplicationAsync).not.toHaveBeenCalled();
  });

  it('drains iOS metadata reading on cancellation without starting the session', async () => {
    const controller = new AbortController();
    const metadata = deferred<string>();
    jest.mocked(readIosApplicationIdentifierAsync).mockReturnValue(metadata.promise);
    const step = runStep(
      BuildRuntimePlatform.DARWIN,
      { install_app_path: '/tmp/App.app' },
      controller.signal
    );
    const failure = expect(step).rejects.toThrow('cancelled');
    await flushAsync();
    expect(readIosApplicationIdentifierAsync).toHaveBeenCalledTimes(1);
    controller.abort(new Error('cancelled'));
    metadata.resolve('dev.app');
    await failure;
    expect(runAgentDeviceRemoteSessionAsync).not.toHaveBeenCalled();
  });

  describe('experimental emulator capture', () => {
    const NVIDIA_LIBRARY = '/tmp/package/libexpo_emulator_capture_nvidia.so';
    const SOCKET_PATH = '/tmp/expo-emulator-capture/emulator-5554.sock';
    const NVIDIA_INPUTS = {
      experimental_emulator_capture_version: '0.2.0',
      experimental_emulator_capture_backend: 'nvidia',
    };
    /** The env that the session host gets, read when it starts after the boot. */
    let hostEnv: NodeJS.ProcessEnv | undefined;

    beforeEach(() => {
      hostEnv = undefined;
      jest.mocked(installEmulatorCaptureAsync).mockResolvedValue(NVIDIA_LIBRARY);
      jest.mocked(startAndroidEmulatorAsync).mockResolvedValue({
        serialId: 'emulator-5554' as never,
        emulatorPromise: Promise.resolve(),
        shouldAdjustAnimationScale: true,
        emulatorCaptureSocketPath: SOCKET_PATH,
      });
      jest
        .mocked(runAgentDeviceRemoteSessionAsync)
        .mockImplementation(async (_ctx, { device, env, tasks }) => {
          if ('booted' in device) {
            await tasks.untilAborted(device.booted);
          }
          // The session host reads the env at this point.
          hostEnv = { ...env };
          await tasks.untilAborted(runDevicePreparationAsync(device));
        });
    });

    it('preloads the NVIDIA agent and gives the session the NVIDIA capture', async () => {
      await runStep(BuildRuntimePlatform.LINUX, NVIDIA_INPUTS, undefined, ctx, false, {
        DEVICE_RUN_SESSION_ID: 'session',
        EXPO_EMULATOR_CAPTURE_BACKEND: 'stray',
      });

      const nvidiaSmi = jest
        .mocked(spawn)
        .mock.calls.findIndex(([command]) => command === 'nvidia-smi');
      expect(nvidiaSmi).not.toBe(-1);
      expect(jest.mocked(spawn).mock.invocationCallOrder[nvidiaSmi]).toBeLessThan(
        jest.mocked(installEmulatorCaptureAsync).mock.invocationCallOrder[0]
      );
      expect(installEmulatorCaptureAsync).toHaveBeenCalledWith(
        expect.objectContaining({ version: '0.2.0', backend: 'nvidia' })
      );
      // startAndroidEmulatorAsync adds -gpu host -feature -Vulkan for this backend.
      expect(startAndroidEmulatorAsync).toHaveBeenCalledWith(
        expect.objectContaining({
          emulatorCaptureLibrary: NVIDIA_LIBRARY,
          emulatorCaptureBackend: 'nvidia',
        })
      );
      expect(hostEnv).toMatchObject({
        EXPO_DEVICE_HUB_EXPERIMENTAL_EMULATOR_CAPTURE: '1',
        EXPO_DEVICE_HUB_EMULATOR_CAPTURE_LIBRARY: NVIDIA_LIBRARY,
        EXPO_EMULATOR_CAPTURE_BACKEND: 'nvidia',
      });
    });

    it('fails before the emulator starts when nvidia-smi fails', async () => {
      jest.mocked(spawn).mockImplementation((async (command: string) => {
        if (command === 'nvidia-smi') {
          throw new Error('nvidia-smi exited with non-zero code: 9');
        }
        return { stdout: '' };
      }) as never);

      await expect(
        runStep(BuildRuntimePlatform.LINUX, NVIDIA_INPUTS, undefined, ctx, false, {
          DEVICE_RUN_SESSION_ID: 'session',
        })
      ).rejects.toThrow(
        expect.objectContaining({ errorCode: 'EAS_EMULATOR_CAPTURE_NVIDIA_UNAVAILABLE' })
      );

      expect(installEmulatorCaptureAsync).not.toHaveBeenCalled();
      expect(startAndroidEmulatorAsync).not.toHaveBeenCalled();
      expect(hostEnv).toBeUndefined();
    });

    it('boots and starts the session as before without the inputs', async () => {
      await runStep(BuildRuntimePlatform.LINUX, {}, undefined, ctx, false, {
        DEVICE_RUN_SESSION_ID: 'session',
      });

      expect(installEmulatorCaptureAsync).not.toHaveBeenCalled();
      expect(spawn).not.toHaveBeenCalledWith('nvidia-smi', expect.anything(), expect.anything());
      expect(startAndroidEmulatorAsync).toHaveBeenCalledWith(
        expect.objectContaining({
          emulatorCaptureLibrary: undefined,
          emulatorCaptureBackend: undefined,
        })
      );
      expect(hostEnv).toEqual({ DEVICE_RUN_SESSION_ID: 'session' });
    });

    it.each([
      ['an iOS Simulator', { install_app_path: '/tmp/App.app' }],
      ['an AIM device', { use_aim: true, aim_artifacts: testAimArtifacts }],
    ])('fails for the NVIDIA backend on %s before it starts any work', async (_device, inputs) => {
      await expect(
        runStep(BuildRuntimePlatform.DARWIN, { ...inputs, ...NVIDIA_INPUTS })
      ).rejects.toThrow(
        expect.objectContaining({ errorCode: 'EAS_EMULATOR_CAPTURE_NVIDIA_UNAVAILABLE' })
      );

      expect(reserveAimAsync).not.toHaveBeenCalled();
      expect(runAgentDeviceRemoteSessionAsync).not.toHaveBeenCalled();
      expect(installEmulatorCaptureAsync).not.toHaveBeenCalled();
    });

    it('warns once and starts an iOS session without the capture for the default backend', async () => {
      const logger = { info: jest.fn(), warn: jest.fn(), child: jest.fn().mockReturnThis() };

      await runStep(
        BuildRuntimePlatform.DARWIN,
        { experimental_emulator_capture_version: '0.1.0' },
        undefined,
        ctx,
        false,
        {},
        logger
      );

      expect(logger.warn).toHaveBeenCalledTimes(1);
      expect(logger.warn).toHaveBeenCalledWith(
        'This session runs on an iOS Simulator and starts no Android Emulator, so it runs without the experimental emulator capture.'
      );
      expect(runAgentDeviceRemoteSessionAsync).toHaveBeenCalled();
      expect(installEmulatorCaptureAsync).not.toHaveBeenCalled();
      expect(startAndroidEmulatorAsync).not.toHaveBeenCalled();
    });
  });
});
