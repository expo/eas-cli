import fs from 'node:fs/promises';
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

// agent-device daemon stop only inspects registration/lock files (never historical daemon.log).
const AGENT_DEVICE_DAEMON_STATE_FILES = new Set([
  'daemon.json',
  'daemon.lock',
  'daemon.pid',
  'daemon.sock',
]);
// agent-device's graceful daemon teardown allows up to 75s + 2s SIGKILL; leave margin for bunx.
const AGENT_DEVICE_DAEMON_STOP_TIMEOUT_MS = 85_000;

async function hasAgentDeviceDaemonStateAsync(stateDir: string): Promise<boolean> {
  try {
    const entries = await fs.readdir(stateDir);
    return entries.some(entry => AGENT_DEVICE_DAEMON_STATE_FILES.has(entry));
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') {
      return false;
    }
    // Fail closed when stateDir cannot be inspected.
    return true;
  }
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
  let daemonNeedsStop = false;
  return {
    name: 'agent-device',
    async startAsync(udid, signal) {
      signal.throwIfAborted();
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
      // Once prepareProcess and its group are confirmed drained, daemon stop has nothing to stop
      // if stateDir has no registration or lock files (avoiding registry-404 loops on bunx).
      if (daemonNeedsStop && !prepareProcess && !(await hasAgentDeviceDaemonStateAsync(stateDir))) {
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
