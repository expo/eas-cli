import { type bunyan } from '@expo/logger';
import { type BuildStepEnv } from '@expo/steps';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import semver from 'semver';
import { z } from 'zod';

import { runSimulatorLauncherAsync, stopWarmSimulatorAsync } from '../../utils/warmSimulator';
import { readLocalEgressHandoffAsync } from './localEgress';
import { type DetachedProcessHandle, isProcessRunning } from './remoteDeviceRunSession';
import { followWarmLog } from './warmLogReader';
import { residentEgressVersion } from './residentEgressSupport';

const ServiceSchema = z.object({ pid: z.number(), port: z.number(), token: z.string() });
const PackageVersionSchema = z.string().refine(version => semver.valid(version) !== null);
const ClaimSchema = z.object({
  serveSimVersion: PackageVersionSchema.optional(),
  residentEgress: z.literal(true).optional(),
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

export class WarmResidentFallbackError extends Error {
  constructor(
    readonly udid: string,
    message: string
  ) {
    super(message);
  }
}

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
  let claimedResident = false;
  try {
    const setting = Object.keys(env).find(
      name => name === 'SERVE_SIM_ADDITIONAL_DYLIBS' || name.startsWith('SIMCTL_CHILD_')
    );
    if (setting) {
      throw new Error(`${setting} needs a cold start.`);
    }
    const egressVersion = residentEgressVersion(env);
    const handoff = await readLocalEgressHandoffAsync();
    const localEgress = handoff?.platform !== 'android' ? handoff : null;
    if (localEgress && !egressVersion) {
      throw new Error('Local egress needs a cold start without resident warmup.');
    }
    logger.info('Waiting for the warm Simulator launcher.');
    const claimArgs = ['claim', engine, ...(requestedDevice ? [requestedDevice] : [])];
    const claim = ClaimSchema.parse(
      JSON.parse(await runSimulatorLauncherAsync(claimArgs, { env, signal }))
    );
    const claimedAtMs = Date.now();
    claimedResident = claim.residentEgress === true;
    if (claim.residentEgress && (!egressVersion || claim.serveSimVersion !== egressVersion)) {
      throw new Error('The launcher and worker do not share a resident serve-sim version.');
    }
    if (localEgress && !claim.residentEgress) {
      throw new Error('The warm Simulator was not enrolled for local egress.');
    }
    // A resident boot already has a fixed dyld insert list. Argent's bootstrap must be there at boot.
    if (claim.residentEgress && engine === 'argent') {
      throw new WarmResidentFallbackError(
        claim.device.udid,
        'Argent native devtools need a cold start on a resident egress Simulator.'
      );
    }
    const selectedVersion = {
      'serve-sim': claim.serveSimVersion,
      'agent-device': claim.agentDeviceVersion,
      argent: claim.argentVersion,
      appium: undefined,
    }[engine];
    if (packageVersion !== undefined && selectedVersion !== packageVersion) {
      if (claim.residentEgress && engine !== 'serve-sim') {
        throw new WarmResidentFallbackError(
          claim.device.udid,
          'The warm tool does not match the requested package version.'
        );
      }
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
          const daemon = z
            .object({ pid: z.number(), httpPort: z.number(), token: z.string() })
            .parse(await readJsonAsync(path.join(claim.agentDeviceStateDir, 'daemon.json')));
          session.tools = { pid: daemon.pid, port: daemon.httpPort, token: daemon.token };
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
    // A legacy CLI cannot safely start the same device after a resident claim is stopped.
    if (claimedResident) {
      throw error;
    }
    return undefined;
  }
}

async function readJsonAsync(file: string): Promise<unknown> {
  return JSON.parse(await fs.readFile(file, 'utf8'));
}
