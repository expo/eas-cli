import type { bunyan } from '@expo/logger';
import spawn from '@expo/turtle-spawn';

import { type CustomBuildContext } from '../../customBuildContext';
import type { IosSimulatorUuid } from '../../utils/IosSimulatorUtils';
import { resolveSimulatorPackageVersionAsync } from '../../utils/simulatorPackageVersion';
import { stopWarmSimulatorAsync } from '../../utils/warmSimulator';
import { IosSimulatorRecordingUtils } from './IosSimulatorRecordingUtils';
import { type DeviceSessionServer } from './deviceSessionHost';
import { configureRequiredSimulatorProxyEnvironmentAsync } from './localEgress';
import { fetchWebPreviewTurnArgsAsync } from './remoteDeviceRunSession';
import { type WarmIosSession, tryClaimWarmIosSessionAsync } from './warmIosSession';

/** Adoption failed before app actions, so the caller can stop warmup and start cold. */
export class WarmSessionAdoptionError extends Error {
  constructor(
    message = 'Could not connect to the warm iOS Simulator. Retry the job.',
    readonly rejectedBeforeClaim = false
  ) {
    // The adoption command line includes TURN credentials, so the cause stays out of the message.
    super(message);
    this.name = 'WarmSessionAdoptionError';
  }
}

/** serve-sim --quiet reports this when the private adoption preflight finds no guard. */
function refusedUnenrolledWarmBoot(error: unknown): boolean {
  return (
    typeof error === 'object' &&
    error !== null &&
    'status' in error &&
    error.status === 1 &&
    'stdout' in error &&
    typeof error.stdout === 'string' &&
    error.stdout.trim() ===
      JSON.stringify({ error: 'No compatible resident egress enrollment; use a cold start' })
  );
}

/** A session server that adopts the warm serve-sim for the job's device instead of launching one. */
export function createWarmDeviceSessionServer(
  ctx: CustomBuildContext,
  logger: bunyan,
  warm: WarmIosSession
): DeviceSessionServer {
  const { udid, name } = warm.device;
  async function stopAsync(): Promise<void> {
    await warm.process.stopAsync();
  }
  return {
    port: warm.server.port,
    serveSimVersion: warm.serveSimVersion,
    turnArgs: fetchWebPreviewTurnArgsAsync(ctx, { logger }),
    // Set by prepare-tools, which the host runs before it installs the app.
    get preinstalledApp() {
      return warm.preinstalledExpoGo;
    },
    requiresPreviewRetirement: true,
    stopAsync,
    async startAsync({ command, args, env, signal, secrets, logger: previewLogger }) {
      warm.redactLogs?.(secrets);
      warm.forwardServerLogs?.(previewLogger);
      try {
        // serve-sim starts this job's recording when it adopts the device.
        const recording = await IosSimulatorRecordingUtils.prepareAdoptedRecordingAsync({
          udid,
          deviceName: name,
          serverToken: warm.server.token,
        });
        const recordingArgs = recording
          ? ['--recording-output', recording.output, '--recording-id', recording.recordingId]
          : [];
        const timeout = AbortSignal.timeout(360_000);
        const egressArgs = warm.localEgress ? ['--quiet', '--enable', 'egressGuard'] : [];
        await spawn(
          command,
          [...args, '--single-device', udid, '--adopt', ...recordingArgs, ...egressArgs],
          { env, stdio: 'pipe', signal: signal ? AbortSignal.any([signal, timeout]) : timeout }
        );
      } catch (error) {
        signal?.throwIfAborted();
        throw new WarmSessionAdoptionError(undefined, refusedUnenrolledWarmBoot(error));
      }
      if (warm.localEgress) {
        await configureRequiredSimulatorProxyEnvironmentAsync({
          udid: udid as IosSimulatorUuid,
          env,
          handoff: warm.localEgress,
          signal,
        });
      }
      try {
        await warm.prepareToolsAsync(signal);
      } catch {
        signal?.throwIfAborted();
        throw new WarmSessionAdoptionError(
          'Could not start the controller for the warm iOS Simulator. Retry the job.'
        );
      }
      return { ...warm.process, stopAsync };
    },
  };
}

/**
 * Runs an iOS session on the warm Simulator when the job can claim it, else cold. After a
 * callback failure, it stops warmup. Only an adoption failure can retry cold.
 */
export async function runOnWarmIosSimulatorAsync<T>(
  claim: Parameters<typeof tryClaimWarmIosSessionAsync>[0],
  run: (warm?: WarmIosSession, packageVersion?: string) => Promise<T>
): Promise<T> {
  let packageVersion = claim.packageVersion;
  if (packageVersion !== undefined && claim.env.EAS_USE_WARM_SIMULATOR === '1') {
    try {
      packageVersion = await resolveSimulatorPackageVersionAsync(
        claim.engine,
        packageVersion,
        claim
      );
    } catch (error) {
      try {
        await stopWarmSimulatorAsync(claim.env);
      } catch (cleanupError) {
        throw new AggregateError(
          [error, cleanupError],
          'Could not stop warmup after version resolution failed.'
        );
      }
      throw error;
    }
  }
  const warm = await tryClaimWarmIosSessionAsync({ ...claim, packageVersion });
  if (!warm) {
    return await run(undefined, packageVersion);
  }
  try {
    return await run(warm, packageVersion);
  } catch (error) {
    try {
      await warm.process.stopAsync();
    } catch (cleanupError) {
      throw new AggregateError(
        [error, cleanupError],
        'Could not stop the warm Simulator after failure.'
      );
    }
    if (
      !(error instanceof WarmSessionAdoptionError) ||
      (warm.localEgress && !error.rejectedBeforeClaim)
    ) {
      throw error;
    }
    claim.logger.warn('Could not adopt the warm Simulator; starting a cold Simulator.');
    claim.signal?.throwIfAborted();
    return await run(undefined, packageVersion);
  }
}
