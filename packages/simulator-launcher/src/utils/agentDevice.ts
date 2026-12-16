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

const RunnerSettings = z.object({
  iosXctestrunFile: z.string().optional(),
  iosXctestDerivedDataPath: z.string().optional(),
  iosXctestEnvDir: z.string().optional(),
});

// The plugin home replaces the user config. Restore only XCTest defaults. Passing the whole
// file as AGENT_DEVICE_CONFIG would override project pins and could select a remote daemon.
async function applyRunnerSettingsAsync(env: NodeJS.ProcessEnv): Promise<void> {
  const explicit = process.env.AGENT_DEVICE_CONFIG;
  const source = explicit || process.env.AGENT_DEVICE_HOME || '~/.agent-device';
  const expanded =
    source === '~' || source.startsWith('~/') ? path.join(os.homedir(), source.slice(2)) : source;
  // Like agent-device, preserve absolute config paths so the filesystem resolves symlinks.
  let file = explicit ? expanded : path.join(expanded, 'config.json');
  if (!path.isAbsolute(file)) {
    if (!explicit) {
      throw new Error('AGENT_DEVICE_HOME must be absolute or start with ~/.');
    }
    file = path.resolve(file);
  }
  const contents = await fs.readFile(file, 'utf8').catch(error => {
    if (explicit || error.code !== 'ENOENT') {
      throw error;
    }
  });
  if (contents === undefined) {
    return;
  }
  let settings;
  try {
    settings = RunnerSettings.parse(JSON.parse(contents));
  } catch {
    throw new Error(`Invalid agent-device configuration in ${file}.`);
  }
  // As in the CLI, an environment override takes precedence over a file default.
  const defaults = {
    AGENT_DEVICE_IOS_XCTESTRUN_FILE: settings.iosXctestrunFile,
    AGENT_DEVICE_IOS_XCTEST_DERIVED_DATA_PATH: settings.iosXctestDerivedDataPath,
    AGENT_DEVICE_IOS_XCTEST_ENV_DIR: settings.iosXctestEnvDir,
  };
  for (const [key, value] of Object.entries(defaults)) {
    if (value && !env[key]?.trim()) {
      env[key] = value;
    }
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
      delete env.AGENT_DEVICE_CONFIG;
      delete env.AGENT_DEVICE_DAEMON_BASE_URL;
      delete env.AGENT_DEVICE_DAEMON_AUTH_TOKEN;
      await applyRunnerSettingsAsync(env);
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
        { detached: true, env }
      );
      await untilAbortedAsync(prepareProcess.resultPromise, signal);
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
