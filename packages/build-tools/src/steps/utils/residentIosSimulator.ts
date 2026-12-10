import type { bunyan } from '@expo/logger';
import type { BuildStepEnv } from '@expo/steps';
import os from 'node:os';

import type { IosSimulatorUuid } from '../../utils/IosSimulatorUtils';
import {
  PackageManager,
  resolveConfiguredPackageManager,
  resolvePackageExec,
} from '../../utils/packageManager';
import { SERVE_SIM_STOP_GRACE_PERIOD_MS } from './IosSimulatorRecordingUtils';
import {
  type LocalEgressHandoff,
  buildLocalEgressSimulatorBootEnvironment,
  configureRequiredSimulatorProxyEnvironmentAsync,
} from './localEgress';
import { findAvailablePortAsync, spawnDetached } from './remoteDeviceRunSession';
import { assertServeSimSupportsLocalEgressAsync } from './residentEgressSupport';
import { runServeSimActionWithResultAsync } from './serveSimActions';
import { waitForServeSimControlAsync } from './serveSimControl';
import { SERVE_SIM_STATE_DIR } from './serveSimMetricsRecorder';

/** Boot and verify one resident Simulator, then release the temporary serve-sim process. */
export async function bootResidentIosSimulatorAsync({
  udid,
  env,
  logger,
  version,
  handoff,
  signal,
}: {
  udid: IosSimulatorUuid;
  env: BuildStepEnv;
  logger: bunyan;
  version: string;
  handoff: LocalEgressHandoff | null;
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
    if (handoff) {
      await configureRequiredSimulatorProxyEnvironmentAsync({ udid, env, handoff, signal });
    }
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
