import { once } from 'node:events';
import { setTimeout as sleepAsync } from 'node:timers/promises';

import { prefetchAsync } from './prefetch';
import { createAgentDeviceTool } from '../utils/agentDevice';
import { WarmupCleanupError, warmWebDriverAgentAsync } from '../utils/appiumWarmup';
import { createArgentTool } from '../utils/argent';
import { startExpoGoPreinstall } from '../utils/expoGo';
import { readPreparedExpoGoAsync } from '../utils/preparedExpoGo';
import { getConfiguredToolVersions } from '../utils/packageSpecs';
import {
  type ChildProcessHandle,
  commands,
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
  type WarmSessionInfo,
  readLauncherStateAsync,
  updateLauncherStateAsync,
} from '../utils/state';
import { type StartedTool, type WarmTool, startTool } from '../utils/tools';

const LAUNCHER_VERSION: string = require('../../package.json').version;

type WarmSimulatorSession = {
  prepareAsync(): Promise<WarmSessionInfo>;
  waitForWarmupAsync(): Promise<void>;
  claimAsync(request: ClaimInput): Promise<{ device: SimulatorDevice }>;
  prepareToolsAsync(): Promise<{ preinstalledExpoGo?: PreinstalledApp; tools?: ToolServer }>;
  stopAsync(): Promise<void>;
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
  function requireOwnedState(
    state: LauncherState | undefined,
    expected?: LauncherState['status']
  ): LauncherState {
    if (state?.status === 'stopping' || state?.status === 'disabled') {
      requestShutdown();
    }
    if (
      !state ||
      state.controllerPid !== process.pid ||
      (expected && state.status !== expected) ||
      (warm && state.controllerStartTime && state.controllerStartTime !== warm.controllerStartTime)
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
    await updateLauncherStateAsync(bootUuid, state => ({
      ...requireOwnedState(state),
      status: 'stopping',
      ...(sessionError !== undefined
        ? { error: sessionError instanceof Error ? sessionError.message : String(sessionError) }
        : {}),
    })).catch(error => {
      sessionError ??= error;
    });
    try {
      await session.stopAsync();
    } catch (error) {
      await updateLauncherStateAsync(bootUuid, state => ({
        ...requireOwnedState(state),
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
  onPreparationFailure,
}: {
  signal: AbortSignal;
  warmup?: boolean;
  throwIfStoppingAsync(): Promise<void>;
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
  let info: WarmSessionInfo;
  let availableDevices: SimulatorDevice[];
  let warmDevices: SimulatorDevice[] = [];
  let request: ClaimInput | undefined;
  let stopping = false;
  let expoGo: ReturnType<typeof startExpoGoPreinstall> | undefined;
  let selectedPreinstall: Promise<PreinstalledApp | undefined> = Promise.resolve(undefined);
  let launcherCachePriming: Promise<void> = Promise.resolve();
  let simulatorPreparation: Promise<void> = Promise.resolve();
  let toolRetirement: Promise<PromiseSettledResult<void>[]> = Promise.resolve([]);
  // Rejects only when Appium or WDA may still run. A claim that does not use XCTest on the default
  // device cancels it.
  let wdaWarmup: Promise<void> = Promise.resolve();
  const wdaWarmupCancellation = new AbortController();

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
      await commands.runAsync('ps', ['-p', String(process.pid), '-o', 'lstart='], signal)
    ).trim();
    signal.throwIfAborted();
    if (!controllerStartTime) {
      throw new Error(
        'Could not read the Simulator launcher process start time; the warm session cannot be verified.'
      );
    }
    const first = warmDevices[0];
    // serve-sim owns all boot/selection work, including partial boots during failed adoption.
    server = startServeSim(
      warmDevices.map(device => device.udid),
      signal
    );
    for (const device of warmDevices) {
      ownedDevices.add(device.udid);
    }
    const ready = waitForServeSimReadyAsync(first.udid, server, signal);
    void ready.catch(() => {});
    if (process.env.EXPO_SIMULATOR_PREINSTALL_EXPO_GO !== '0') {
      expoGo = startExpoGoPreinstall(signal, preparedExpoGo, warmup);
    }
    if (!warmup && process.env.EXPO_SIMULATOR_WARM_WDA !== '0') {
      const wdaSignal = AbortSignal.any([signal, wdaWarmupCancellation.signal]);
      wdaWarmup = ready.then(
        async () => {
          try {
            await warmWebDriverAgentAsync(first.udid, wdaSignal);
          } catch (error) {
            if (error instanceof WarmupCleanupError) {
              onPreparationFailure(error);
              throw error;
            }
            if (!wdaSignal.aborted) {
              process.stderr.write(`Could not warm WebDriverAgent on ${first.udid}: ${error}\n`);
            }
          }
        },
        () => {}
      );
      void wdaWarmup.catch(() => {});
    }
    for (const tool of warmTools) {
      // Two XCTest runners conflict, so the agent-device runner starts after WDA has stopped.
      const toolReady = tool.name === 'agent-device' ? ready.then(() => wdaWarmup) : ready;
      startedTools.set(tool, startTool(tool, first.udid, toolReady, signal, onPreparationFailure));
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
      if (!sameDevice || (input.engine !== 'appium' && input.engine !== 'agent-device')) {
        wdaWarmupCancellation.abort();
      }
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
      // The job's Appium must not start WDA while the warm-up session still owns it.
      await wdaWarmup;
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
    async stopAsync() {
      stopping = true;
      const cancellations = [...startedTools.values()].map(tool => tool.cancelAsync());
      lifetime.abort();
      await Promise.allSettled(cancellations);
      await preparation?.catch(() => {});
      const wdaCleanup = await wdaWarmup.then(
        () => [],
        error => [error]
      );
      await Promise.allSettled(simulatorSetups.values());
      const preinstall = await Promise.allSettled(
        warmDevices.map(device => expoGo?.stopAsync(device.udid))
      );
      await toolRetirement;
      await launcherCachePriming.catch(() => {});
      const errors = preinstall.flatMap(result =>
        result.status === 'rejected' ? [result.reason] : []
      );
      const attemptAsync = async (operation: Promise<void>) => {
        await operation.catch(error => errors.push(error));
      };
      // Keep handles after failure so terminal cleanup never mistakes wrapper exit for drain.
      for (const started of startedTools.values()) {
        await attemptAsync(started.stopAsync());
      }
      for (const tool of warmTools) {
        if (!startedTools.has(tool) && server) {
          await attemptAsync(tool.stopAsync());
        }
      }
      if (server) {
        await attemptAsync(
          stopProcessAndDescendantsAsync(server).then(() => {
            server = undefined;
          })
        );
      }
      const shutDownDevices = new Set<string>();
      await Promise.all(
        [...ownedDevices].map(udid =>
          attemptAsync(
            shutdownSimulatorAsync(udid).then(() => {
              ownedDevices.delete(udid);
              shutDownDevices.add(udid);
            })
          )
        )
      );
      // A confirmed shutdown stops WDA too. An Appium process that may still run stays a failure.
      errors.push(
        ...wdaCleanup.filter(
          error =>
            !(
              error instanceof WarmupCleanupError &&
              error.webDriverAgentOnlyUdid !== undefined &&
              shutDownDevices.has(error.webDriverAgentOnlyUdid)
            )
        )
      );
      try {
        commands.throwIfCommandCloseTimedOut();
      } catch (error) {
        errors.push(error);
      }
      if (errors.length) {
        throw new AggregateError(
          errors,
          'Warm Simulator cleanup could not be confirmed; services or devices may still be running.'
        );
      }
    },
  };
}
