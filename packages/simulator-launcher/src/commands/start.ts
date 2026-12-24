import { once } from 'node:events';
import { setTimeout as sleepAsync } from 'node:timers/promises';

import { prefetchAsync } from './prefetch';
import { createAgentDeviceTool } from '../utils/agentDevice';
import { createArgentTool } from '../utils/argent';
import { startExpoGoPreinstall } from '../utils/expoGo';
import { readPreparedExpoGoAsync } from '../utils/preparedExpoGo';
import { getConfiguredToolVersions } from '../utils/packageSpecs';
import {
  type ChildProcessHandle,
  commands,
  getNormalizedPsEnv,
  isProcessRunningWithStartTimeAsync,
  stopProcessAndDescendantsAsync,
} from '../utils/processes';
import { getServeSimLogPath, startServeSim, waitForServeSimReadyAsync } from '../utils/serveSim';
import {
  disableApsdAsync,
  listAvailableSimulatorsAsync,
  selectSimulators,
  selectWarmupSimulators,
  shutdownSimulatorAsync,
  waitForSimulatorBootAsync,
} from '../utils/simulator';
import {
  type ClaimInput,
  ClaimInputSchema,
  type LauncherState,
  type PreinstalledApp,
  type SimulatorDevice,
  type ToolServer,
  type WarmServer,
  type WarmSessionInfo,
  readLauncherStateAsync,
  updateLauncherStateAsync,
} from '../utils/state';
import { type StartedTool, type WarmTool, startTool } from '../utils/tools';

const LAUNCHER_VERSION: string = require('../../package.json').version;
// Match build-tools' SERVE_SIM_STOP_GRACE_PERIOD_MS (120s recording finalization + 10s margin).
// Adopted stops get a matching 210s budget in stop.ts for SIGKILL drain and Simulator shutdown.
const ADOPTED_SERVER_SIGTERM_GRACE_MS = 130_000;

type WarmSimulatorSession = {
  prepareAsync(): Promise<WarmSessionInfo>;
  waitForWarmupAsync(): Promise<void>;
  claimAsync(request: ClaimInput): Promise<{ device: SimulatorDevice }>;
  prepareToolsAsync(): Promise<{ preinstalledExpoGo?: PreinstalledApp; tools?: ToolServer }>;
  stopAsync(options?: { adopted?: boolean }): Promise<void>;
};

export async function startAsync(bootUuid: string, warmup = false): Promise<number> {
  const initial = await updateLauncherStateAsync(bootUuid, state => {
    if (state?.status === 'disabled') {
      if (warmup) {
        throw new Error('Warmup requires a fresh boot; preparation is already disabled.');
      }
      return state;
    }
    if (state) {
      throw new Error('Simulator preparation has already been started or disabled for this boot.');
    }
    return {
      bootUuid,
      status: 'starting',
      controllerPid: process.pid,
      launcherVersion: LAUNCHER_VERSION,
    };
  });
  if (initial.status === 'disabled') {
    return 0;
  }
  await runWarmSimulatorSessionAsync(bootUuid, warmup);
  return 0;
}

export async function runWarmSimulatorSessionAsync(
  bootUuid: string,
  warmup = false
): Promise<void> {
  const shutdown = new AbortController();
  // This deadline bounds tool preparation; it is not a settling delay. Cleanup is always joined.
  const signal = warmup
    ? AbortSignal.any([shutdown.signal, AbortSignal.timeout(600_000)])
    : shutdown.signal;
  const interruption = new Error(
    'Simulator preparation was interrupted; cleanup may still be running.'
  );
  const requestShutdown = (): void => shutdown.abort(interruption);
  process.on('SIGTERM', requestShutdown);
  process.on('SIGINT', requestShutdown);
  const watcherAbort = new AbortController();
  let sessionError: unknown;
  let warm: WarmSessionInfo | undefined;
  let controllerStartTime: string | undefined;
  function requireOwnedState(
    state: LauncherState | undefined,
    expected?: LauncherState['status']
  ): LauncherState {
    if (state?.status === 'stopping' || state?.status === 'disabled') {
      requestShutdown();
    }
    const expectedStartTime = warm?.controllerStartTime ?? controllerStartTime;
    if (
      !state ||
      state.controllerPid !== process.pid ||
      (expected && state.status !== expected) ||
      (expectedStartTime &&
        state.controllerStartTime &&
        state.controllerStartTime !== expectedStartTime)
    ) {
      throw interruption;
    }
    return state;
  }
  async function throwIfStoppingAsync(): Promise<void> {
    signal.throwIfAborted();
    requireOwnedState(await readLauncherStateAsync(bootUuid));
    signal.throwIfAborted();
  }
  const session = createWarmSimulatorSession({
    signal,
    warmup,
    throwIfStoppingAsync,
    async onControllerStartTimeAsync(startTime) {
      controllerStartTime = startTime;
      await updateLauncherStateAsync(
        bootUuid,
        state => ({
          ...requireOwnedState(state, 'starting'),
          controllerStartTime: startTime,
        }),
        signal
      );
    },
    onPreparationFailure(error) {
      if (!signal.aborted) {
        sessionError = error;
      }
      shutdown.abort(error);
    },
  });
  const watcher = (async () => {
    while (!watcherAbort.signal.aborted) {
      await throwIfStoppingAsync();
      await sleepAsync(100, undefined, { signal: watcherAbort.signal });
    }
  })().catch(error => {
    if (!watcherAbort.signal.aborted && !signal.aborted) {
      sessionError ??= error;
      requestShutdown();
    }
  });
  async function prepareDefaultDeviceAsync(): Promise<void> {
    await throwIfStoppingAsync();
    const prepared = await session.prepareAsync();
    warm = prepared;
    await updateLauncherStateAsync(
      bootUuid,
      state => ({
        ...requireOwnedState(state, 'starting'),
        ...prepared,
        status: 'ready',
      }),
      signal
    );
  }

  async function handleOneClaimAsync(): Promise<void> {
    while (!signal.aborted) {
      const state = requireOwnedState(await readLauncherStateAsync(bootUuid));
      if (state.status === 'claiming') {
        const request = ClaimInputSchema.parse(state);
        const { device } = await session.claimAsync(request);
        // Stop can arrive during native work; recheck ownership under the state lock.
        await updateLauncherStateAsync(
          bootUuid,
          current => {
            const owned = requireOwnedState(current, 'claiming');
            if (
              owned.engine !== request.engine ||
              owned.requestedDevice !== request.requestedDevice
            ) {
              throw interruption;
            }
            return {
              ...owned,
              status: 'claimed',
              device,
            };
          },
          signal
        );
        return;
      }
      await sleepAsync(100, undefined, { signal });
    }
    signal.throwIfAborted();
  }

  async function finishSessionAsync(): Promise<void> {
    const stoppingState = await updateLauncherStateAsync(bootUuid, state => ({
      ...requireOwnedState(state),
      ...(controllerStartTime ? { controllerStartTime } : {}),
      status: 'stopping',
      ...(sessionError !== undefined
        ? { error: sessionError instanceof Error ? sessionError.message : String(sessionError) }
        : {}),
    })).catch(error => {
      sessionError ??= error;
      return undefined;
    });
    const persistedState =
      stoppingState ?? (await readLauncherStateAsync(bootUuid).catch(() => undefined));
    const persistedAdopted = Boolean(
      persistedState?.adoptionStarted ||
      persistedState?.prepareToolsRequested ||
      persistedState?.toolsReady
    );
    try {
      await session.stopAsync({ adopted: persistedAdopted });
    } catch (error) {
      await updateLauncherStateAsync(bootUuid, state => ({
        ...requireOwnedState(state),
        ...(controllerStartTime ? { controllerStartTime } : {}),
        status: 'stopping',
        error: error instanceof Error ? error.message : String(error),
      })).catch(() => {});
      throw error;
    }
    // Only confirmed cleanup may publish disabled, which lets a job safely start cold.
    await updateLauncherStateAsync(bootUuid, state => ({
      ...requireOwnedState(state, 'stopping'),
      status: 'disabled',
    }));
    if (sessionError) {
      throw sessionError;
    }
  }

  try {
    try {
      if (process.env.EXPO_SIMULATOR_STARTUP !== '1') {
        if (warmup) {
          throw new Error('Warmup requires EXPO_SIMULATOR_STARTUP=1.');
        }
        process.stderr.write('EXPO_SIMULATOR_STARTUP is not 1; Simulator warmup is disabled.\n');
        requestShutdown();
      }
      if (warmup) {
        await prefetchAsync(signal);
        // Keep the state starting: tool preparation is never available for a job claim.
        warm = await session.prepareAsync();
        await session.waitForWarmupAsync();
        await throwIfStoppingAsync();
      } else {
        await prepareDefaultDeviceAsync();
        await handleOneClaimAsync();
        while (!signal.aborted) {
          const state = requireOwnedState(await readLauncherStateAsync(bootUuid), 'claimed');
          if (state.prepareToolsRequested && !state.toolsReady) {
            const prepared = await session.prepareToolsAsync();
            await updateLauncherStateAsync(
              bootUuid,
              current => ({
                ...requireOwnedState(current, 'claimed'),
                ...prepared,
                toolsReady: true,
              }),
              signal
            );
            break;
          }
          await sleepAsync(100, undefined, { signal });
        }
        if (!signal.aborted) {
          await once(signal, 'abort');
        }
      }
    } catch (error) {
      if (warmup || !signal.aborted) {
        sessionError ??= error;
      }
    }

    await finishSessionAsync();
  } finally {
    watcherAbort.abort();
    await watcher;
    process.off('SIGTERM', requestShutdown);
    process.off('SIGINT', requestShutdown);
  }
}

/** Own one orphan process and its tool/preinstall work before any preparation awaits. */
export function createWarmSimulatorSession({
  signal: parentSignal,
  warmup = false,
  throwIfStoppingAsync,
  onControllerStartTimeAsync,
  onPreparationFailure,
}: {
  signal: AbortSignal;
  warmup?: boolean;
  throwIfStoppingAsync(): Promise<void>;
  onControllerStartTimeAsync?(startTime: string): Promise<void> | void;
  onPreparationFailure(error: unknown): void;
}): WarmSimulatorSession {
  const lifetime = new AbortController();
  const signal = AbortSignal.any([parentSignal, lifetime.signal]);
  const warmTools = [createAgentDeviceTool(), createArgentTool(onPreparationFailure)];
  const startedTools = new Map<WarmTool, StartedTool>();
  const ownedDevices = new Set<string>();
  // Each device's apsd step; only the terminal stop joins them.
  const simulatorSetups = new Map<string, Promise<void>>();
  let preparation: Promise<WarmSessionInfo> | undefined;
  let server: ChildProcessHandle | undefined;
  let verifiedServer: WarmServer | undefined;
  let info: WarmSessionInfo;
  let availableDevices: SimulatorDevice[];
  let warmDevices: SimulatorDevice[] = [];
  let request: ClaimInput | undefined;
  let adoptedToolsPrepared = false;
  let stopping = false;
  let expoGo: ReturnType<typeof startExpoGoPreinstall> | undefined;
  let selectedPreinstall: Promise<PreinstalledApp | undefined> = Promise.resolve(undefined);
  let launcherCachePriming: Promise<void> = Promise.resolve();
  let simulatorPreparation: Promise<void> = Promise.resolve();
  let toolRetirement: Promise<PromiseSettledResult<void>[]> = Promise.resolve([]);

  /**
   * Sets up each device once `ready` settles and the device booted: disable apsd and preinstall
   * Expo Go in parallel. Claim does not wait for this; stop joins it.
   */
  async function startSimulatorsSetupAsync(
    udids: string[],
    ready: Promise<unknown>
  ): Promise<void> {
    await Promise.all(
      udids.map(async udid => {
        if (simulatorSetups.has(udid)) {
          return;
        }
        // serve-sim boots every device; its ready already covers the default device's boot.
        const booted =
          udid === warmDevices[0]?.udid
            ? ready
            : ready.then(() => waitForSimulatorBootAsync(udid, signal));
        const apsd = booted.then(() =>
          disableApsdAsync(udid, signal).catch(error => {
            signal.throwIfAborted();
            if (warmup) {
              throw error;
            }
            process.stderr.write(`Could not disable apsd on ${udid}; continuing: ${error}\n`);
          })
        );
        simulatorSetups.set(udid, apsd);
        void apsd.catch(() => {
          if (simulatorSetups.get(udid) === apsd) {
            simulatorSetups.delete(udid);
          }
        });
        await Promise.all([
          apsd,
          booted.then(() => expoGo?.preinstallOnDeviceAsync(udid, Promise.resolve(), signal)),
        ]);
      })
    );
  }

  async function resolveDeviceAsync(selector: string): Promise<SimulatorDevice> {
    for (let attempt = 0; ; attempt++) {
      const matches = selectSimulators(availableDevices, selector);
      if (matches.length === 1) {
        return matches[0];
      }
      if (matches.length > 1 || attempt === 1) {
        throw new Error(
          `Could not select one available Simulator for ${selector}. Use an exact available device name or UDID.`
        );
      }
      await throwIfStoppingAsync();
      availableDevices = await listAvailableSimulatorsAsync(signal);
    }
  }

  async function primeLauncherCacheAsync(): Promise<void> {
    for (let attempt = 0; attempt < 2; attempt++) {
      try {
        await commands.runAsync(
          'bun',
          ['x', `@expo/simulator-launcher@${LAUNCHER_VERSION}`, '--version'],
          AbortSignal.any([signal, AbortSignal.timeout(30_000)])
        );
        return;
      } catch (error) {
        signal.throwIfAborted();
        if (attempt === 1) {
          process.stderr.write(
            `Could not cache the Simulator launcher version; claim/stop may need the registry: ${error}\n`
          );
        }
      }
    }
  }

  async function prepareDefaultAsync(): Promise<WarmSessionInfo> {
    signal.throwIfAborted();
    const versions = getConfiguredToolVersions();
    const preparedExpoGo = await readPreparedExpoGoAsync();
    signal.throwIfAborted();
    availableDevices = await listAvailableSimulatorsAsync(signal);
    signal.throwIfAborted();
    warmDevices = selectWarmupSimulators(availableDevices, process.env.EXPO_SIMULATOR_DEVICE);
    const controllerStartTime = (
      await commands.runAsync('ps', ['-p', String(process.pid), '-o', 'lstart='], signal, {
        env: getNormalizedPsEnv(),
      })
    ).trim();
    signal.throwIfAborted();
    if (!controllerStartTime) {
      throw new Error(
        'Could not read the Simulator launcher process start time; the warm session cannot be verified.'
      );
    }
    await onControllerStartTimeAsync?.(controllerStartTime);
    signal.throwIfAborted();
    const first = warmDevices[0];
    // serve-sim owns all boot/selection work, including partial boots during failed adoption.
    server = startServeSim(
      warmDevices.map(device => device.udid),
      signal
    );
    if (typeof server.child.once === 'function') {
      server.child.once('exit', () => {
        if (verifiedServer && !stopping && !signal.aborted) {
          onPreparationFailure(new Error('serve-sim exited unexpectedly.'));
        }
      });
    }
    for (const device of warmDevices) {
      ownedDevices.add(device.udid);
    }
    const ready = waitForServeSimReadyAsync(first.udid, server, signal).then(serverInfo => {
      verifiedServer = serverInfo;
      return serverInfo;
    });
    void ready.catch(() => {});
    if (process.env.EXPO_SIMULATOR_PREINSTALL_EXPO_GO !== '0') {
      expoGo = startExpoGoPreinstall(signal, preparedExpoGo, warmup);
    }
    for (const tool of warmTools) {
      startedTools.set(tool, startTool(tool, first.udid, ready, signal, onPreparationFailure));
    }
    simulatorPreparation = startSimulatorsSetupAsync(
      warmDevices.map(device => device.udid),
      ready
    );
    void simulatorPreparation.catch(error => {
      if (!warmup && !signal.aborted) {
        process.stderr.write(`Could not finish Simulator warmup; continuing: ${error}\n`);
      }
    });
    launcherCachePriming = primeLauncherCacheAsync();
    const [serverInfo] = await Promise.all([ready, launcherCachePriming]);
    const agentDeviceStateDir = process.env.AGENT_DEVICE_STATE_DIR;
    const argentEventLogPath = process.env.ARGENT_EVENT_LOG;
    if (!agentDeviceStateDir || !argentEventLogPath) {
      throw new Error('The warm Simulator tool paths are not configured.');
    }
    info = {
      ...versions,
      device: first,
      server: serverInfo,
      controllerPid: process.pid,
      controllerStartTime,
      agentDeviceStateDir,
      argentEventLogPath,
      serveSimLogPath: getServeSimLogPath(),
    };
    return info;
  }

  return {
    async prepareAsync() {
      return await (preparation ??= prepareDefaultAsync());
    },
    async waitForWarmupAsync() {
      await preparation;
      await Promise.all([
        simulatorPreparation,
        ...[...startedTools.values()].map(tool => tool.ready),
      ]);
      if (expoGo) {
        // Every install has settled. Reuse claim's existing result checks and archive drain.
        for (const device of warmDevices) {
          if (!(await expoGo.claimAsync(device.udid))) {
            throw new Error(`Expo Go preparation did not finish on Simulator ${device.udid}.`);
          }
        }
      }
      signal.throwIfAborted();
    },
    async claimAsync(input) {
      if (request || stopping) {
        throw new Error('This warm Simulator session has already been claimed or is stopping.');
      }
      request = input;
      // Latch every installation before any asynchronous selection, so no new one starts.
      // Installs already running continue. Adoption may shut down an unused device during its
      // install, which then fails with a warning; stop joins them all.
      const preinstalls = new Map(
        warmDevices.map(device => {
          const result = expoGo?.claimAsync(device.udid) ?? Promise.resolve(undefined);
          void result.catch(() => {});
          return [device.udid, result] as const;
        })
      );
      await throwIfStoppingAsync();
      const selected = input.requestedDevice
        ? await resolveDeviceAsync(input.requestedDevice)
        : warmDevices[0];
      ownedDevices.add(selected.udid);
      const requestedTool = warmTools.find(tool => tool.name === input.engine);
      const sameDevice = selected.udid === warmDevices[0].udid;
      toolRetirement = Promise.allSettled(
        [...startedTools]
          .filter(
            ([tool]) => tool !== requestedTool || (tool.name === 'agent-device' && !sameDevice)
          )
          .map(([tool, started]) => {
            startedTools.delete(tool);
            // The job owns the device now; the terminal stop retries this tool.
            return started.stopAsync().catch(error => {
              process.stderr.write(`Could not stop ${tool.name}; retrying at stop: ${error}\n`);
              throw error;
            });
          })
      );
      // The claim does not wait for warmup work; prepare-tools waits for this device's install.
      selectedPreinstall = preinstalls.get(selected.udid) ?? Promise.resolve(undefined);
      info = { ...info, device: selected };
      return { device: selected };
    },
    async prepareToolsAsync() {
      if (!request || stopping || !server) {
        throw new Error('Claim a warm Simulator session before preparing its tools.');
      }
      // build-tools invokes prepare-tools right after `--adopt` succeeds, so recording may already
      // be active on serve-sim even if prepare-tools is interrupted before finishing.
      adoptedToolsPrepared = true;
      const { engine } = request;
      // This phase cannot start a runner against the old device before private adoption finishes.
      const adopted = await waitForServeSimReadyAsync(
        info.device.udid,
        server,
        signal,
        info.server.port
      );
      if (
        adopted.pid !== info.server.pid ||
        adopted.nativeStartTime !== info.server.nativeStartTime ||
        adopted.url !== info.server.url ||
        adopted.token !== info.server.token
      ) {
        throw new Error('The adopted serve-sim process does not match the claimed warm server.');
      }
      verifiedServer = adopted;
      // A device outside the warm list still needs its setup. A started setup is reused. This
      // runs in the background but is joined before teardown.
      startSimulatorsSetupAsync([info.device.udid], Promise.resolve()).catch(() => {});
      const tool = warmTools.find(tool => tool.name === engine);
      // In particular, Appium cannot start WDA until old XCTest retirement succeeded.
      if (engine === 'appium' || (tool?.name === 'agent-device' && !startedTools.has(tool))) {
        const results = await toolRetirement;
        const failed = results.find(result => result.status === 'rejected');
        if (failed?.status === 'rejected') {
          throw failed.reason;
        }
      }
      await throwIfStoppingAsync();
      let tools: ToolServer | void = undefined;
      if (tool) {
        let started = startedTools.get(tool);
        if (!started) {
          started = startTool(
            tool,
            info.device.udid,
            Promise.resolve(),
            signal,
            onPreparationFailure
          );
          startedTools.set(tool, started);
        }
        tools = await started.ready;
      }
      // The job installs its app after this, so a running Expo Go install must finish first.
      const preinstalledExpoGo = await selectedPreinstall;
      return {
        ...(preinstalledExpoGo ? { preinstalledExpoGo } : {}),
        ...(tools ? { tools } : {}),
      };
    },
    async stopAsync({ adopted = false } = {}) {
      stopping = true;
      const cancellations = [...startedTools.values()].map(tool => tool.cancelAsync());
      lifetime.abort();
      await Promise.allSettled([
        ...cancellations,
        preparation?.catch(() => {}),
        ...simulatorSetups.values(),
        launcherCachePriming.catch(() => {}),
      ]);
      const preinstall = Promise.allSettled(
        warmDevices.map(device => expoGo?.stopAsync(device.udid))
      );
      const errors: unknown[] = [];
      const attemptAsync = async (operation: Promise<void>) => {
        await operation.catch(error => errors.push(error));
      };
      const hadServer = server !== undefined;
      const stopTools = (async () => {
        // Keep handles after failure so terminal cleanup never mistakes wrapper exit for drain.
        const stopStartedTools = Promise.all(
          [...startedTools.values()].map(started => attemptAsync(started.stopAsync()))
        );
        await toolRetirement;
        await Promise.all([
          stopStartedTools,
          ...warmTools
            .filter(tool => !startedTools.has(tool) && hadServer)
            .map(tool => attemptAsync(tool.stopAsync())),
        ]);
      })();
      const knownServer = verifiedServer ?? info?.server;
      const currentServer = server;
      const stopServer = currentServer
        ? attemptAsync(
            (adopted || adoptedToolsPrepared
              ? stopProcessAndDescendantsAsync(
                  currentServer,
                  false,
                  ADOPTED_SERVER_SIGTERM_GRACE_MS
                )
              : stopProcessAndDescendantsAsync(currentServer)
            ).then(async () => {
              if (
                knownServer &&
                (currentServer.child.exitCode != null || currentServer.child.signalCode != null) &&
                (await isProcessRunningWithStartTimeAsync(
                  knownServer.pid,
                  knownServer.nativeStartTime
                ))
              ) {
                throw new Error(
                  `Warm serve-sim process ${knownServer.pid} is still running outside its launcher process group; cleanup could not be confirmed.`
                );
              }
              server = undefined;
            })
          )
        : Promise.resolve();
      await Promise.all([stopTools, stopServer]);
      for (const result of await preinstall) {
        if (result.status === 'rejected') {
          errors.push(result.reason);
        }
      }
      await Promise.all(
        [...ownedDevices].map(udid =>
          attemptAsync(
            shutdownSimulatorAsync(udid).then(() => {
              ownedDevices.delete(udid);
            })
          )
        )
      );
      try {
        commands.throwIfCommandCloseTimedOut();
      } catch (error) {
        errors.push(error);
      }
      if (errors.length) {
        const details = errors
          .map(error => (error instanceof Error ? error.message : String(error)))
          .join('; ');
        throw new AggregateError(
          errors,
          `Warm Simulator cleanup could not be confirmed; services or devices may still be running. (${details})`
        );
      }
    },
  };
}
