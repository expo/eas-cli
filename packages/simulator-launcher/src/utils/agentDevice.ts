import fsSync from 'node:fs';
import os from 'node:os';
import path from 'node:path';

import { agentDevicePackageSpec } from './packageSpecs';
import {
  type ChildProcessHandle,
  commands,
  retireIfProcessGroupEmptyAsync,
  stopProcessAndDescendantsAsync,
} from './processes';
import { type WarmTool, untilAbortedAsync } from './tools';

// agent-device daemon stop inspects registration/lock files; snapshotting the directory before
// spawning prepare also catches a newly opened/updated daemon.log while a detached daemon starts.
const AGENT_DEVICE_DAEMON_STATE_FILES = new Set([
  'daemon.json',
  'daemon.lock',
  'daemon.pid',
  'daemon.sock',
]);
// agent-device's graceful daemon teardown allows up to 75s + 2s SIGKILL; leave margin for bunx.
const AGENT_DEVICE_DAEMON_STOP_TIMEOUT_MS = 85_000;

function snapshotAgentDeviceStateDir(stateDir: string): Map<string, string> | undefined {
  let entries: string[];
  try {
    entries = fsSync.readdirSync(stateDir);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') {
      return new Map();
    }
    // Fail closed when stateDir cannot be inspected.
    return undefined;
  }
  const snapshot = new Map<string, string>();
  for (const entry of entries) {
    try {
      const stat = fsSync.lstatSync(path.join(stateDir, entry));
      snapshot.set(entry, `${stat.size}:${stat.mtimeMs}:${stat.ino}`);
    } catch {
      // Entry disappeared or became unreadable mid-scan; treat as inconclusive (fail closed).
      return undefined;
    }
  }
  return snapshot;
}

function mayHaveAgentDeviceDaemon(
  stateDir: string,
  beforeStart: Map<string, string> | undefined
): boolean {
  if (!beforeStart) {
    return true;
  }
  const current = snapshotAgentDeviceStateDir(stateDir);
  if (!current) {
    return true;
  }
  for (const [entry, signature] of current) {
    if (AGENT_DEVICE_DAEMON_STATE_FILES.has(entry) || beforeStart.get(entry) !== signature) {
      return true;
    }
  }
  return false;
}

/** `prepare ios-runner` builds and starts the runner and its daemon; it exits once both are up. */
export function createAgentDeviceTool(): WarmTool {
  const stateDir = (process.env.AGENT_DEVICE_STATE_DIR ||= path.join(
    os.homedir(),
    'Library/Caches/expo-simulator-startup/agent-device'
  ));
  process.env.AGENT_DEVICE_RETAIN_ARTIFACTS ||= '1';
  process.env.AGENT_DEVICE_DAEMON_IDLE_TIMEOUT_MS ||= '0';
  process.env.AGENT_DEVICE_IOS_RUNNER_IDLE_STOP_MS ||= '0';
  process.env.AGENT_DEVICE_IOS_RUNNER_DETACH ||= '0';
  let prepareProcess: ChildProcessHandle | undefined;
  let stateBeforeStart: Map<string, string> | undefined;
  let daemonNeedsStop = false;
  return {
    name: 'agent-device',
    async startAsync(udid, signal) {
      signal.throwIfAborted();
      stateBeforeStart = snapshotAgentDeviceStateDir(stateDir);
      daemonNeedsStop = true;
      const started = commands.start(
        'bunx',
        [
          agentDevicePackageSpec(),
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
      prepareProcess = started;
      await untilAbortedAsync(started.resultPromise, signal);
      // Retire an already-empty process group right after prepare finishes so a long-lived
      // session never retains a stale PGID that macOS could later reuse for an unrelated process.
      if (prepareProcess === started && (await retireIfProcessGroupEmptyAsync(started))) {
        prepareProcess = undefined;
      }
    },
    async stopAsync() {
      const errors: unknown[] = [];
      if (prepareProcess) {
        await stopProcessAndDescendantsAsync(prepareProcess, /* allowCompletedProcess */ true).then(
          () => (prepareProcess = undefined),
          error => errors.push(error)
        );
      }
      // Once prepareProcess and its group are confirmed drained, skip daemon stop only when
      // stateDir has no registration/lock files AND remained completely untouched since before
      // prepare started (proving no daemon launch occurred, even if an old daemon.log existed).
      if (
        daemonNeedsStop &&
        !prepareProcess &&
        !mayHaveAgentDeviceDaemon(stateDir, stateBeforeStart)
      ) {
        daemonNeedsStop = false;
      }
      if (daemonNeedsStop) {
        // The daemon outlives the prepare process, so it stops even if the prepare stop failed.
        // A stop that cannot finish fails instead of blocking cleanup forever.
        await commands
          .runAsync(
            'bunx',
            [agentDevicePackageSpec(), 'daemon', 'stop', '--clean', '--state-dir', stateDir],
            AbortSignal.timeout(AGENT_DEVICE_DAEMON_STOP_TIMEOUT_MS)
          )
          .then(
            () => {
              // Keep daemon stop pending if prepareProcess is still alive and could spawn one.
              if (!prepareProcess) {
                daemonNeedsStop = false;
              }
            },
            error => errors.push(error)
          );
      }
      if (errors.length > 1) {
        throw new AggregateError(errors, 'agent-device could not be stopped.');
      }
      if (errors.length) {
        throw errors[0];
      }
    },
  };
}
