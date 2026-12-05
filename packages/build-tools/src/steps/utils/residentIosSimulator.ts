import type { bunyan } from '@expo/logger';
import type { BuildStepEnv } from '@expo/steps';
import os from 'node:os';

import { IosSimulatorUtils, type IosSimulatorUuid } from '../../utils/IosSimulatorUtils';
import {
  PackageManager,
  resolveConfiguredPackageManager,
  resolvePackageExec,
} from '../../utils/packageManager';
import { waitForWarmSimulatorCleanupAsync } from '../../utils/warmSimulatorCleanup';
import { SERVE_SIM_STOP_GRACE_PERIOD_MS } from './IosSimulatorRecordingUtils';
import { findAvailablePortAsync, spawnDetached } from './remoteDeviceRunSession';
import { waitForServeSimControlAsync } from './serveSimControl';
import { runServeSimActionWithResultAsync } from './serveSimActions';
import { SERVE_SIM_STATE_DIR } from './serveSimMetricsRecorder';
import {
  buildLocalEgressSimulatorBootEnvironment,
  configureRequiredSimulatorProxyEnvironmentAsync,
  readLocalEgressHandoffAsync,
} from './localEgress';
import { withDeviceRunSessionTimeoutAsync } from './deviceRunSessionTimeout';
import { assertResidentEgressSupportedAsync, residentEgressVersion } from './residentEgressSupport';

type SimulatorStartup = {
  udid: IosSimulatorUuid;
  env: BuildStepEnv;
  logger: bunyan;
  signal?: AbortSignal;
};

async function waitForSimulatorSetupAsync({
  udid,
  env,
  logger,
  signal,
}: SimulatorStartup): Promise<void> {
  signal?.throwIfAborted();
  try {
    await IosSimulatorUtils.disableApsdAsync({ udid, env, signal });
  } catch (err) {
    signal?.throwIfAborted();
    logger.warn({ err }, 'Failed to disable apsd in the Simulator.');
  }
  signal?.throwIfAborted();
  await IosSimulatorUtils.waitForReadyAsync({ udid, env, signal });
  signal?.throwIfAborted();
}

/** Boot-only workflows release the temporary server after strict native admission. */
export async function bootIosSimulatorForJobAsync(options: SimulatorStartup): Promise<void> {
  const { udid, env, logger, signal } = options;
  signal?.throwIfAborted();
  const localEgress = await readLocalEgressHandoffAsync();
  const handoff = localEgress?.platform === 'android' ? null : localEgress;
  const retired = await waitForWarmSimulatorCleanupAsync(env, {
    signal,
    inspectRetiredWarmup: true,
  });
  const matchesRetiredDevice =
    retired !== undefined && retired.udid.toUpperCase() === udid.toUpperCase();
  signal?.throwIfAborted();
  if (!handoff && !matchesRetiredDevice) {
    await IosSimulatorUtils.bootAsync({ deviceIdentifier: udid, env, signal });
    signal?.throwIfAborted();
    await IosSimulatorUtils.startAsync({ deviceIdentifier: udid, env, signal });
    await waitForSimulatorSetupAsync(options);
    return;
  }

  const version = residentEgressVersion(env);
  if (matchesRetiredDevice && retired.serveSimVersion !== version) {
    throw new Error('The launcher and worker do not share a resident serve-sim version.');
  }
  if (!version) {
    throw new Error(
      'Set SERVE_SIM_RESIDENT_EGRESS_VERSION to a compatible exact serve-sim version for local iOS egress.'
    );
  }
  const execution = resolvePackageExec(resolveConfiguredPackageManager(env, PackageManager.NPM), [
    `@expo/serve-sim@${version}`,
  ]);
  const stateDir = env.SERVE_SIM_STATE_DIR ?? SERVE_SIM_STATE_DIR;
  const serverEnv = {
    ...env,
    ...(handoff && buildLocalEgressSimulatorBootEnvironment(handoff.port)),
    TMPDIR: env.TMPDIR ?? os.tmpdir(),
    SERVE_SIM_STATE_DIR: stateDir,
  };
  await assertResidentEgressSupportedAsync({ ...execution, env: serverEnv, signal });
  const port = await findAvailablePortAsync();
  signal?.throwIfAborted();
  // Serve-sim checks enrollment and boot identity before starting a device or reusing its boot.
  const server = spawnDetached({
    command: execution.command,
    args: [
      ...execution.args,
      '--single-device',
      udid,
      '--port',
      String(port),
      '--host',
      '127.0.0.1',
      '--require-token',
      '--disable-share',
      '--quiet',
      handoff ? '--enable' : '--disable',
      'egressGuard',
    ],
    env: serverEnv,
    logger,
    stopGracePeriodMs: SERVE_SIM_STOP_GRACE_PERIOD_MS,
  });
  const errors: unknown[] = [];
  try {
    const token = await waitForServeSimControlAsync({
      device: udid,
      port,
      stateDir,
      previewServer: server,
      timeoutMs: 30 * 60_000,
      signal,
    });
    signal?.throwIfAborted();
    await withDeviceRunSessionTimeoutAsync(
      { name: 'Simulator setup', timeoutMs: 30 * 60_000, signal },
      async setupSignal => {
        if (handoff) {
          await configureRequiredSimulatorProxyEnvironmentAsync({
            udid,
            env,
            handoff,
            signal: setupSignal,
          });
        }
        await waitForSimulatorSetupAsync({ ...options, signal: setupSignal });
      }
    );
    const status = JSON.parse(
      await runServeSimActionWithResultAsync({
        port,
        token,
        action: 'egress.status',
        params: { udid },
        timeoutMs: 10_000,
        signal,
      })
    );
    if (status?.available !== true || status.enabled !== Boolean(handoff)) {
      throw new Error('Serve-sim did not confirm the requested resident egress policy.');
    }
  } catch (error) {
    errors.push(error);
  }
  // Session release retains the resident image, startup record and page for this boot.
  try {
    await server.stopAsync();
  } catch (error) {
    errors.push(error);
  }
  if (errors.length === 1) {
    throw errors[0];
  }
  if (errors.length > 1) {
    throw new AggregateError(errors, 'Resident boot and server cleanup failed.');
  }
}
