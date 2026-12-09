import {
  BuildFunction,
  BuildRuntimePlatform,
  BuildStepInput,
  BuildStepInputValueTypeName,
} from '@expo/steps';
import { z } from 'zod';

import type { CustomBuildContext } from '../../customBuildContext';
import { AndroidEmulatorLogSourcesSchema } from '../../utils/androidEmulatorLogSources';
import { startAimAndroidAsync } from '../utils/aimAndroid';
import { getAndroidEmulatorLogCapture } from '../utils/androidEmulatorLogs';
import { watchDeviceRunSessionStartup } from '../utils/deviceRunSessionStartup';
import { withDeviceRunSessionTimeoutAsync } from '../utils/deviceRunSessionTimeout';
import { getDeviceRunSessionIdOrThrow } from '../utils/remoteDeviceRunSession';

// Covers the mount (2 min), launcher (10 min), user unlock (1 min) and worker preflight.
const AIM_ANDROID_BOOT_STEP_TIMEOUT_MS = 14 * 60_000;

const pixels = z.number().int().positive();
const display = z.object({
  width: pixels.max(16384),
  height: pixels.max(16384),
  density: pixels.max(65535),
});

export function createStartAimAndroidBuildFunction(ctx: CustomBuildContext): BuildFunction {
  return new BuildFunction({
    namespace: 'eas',
    id: 'start_aim_android_v1',
    name: 'Start native Android',
    __metricsId: 'eas/start_aim_android_v1',
    inputProviders: [
      ...['device_identifier', 'runtime_sha256'].map(id =>
        BuildStepInput.createProvider({
          id,
          required: true,
          allowedValueTypeName: BuildStepInputValueTypeName.STRING,
        })
      ),
      ...['lcd_width', 'lcd_height', 'lcd_density'].map(id =>
        BuildStepInput.createProvider({
          id,
          required: false,
          allowedValueTypeName: BuildStepInputValueTypeName.NUMBER,
        })
      ),
      BuildStepInput.createProvider({
        id: 'log_sources',
        required: true,
        allowedValueTypeName: BuildStepInputValueTypeName.JSON,
      }),
    ],
    fn: ({ global, logger }, { inputs, env, signal }) =>
      withDeviceRunSessionTimeoutAsync(
        {
          name: 'Native AIM Android startup',
          timeoutMs: AIM_ANDROID_BOOT_STEP_TIMEOUT_MS,
          signal: signal ?? undefined,
        },
        async stepSignal => {
          // Platform-restricted steps are skipped on the wrong host. Fail the job here so a
          // scheduling mistake cannot run subsequent session steps against a different device.
          if (global.runtimePlatform !== BuildRuntimePlatform.DARWIN) {
            throw new Error(
              'Native AIM Android requires an Apple Silicon macOS worker. Check the session worker image and resource class.'
            );
          }
          const sessionId = getDeviceRunSessionIdOrThrow(env);
          const controller = new AbortController();
          const startup = {
            signal: AbortSignal.any([stepSignal, controller.signal]),
            abort: (reason: unknown) => controller.abort(reason),
          };
          const watch = watchDeviceRunSessionStartup({
            ctx,
            logger,
            deviceRunSessionId: sessionId,
            startup,
          });
          try {
            const { lcd_width: width, lcd_height: height, lcd_density: density } = inputs;
            const sources = AndroidEmulatorLogSourcesSchema.parse(inputs.log_sources.value);
            await startAimAndroidAsync(global, {
              runtimeSha256: z
                .string()
                .regex(/^[a-f0-9]{64}$/)
                .parse(inputs.runtime_sha256.value),
              deviceIdentifier: z.string().min(1).parse(inputs.device_identifier.value),
              display: [width, height, density].some(input => input.value !== undefined)
                ? display.parse({
                    width: width.value,
                    height: height.value,
                    density: density.value,
                  })
                : undefined,
              logCapture: getAndroidEmulatorLogCapture(global, env, sources),
              env,
              logger,
              signal: startup.signal,
            });
            await watch.completeAsync();
          } finally {
            await watch.finishAsync();
          }
        }
      ),
  });
}
