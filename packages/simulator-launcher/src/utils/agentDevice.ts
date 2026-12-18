import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';

import { agentDevicePackageSpec } from './packageSpecs';
import { type ChildProcessHandle, commands, stopProcessAndDescendantsAsync } from './processes';
import { PackageVersionSchema } from './state';
import { type WarmTool, untilAbortedAsync } from './tools';

export async function resolveLatestAgentDeviceAsync(signal: AbortSignal): Promise<string> {
  // npm can return stale metadata on network errors even with --prefer-online.
  const cache = await fs.mkdtemp(path.join(os.tmpdir(), 'agent-device-version-'));
  try {
    signal.throwIfAborted();
    const output = await commands.runAsync(
      'npm',
      [
        'view',
        'agent-device@latest',
        'version',
        '--json',
        '--prefer-online',
        '--prefer-offline=false',
        '--offline=false',
        '--fetch-retries=0',
        `--cache=${cache}`,
      ],
      AbortSignal.any([signal, AbortSignal.timeout(30_000)])
    );
    return PackageVersionSchema.parse(JSON.parse(output));
  } finally {
    await fs.rm(cache, { recursive: true, force: true });
  }
}

type AgentDeviceTool = WarmTool & {
  /** Observed after prepare succeeds, independent of the requested tag or pin. */
  readonly version?: string;
  /** Exact target, if known, so a claim can cancel a mismatched preparation early. */
  targetVersion?: string;
};

/** `prepare ios-runner` builds and starts the runner and its daemon; it exits once both are up. */
export function createAgentDeviceTool(): AgentDeviceTool {
  const stateDir = (process.env.AGENT_DEVICE_STATE_DIR ||= path.join(
    os.homedir(),
    'Library/Caches/expo-simulator-startup/agent-device'
  ));
  process.env.AGENT_DEVICE_RETAIN_ARTIFACTS ||= '1';
  process.env.AGENT_DEVICE_DAEMON_IDLE_TIMEOUT_MS ||= '0';
  process.env.AGENT_DEVICE_IOS_RUNNER_IDLE_STOP_MS ||= '0';
  process.env.AGENT_DEVICE_IOS_RUNNER_DETACH ||= '0';
  let prepareProcess: ChildProcessHandle | undefined;
  let version: string | undefined;
  let cleanupSpec = agentDevicePackageSpec();

  async function readDaemonVersionAsync(): Promise<string | undefined> {
    try {
      const daemon = JSON.parse(await fs.readFile(path.join(stateDir, 'daemon.json'), 'utf8'));
      return PackageVersionSchema.safeParse(daemon.version).data;
    } catch {
      // The daemon may not have registered. Its state can contain credentials.
      return undefined;
    }
  }

  return {
    name: 'agent-device',
    targetVersion: PackageVersionSchema.safeParse(process.env.AGENT_DEVICE_VERSION).data,
    get version() {
      return version;
    },
    async startAsync(udid, signal) {
      signal.throwIfAborted();
      const packageSpec = agentDevicePackageSpec(this.targetVersion);
      prepareProcess = commands.start(
        'bunx',
        [
          packageSpec,
          'prepare',
          'ios-runner',
          '--platform',
          'ios',
          '--udid',
          udid,
          '--daemon-server-mode',
          'http',
          '--daemon-transport',
          'http',
          '--timeout',
          '240000',
          '--json',
        ],
        { detached: true }
      );
      await untilAbortedAsync(prepareProcess.resultPromise, signal);
      // The daemon may have been started from a cached tag. Only publish its own version.
      version = await readDaemonVersionAsync();
      cleanupSpec = version ? agentDevicePackageSpec(version) : packageSpec;
    },
    async stopAsync() {
      const errors: unknown[] = [];
      if (prepareProcess) {
        await stopProcessAndDescendantsAsync(prepareProcess, /* allowCompletedProcess */ true).then(
          () => (prepareProcess = undefined),
          error => errors.push(error)
        );
        // A failed or cancelled prepare can leave a registered daemon. If Bun failed
        // before installing the replacement, keep the last working CLI for cleanup.
        if (!version) {
          const registered = await readDaemonVersionAsync();
          if (registered) {
            cleanupSpec = agentDevicePackageSpec(registered);
          }
        }
      }
      // The daemon outlives the prepare process, so it stops even if the prepare stop failed.
      // A stop that cannot finish fails instead of blocking cleanup forever.
      await commands
        .runAsync(
          'bunx',
          [cleanupSpec, 'daemon', 'stop', '--clean', '--state-dir', stateDir],
          AbortSignal.timeout(120_000)
        )
        .catch(error => errors.push(error));
      if (errors.length > 1) {
        throw new AggregateError(errors, 'agent-device could not be stopped.');
      }
      if (errors.length) {
        throw errors[0];
      }
      version = undefined;
    },
  };
}
