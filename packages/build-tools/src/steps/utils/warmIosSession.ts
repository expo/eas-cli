import { type bunyan } from '@expo/logger';
import { type BuildStepEnv } from '@expo/steps';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import semver from 'semver';
import { z } from 'zod';

import { getAgentDeviceReplayPlugins } from '../../utils/agentDeviceReplay';
import { runSimulatorLauncherAsync, stopWarmSimulatorAsync } from '../../utils/warmSimulator';
import { readLocalEgressHandoffAsync } from './localEgress';
import { type DetachedProcessHandle, isProcessRunning } from './remoteDeviceRunSession';
import { followWarmLog } from './warmLogReader';

const ServiceSchema = z.object({ pid: z.number(), port: z.number(), token: z.string() });
const PackageVersionSchema = z.string().refine(version => semver.valid(version) !== null);
const ClaimSchema = z.object({
  serveSimVersion: PackageVersionSchema.optional(),
  agentDeviceVersion: PackageVersionSchema.optional(),
  argentVersion: PackageVersionSchema.optional(),
  device: z.object({ udid: z.string(), name: z.string() }),
  server: ServiceSchema,
  agentDeviceStateDir: z.string(),
  argentEventLogPath: z.string(),
  serveSimLogPath: z.string().optional(),
  preinstalledExpoGo: z
    .object({ bundleIdentifier: z.string(), shortVersion: z.string(), version: z.string() })
    .optional(),
});

type Service = z.infer<typeof ServiceSchema>;

/** The warm Simulator that the launcher handed to this job. */
export type WarmIosSession = z.infer<typeof ClaimSchema> & {
  claimedAtMs: number;
  /** The selected tool's server; set by prepareToolsAsync. */
  tools?: Service;
  /** Runs after adoption: the launcher prepares the selected tool for the adopted device. */
  prepareToolsAsync(signal?: AbortSignal): Promise<void>;
  process: DetachedProcessHandle;
  redactLogs?(secrets: string[]): void;
  forwardServerLogs?(logger: bunyan): void;
};

/**
 * Claims the warm Simulator. The launcher checks the session; build-tools only uses it. On any
 * failure, warmup stops and the caller uses a cold start; a failed stop rejects.
 */
export async function tryClaimWarmIosSessionAsync({
  engine,
  requestedDevice,
  packageVersion,
  env,
  logger,
  signal,
}: {
  engine: 'serve-sim' | 'agent-device' | 'argent' | 'appium';
  requestedDevice?: string;
  packageVersion?: string;
  env: BuildStepEnv;
  logger: bunyan;
  signal?: AbortSignal;
}): Promise<WarmIosSession | undefined> {
  if (env.EAS_USE_WARM_SIMULATOR !== '1') {
    return undefined;
  }
  try {
    const setting = Object.keys(env).find(
      name => name === 'SERVE_SIM_ADDITIONAL_DYLIBS' || name.startsWith('SIMCTL_CHILD_')
    );
    if (setting) {
      throw new Error(`${setting} needs a cold start.`);
    }
    if (await readLocalEgressHandoffAsync()) {
      throw new Error('A local egress session needs a cold start.');
    }
    if (packageVersion !== undefined && semver.valid(packageVersion) === null) {
      throw new Error('A non-semver package_version needs a cold start.');
    }
    logger.info('Waiting for the warm Simulator launcher.');
    const claimArgs = ['claim', engine, ...(requestedDevice ? [requestedDevice] : [])];
    const claim = ClaimSchema.parse(
      JSON.parse(await runSimulatorLauncherAsync(claimArgs, { env, signal }))
    );
    const claimedAtMs = Date.now();
    const selectedVersion = {
      'serve-sim': claim.serveSimVersion,
      'agent-device': claim.agentDeviceVersion,
      argent: claim.argentVersion,
      appium: undefined,
    }[engine];
    if (packageVersion !== undefined && selectedVersion !== packageVersion) {
      throw new Error('The warm tool does not match the requested package version.');
    }
    logger.info(`Claimed the warm Simulator ${claim.device.name} (${claim.device.udid}).`);
    const logSecrets = [claim.server.token];
    let logReader: ReturnType<typeof followWarmLog> | undefined;
    let serverLogLogger = logger;
    let stopping: Promise<void> | undefined;
    const session: WarmIosSession = {
      ...claim,
      claimedAtMs,
      redactLogs: secrets => logSecrets.push(...secrets),
      forwardServerLogs(previewLogger) {
        if (logReader || stopping) {
          return;
        }
        serverLogLogger = previewLogger;
        if (claim.serveSimLogPath) {
          try {
            logReader = followWarmLog({
              file: claim.serveSimLogPath,
              logger: previewLogger,
              secrets: logSecrets,
            });
          } catch (err) {
            previewLogger.warn(
              { err },
              'Warm serve-sim logs are unavailable. The log file could not be opened.'
            );
          }
          return;
        }
        try {
          logReader = followWarmLog({
            file: path.join(os.homedir(), 'Library', 'Logs', 'vm-tools.log'),
            logger: previewLogger,
            secrets: logSecrets,
            sharedVmLog: true,
          });
          previewLogger.info(
            'Forwarding serve-sim diagnostics from the shared VM startup log (vm-tools.log).'
          );
        } catch (err) {
          previewLogger.warn(
            { err },
            'Warm serve-sim logs are unavailable. The shared VM startup log could not be opened.'
          );
        }
      },
      async prepareToolsAsync(prepareSignal = signal) {
        const prepared = ClaimSchema.pick({ preinstalledExpoGo: true })
          .extend({ tools: ServiceSchema.optional() })
          .parse(
            JSON.parse(
              await runSimulatorLauncherAsync(['prepare-tools'], { env, signal: prepareSignal })
            )
          );
        // The launcher reports the Expo Go it preinstalled once its install has finished.
        session.preinstalledExpoGo = prepared.preinstalledExpoGo ?? session.preinstalledExpoGo;
        if (engine === 'agent-device') {
          session.tools = await readWarmAgentDeviceAsync(claim, logger);
        } else if (engine === 'argent') {
          session.tools = ServiceSchema.parse(prepared.tools);
        }
        if (session.tools) {
          logSecrets.push(session.tools.token);
        }
      },
      process: {
        pid: claim.server.pid,
        getOutput: () => logReader?.getOutput() ?? '',
        getExitError: () =>
          isProcessRunning(claim.server.pid) &&
          (!session.tools || isProcessRunning(session.tools.pid))
            ? undefined
            : new Error('A service of the warm Simulator session has exited.'),
        stopAsync: () =>
          (stopping ??= stopWarmSimulatorAsync(env).finally(async () => {
            try {
              await logReader?.stopAsync();
            } catch (err) {
              serverLogLogger.warn(
                { err },
                'Could not stop forwarding warm Simulator server logs.'
              );
            }
          })),
      },
    };
    return session;
  } catch (error) {
    logger.warn({ err: error }, 'Could not use the warm Simulator; stopping it for a cold start.');
    await stopWarmSimulatorAsync(env);
    signal?.throwIfAborted();
    return undefined;
  }
}

async function readWarmAgentDeviceAsync(
  claim: z.infer<typeof ClaimSchema>,
  logger: bunyan
): Promise<Service> {
  const daemon = z
    .object({
      pid: z.number(),
      httpPort: z.number(),
      token: z.string(),
      version: PackageVersionSchema.optional(),
      plugins: z.array(z.unknown()).optional(),
    })
    .parse(await readJsonAsync(path.join(claim.agentDeviceStateDir, 'daemon.json')));
  // Older launchers can start 0.22 without plugins. Check what the daemon actually
  // registered before app actions, while adoption can still retry cold.
  if (claim.agentDeviceVersion && daemon.version && daemon.version !== claim.agentDeviceVersion) {
    throw new Error('The warm agent-device daemon does not match the claimed version.');
  }
  const version = daemon.version ?? claim.agentDeviceVersion;
  if (version) {
    for (const { name, backend } of getAgentDeviceReplayPlugins(version)) {
      const active = z.object({
        package: z.literal(name),
        version: z.literal(version),
        backend: z.literal(backend),
        state: z.literal('active'),
      });
      if (!daemon.plugins?.some(plugin => active.safeParse(plugin).success)) {
        logger.warn(`The warm agent-device daemon did not load ${name}@${version}.`);
        throw new Error('The warm agent-device daemon is missing a replay backend.');
      }
    }
  }
  return { pid: daemon.pid, port: daemon.httpPort, token: daemon.token };
}

async function readJsonAsync(file: string): Promise<unknown> {
  return JSON.parse(await fs.readFile(file, 'utf8'));
}
