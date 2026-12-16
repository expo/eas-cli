import { getAgentDeviceReplayPlugins } from '@expo/build-tools/dist/utils/agentDeviceReplay';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { z } from 'zod';

import { agentDevicePackageSpec, getConfiguredToolVersions } from './packageSpecs';
import { type ChildProcessHandle, commands, stopProcessAndDescendantsAsync } from './processes';
import { PackageVersionSchema } from './state';
import { type WarmTool, untilAbortedAsync } from './tools';

const PluginListSchema = z.object({ data: z.object({ plugins: z.array(z.unknown()) }) });

// AGENT_DEVICE_HOME also selects the CLI's user defaults. Keep the host's runner settings
// without copying them into the plugin cache captured in the VM image.
async function withRunnerConfigAsync(
  env: NodeJS.ProcessEnv | undefined,
  run: (runnerEnv?: NodeJS.ProcessEnv) => Promise<void>
): Promise<void> {
  if (!env || env.AGENT_DEVICE_CONFIG) {
    return await run(env);
  }
  const home = process.env.AGENT_DEVICE_HOME || '~/.agent-device';
  const file = path.join(home.replace(/^~(?=\/|$)/, os.homedir()), 'config.json');
  if (!path.isAbsolute(file)) {
    throw new Error('AGENT_DEVICE_HOME must be absolute or start with ~/.');
  }
  const contents = await fs.readFile(file, 'utf8').catch(error => {
    if (error.code !== 'ENOENT') {
      throw error;
    }
  });
  if (contents === undefined) {
    return await run(env);
  }
  let config: unknown;
  try {
    config = JSON.parse(contents);
  } catch {
    throw new Error(`Invalid agent-device configuration in ${file}.`);
  }
  if (!config || typeof config !== 'object' || !('plugins' in config)) {
    return await run({ ...env, AGENT_DEVICE_CONFIG: file });
  }
  // Only a user config accepts "plugins". An explicit config rejects it.
  delete config.plugins;
  if (!Object.keys(config).length) {
    return await run(env);
  }
  const directory = await fs.mkdtemp(path.join(os.tmpdir(), 'agent-device-config-'));
  try {
    const temporary = path.join(directory, 'config.json');
    await fs.writeFile(temporary, JSON.stringify(config), { mode: 0o600 });
    await run({ ...env, AGENT_DEVICE_CONFIG: temporary });
  } finally {
    await fs.rm(directory, { recursive: true, force: true });
  }
}

/** `prepare ios-runner` builds and starts the runner and its daemon; it exits once both are up. */
export function createAgentDeviceTool(warmup = false): WarmTool {
  const stateDir = (process.env.AGENT_DEVICE_STATE_DIR ||= path.join(
    os.homedir(),
    'Library/Caches/expo-simulator-startup/agent-device'
  ));
  process.env.AGENT_DEVICE_RETAIN_ARTIFACTS ||= '1';
  process.env.AGENT_DEVICE_DAEMON_IDLE_TIMEOUT_MS ||= '0';
  process.env.AGENT_DEVICE_IOS_RUNNER_IDLE_STOP_MS ||= '0';
  process.env.AGENT_DEVICE_IOS_RUNNER_DETACH ||= '0';
  let version = getConfiguredToolVersions().agentDeviceVersion;
  let spec = agentDevicePackageSpec();
  let env: NodeJS.ProcessEnv | undefined;
  let prepareProcess: ChildProcessHandle | undefined;
  return {
    name: 'agent-device',
    async prepareAsync(signal) {
      // Resolve a floating selection once, including when a second device replaces the first.
      if (!version) {
        const output = await commands.runOwnedAsync(
          'bunx',
          [spec, '--version'],
          AbortSignal.any([signal, AbortSignal.timeout(30_000)])
        );
        version = PackageVersionSchema.parse(output.trim());
        spec = `agent-device@${version}`;
      }
      const plugins = getAgentDeviceReplayPlugins(version);
      if (!plugins.length) {
        return;
      }
      env = {
        ...process.env,
        AGENT_DEVICE_HOME: path.join(
          os.homedir(),
          'Library/Caches/expo-simulator-startup/agent-device-plugins',
          version
        ),
      };
      const runAsync = async (args: string[]): Promise<string> =>
        await commands.runOwnedAsync(
          'bunx',
          [spec, 'plugins', ...args, '--json'],
          AbortSignal.any([signal, AbortSignal.timeout(30_000)]),
          env
        );
      // Image warmup and a previous runner can both leave a usable store. Listing works offline.
      let installed: unknown[] = [];
      try {
        installed = PluginListSchema.parse(JSON.parse(await runAsync(['list']))).data.plugins;
      } catch {
        signal.throwIfAborted();
        commands.throwIfCommandCloseTimedOut();
      }
      for (const { name, backend } of plugins) {
        const compatible = z.object({
          name: z.literal(name),
          version: z.literal(version),
          backend: z.literal(backend),
          compatible: z.literal(true),
        });
        if (installed.some(plugin => compatible.safeParse(plugin).success)) {
          continue;
        }
        try {
          await runAsync(['add', `${name}@${version}`]);
        } catch {
          signal.throwIfAborted();
          commands.throwIfCommandCloseTimedOut();
          const message = `Could not install ${name}@${version} for warm replay.`;
          if (warmup) {
            throw new Error(message);
          }
          // Keep other engines available. The claiming worker checks the daemon's active plugins.
          process.stderr.write(`${message}\n`);
        }
      }
    },
    async startAsync(udid, signal) {
      await withRunnerConfigAsync(env, async runnerEnv => {
        signal.throwIfAborted();
        prepareProcess = commands.start(
          'bunx',
          [
            spec,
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
          { detached: true, env: runnerEnv }
        );
        await untilAbortedAsync(prepareProcess.resultPromise, signal);
      });
    },
    async stopAsync() {
      const errors: unknown[] = [];
      if (prepareProcess) {
        await stopProcessAndDescendantsAsync(prepareProcess, /* allowCompletedProcess */ true).then(
          () => (prepareProcess = undefined),
          error => errors.push(error)
        );
      }
      // The daemon outlives the prepare process, so it stops even if the prepare stop failed.
      // A stop that cannot finish fails instead of blocking cleanup forever.
      await commands
        .runAsync(
          'bunx',
          [spec, 'daemon', 'stop', '--clean', '--state-dir', stateDir],
          AbortSignal.timeout(120_000),
          env
        )
        .catch(error => errors.push(error));
      if (errors.length > 1) {
        throw new AggregateError(errors, 'agent-device could not be stopped.');
      }
      if (errors.length) {
        throw errors[0];
      }
    },
  };
}
