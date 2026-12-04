import { type bunyan } from '@expo/logger';
import { type BuildStepEnv } from '@expo/steps';
import spawn from '@expo/turtle-spawn';
import { randomUUID } from 'node:crypto';
import { type FSWatcher, watch as watchFs } from 'node:fs';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { setTimeout as sleepAsync } from 'node:timers/promises';
import semver from 'semver';
import { type ZodType, z } from 'zod';

export const LAUNCHER_STATE_FILE = '/tmp/expo-simulator-startup.json';
const STARTUP_SCRIPT_PATH = '/usr/local/share/vm-tools/startup.sh';
const STATE_LOCK_TIMEOUT_MS = 5_000;
const STATE_LOCK_RETRY_MS = 50;
const STATE_WATCH_FALLBACK_POLL_MS = 100;
const STARTUP_FILE_WAIT_TIMEOUT_MS = 60_000;
const STARTUP_FILE_FALLBACK_POLL_MS = 250;
const CLAIM_TIMEOUT_MS = 420_000;
const PREPARE_TOOLS_TIMEOUT_MS = 420_000;
const STOP_TIMEOUT_MS = 140_000;
// Launchers before 27.4.0 reject `engine: 'appium'` in their state schema, which would strand
// their stop/cleanup path if the worker wrote an Appium claim.
const MIN_APPIUM_LAUNCHER_VERSION = '27.4.0';

const NonBlankStringSchema = z.string().regex(/\S/, 'Must not be blank.');
const PackageVersionSchema = z
  .string()
  .refine(
    value => semver.valid(value) !== null && value.trim() === value && !value.startsWith('v')
  );
// Preserve unknown nested fields written by newer simulator-launcher daemons across state updates.
const SimulatorDeviceSchema = z
  .object({
    udid: NonBlankStringSchema,
    name: NonBlankStringSchema,
  })
  .passthrough();
const WarmServerSchema = z
  .object({
    startupDevice: NonBlankStringSchema,
    pid: z.number().int().gt(1),
    nativeStartTime: NonBlankStringSchema,
    port: z.number().int().min(1).max(65535),
    url: z.string().url(),
    token: NonBlankStringSchema,
  })
  .passthrough();
const ToolServerSchema = WarmServerSchema.pick({
  pid: true,
  port: true,
  token: true,
}).passthrough();
const ClaimInputSchema = z.object({
  engine: z.enum(['serve-sim', 'agent-device', 'argent', 'appium']),
  requestedDevice: NonBlankStringSchema.optional(),
});
const PreinstalledAppSchema = z
  .object({
    udid: NonBlankStringSchema,
    bundleIdentifier: NonBlankStringSchema,
    shortVersion: z.string(),
    version: z.string(),
  })
  .passthrough();
const WarmSessionInfoSchema = z
  .object({
    serveSimVersion: PackageVersionSchema.optional(),
    agentDeviceVersion: PackageVersionSchema.optional(),
    argentVersion: PackageVersionSchema.optional(),
    device: SimulatorDeviceSchema,
    server: WarmServerSchema,
    controllerPid: z.number().int().gt(1),
    controllerStartTime: NonBlankStringSchema,
    agentDeviceStateDir: NonBlankStringSchema,
    argentEventLogPath: NonBlankStringSchema,
  })
  .passthrough();
// Preserve unknown fields written by newer simulator-launcher daemons.
const LauncherStateSchema = WarmSessionInfoSchema.partial()
  .extend({
    bootUuid: NonBlankStringSchema,
    launcherVersion: NonBlankStringSchema.optional(),
    status: z.enum(['starting', 'ready', 'claiming', 'claimed', 'stopping', 'disabled']),
    ...ClaimInputSchema.partial().shape,
    preinstalledExpoGo: PreinstalledAppSchema.optional(),
    prepareToolsRequested: z.boolean().optional(),
    toolsReady: z.boolean().optional(),
    tools: ToolServerSchema.optional(),
    error: z.string().optional(),
  })
  .passthrough();

export type WarmSimulatorEngine = z.infer<typeof ClaimInputSchema>['engine'];
export type LauncherState = z.infer<typeof LauncherStateSchema>;

/** Read one tool's prepared metadata; its consumer defines the schema and compatibility checks. */
export async function readPreparedSimulatorToolAsync<T>(
  tool: string,
  schema: ZodType<T>
): Promise<T | undefined> {
  const manifestPath = path.join(
    os.homedir(),
    'Library',
    'Caches',
    'expo-simulator-startup',
    'prepared.json'
  );
  try {
    const manifest = z
      .object({ tools: z.record(z.string(), z.unknown()) })
      .parse(JSON.parse(await fs.readFile(manifestPath, 'utf8')));
    return Object.hasOwn(manifest.tools, tool) ? schema.parse(manifest.tools[tool]) : undefined;
  } catch {
    return undefined;
  }
}

export async function readBootSessionUuidAsync(signal?: AbortSignal): Promise<string> {
  signal?.throwIfAborted();
  const { stdout } = await spawn('/usr/sbin/sysctl', ['-n', 'kern.bootsessionuuid'], {
    stdio: 'pipe',
    signal,
    timeout: 5_000,
  });
  const bootUuid = stdout.trim();
  if (!bootUuid) {
    throw new Error(
      'Could not read the VM boot identifier (kern.bootsessionuuid); startup cannot continue.'
    );
  }
  return bootUuid;
}

async function readLauncherStateAsync(bootUuid: string): Promise<LauncherState | undefined> {
  let contents: string;
  try {
    contents = await fs.readFile(LAUNCHER_STATE_FILE, 'utf8');
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') {
      return undefined;
    }
    throw error;
  }
  const state = LauncherStateSchema.parse(JSON.parse(contents));
  return state.bootUuid === bootUuid ? state : undefined;
}

async function updateLauncherStateAsync(
  bootUuid: string,
  update: (state: LauncherState | undefined) => LauncherState,
  signal?: AbortSignal
): Promise<LauncherState> {
  const lock = `${LAUNCHER_STATE_FILE}.${bootUuid}.lock`;
  const deadline = Date.now() + STATE_LOCK_TIMEOUT_MS;
  for (;;) {
    signal?.throwIfAborted();
    try {
      await fs.mkdir(lock);
      break;
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'EEXIST') {
        throw error;
      }
      if (Date.now() >= deadline) {
        throw new Error(
          'Simulator state is locked by another command; cleanup cannot be confirmed.'
        );
      }
      await sleepAsync(STATE_LOCK_RETRY_MS, undefined, { signal });
    }
  }
  const temporaryPath = `${LAUNCHER_STATE_FILE}.${randomUUID()}.tmp`;
  try {
    const state = LauncherStateSchema.parse(update(await readLauncherStateAsync(bootUuid)));
    if (state.bootUuid !== bootUuid) {
      throw new Error('Simulator state belongs to a different VM boot.');
    }
    // The claimed server credentials belong to this OS user, like serve-sim's own registry.
    await fs.writeFile(temporaryPath, `${JSON.stringify(state)}\n`, { flag: 'wx', mode: 0o600 });
    signal?.throwIfAborted();
    await fs.rename(temporaryPath, LAUNCHER_STATE_FILE);
    return state;
  } finally {
    try {
      await fs.rm(temporaryPath, { force: true });
    } finally {
      await fs.rmdir(lock);
    }
  }
}

async function waitForFileChangeLoopAsync<T>({
  filePath,
  timeoutMs,
  fallbackPollMs,
  timeoutMessage,
  signal,
  checkAsync,
}: {
  filePath: string;
  timeoutMs: number;
  fallbackPollMs: number;
  timeoutMessage: string;
  signal?: AbortSignal;
  checkAsync: () => Promise<{ done: true; value: T } | { done: false }>;
}): Promise<T> {
  const deadline = Date.now() + timeoutMs;
  const dir = path.dirname(filePath);
  const fileName = path.basename(filePath);
  let changed = false;
  let wakeController: AbortController | undefined;
  let watcher: FSWatcher | undefined;
  try {
    watcher = watchFs(dir, (_eventType, filename) => {
      if (!filename || filename === fileName) {
        changed = true;
        wakeController?.abort();
      }
    });
    watcher.on('error', () => {
      watcher?.close();
      watcher = undefined;
    });
  } catch {
    watcher = undefined;
  }
  try {
    for (;;) {
      changed = false;
      signal?.throwIfAborted();
      const result = await checkAsync();
      signal?.throwIfAborted();
      if (result.done) {
        return result.value;
      }
      const remaining = deadline - Date.now();
      if (remaining <= 0) {
        throw new Error(timeoutMessage);
      }
      if (changed) {
        continue;
      }
      const wake = new AbortController();
      wakeController = wake;
      const waitSignal = signal ? AbortSignal.any([signal, wake.signal]) : wake.signal;
      try {
        await sleepAsync(Math.min(fallbackPollMs, remaining), undefined, { signal: waitSignal });
      } catch (error) {
        if (signal?.aborted) {
          signal.throwIfAborted();
        }
        if (!wake.signal.aborted) {
          throw error;
        }
      } finally {
        if (wakeController === wake) {
          wakeController = undefined;
        }
      }
    }
  } finally {
    watcher?.close();
  }
}

async function waitForLauncherStateAsync(
  bootUuid: string,
  isComplete: (state: LauncherState | undefined) => boolean,
  timeoutMs: number,
  signal?: AbortSignal
): Promise<LauncherState | undefined> {
  return await waitForFileChangeLoopAsync({
    filePath: LAUNCHER_STATE_FILE,
    timeoutMs,
    fallbackPollMs: STATE_WATCH_FALLBACK_POLL_MS,
    timeoutMessage: 'Timed out waiting for the Simulator launcher; cleanup may still be running.',
    signal,
    async checkAsync() {
      const state = await readLauncherStateAsync(bootUuid);
      signal?.throwIfAborted();
      return isComplete(state) ? { done: true, value: state } : { done: false };
    },
  });
}

/** A session request can arrive before startup writes launcher state. */
async function waitForLauncherStateFileAsync(signal?: AbortSignal): Promise<void> {
  await waitForFileChangeLoopAsync({
    filePath: LAUNCHER_STATE_FILE,
    timeoutMs: STARTUP_FILE_WAIT_TIMEOUT_MS,
    fallbackPollMs: STARTUP_FILE_FALLBACK_POLL_MS,
    timeoutMessage: 'Timed out waiting for the warm Simulator launcher to start.',
    signal,
    async checkAsync() {
      try {
        await fs.access(LAUNCHER_STATE_FILE);
        return { done: true, value: undefined };
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code !== 'ENOENT') {
          throw error;
        }
        return { done: false };
      }
    },
  });
}

async function maybeWaitForLauncherStateFileAsync(
  env: BuildStepEnv,
  signal?: AbortSignal
): Promise<void> {
  signal?.throwIfAborted();
  try {
    await fs.access(LAUNCHER_STATE_FILE);
    return;
  } catch (error) {
    if (
      (error as NodeJS.ErrnoException).code === 'ENOENT' &&
      env.EAS_USE_WARM_SIMULATOR === '1' &&
      process.platform === 'darwin' &&
      os.uptime() < 300 &&
      (await fs.access(STARTUP_SCRIPT_PATH).then(
        () => true,
        () => false
      ))
    ) {
      await waitForLauncherStateFileAsync(signal);
    }
  }
}

function assertLauncherSupportsEngine(state: LauncherState, engine: WarmSimulatorEngine): void {
  if (engine !== 'appium') {
    return;
  }
  if (
    typeof state.launcherVersion !== 'string' ||
    semver.valid(state.launcherVersion) === null ||
    semver.lt(state.launcherVersion, MIN_APPIUM_LAUNCHER_VERSION)
  ) {
    throw new Error('The warm Simulator launcher version does not support Appium sessions.');
  }
}

/**
 * Claims the warm Simulator directly via the launcher's `/tmp/expo-simulator-startup.json`
 * state-file protocol, avoiding repeated `bunx @expo/simulator-launcher` process spawns.
 * The returned state can contain credentials, so it is returned and never logged.
 */
export async function claimWarmSimulatorAsync({
  engine,
  requestedDevice,
  env,
  bootUuid: providedBootUuid,
  logger,
  signal,
}: {
  engine: WarmSimulatorEngine;
  requestedDevice?: string;
  env: BuildStepEnv;
  bootUuid?: string;
  logger?: bunyan;
  signal?: AbortSignal;
}): Promise<{ state: LauncherState; bootUuid: string }> {
  signal?.throwIfAborted();
  if (process.platform !== 'darwin') {
    throw new Error('simulator-launcher requires macOS (darwin).');
  }
  const input = ClaimInputSchema.safeParse({ engine, requestedDevice });
  if (!input.success) {
    throw new Error(
      `Invalid Simulator session request. Choose ${ClaimInputSchema.shape.engine.options.join(', ')} and an optional device name or UDID.`
    );
  }
  await maybeWaitForLauncherStateFileAsync(env, signal);
  const bootUuid = providedBootUuid ?? (await readBootSessionUuidAsync(signal));
  // Startup and handoff share the worker's existing claim timeout.
  const startedAt = Date.now();
  const deadline = startedAt + CLAIM_TIMEOUT_MS;
  let lastWaitLogAt: number | undefined;
  let controller: LauncherState | undefined;
  const ready = await waitForLauncherStateAsync(
    bootUuid,
    state => {
      if (state?.status === 'stopping' || state?.status === 'disabled' || state?.error) {
        // Keep raw launcher diagnostics out of worker logs in case they contain sensitive URLs.
        throw new Error('Simulator preparation was interrupted; cleanup may still be running.');
      }
      if (
        !state ||
        (state.status !== 'starting' && state.status !== 'ready') ||
        state.controllerPid === undefined
      ) {
        throw new Error('No warm Simulator session is available to claim on this VM.');
      }
      assertLauncherSupportsEngine(state, input.data.engine);
      if (
        controller &&
        (state.controllerPid !== controller.controllerPid ||
          (controller.controllerStartTime !== undefined &&
            state.controllerStartTime !== controller.controllerStartTime))
      ) {
        throw new Error('The Simulator launcher returned a different session or engine.');
      }
      controller = state;
      if (state.status === 'starting') {
        const now = Date.now();
        if (lastWaitLogAt === undefined || now - lastWaitLogAt >= 30_000) {
          logger?.info(
            `Warm Simulator is still starting; waiting (${Math.floor((now - startedAt) / 1_000)}s elapsed, 420s limit).`
          );
          lastWaitLogAt = now;
        }
      }
      return state.status === 'ready';
    },
    deadline - Date.now(),
    signal
  );
  const prepared = WarmSessionInfoSchema.parse(ready);
  const acquired = await updateLauncherStateAsync(
    bootUuid,
    state => {
      if (state?.status !== 'ready') {
        throw new Error('No warm Simulator session is available to claim on this VM.');
      }
      assertLauncherSupportsEngine(state, input.data.engine);
      if (
        state.controllerPid !== prepared.controllerPid ||
        state.controllerStartTime !== prepared.controllerStartTime
      ) {
        throw new Error('The Simulator launcher returned a different session or engine.');
      }
      if (Date.now() >= deadline) {
        throw new Error(
          'Timed out waiting for the Simulator launcher; cleanup may still be running.'
        );
      }
      WarmSessionInfoSchema.parse(state);
      return { ...state, ...input.data, status: 'claiming' };
    },
    signal
  );
  if (lastWaitLogAt !== undefined) {
    logger?.info(
      `Warm Simulator became ready after waiting ${Math.floor((Date.now() - startedAt) / 1_000)}s.`
    );
  }
  const claimed = await waitForLauncherStateAsync(
    bootUuid,
    state => {
      if (!state || state.status === 'stopping' || state.status === 'disabled') {
        throw new Error('Simulator preparation was interrupted; cleanup may still be running.');
      }
      if (
        state.controllerPid !== acquired.controllerPid ||
        state.controllerStartTime !== acquired.controllerStartTime ||
        state.engine !== engine
      ) {
        throw new Error('The Simulator launcher returned a different session or engine.');
      }
      return state.status === 'claimed';
    },
    Math.max(0, deadline - Date.now()),
    signal
  );
  if (!claimed) {
    throw new Error('No warm Simulator session is available to claim on this VM.');
  }
  const { device } = WarmSessionInfoSchema.parse(claimed);
  if (
    requestedDevice &&
    device.name !== requestedDevice &&
    device.udid.toLowerCase() !== requestedDevice.toLowerCase()
  ) {
    throw new Error(`The Simulator launcher claimed ${device.name}, not ${requestedDevice}.`);
  }
  return { state: claimed, bootUuid };
}

/** Continue the consumed claim after private serve-sim adoption, without acquiring another job. */
export async function prepareWarmSimulatorToolsAsync({
  bootUuid: providedBootUuid,
  signal,
}: {
  bootUuid?: string;
  signal?: AbortSignal;
} = {}): Promise<LauncherState> {
  signal?.throwIfAborted();
  if (process.platform !== 'darwin') {
    throw new Error('simulator-launcher requires macOS (darwin).');
  }
  const bootUuid = providedBootUuid ?? (await readBootSessionUuidAsync(signal));
  const acquired = await updateLauncherStateAsync(
    bootUuid,
    state => {
      if (state?.status !== 'claimed') {
        throw new Error('Claim and adopt the warm Simulator session before preparing its tools.');
      }
      WarmSessionInfoSchema.parse(state);
      return { ...state, prepareToolsRequested: true };
    },
    signal
  );
  const ready = await waitForLauncherStateAsync(
    bootUuid,
    state => {
      if (
        !state ||
        state.status !== 'claimed' ||
        state.controllerPid !== acquired.controllerPid ||
        state.controllerStartTime !== acquired.controllerStartTime ||
        state.device?.udid !== acquired.device?.udid ||
        state.engine !== acquired.engine
      ) {
        throw new Error(
          'Warm Simulator tool preparation was interrupted; cleanup may still be running.'
        );
      }
      return state.toolsReady === true;
    },
    PREPARE_TOOLS_TIMEOUT_MS,
    signal
  );
  if (!ready) {
    throw new Error(
      'Warm Simulator tool preparation was interrupted; cleanup may still be running.'
    );
  }
  return ready;
}

/** Stops warmup directly via the launcher state file; resolves only after cleanup is confirmed. */
export async function stopWarmSimulatorAsync(
  _env?: BuildStepEnv,
  { bootUuid: providedBootUuid }: { bootUuid?: string } = {}
): Promise<void> {
  if (process.platform !== 'darwin') {
    return;
  }
  const bootUuid = providedBootUuid ?? (await readBootSessionUuidAsync());
  const state = await updateLauncherStateAsync(bootUuid, current =>
    !current || current.status === 'disabled'
      ? { ...current, bootUuid, status: 'disabled' }
      : { ...current, status: 'stopping' }
  );
  if (state.status !== 'disabled') {
    await waitForLauncherStateAsync(
      bootUuid,
      current => current?.status === 'disabled',
      STOP_TIMEOUT_MS
    );
  }
}
