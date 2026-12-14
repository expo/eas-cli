import { UserError } from '@expo/eas-build-job';
import {
  BuildFunction,
  BuildRuntimePlatform,
  BuildStepInput,
  BuildStepInputValueTypeName,
} from '@expo/steps';
import { z } from 'zod';

import type { CustomBuildContext } from '../../customBuildContext';
import { AndroidEmulatorLogSourcesSchema } from '../../utils/androidEmulatorLogSources';
import { startAimAsync } from '../utils/aim/session';
import { getAndroidEmulatorLogCapture } from '../utils/androidEmulatorLogs';
import { watchDeviceRunSessionStartup } from '../utils/deviceRunSessionStartup';
import { readLocalEgressHandoffAsync } from '../utils/localEgress';
import { getDeviceRunSessionIdOrThrow } from '../utils/remoteDeviceRunSession';

const pixels = z.number().int().positive();
const display = z.object({
  width: pixels.max(16384),
  height: pixels.max(16384),
  density: pixels.max(65535),
});

export function createStartAimBuildFunction(ctx: CustomBuildContext): BuildFunction {
  return new BuildFunction({
    namespace: 'eas',
    id: 'start_aim',
    name: 'Start native Android',
    __metricsId: 'eas/start_aim',
    inputProviders: [
      BuildStepInput.createProvider({
        id: 'device_identifier',
        required: true,
        allowedValueTypeName: BuildStepInputValueTypeName.STRING,
      }),
      ...['lcd_width', 'lcd_height', 'lcd_density'].map(id =>
        BuildStepInput.createProvider({
          id,
          required: true,
          allowedValueTypeName: BuildStepInputValueTypeName.NUMBER,
        })
      ),
      BuildStepInput.createProvider({
        id: 'log_sources',
        required: true,
        allowedValueTypeName: BuildStepInputValueTypeName.JSON,
      }),
    ],
    fn: async ({ global, logger }, { inputs, env, signal }) => {
      // Platform-restricted steps are skipped on the wrong host. Fail the job here so a
      // scheduling mistake cannot run subsequent session steps against a different device.
      if (global.runtimePlatform !== BuildRuntimePlatform.DARWIN) {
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
      const sessionId = getDeviceRunSessionIdOrThrow(env);
      const deviceIdentifier = z.string().min(1).parse(inputs.device_identifier.value);
      const sources = AndroidEmulatorLogSourcesSchema.parse(inputs.log_sources.value);
      const profile = display.parse({
        width: inputs.lcd_width.value,
        height: inputs.lcd_height.value,
        density: inputs.lcd_density.value,
      });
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
          deviceIdentifier,
          display: profile,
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
