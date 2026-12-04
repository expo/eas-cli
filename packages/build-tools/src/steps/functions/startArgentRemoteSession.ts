import { SystemError } from '@expo/eas-build-job';
import { type bunyan } from '@expo/logger';
import { type Result, asyncResult } from '@expo/results';
import {
  BuildFunction,
  BuildRuntimePlatform,
  type BuildStepEnv,
  BuildStepInput,
  BuildStepInputValueTypeName,
} from '@expo/steps';
import spawn, { type SpawnOptions } from '@expo/turtle-spawn';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { setTimeout as setTimeoutAsync } from 'node:timers/promises';
import { z } from 'zod';

import { CustomBuildContext } from '../../customBuildContext';
import {
  uploadRemoteSessionConfigWithLocalEgressAsync,
  withLocalEgressSession,
} from '../utils/localEgressSession';
import { type DeviceSessionHost, startDeviceSessionHostAsync } from '../utils/deviceSessionHost';
import {
  createWarmDeviceSessionServer,
  runOnWarmIosSimulatorAsync,
} from '../utils/warmDeviceSessionHost';
import { type WarmIosSession } from '../utils/warmIosSession';
import { validateControllerVersion } from '../utils/controllerVersion';
import {
  parseSessionDeviceIdentifierInput,
  resolveIosSessionStartupAsync,
} from '../utils/iosSimulatorSession';
import {
  createNetworkCaptureInputProviders,
  parseNetworkCaptureInputs,
} from '../utils/networkCaptureFields';
import { Sentry } from '../../sentry';
import {
  PackageManager,
  resolveConfiguredPackageManager,
  resolvePackageAdd,
  resolvePackageExec,
} from '../../utils/packageManager';
import { isProcessDescendantOfAsync, killProcessGroup } from '../../utils/processes';
import { sleepAsync } from '../../utils/retry';
import { pollArgentArtifactsForUploadAsync } from '../utils/argentArtifacts';
import { ARGENT_EVENT_LOG_FILENAME, startArgentEventCollectionAsync } from '../utils/argentEvents';
import { watchDeviceRunSessionStartup } from '../utils/deviceRunSessionStartup';
import {
  DeviceRunSessionStoppedError,
  TOOL_TUNNEL_TEARDOWN_OPTIONS,
  createCorsOriginsInputProvider,
  createFrameAncestorsInputProvider,
  createIosSessionStartupInputProviders,
  createPrivatePreviewUrlInputProvider,
  createPublicPreviewInputProvider,
  createServeSimLaunchInputProviders,
  describeServeSimLaunch,
  ensureFfmpegInstalledOnceAsync,
  finishRemoteSessionAsync,
  getDeviceRunSessionIdOrThrow,
  getNgrokAuthtokenOrThrow,
  getNgrokTunnelDomainOrThrow,
  omitNgrokAuthtoken,
  parseCorsOriginsInput,
  parseFrameAncestorsInput,
  selectXcodeDeveloperDirectoryAsync,
  spawnDetached,
  startNgrokTunnelAsync,
  waitForDeviceRunSessionStoppedAsync,
} from '../utils/remoteDeviceRunSession';

const ARGENT_PACKAGE_NAME = '@swmansion/argent';
// 0.16.0 is the first version that exposes the tool-server event log flag; keeping the floor
// here lets us enable it (and the artifacts list endpoint) unconditionally below.
export const MIN_ARGENT_REMOTE_SESSION_VERSION = '0.16.0';
const ARGENT_ARTIFACTS_LIST_ENDPOINT_FLAG = 'artifacts-list-endpoint';
// Tells the tool-server to write its structured event log so we can collect session events.
const ARGENT_EVENT_LOG_FLAG = 'tool-server-event-log';
// On by default in Argent (since 0.17.0); we turn it off so recorded videos have no Argent
// watermark. Older versions that don't know the flag treat `disable` as a no-op.
const ARGENT_VIDEO_WATERMARK_FLAG = 'video-watermark';
const ARGENT_STATE_DIR = path.join(os.homedir(), '.argent');
// Pin the event log path explicitly and hand the same value to the tool-server (via
// ARGENT_EVENT_LOG) and the collector, so an ambient ARGENT_EVENT_LOG or a future change to
// Argent's default can never make the two disagree.
const ARGENT_EVENT_LOG_PATH = path.join(ARGENT_STATE_DIR, ARGENT_EVENT_LOG_FILENAME);
const STARTUP_TIMEOUT_MS = 60_000;

const ArgentToolServerStateSchema = z.object({
  port: z.number(),
  pid: z.number(),
  token: z.string().optional(),
});

type ArgentToolServerState = z.infer<typeof ArgentToolServerStateSchema>;

export function createStartArgentRemoteSessionBuildFunction(
  ctx: CustomBuildContext,
  { warm = false }: { warm?: boolean } = {}
): BuildFunction {
  return new BuildFunction({
    namespace: 'eas',
    id: warm ? 'start_warm_argent_remote_session' : 'start_argent_remote_session',
    name: 'Start argent remote session',
    __metricsId: warm ? 'eas/start_warm_argent_remote_session' : 'eas/start_argent_remote_session',
    inputProviders: [
      ...createServeSimLaunchInputProviders(),
      ...createIosSessionStartupInputProviders(),
      ...createNetworkCaptureInputProviders(),
      createPublicPreviewInputProvider(),
      createPrivatePreviewUrlInputProvider(),
      createFrameAncestorsInputProvider(),
      createCorsOriginsInputProvider(),
      BuildStepInput.createProvider({
        id: 'package_version',
        required: false,
        allowedValueTypeName: BuildStepInputValueTypeName.STRING,
      }),
      BuildStepInput.createProvider({
        id: 'max_idle_time_minutes',
        required: false,
        allowedValueTypeName: BuildStepInputValueTypeName.NUMBER,
      }),
      BuildStepInput.createProvider({
        id: 'max_duration_seconds',
        required: false,
        allowedValueTypeName: BuildStepInputValueTypeName.NUMBER,
      }),
    ],
    fn: withLocalEgressSession(async ({ logger, global }, { inputs, env: stepEnv, signal }) => {
      // Fail fast before any expensive setup if the injected env
      // vars are missing: DEVICE_RUN_SESSION_ID (to report the remote config
      // back to the API server), EAS_SIMULATOR_NGROK_TUNNEL_DOMAIN (base domain
      // for our ngrok tunnels), and NGROK_AUTHTOKEN (to authenticate them).
      const deviceRunSessionId = getDeviceRunSessionIdOrThrow(stepEnv);
      const ngrokTunnelDomain = getNgrokTunnelDomainOrThrow(stepEnv);
      const ngrokAuthtoken = getNgrokAuthtokenOrThrow(stepEnv);
      const env = omitNgrokAuthtoken(stepEnv);

      const packageVersion = inputs.package_version.value as string | undefined;
      // A missing or non-positive value disables the idle timeout (opt-in feature).
      const maxIdleTimeMinutes = inputs.max_idle_time_minutes.value as number | undefined;
      const maxDurationSeconds = inputs.max_duration_seconds?.value as number | undefined;
      const { runtimePlatform } = global;
      const deviceIdentifier = parseSessionDeviceIdentifierInput(inputs.device_identifier?.value, {
        runtimePlatform,
      });
      const startupStop = new AbortController();
      const watchSignal = signal
        ? AbortSignal.any([signal, startupStop.signal])
        : startupStop.signal;
      const startupWatch = watchDeviceRunSessionStartup({
        ctx,
        deviceRunSessionId,
        logger,
        startup: { signal: watchSignal, abort: reason => startupStop.abort(reason) },
      });
      const startSessionAsync = async (
        warmSession?: WarmIosSession,
        resolvedPackageVersion = packageVersion
      ): Promise<void> => {
        const versionSpec = resolvedPackageVersion ?? 'latest';
        validateControllerVersion({
          packageName: ARGENT_PACKAGE_NAME,
          minimumVersion: MIN_ARGENT_REMOTE_SESSION_VERSION,
          packageVersion: resolvedPackageVersion,
          logger,
        });
        const startupAbortController = new AbortController();
        const startupSignal = AbortSignal.any([watchSignal, startupAbortController.signal]);
        const packageManager = resolveConfiguredPackageManager(env, PackageManager.BUN);
        // Set only when the boot inserts libraries; every Argent command then runs from it.
        let argentInstall: ArgentInstall | undefined;
        const installArgentForBootAsync = async (): Promise<string[]> => {
          argentInstall = await installArgentAsync({
            packageSpec: `${ARGENT_PACKAGE_NAME}@${versionSpec}`,
            packageManager,
            env,
            logger,
            signal: startupSignal,
          });
          if (!argentInstall.bootstrapPath) {
            logger.warn(
              `${ARGENT_PACKAGE_NAME}@${versionSpec} has no native devtools bootstrap library, so native devtools tools do not work in this session.`
            );
            return [];
          }
          return [argentInstall.bootstrapPath];
        };
        const { launch, iosStartup } = await resolveIosSessionStartupAsync({
          // A warm Simulator is already booted, so its boot insert list is fixed.
          resolveBootLibrariesAsync: warmSession ? undefined : installArgentForBootAsync,
          runtimePlatform,
          bootSimulator: inputs.boot_simulator?.value as boolean | undefined,
          deviceIdentifier: warmSession?.device.udid ?? deviceIdentifier,
          installAppPath: inputs.install_app_path?.value as string | undefined,
          launchAppIdentifier: inputs.launch_app_identifier?.value,
          launchArgs: inputs.launch_args?.value,
          openUrl: inputs.open_url?.value,
          env,
          logger,
          signal: startupSignal,
        });
        const { networkCapture, networkCaptureFields } = parseNetworkCaptureInputs(
          {
            networkCapture: inputs.network_capture?.value,
            networkCaptureFields: inputs.network_capture_fields?.value,
          },
          { runtimePlatform }
        );
        logger.info(
          `Starting argent remote session (version: ${versionSpec}, runtime: ${runtimePlatform}).`
        );

        // Start the potentially slow installation while Argent is being prepared.
        // On Linux expo-device-hub calls this again and awaits the same in-flight
        // setup before launching. On macOS this remains non-blocking, so only a
        // recording started in the first moments may miss ffmpeg.
        // Never rejects, so `void` is safe.
        void ensureFfmpegInstalledOnceAsync({ runtimePlatform, env, logger });

        const argentExec = (args: string[]): { command: string; args: string[] } =>
          argentInstall
            ? { command: argentInstall.binPath, args }
            : resolvePackageExec(packageManager, [
                `${ARGENT_PACKAGE_NAME}@${versionSpec}`,
                ...args,
              ]);

        const artifactPollAbortController = new AbortController();
        let artifactPollingPromise: Promise<void> | undefined;
        let eventCollection:
          | Awaited<ReturnType<typeof startArgentEventCollectionAsync>>
          | undefined;
        let toolsTunnel: Awaited<ReturnType<typeof startNgrokTunnelAsync>> | undefined;
        let argentServer: ReturnType<typeof spawnDetached> | undefined;
        let hostStartup: Promise<Result<DeviceSessionHost>> | undefined;
        let sessionHost: DeviceSessionHost | undefined;
        let sessionFailed = false;
        let resolveWarmToolsReady: (() => void) | undefined;
        const warmToolsReady = warmSession
          ? new Promise<void>(resolve => {
              resolveWarmToolsReady = resolve;
            })
          : undefined;
        const startHost = () =>
          startDeviceSessionHostAsync(
            ctx,
            {
              ...iosStartup,
              separateLogPhase: true,
              runtimePlatform,
              env,
              logger,
              disableShare: inputs.public_preview?.value === false,
              privatePreviewUrl: inputs.private_preview_url?.value as string | undefined,
              frameAncestors: parseFrameAncestorsInput(inputs.frame_ancestors?.value),
              corsOrigins: parseCorsOriginsInput(inputs.cors_origins?.value),
              timeoutMs: STARTUP_TIMEOUT_MS,
              preview: { baseDomain: ngrokTunnelDomain, authtoken: ngrokAuthtoken },
              signal: startupSignal,
              onStartupError: error => startupAbortController.abort(error),
              ...launch,
              networkCapture,
              networkCaptureFields,
            },
            ...(warmSession
              ? [
                  createWarmDeviceSessionServer(ctx, logger, warmSession, {
                    onToolsReady: resolveWarmToolsReady,
                  }),
                ]
              : [])
          ).catch(error => {
            startupAbortController.abort(error);
            throw error;
          });
        try {
          if (iosStartup) {
            hostStartup = asyncResult(startHost());
          }
          let toolServerPort: number;
          let toolServerToken: string | undefined;
          if (warmSession) {
            // Adoption prepares the launcher's Argent server for the claimed device. Once
            // prepared, open the Argent tunnel in parallel with app setup and preview startup.
            const host = (hostStartup ??= asyncResult(startHost()));
            const ready = await Promise.race([warmToolsReady!.then(() => undefined), host]);
            if (ready) {
              sessionHost = ready.enforceValue();
            }
            startupSignal.throwIfAborted();
            const tools = warmSession.tools;
            if (!tools) {
              throw new Error('The warm Argent server was not prepared.');
            }
            toolServerPort = tools.port;
            toolServerToken = tools.token;
          } else {
            logger.info('Enabling the Argent artifacts list endpoint flag.');
            const enableArtifacts = argentExec(['enable', ARGENT_ARTIFACTS_LIST_ENDPOINT_FLAG]);
            await runArgentSetupCommandAsync(
              enableArtifacts.command,
              enableArtifacts.args,
              { env, logger },
              startupSignal
            );

            logger.info('Enabling the Argent tool-server event log flag.');
            const enableEventLog = argentExec(['enable', ARGENT_EVENT_LOG_FLAG]);
            await runArgentSetupCommandAsync(
              enableEventLog.command,
              enableEventLog.args,
              { env, logger },
              startupSignal
            );

            logger.info('Disabling the Argent video watermark flag.');
            const disableVideoWatermark = argentExec(['disable', ARGENT_VIDEO_WATERMARK_FLAG]);
            // The watermark is cosmetic, so a failure here must not fail the session.
            try {
              await runArgentSetupCommandAsync(
                disableVideoWatermark.command,
                disableVideoWatermark.args,
                { env, logger },
                startupSignal
              );
            } catch (err) {
              startupSignal?.throwIfAborted();
              logger.warn(
                { err },
                'Could not disable the Argent video watermark, so recorded videos may include it. Continuing the session.'
              );
            }

            startupSignal?.throwIfAborted();
            const startServer = argentExec([
              'server',
              'start',
              '--port',
              '0',
              '--idle-timeout',
              '0',
              '--force',
            ]);
            logger.info(
              `Launching ${ARGENT_PACKAGE_NAME}@${versionSpec} tool-server via ${startServer.command}.`
            );
            // Keep Argent itself in foreground mode under the detached process. This preserves
            // the npx/bun -> Argent CLI -> tool-server ancestry used to identify the matching state file.
            const secrets: string[] = [];
            argentServer = spawnDetached({
              command: startServer.command,
              args: startServer.args,
              env: {
                ...env,
                ARGENT_EVENT_LOG: ARGENT_EVENT_LOG_PATH,
                ARGENT_EMULATOR_NO_WINDOW: '1',
              },
              logger,
              secrets,
            });
            if (argentServer.pid === undefined) {
              throw new SystemError(
                'Failed to start Argent: could not determine the PID of the launched process.'
              );
            }

            logger.info(`Waiting for argent tool-server state in ${ARGENT_STATE_DIR}.`);
            try {
              const toolServerState = await waitForArgentToolServerStateAsync({
                stateDir: ARGENT_STATE_DIR,
                ancestorPid: argentServer.pid,
                timeoutMs: STARTUP_TIMEOUT_MS,
                getExitError: argentServer.getExitError,
                signal: startupSignal,
              });
              toolServerPort = toolServerState.port;
              toolServerToken = toolServerState.token;
              if (toolServerToken) {
                secrets.push(toolServerToken);
              }
            } catch (err) {
              const output = argentServer.getOutput();
              throw new SystemError(
                `${
                  err instanceof Error
                    ? err.message
                    : `Timed out waiting for argent tool-server state.`
                }${output ? `\nArgent tool-server output:\n${output}` : ''}`
              );
            }
            if (hostStartup) {
              sessionHost = (await hostStartup).enforceValue();
            }
            startupSignal?.throwIfAborted();
          }
          logger.info(`Argent tool-server is listening on port ${toolServerPort}.`);
          const startArgentCollectionAsync = async (): Promise<
            Awaited<ReturnType<typeof startArgentEventCollectionAsync>>
          > => {
            const artifactPollSignal = signal
              ? AbortSignal.any([signal, artifactPollAbortController.signal])
              : artifactPollAbortController.signal;
            artifactPollingPromise = pollArgentArtifactsForUploadAsync(ctx, {
              deviceRunSessionId,
              toolsUrl: `http://127.0.0.1:${toolServerPort}`,
              toolsAuthToken: toolServerToken,
              logger,
              signal: artifactPollSignal,
            });
            // Attach a handler at once; teardown still awaits and reports any rejection.
            void artifactPollingPromise?.catch(() => {});

            eventCollection = await startArgentEventCollectionAsync({
              ctx,
              deviceRunSessionId,
              sessionStartedAtMs: warmSession?.claimedAtMs,
              eventLogPath: warmSession?.argentEventLogPath ?? ARGENT_EVENT_LOG_PATH,
              logger,
            });
            return eventCollection;
          };

          let activeEventCollection = !warmSession ? await startArgentCollectionAsync() : undefined;

          toolsTunnel = await startNgrokTunnelAsync({
            port: toolServerPort,
            subdomainPrefix: 'argent',
            baseDomain: ngrokTunnelDomain,
            authtoken: ngrokAuthtoken,
            rewriteHostHeader: true,
            healthCheck: { path: '/tools', statuses: [200, 401] },
            logger,
            signal: startupSignal,
          });
          const publicToolsUrl = toolsTunnel.url;
          logger.info(`Tunnel is ready at ${publicToolsUrl}.`);

          const launchDescription = describeServeSimLaunch(launch);
          if (launchDescription) {
            logger.info(launchDescription);
          }
          sessionHost ??= (await (hostStartup ??= asyncResult(startHost()))).enforceValue();
          startupSignal.throwIfAborted();

          // On warm sessions, start polling and event collection only after the session host
          // succeeds so host-startup cleanup cannot stop the warm Argent server mid-inventory.
          activeEventCollection ??= await startArgentCollectionAsync();

          const webPreview = await sessionHost.openPreviewAsync();
          logger.info(
            webPreview.sharePageUrl
              ? `Web preview URL: ${webPreview.sharePageUrl} (server: ${webPreview.apiUrl}).`
              : 'Private preview URL unavailable for this session.'
          );

          const sessionStart = await uploadRemoteSessionConfigWithLocalEgressAsync({
            env,
            signal: startupSignal,
            ctx,
            deviceRunSessionId,
            remoteConfig: {
              toolsUrl: publicToolsUrl,
              ...(toolServerToken ? { toolsAuthToken: toolServerToken } : {}),
              webPreviewUrl: webPreview.previewPageUrl,
              previewApiUrl: webPreview.apiUrl,
              ...(webPreview.previewToken ? { webPreviewToken: webPreview.previewToken } : {}),
            },
            logger,
          });
          if (sessionStart === 'stopped') {
            return;
          }

          await startupWatch.completeAsync();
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
                    getLastEventObservedAt: activeEventCollection.getLastEventObservedAt,
                    getLastPreviewActivityAt: () => sessionHost?.getLastPreviewActivityAt(),
                  }
                : undefined,
          });
        } catch (error) {
          if (
            startupSignal.reason instanceof DeviceRunSessionStoppedError &&
            !(error instanceof AggregateError)
          ) {
            throw startupSignal.reason;
          }
          sessionFailed = true;
          throw error instanceof AggregateError
            ? error
            : startupSignal.aborted &&
                !(startupSignal.reason instanceof DeviceRunSessionStoppedError)
              ? startupSignal.reason
              : error;
        } finally {
          startupAbortController.abort(new Error('Argent session ended.'));
          const toolTeardown = (async () => {
            try {
              if (eventCollection) {
                await stopArgentEventCollectionSafelyAsync({
                  eventCollection,
                  deviceRunSessionId,
                  logger,
                });
              }
              artifactPollAbortController.abort();
              try {
                await artifactPollingPromise;
              } catch (err) {
                const error = err instanceof Error ? err : new Error(String(err));
                Sentry.capture('Could not finish Argent remote session artifact polling', error);
                logger.warn(
                  { err: error },
                  'Could not finish Argent remote session artifact polling.'
                );
              }
            } finally {
              await argentServer?.stopAsync();
            }
          })();
          await finishRemoteSessionAsync({
            logger,
            device: { runtimePlatform, env },
            sessionFailed,
            teardown: [
              ['Argent tunnel', toolsTunnel?.stopAsync(), TOOL_TUNNEL_TEARDOWN_OPTIONS],
              ['Argent tool-server', toolTeardown],
              [
                'session host',
                hostStartup?.then(async result => {
                  if (warmSession) {
                    // The warm host owns Argent too; leave it alive until the final downloads finish.
                    await Promise.allSettled([toolTeardown]);
                  }
                  if (result.reason instanceof AggregateError) {
                    throw result.reason;
                  }
                  await result.value?.finishAsync();
                }),
              ],
            ],
          });
        }
      };
      try {
        if (runtimePlatform === BuildRuntimePlatform.DARWIN) {
          await selectXcodeDeveloperDirectoryAsync({ env, logger });
        }
        watchSignal.throwIfAborted();
        if (warm && runtimePlatform === BuildRuntimePlatform.DARWIN) {
          await runOnWarmIosSimulatorAsync(
            {
              engine: 'argent',
              requestedDevice: deviceIdentifier,
              packageVersion,
              env,
              logger,
              signal: watchSignal,
            },
            startSessionAsync
          );
        } else {
          await startSessionAsync();
        }
      } catch (error) {
        if (error !== startupWatch.stopped) {
          throw error;
        }
      } finally {
        await startupWatch.finishAsync();
      }
    }),
  });
}

export async function stopArgentEventCollectionSafelyAsync({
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
    Sentry.capture('Could not finish argent session event collection', error, {
      level: 'warning',
      tags: { phase: 'argent-event-collection', operation: 'stop' },
      extras: { deviceRunSessionId },
    });
    logger.warn({ err: error }, 'Could not finish argent session event collection.');
  }
}

// Argent inserts the bootstrap into DYLD_INSERT_LIBRARIES, and the bootstrap loads the other
// native devtools libraries from its own directory. The second name is the pre-rename one.
const ARGENT_BOOTSTRAP_DYLIB_FILES = [
  'libArgentInjectionBootstrap.dylib',
  'libInjectionBootstrap.dylib',
];

type ArgentInstall = {
  /** The Argent CLI to run in place of a package runner. */
  binPath: string;
  /** Absent when this Argent version has no bootstrap library. */
  bootstrapPath?: string;
};

/**
 * Installs Argent into its own directory. A Simulator whose boot inserts
 * libraries, such as a local egress one, needs the path of Argent's bootstrap
 * library before it boots, and the tool-server must run from the same install
 * so that the bootstrap matches it.
 *
 * A successful install is not removed: the Simulator keeps the bootstrap in
 * its boot environment until it shuts down, and a process that cannot load an
 * inserted library does not start. A failed or stopped install is removed.
 */
export async function installArgentAsync({
  packageSpec,
  packageManager,
  env,
  logger,
  signal,
}: {
  packageSpec: string;
  packageManager: PackageManager;
  env: BuildStepEnv;
  logger: bunyan;
  signal?: AbortSignal;
}): Promise<ArgentInstall> {
  const installDir = await fs.promises.mkdtemp(path.join(os.tmpdir(), 'eas-argent-'));
  const add = resolvePackageAdd(packageManager, packageSpec);
  try {
    await fs.promises.writeFile(
      path.join(installDir, 'package.json'),
      `${JSON.stringify({ name: 'eas-argent', private: true })}\n`
    );
    logger.info(
      `Installing ${packageSpec} with ${add.command} before the Simulator boots, so its native devtools load with the libraries that the boot inserts.`
    );
    await runArgentSetupCommandAsync(
      add.command,
      add.args,
      {
        cwd: installDir,
        // Yarn 2+ defaults to Plug'n'Play, which has no node_modules to find the CLI and dylibs in.
        env:
          packageManager === PackageManager.YARN
            ? { ...env, YARN_NODE_LINKER: 'node-modules' }
            : env,
        logger,
      },
      signal
    );
    const binPath = path.join(installDir, 'node_modules', '.bin', 'argent');
    if (!fs.existsSync(binPath)) {
      throw new Error(`Expected the Argent CLI at ${binPath} after the install.`);
    }
    const dylibDir = path.join(installDir, 'node_modules', ARGENT_PACKAGE_NAME, 'dylibs');
    const bootstrapPath = ARGENT_BOOTSTRAP_DYLIB_FILES.map(file => path.join(dylibDir, file)).find(
      file => fs.existsSync(file)
    );
    return { binPath, bootstrapPath };
  } catch (err) {
    await fs.promises.rm(installDir, { recursive: true, force: true });
    // A Stop kills the install; report the Stop, not the killed process.
    signal?.throwIfAborted();
    throw new SystemError(
      `Could not install ${packageSpec} with ${add.command}: ${err instanceof Error ? err.message : String(err)}`,
      { cause: err }
    );
  }
}

async function runArgentSetupCommandAsync(
  command: string,
  args: string[],
  options: SpawnOptions,
  signal?: AbortSignal
): Promise<void> {
  if (!signal) {
    await spawn(command, args, options);
    return;
  }
  signal.throwIfAborted();
  const task = spawn(command, args, { ...options, detached: true });
  const abort = (): void => killProcessGroup(task.child, 'SIGKILL');
  signal.addEventListener('abort', abort, { once: true });
  if (signal.aborted) {
    abort();
  }
  try {
    await task;
    signal.throwIfAborted();
  } finally {
    signal.removeEventListener('abort', abort);
  }
}

function parseArgentToolServerState(raw: string): ArgentToolServerState {
  let json: unknown;
  try {
    json = JSON.parse(raw);
  } catch (err) {
    throw new SystemError('Expected tool-server state to contain valid JSON.', { cause: err });
  }
  const result = ArgentToolServerStateSchema.safeParse(json);
  if (!result.success) {
    throw new SystemError(
      `Expected tool-server state to contain { "port": <number>, "pid": <number>, ... }: ${result.error.message}`
    );
  }
  return result.data;
}

export async function waitForArgentToolServerStateAsync({
  stateDir,
  ancestorPid,
  timeoutMs,
  pollIntervalMs = 1_000,
  getExitError,
  signal,
}: {
  stateDir: string;
  ancestorPid: number;
  timeoutMs: number;
  pollIntervalMs?: number;
  getExitError?: () => Error | undefined;
  signal?: AbortSignal;
}): Promise<ArgentToolServerState> {
  signal?.throwIfAborted();
  const deadline = Date.now() + timeoutMs;
  let lastError: unknown;
  const throwIfExited = (): void => {
    const error = getExitError?.();
    if (error) {
      throw new SystemError(`Argent exited before becoming ready: ${error.message}`);
    }
  };

  while (Date.now() < deadline) {
    signal?.throwIfAborted();
    throwIfExited();
    let matchingState: ArgentToolServerState | undefined;
    try {
      const stateFileNames = (await fs.promises.readdir(stateDir)).filter(
        name => name.startsWith('tool-server') && name.endsWith('.json')
      );
      for (const stateFileName of stateFileNames) {
        try {
          const state = parseArgentToolServerState(
            await fs.promises.readFile(path.join(stateDir, stateFileName), 'utf8')
          );
          if (await isProcessDescendantOfAsync(state.pid, ancestorPid)) {
            matchingState = state;
            break;
          }
        } catch (err) {
          if ((err as NodeJS.ErrnoException).code !== 'ENOENT' && !(err instanceof SystemError)) {
            throw err;
          }
        }
      }
    } catch (err) {
      lastError = err;
    }
    // Keep process failures outside the retryable state-file read errors.
    signal?.throwIfAborted();
    throwIfExited();
    if (matchingState) {
      return matchingState;
    }
    if (signal) {
      await setTimeoutAsync(pollIntervalMs, undefined, { signal });
    } else {
      await sleepAsync(pollIntervalMs);
    }
  }

  signal?.throwIfAborted();
  throw new SystemError(
    `Timed out waiting for an argent tool-server state file belonging to process ${ancestorPid} in ${stateDir}${
      lastError instanceof Error ? `: ${lastError.message}` : ''
    }.`
  );
}
