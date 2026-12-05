import type { bunyan } from '@expo/logger';
import type { BuildStepEnv } from '@expo/steps';

import type { CustomBuildContext } from '../../customBuildContext';
import { IosSimulatorUtils, type IosSimulatorUuid } from '../../utils/IosSimulatorUtils';
import {
  PackageManager,
  resolveConfiguredPackageManager,
  resolvePackageExec,
} from '../../utils/packageManager';
import { waitForWarmSimulatorCleanupAsync } from '../../utils/warmSimulatorCleanup';
import type { DeviceSessionServer } from './deviceSessionHost';
import { type LocalEgressHandoff, buildLocalEgressSimulatorBootEnvironment } from './localEgress';
import { assertResidentEgressSupportedAsync, residentEgressVersion } from './residentEgressSupport';
import {
  fetchWebPreviewTurnArgsAsync,
  findAvailablePortAsync,
  spawnDetached,
} from './remoteDeviceRunSession';

/** Creates the cold iOS server handle; start and setup run when the host calls them. */
export async function createColdIosSessionAsync(
  ctx: CustomBuildContext,
  {
    env,
    logger,
    iosSimulatorUdid,
    bootLibraries,
    attachedEgressUdid,
    packageVersion,
    localEgress,
    recoverResidentEgress,
    signal,
  }: {
    env: BuildStepEnv;
    logger: bunyan;
    /** The Simulator this session is allowed to boot. */
    iosSimulatorUdid?: string;
    bootLibraries?: string[];
    /** A separately prepared device that local egress needs to address exactly. */
    attachedEgressUdid?: string;
    packageVersion?: string;
    localEgress?: LocalEgressHandoff;
    recoverResidentEgress?: boolean;
    signal?: AbortSignal;
  }
): Promise<DeviceSessionServer> {
  const egressUdid = iosSimulatorUdid ?? attachedEgressUdid;
  const requestedResident = localEgress !== undefined || recoverResidentEgress;
  const pinnedVersion = requestedResident ? residentEgressVersion(env) : undefined;
  if (requestedResident && !pinnedVersion) {
    throw new Error(
      'Set SERVE_SIM_RESIDENT_EGRESS_VERSION to a compatible exact serve-sim version for local iOS egress.'
    );
  }
  if (requestedResident && !egressUdid) {
    throw new Error('Local iOS egress requires an explicit Simulator startup target.');
  }
  const retired = await waitForWarmSimulatorCleanupAsync(env, {
    signal,
    inspectRetiredWarmup: true,
  });
  signal?.throwIfAborted();
  const matchesRetiredDevice =
    retired !== undefined && retired.udid.toUpperCase() === egressUdid?.toUpperCase();
  const serveSimVersion =
    pinnedVersion ?? (matchesRetiredDevice ? residentEgressVersion(env) : undefined);
  if (matchesRetiredDevice && retired.serveSimVersion !== serveSimVersion) {
    throw new Error('The launcher and worker do not share a resident serve-sim version.');
  }
  if (serveSimVersion && packageVersion !== undefined && packageVersion !== serveSimVersion) {
    throw new Error('The requested serve-sim version differs from the resident egress version.');
  }
  const turnArgs = await fetchWebPreviewTurnArgsAsync(ctx, { logger });
  const port = await findAvailablePortAsync();
  return {
    port,
    serveSimVersion,
    turnArgs: Promise.resolve(turnArgs),
    requiresPreviewRetirement: false,
    async startAsync({ command, args, env, logger, signal, secrets, stopGracePeriodMs }) {
      signal?.throwIfAborted();
      if (serveSimVersion) {
        const execution = resolvePackageExec(
          resolveConfiguredPackageManager(env, PackageManager.NPM),
          [`@expo/serve-sim@${serveSimVersion}`]
        );
        await assertResidentEgressSupportedAsync({ ...execution, env, signal });
        // Serve-sim owns boot, verified live enrollment reuse and dead-enrollment reclamation.
        args = [...args, localEgress ? '--enable' : '--disable', 'egressGuard'];
        if (localEgress) {
          env = { ...env, ...buildLocalEgressSimulatorBootEnvironment(localEgress.port) };
        }
        if (iosSimulatorUdid && bootLibraries?.length) {
          const device = await IosSimulatorUtils.getDeviceAsync({
            udid: iosSimulatorUdid as IosSimulatorUuid,
            env,
            signal,
          });
          signal?.throwIfAborted();
          if (device?.state === 'Shutdown') {
            env = appendBootLibraries(env, bootLibraries);
          }
        }
      }
      if (attachedEgressUdid && !iosSimulatorUdid) {
        const device = await IosSimulatorUtils.getDeviceAsync({
          udid: attachedEgressUdid as IosSimulatorUuid,
          env,
          signal,
        });
        signal?.throwIfAborted();
        if (device?.state !== 'Booted') {
          throw new Error('The local egress Simulator stopped before the preview could attach.');
        }
      }
      signal?.throwIfAborted();
      return spawnDetached({ command, args, env, logger, secrets, stopGracePeriodMs });
    },
    async setupSimulatorAsync({ signal, logger }) {
      signal.throwIfAborted();
      try {
        await IosSimulatorUtils.disableApsdAsync({
          udid: iosSimulatorUdid as IosSimulatorUuid,
          env,
        });
      } catch (err) {
        signal.throwIfAborted();
        logger.warn({ err }, 'Failed to disable apsd in the Simulator.');
      }
      signal.throwIfAborted();
    },
    // A cold launch either returns its handle or starts no process.
    async stopAsync() {},
  };
}

function appendBootLibraries<T extends BuildStepEnv>(env: T, libraries: string[]) {
  return {
    ...env,
    SERVE_SIM_ADDITIONAL_DYLIBS: [env.SERVE_SIM_ADDITIONAL_DYLIBS, ...libraries]
      .filter(Boolean)
      .join(':'),
  };
}
