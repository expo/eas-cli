import { SystemError } from '@expo/eas-build-job';
import { type bunyan } from '@expo/logger';
import { BuildRuntimePlatform, type BuildStepEnv } from '@expo/steps';
import spawn from '@expo/turtle-spawn';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

import { type CustomBuildContext } from '../../customBuildContext';
import { uploadRemoteSessionConfigWithLocalEgressAsync } from '../utils/localEgressSession';
import { type DeviceSessionHost, startDeviceSessionHostAsync } from '../utils/deviceSessionHost';
import { createWarmDeviceSessionServer } from '../utils/warmDeviceSessionHost';
import { type WarmIosSession } from '../utils/warmIosSession';
import { Sentry } from '../../sentry';
import { getAgentDeviceReplayPlugins } from '../../utils/agentDeviceReplay';
import {
  PackageManager,
  resolveConfiguredPackageManager,
  resolvePackageAdd,
  resolvePackageInstall,
} from '../../utils/packageManager';
import { killProcessGroup } from '../../utils/processes';
import { pollAgentDeviceArtifactsForUploadAsync } from '../utils/agentDeviceArtifacts';
import { createScreenshotThumbnails } from '../utils/deviceRunSessionScreenshotThumbnails';
import { type parseNetworkCaptureInputs } from '../utils/networkCaptureFields';
import { startAgentDeviceEventCollectionAsync } from '../utils/agentDeviceEvents';
import { type ServeSimApplicationOptions } from '../utils/remoteDeviceRunSession';
import { type StartupTasks } from '../utils/startupTasks';
import {
  type DetachedProcessHandle,
  DeviceRunSessionStoppedError,
  TOOL_TUNNEL_TEARDOWN_OPTIONS,
  finishRemoteSessionAsync,
  getDeviceRunSessionIdOrThrow,
  getNgrokAuthtokenOrThrow,
  getNgrokTunnelDomainOrThrow,
  spawnDetached,
  startNgrokTunnelAsync,
  waitForDeviceRunSessionStoppedAsync,
  waitForFileAsync,
} from '../utils/remoteDeviceRunSession';

const AGENT_DEVICE_PACKAGE_NAME = 'agent-device';
const AGENT_DEVICE_REPO_URL = 'https://github.com/callstack/agent-device.git';
const SRC_DIR = '/tmp/agent-device-src';
const AGENT_DEVICE_STATE_DIR = path.join(os.homedir(), '.agent-device');
const DAEMON_JSON_PATH = path.join(AGENT_DEVICE_STATE_DIR, 'daemon.json');
const STARTUP_TIMEOUT_MS = 60_000;
const AGENT_DEVICE_DAEMON_ENV = {
  AGENT_DEVICE_DAEMON_SERVER_MODE: 'http',
  AGENT_DEVICE_RETAIN_ARTIFACTS: '1',
  // The session lifetime is owned by max_idle_time_minutes / max_duration_seconds
  // and the device run session stop, so disable agent-device's own idle timers.
  // Without this the daemon exits after 5 minutes with no open session, and the
  // tunnel is left without a daemon behind it.
  AGENT_DEVICE_DAEMON_IDLE_TIMEOUT_MS: '0',
  AGENT_DEVICE_IOS_RUNNER_IDLE_STOP_MS: '0',
  AGENT_DEVICE_SESSION_IDLE_TIMEOUT_MS: '0',
};

export type AgentDeviceRemoteSessionEnv = {
  deviceRunSessionId: string;
  ngrokTunnelDomain: string;
  ngrokAuthtoken: string;
};

/**
 * Reads the env vars that the API server injects into a device run session job:
 * DEVICE_RUN_SESSION_ID (to report the remote config back to the API server),
 * EAS_SIMULATOR_NGROK_TUNNEL_DOMAIN (base domain for our ngrok tunnels), and
 * NGROK_AUTHTOKEN (to authenticate them).
 */
export function getAgentDeviceRemoteSessionEnvOrThrow(
  env: BuildStepEnv
): AgentDeviceRemoteSessionEnv {
  return {
    deviceRunSessionId: getDeviceRunSessionIdOrThrow(env),
    ngrokTunnelDomain: getNgrokTunnelDomainOrThrow(env),
    ngrokAuthtoken: getNgrokAuthtokenOrThrow(env),
  };
}

/**
 * Starts the agent-device daemon, its tunnel, the session host and the web preview,
 * reports the session as ready, and keeps it alive until it stops.
 *
 * Serve-sim boots while the iOS download runs. After device preparation verifies
 * any egress guard, its control API installs and launches the app.
 * Startup failures abort the other tasks; teardown drains them before stopping acquired resources.
 */
export async function runAgentDeviceRemoteSessionAsync(
  ctx: CustomBuildContext,
  {
    env,
    logger,
    signal,
    runtimePlatform,
    sessionEnv: { deviceRunSessionId, ngrokTunnelDomain, ngrokAuthtoken },
    packageVersion,
    maxIdleTimeMinutes,
    maxDurationSeconds,
    capture,
    disableShare = false,
    privatePreviewUrl,
    frameAncestors,
    corsOrigins,
    tasks,
    warm,
    onStarted,
    device,
  }: {
    env: BuildStepEnv;
    logger: bunyan;
    signal?: AbortSignal;
    runtimePlatform: BuildRuntimePlatform;
    sessionEnv: AgentDeviceRemoteSessionEnv;
    packageVersion: string | undefined;
    maxIdleTimeMinutes: number | undefined;
    maxDurationSeconds: number | undefined;
    capture: ReturnType<typeof parseNetworkCaptureInputs>;
    disableShare?: boolean;
    privatePreviewUrl?: string;
    frameAncestors?: string[];
    corsOrigins?: string[];
    tasks: StartupTasks;
    /** A claimed warm Simulator: adopt it and use its agent-device daemon. */
    warm?: WarmIosSession;
    onStarted?: () => Promise<void>;
    device:
      | {
          booted: Promise<unknown>;
          /** Resolves with the identifier of the app it installed, if any. */
          ready: Promise<string | void>;
        }
      | {
          iosSimulatorUdid: string;
          bootEnv?: Record<string, string>;
          residentEgressVersion?: string;
          application?: Promise<ServeSimApplicationOptions | void>;
        };
  }
): Promise<void> {
  signal?.throwIfAborted();
  tasks.signal.throwIfAborted();

  logger.info(
    `Starting agent-device remote session (version: ${packageVersion ?? 'latest'}, runtime: ${runtimePlatform}).`
  );

  let daemonProcess: DetachedProcessHandle | undefined;
  let agentDeviceTunnel: Awaited<ReturnType<typeof startNgrokTunnelAsync>> | undefined;
  let sessionHost: DeviceSessionHost | undefined;
  let eventCollection: Awaited<ReturnType<typeof startAgentDeviceEventCollectionAsync>> | undefined;
  let artifactUploads: Promise<void> | undefined;
  // Ends periodic polling; the poller then runs one bounded final inventory and upload drain.
  const stopArtifactPolling = new AbortController();
  let sessionFailed = false;
  const daemonSecrets = [ngrokAuthtoken];
  const hostBootedDevice = 'iosSimulatorUdid' in device ? device : undefined;
  const externallyBootedDevice = 'booted' in device ? device : undefined;
  // An AIM serial is reserved before startup. Do not send device commands to it
  // during failure cleanup unless boot verified the guest.
  let canEndDeviceApps = !externallyBootedDevice || runtimePlatform === BuildRuntimePlatform.LINUX;
  // One copy queue for the manual and agent-device screenshots. It is closed after both drains.
  const thumbnails = createScreenshotThumbnails(ctx, {
    runtimePlatform,
    env,
    logger,
    ...(signal ? { signal } : {}),
  });

  // Each task stores what it started, so the teardown below can stop it even when
  // another task failed first.
  const sessionHostStartup = tasks.run('session host', async taskLogger => {
    if (externallyBootedDevice) {
      await tasks.untilAborted(externallyBootedDevice.booted);
      canEndDeviceApps = true;
    }
    tasks.signal.throwIfAborted();
    sessionHost = await startDeviceSessionHostAsync(
      ctx,
      {
        separateLogPhase: true,
        runtimePlatform,
        env,
        logger: taskLogger,
        timeoutMs: STARTUP_TIMEOUT_MS,
        preview: { baseDomain: ngrokTunnelDomain, authtoken: ngrokAuthtoken },
        disableShare,
        privatePreviewUrl,
        frameAncestors,
        corsOrigins,
        signal: tasks.signal,
        onStartupError: tasks.abort,
        networkCapture: capture.networkCapture,
        networkCaptureFields: capture.networkCaptureFields,
        iosSimulatorUdid: hostBootedDevice?.iosSimulatorUdid,
        bootEnv: hostBootedDevice?.bootEnv,
        residentEgressVersion: hostBootedDevice?.residentEgressVersion,
        application: hostBootedDevice?.application,
        thumbnails,
      },
      ...(warm ? [createWarmDeviceSessionServer(ctx, taskLogger, warm)] : [])
    );
    tasks.signal.throwIfAborted();
    const webPreview = await sessionHost.openPreviewAsync();
    tasks.signal.throwIfAborted();
    taskLogger.info(
      webPreview.sharePageUrl
        ? `Web preview URL: ${webPreview.sharePageUrl} (server: ${webPreview.apiUrl}).`
        : 'Private preview URL unavailable for this session.'
    );
    return webPreview;
  });
  const agentDeviceStartup = tasks.run('agent-device daemon', async taskLogger => {
    let daemonInfo: { port: number; token: string };
    if (warm) {
      // Adoption prepares the launcher's daemon for the claimed device.
      await tasks.untilAborted(sessionHostStartup);
      if (!warm.tools) {
        throw new Error('The warm agent-device daemon was not prepared.');
      }
      daemonInfo = warm.tools;
    } else {
      daemonInfo = await startDaemonAsync(taskLogger);
    }
    tasks.signal.throwIfAborted();
    agentDeviceTunnel = await startNgrokTunnelAsync({
      port: daemonInfo.port,
      subdomainPrefix: 'agent-device',
      baseDomain: ngrokTunnelDomain,
      authtoken: ngrokAuthtoken,
      healthCheck: { path: '/health' },
      logger: taskLogger,
      signal: tasks.signal,
    });
    tasks.signal.throwIfAborted();
    taskLogger.info(`Tunnel is ready at ${agentDeviceTunnel.url}.`);
    return { ...daemonInfo, remoteSessionUrl: agentDeviceTunnel.url };
  });
  async function startDaemonAsync(taskLogger: bunyan) {
    taskLogger.info('Launching agent-device daemon.');
    daemonProcess = await startAgentDeviceDaemonAsync({
      packageVersion,
      env,
      logger: taskLogger,
      signal: tasks.signal,
      secrets: daemonSecrets,
    });

    taskLogger.info(`Waiting for daemon credentials at ${DAEMON_JSON_PATH}.`);
    // The daemon is stored above, so the teardown stops it. The wait itself is bounded
    // (STARTUP_TIMEOUT_MS) and only reads a file, so it may finish in the background.
    const daemonInfo = await tasks.untilAborted(waitForDaemonInfoAsync({ daemonProcess }));
    daemonSecrets.push(daemonInfo.token);
    taskLogger.info(`Daemon is listening on port ${daemonInfo.port}; loaded auth token.`);
    return daemonInfo;
  }
  const deviceReady = externallyBootedDevice?.ready;

  try {
    const [
      { port: daemonPort, token: daemonToken, remoteSessionUrl: agentDeviceRemoteSessionUrl },
      webPreview,
      installedApplicationIdentifier,
    ] = await Promise.all([agentDeviceStartup, sessionHostStartup, deviceReady]).catch(
      (err: unknown) => {
        // Also aborts for a `device.ready` that does not come from `tasks.run`.
        tasks.abort(err);
        throw tasks.signal.reason;
      }
    );
    tasks.signal.throwIfAborted();
    logger.info(tasks.summary());
    // Reported so clients can attach to the app of a session with no build record, like an
    // `application_archive_url` one. The session host already launched the iOS app.
    const applicationIdentifier = hostBootedDevice?.application
      ? (await tasks.untilAborted(hostBootedDevice.application))?.launchAppIdentifier
      : installedApplicationIdentifier;

    const sessionStart = await uploadRemoteSessionConfigWithLocalEgressAsync({
      env,
      signal: tasks.signal,
      ctx,
      deviceRunSessionId,
      remoteConfig: {
        agentDeviceRemoteSessionUrl,
        agentDeviceRemoteSessionToken: daemonToken,
        webPreviewUrl: webPreview.previewPageUrl,
        previewApiUrl: webPreview.apiUrl,
        ...(webPreview.previewToken ? { webPreviewToken: webPreview.previewToken } : {}),
        ...(applicationIdentifier ? { applicationIdentifier } : {}),
      },
      logger,
    });
    if (sessionStart === 'stopped') {
      return;
    }
    await onStarted?.();
    tasks.signal.throwIfAborted();
    artifactUploads = pollAgentDeviceArtifactsForUploadAsync(ctx, {
      deviceRunSessionId,
      daemonUrl: `http://127.0.0.1:${daemonPort}`,
      daemonToken,
      logger,
      signal,
      stopPollingSignal: stopArtifactPolling.signal,
      thumbnails,
    });
    // Attach a handler at once; the teardown still awaits and reports a rejection.
    void artifactUploads.catch(() => {});

    eventCollection = await startAgentDeviceEventCollectionAsync({
      ctx,
      deviceRunSessionId,
      sessionStartedAtMs: warm?.claimedAtMs,
      stateDir: warm?.agentDeviceStateDir ?? AGENT_DEVICE_STATE_DIR,
      logger,
    });

    await waitForDeviceRunSessionStoppedAsync({
      ctx,
      deviceRunSessionId,
      logger,
      maxDurationSeconds,
      signal,
      idleTimeout:
        maxIdleTimeMinutes !== undefined && maxIdleTimeMinutes > 0
          ? {
              maxIdleTimeMinutes,
              getLastEventObservedAt: eventCollection.getLastEventObservedAt,
              getLastPreviewActivityAt: () => sessionHost?.getLastPreviewActivityAt(),
            }
          : undefined,
    });
  } catch (error) {
    if (
      tasks.signal.reason instanceof DeviceRunSessionStoppedError &&
      !(error instanceof AggregateError)
    ) {
      throw tasks.signal.reason;
    }
    sessionFailed = true;
    throw error;
  } finally {
    // Promise.all rejects on the first failure while other tasks can still be starting.
    // They stop at their next abort check. Wait for all of them, so the teardown sees
    // everything that was started.
    const startupResults = await Promise.allSettled([
      agentDeviceStartup,
      sessionHostStartup,
      deviceReady,
    ]);
    const startedDaemon = daemonProcess;
    const toolTeardown = (async () => {
      try {
        if (eventCollection) {
          await stopAgentDeviceEventCollectionSafelyAsync({
            eventCollection,
            deviceRunSessionId,
            logger,
          });
        }
      } finally {
        try {
          // The final inventory reads from the daemon, so it finishes before the daemon stops.
          stopArtifactPolling.abort();
          await artifactUploads;
        } finally {
          await startedDaemon?.stopAsync();
        }
      }
    })();
    const hostTeardown = (async () => {
      if (warm) {
        // The warm host owns the daemon too; keep it alive through the final downloads.
        await Promise.allSettled([toolTeardown]);
      }
      await sessionHost?.finishAsync();
    })();
    await finishRemoteSessionAsync({
      logger,
      device: canEndDeviceApps ? { runtimePlatform, env } : null,
      sessionFailed,
      teardown: [
        ...startupResults.flatMap((result): [string, Promise<unknown>][] =>
          result.status === 'rejected' && result.reason instanceof AggregateError
            ? [['startup cleanup', Promise.reject(result.reason)]]
            : []
        ),
        ['agent-device tunnel', agentDeviceTunnel?.stopAsync(), TOOL_TUNNEL_TEARDOWN_OPTIONS],
        ['agent-device daemon', toolTeardown],
        ['session host', hostTeardown],
        [
          'screenshot copies',
          // Both screenshot drains add copies, so the queue closes after both. Never rejects.
          Promise.allSettled([toolTeardown, hostTeardown]).then(() => thumbnails.closeAsync()),
        ],
      ],
    });
  }
}

export async function startAgentDeviceDaemonAsync({
  packageVersion,
  env,
  logger,
  signal,
  secrets,
}: {
  packageVersion: string | undefined;
  env: BuildStepEnv;
  logger: bunyan;
  /** Kills the install and stops before the daemon starts, when aborted. No git fallback then. */
  signal?: AbortSignal;
  secrets?: string[];
}): Promise<DetachedProcessHandle> {
  signal?.throwIfAborted();
  const packageSpec = createAgentDevicePackageSpec(packageVersion);
  const packageManager = resolveConfiguredPackageManager(env, PackageManager.BUN);
  const installDir = await fs.promises.mkdtemp(path.join(os.tmpdir(), 'eas-agent-device-'));
  await fs.promises.writeFile(
    path.join(installDir, 'package.json'),
    `${JSON.stringify({ name: 'eas-agent-device', private: true })}\n`
  );

  try {
    signal?.throwIfAborted();
    const add = resolvePackageAdd(packageManager, packageSpec);
    logger.info(`Installing ${packageSpec} with ${add.command}.`);
    await spawn(add.command, add.args, { cwd: installDir, env, logger, signal });

    const packageDir = path.join(installDir, 'node_modules', AGENT_DEVICE_PACKAGE_NAME);
    const daemonPath = path.join(packageDir, 'dist/src/internal/daemon.js');
    if (!fs.existsSync(daemonPath)) {
      throw new SystemError(`Expected agent-device daemon entry at ${daemonPath}.`);
    }

    // Tags and ranges can move. Use the release that the package manager actually installed.
    const { version }: { version: string } = JSON.parse(
      await fs.promises.readFile(path.join(packageDir, 'package.json'), 'utf8')
    );
    const daemonEnv: BuildStepEnv = { ...env, ...AGENT_DEVICE_DAEMON_ENV };
    const plugins = getAgentDeviceReplayPlugins(version);
    if (plugins.length) {
      // The daemon reads this store at startup. Keep it separate from daemon.json and event logs.
      daemonEnv.AGENT_DEVICE_HOME = path.join(installDir, 'home');
      // Both installs update one managed store, so run them in order.
      for (const { name, backend } of plugins) {
        signal?.throwIfAborted();
        const spec = `${name}@${version}`;
        try {
          await installReplayPluginAsync(installDir, packageDir, spec, daemonEnv, signal);
        } catch {
          signal?.throwIfAborted();
          // An optional backend failure should not replace a working daemon with a git build.
          logger.warn(
            `Could not install ${spec}. The ${backend} replay backend may be unavailable.`
          );
        }
      }
    }
    signal?.throwIfAborted();
    logger.info(`Launching daemon from ${daemonPath} after ${add.command} install.`);
    const daemonProcess = spawnDetached({
      command: 'node',
      args: [daemonPath],
      env: daemonEnv,
      logger,
      secrets,
    });
    return {
      ...daemonProcess,
      stopAsync: async () => {
        try {
          await daemonProcess.stopAsync();
        } finally {
          await fs.promises.rm(installDir, { recursive: true, force: true });
        }
      },
    };
  } catch (err) {
    await fs.promises.rm(installDir, { recursive: true, force: true });
    // An abort is not an install problem: stop instead of falling back to git.
    if (signal?.aborted) {
      throw err;
    }
    const error = err instanceof Error ? err : new Error(String(err));
    const bunVersion = await getBunVersionForDiagnosticsAsync(env);
    Sentry.capture(
      'Failed to start agent-device daemon from the configured package manager; falling back to git clone',
      error,
      {
        level: 'warning',
        tags: {
          phase: 'agent-device-daemon-start',
          fallback: 'git-clone',
        },
        extras: {
          packageSpec,
          packageVersion: packageVersion ?? 'latest',
          packageManager,
          bunVersion,
        },
      }
    );
    logger.warn(
      `Failed to start daemon from ${packageSpec} via ${packageManager}; falling back to git clone: ${error.message}`
    );
    return await startAgentDeviceDaemonFromGitAsync({
      packageVersion,
      env,
      logger,
      signal,
      secrets,
    });
  }
}

export async function stopAgentDeviceEventCollectionSafelyAsync({
  eventCollection,
  deviceRunSessionId,
  logger,
}: {
  eventCollection: { stopAsync: () => Promise<void> };
  deviceRunSessionId: string;
  logger: bunyan;
}): Promise<void> {
  try {
    await eventCollection.stopAsync();
  } catch (err) {
    const error = err instanceof Error ? err : new Error(String(err));
    Sentry.capture('Could not finish agent-device session event collection', error, {
      level: 'warning',
      tags: { phase: 'agent-device-event-collection', operation: 'stop' },
      extras: { deviceRunSessionId },
    });
    logger.warn({ err: error }, 'Could not finish agent-device session event collection.');
  }
}

async function startAgentDeviceDaemonFromGitAsync({
  packageVersion,
  env,
  logger,
  signal,
  secrets,
}: {
  packageVersion: string | undefined;
  env: BuildStepEnv;
  logger: bunyan;
  signal?: AbortSignal;
  secrets?: string[];
}): Promise<DetachedProcessHandle> {
  logger.info(
    packageVersion
      ? `Cloning agent-device @ v${packageVersion} into ${SRC_DIR}.`
      : `Cloning agent-device (latest) into ${SRC_DIR}.`
  );
  await cloneAgentDeviceAsync({ packageVersion, env, logger, signal });

  const packageManager = resolveConfiguredPackageManager(env, PackageManager.BUN);
  const install = resolvePackageInstall(packageManager, { production: true });
  logger.info(`Installing agent-device dependencies with ${install.command}.`);
  await spawn(install.command, install.args, {
    cwd: SRC_DIR,
    env,
    logger,
    signal,
  });

  signal?.throwIfAborted();
  logger.info('Launching daemon from cloned agent-device source.');
  // Git fallback is TypeScript source. The published path runs node on dist JS.
  return spawnDetached({
    command: 'bun',
    args: ['run', 'src/daemon.ts'],
    cwd: SRC_DIR,
    env: { ...env, ...AGENT_DEVICE_DAEMON_ENV },
    logger,
    secrets,
  });
}

async function cloneAgentDeviceAsync({
  packageVersion,
  env,
  logger,
  signal,
}: {
  packageVersion: string | undefined;
  env: BuildStepEnv;
  logger: bunyan;
  signal?: AbortSignal;
}): Promise<void> {
  const branchArgs = packageVersion ? ['--branch', `v${packageVersion}`] : [];
  await spawn('git', ['clone', '--depth', '1', ...branchArgs, AGENT_DEVICE_REPO_URL, SRC_DIR], {
    env,
    logger,
    signal,
  });
}

async function waitForDaemonInfoAsync({
  daemonProcess,
}: {
  daemonProcess: DetachedProcessHandle;
}): Promise<{ port: number; token: string }> {
  try {
    return await waitForFileAsync({
      filePath: DAEMON_JSON_PATH,
      timeoutMs: STARTUP_TIMEOUT_MS,
      description: 'agent-device daemon credentials',
      parse: parseDaemonInfo,
    });
  } catch (err) {
    const output = daemonProcess.getOutput();
    throw new SystemError(
      `${
        err instanceof Error
          ? err.message
          : `Timed out waiting for agent-device daemon credentials.`
      }${output ? `\nagent-device daemon output:\n${output}` : ''}`
    );
  }
}

async function getBunVersionForDiagnosticsAsync(env: BuildStepEnv): Promise<string> {
  try {
    const result = await spawn('bun', ['--version'], { stdio: 'pipe', env, cwd: os.tmpdir() });
    return result.stdout.trim() || 'unknown';
  } catch {
    return 'unknown';
  }
}

function createAgentDevicePackageSpec(packageVersion: string | undefined): string {
  const versionSpec = packageVersion ? packageVersion.replace(/^v(?=\d)/, '') : 'latest';
  return `${AGENT_DEVICE_PACKAGE_NAME}@${versionSpec}`;
}

async function installReplayPluginAsync(
  installDir: string,
  packageDir: string,
  spec: string,
  env: BuildStepEnv,
  signal?: AbortSignal
): Promise<void> {
  const timeout = AbortSignal.timeout(30_000);
  const stop = signal ? AbortSignal.any([signal, timeout]) : timeout;
  stop.throwIfAborted();
  const cli = path.join(packageDir, 'bin/agent-device.mjs');
  const task = spawn('node', [cli, 'plugins', 'add', spec, '--json'], {
    cwd: installDir,
    env,
    stdio: 'pipe',
    detached: true,
  });
  // The plugin CLI starts npm. Stop both before removing the temporary install.
  const abort = (): void => killProcessGroup(task.child, 'SIGKILL');
  stop.addEventListener('abort', abort, { once: true });
  try {
    await task;
    stop.throwIfAborted();
  } finally {
    stop.removeEventListener('abort', abort);
  }
}

function parseDaemonInfo(raw: string): { port: number; token: string } {
  const parsed = JSON.parse(raw) as unknown;
  if (
    !parsed ||
    typeof parsed !== 'object' ||
    typeof (parsed as { httpPort: unknown }).httpPort !== 'number' ||
    typeof (parsed as { token: unknown }).token !== 'string'
  ) {
    throw new SystemError(
      'Expected daemon credentials to contain { "httpPort": <number>, "token": "..." }.'
    );
  }
  const { httpPort, token } = parsed as { httpPort: number; token: string };
  return { port: httpPort, token };
}
