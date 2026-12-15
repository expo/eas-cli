import { UserError } from '@expo/eas-build-job';
import {
  BuildFunction,
  BuildRuntimePlatform,
  BuildStepInput,
  BuildStepInputValueTypeName,
} from '@expo/steps';

import type { CustomBuildContext } from '../../customBuildContext';
import { AndroidEmulatorLogSourcesSchema } from '../../utils/androidEmulatorLogSources';
import { AimArtifactsSchema } from '../utils/aim/artifacts';
import { startAimAsync } from '../utils/aim/session';
import { getAndroidEmulatorLogCapture } from '../utils/androidEmulatorLogs';
import { watchDeviceRunSessionStartup } from '../utils/deviceRunSessionStartup';
import { readLocalEgressHandoffAsync } from '../utils/localEgress';
import { getDeviceRunSessionIdOrThrow } from '../utils/remoteDeviceRunSession';

export async function validateAimWorkerAsync(runtimePlatform: BuildRuntimePlatform): Promise<void> {
  // Platform-restricted steps are skipped on the wrong host. Fail the job here so a
  // scheduling mistake cannot run subsequent session steps against a different device.
  if (runtimePlatform !== BuildRuntimePlatform.DARWIN) {
    throw new Error(
      'AIM requires an Apple Silicon macOS worker. Check the session worker image and resource class.'
    );
  }
  if (await readLocalEgressHandoffAsync()) {
    throw new UserError(
      'EAS_AIM_LOCAL_EGRESS',
      'Local egress requires the standard Android emulator. Omit local egress for a native Android session.'
    );
  }
}

export function createStartAimBuildFunction(ctx: CustomBuildContext): BuildFunction {
  return new BuildFunction({
    namespace: 'eas',
    id: 'start_aim',
    name: 'Start native Android',
    __metricsId: 'eas/start_aim',
    inputProviders: [
      BuildStepInput.createProvider({
        id: 'aim_artifacts',
        required: true,
        allowedValueTypeName: BuildStepInputValueTypeName.JSON,
      }),
      BuildStepInput.createProvider({
        id: 'log_sources',
        required: true,
        allowedValueTypeName: BuildStepInputValueTypeName.JSON,
      }),
    ],
    fn: async ({ global, logger }, { inputs, env, signal }) => {
      await validateAimWorkerAsync(global.runtimePlatform);
      const sessionId = getDeviceRunSessionIdOrThrow(env);
      const artifacts = AimArtifactsSchema.parse(inputs.aim_artifacts.value);
      const sources = AndroidEmulatorLogSourcesSchema.parse(inputs.log_sources.value);
      const controller = new AbortController();
      const startup = {
        signal: signal ? AbortSignal.any([signal, controller.signal]) : controller.signal,
        abort: (reason: unknown) => controller.abort(reason),
      };
      const watch = watchDeviceRunSessionStartup({
        ctx,
        logger,
        deviceRunSessionId: sessionId,
        startup,
      });
      try {
        await startAimAsync(global, {
          artifacts,
          logCapture: getAndroidEmulatorLogCapture(global, env, sources),
          env,
          logger,
          signal: startup.signal,
        });
        await watch.completeAsync();
      } finally {
        await watch.finishAsync();
      }
    },
  });
}
