import type { bunyan } from '@expo/logger';
import type { BuildStepEnv } from '@expo/steps';
import os from 'node:os';

import { IosSimulatorUtils, type IosSimulatorUuid } from '../../utils/IosSimulatorUtils';
import {
  PackageManager,
  resolveConfiguredPackageManager,
  resolvePackageExec,
} from '../../utils/packageManager';
import { resolveSimulatorPackageVersionAsync } from '../../utils/simulatorPackageVersion';
import { waitForWarmSimulatorCleanupAsync } from '../../utils/warmSimulatorCleanup';
import { withDeviceRunSessionTimeoutAsync } from './deviceRunSessionTimeout';
import { SERVE_SIM_STOP_GRACE_PERIOD_MS } from './IosSimulatorRecordingUtils';
import {
  type LocalEgressHandoff,
  buildLocalEgressSimulatorBootEnvironment,
  configureRequiredSimulatorProxyEnvironmentAsync,
  readLocalEgressHandoffAsync,
} from './localEgress';
import { findAvailablePortAsync, spawnDetached } from './remoteDeviceRunSession';
import { assertServeSimSupportsLocalEgressAsync } from './residentEgressSupport';
import { runServeSimActionWithResultAsync } from './serveSimActions';
import { waitForServeSimControlAsync } from './serveSimControl';
import { SERVE_SIM_STATE_DIR } from './serveSimMetricsRecorder';

/** Boot and verify one resident Simulator, then release the temporary serve-sim process. */
async function bootResidentIosSimulatorAsync({
  udid,
  env,
  logger,
  version,
  handoff,
  setupSimulatorAsync,
  signal,
}: {
  udid: IosSimulatorUuid;
  env: BuildStepEnv;
  logger: bunyan;
  version: string;
  handoff: LocalEgressHandoff | null;
  setupSimulatorAsync(signal: AbortSignal): Promise<void>;
  signal?: AbortSignal;
}): Promise<void> {
  signal?.throwIfAborted();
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
  await assertServeSimSupportsLocalEgressAsync(version, { env: serverEnv, signal });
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
        await setupSimulatorAsync(setupSignal);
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
      throw new Error(
        `Could not confirm that local egress was ${handoff ? 'enabled' : 'disabled'} on the iOS Simulator. Retry the job.`
      );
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
    throw new AggregateError(
      errors,
      'Could not finish iOS Simulator startup or stop its temporary serve-sim process. Retry the job.'
    );
  }
}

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

export async function bootIosSimulatorForJobAsync(options: SimulatorStartup): Promise<void> {
  const { udid, env, logger, signal } = options;
  signal?.throwIfAborted();
  const localEgress = await readLocalEgressHandoffAsync();
  const handoff = localEgress?.platform === 'android' ? null : localEgress;
  const retired = await waitForWarmSimulatorCleanupAsync(env, {
    signal,
    inspectRetiredWarmup: true,
  });
  const retiredVersion =
    retired && retired.udid.toUpperCase() === udid.toUpperCase()
      ? retired.serveSimVersion
      : undefined;
  signal?.throwIfAborted();
  if (!handoff && !retiredVersion) {
    await IosSimulatorUtils.bootAsync({ deviceIdentifier: udid, env, signal });
    signal?.throwIfAborted();
    await IosSimulatorUtils.startAsync({ deviceIdentifier: udid, env, signal });
    await waitForSimulatorSetupAsync(options);
    return;
  }

  const version =
    retiredVersion ??
    (await resolveSimulatorPackageVersionAsync('serve-sim', 'latest', { env, signal }));
  await bootResidentIosSimulatorAsync({
    udid,
    env,
    logger,
    version,
    handoff,
    setupSimulatorAsync: setupSignal =>
      waitForSimulatorSetupAsync({ ...options, signal: setupSignal }),
    signal,
  });
}
