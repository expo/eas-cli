import type { bunyan } from '@expo/logger';
import type { BuildStepEnv } from '@expo/steps';

import type { CustomBuildContext } from '../../customBuildContext';
import { IosSimulatorUtils, type IosSimulatorUuid } from '../../utils/IosSimulatorUtils';
import { waitForWarmSimulatorCleanupAsync } from '../../utils/warmSimulatorCleanup';
import type { DeviceSessionServer } from './deviceSessionHost';
import { resolveServeSimVersionForLocalEgressAsync } from './residentEgressSupport';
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
    attachedUdid,
    packageVersion,
    localEgress = false,
    signal,
  }: {
    env: BuildStepEnv;
    logger: bunyan;
    iosSimulatorUdid?: string;
    attachedUdid?: string;
    packageVersion?: string;
    localEgress?: boolean;
    signal?: AbortSignal;
  }
): Promise<DeviceSessionServer> {
  const target = iosSimulatorUdid ?? attachedUdid;
  const retired = target
    ? await waitForWarmSimulatorCleanupAsync(env, { signal, inspectRetiredWarmup: true })
    : undefined;
  const retiredVersion =
    retired && retired.udid.toUpperCase() === target?.toUpperCase()
      ? retired.serveSimVersion
      : undefined;
  if (retiredVersion && packageVersion && packageVersion !== retiredVersion) {
    throw new Error(
      `The iOS Simulator was prepared with serve-sim ${retiredVersion}. Set package_version to ${retiredVersion} to reuse it, or start a new Simulator with the requested version.`
    );
  }
  const serveSimVersion = localEgress
    ? await resolveServeSimVersionForLocalEgressAsync(
        retiredVersion ?? packageVersion ?? 'latest',
        {
          env,
          signal,
        }
      )
    : retiredVersion;
  const turnArgs = await fetchWebPreviewTurnArgsAsync(ctx, { logger });
  const port = await findAvailablePortAsync();
  return {
    port,
    serveSimVersion,
    turnArgs: Promise.resolve(turnArgs),
    requiresPreviewRetirement: false,
    async startAsync({ command, args, env, logger, signal, secrets, stopGracePeriodMs }) {
      // serve-sim boots the device, so warm Simulator cleanup must finish first.
      if (!target) {
        await waitForWarmSimulatorCleanupAsync(env, { signal });
      }
      signal?.throwIfAborted();
      if (localEgress && attachedUdid) {
        const device = await IosSimulatorUtils.getDeviceAsync({
          udid: attachedUdid as IosSimulatorUuid,
          env,
          signal,
        });
        signal?.throwIfAborted();
        if (device?.state !== 'Booted') {
          throw new Error(
            'The iOS Simulator stopped before the local-egress preview could connect. Rerun the Simulator startup step, then retry the preview.'
          );
        }
      }
      return spawnDetached({
        command,
        args: retiredVersion && !localEgress ? [...args, '--disable', 'egressGuard'] : args,
        env,
        logger,
        secrets,
        stopGracePeriodMs,
      });
    },
    async setupSimulatorAsync({ signal, logger }) {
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
