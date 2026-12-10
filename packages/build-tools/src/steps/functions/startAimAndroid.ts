import { UserError } from '@expo/eas-build-job';
import {
  BuildFunction,
  BuildRuntimePlatform,
  type BuildStepContext,
  type BuildStepEnv,
  BuildStepInput,
  BuildStepInputValueTypeName,
} from '@expo/steps';
import { z } from 'zod';

import type { CustomBuildContext } from '../../customBuildContext';
import { AndroidEmulatorLogSourcesSchema } from '../../utils/androidEmulatorLogSources';
import { startAimAndroidAsync } from '../utils/aimAndroid';
import {
  AIM_ANDROID_ARTIFACTS,
  AIM_ANDROID_SYSTEM_IMAGE,
  type AimAndroidArtifacts,
  AimAndroidArtifactsSchema,
  prepareAimAndroidReleaseAsync,
} from '../utils/aimAndroidArtifacts';
import { getAndroidEmulatorLogCapture } from '../utils/androidEmulatorLogs';
import { watchDeviceRunSessionStartup } from '../utils/deviceRunSessionStartup';
import { withDeviceRunSessionTimeoutAsync } from '../utils/deviceRunSessionTimeout';
import { readLocalEgressHandoffAsync } from '../utils/localEgress';
import { getDeviceRunSessionIdOrThrow } from '../utils/remoteDeviceRunSession';

// Covers the mount (2 min), launcher (10 min), user unlock (1 min) and worker preflight.
const AIM_ANDROID_BOOT_STEP_TIMEOUT_MS = 14 * 60_000;
const AIM_ANDROID_ARTIFACT_TIMEOUT_MS = 5 * 60_000;

const pixels = z.number().int().positive();
const display = z.object({
  width: pixels.max(16384),
  height: pixels.max(16384),
  density: pixels.max(65535),
});

export function createUseAimInputProvider() {
  return BuildStepInput.createProvider({
    id: 'use_aim',
    required: false,
    allowedValueTypeName: BuildStepInputValueTypeName.BOOLEAN,
  });
}

export function createStartAimAndroidBuildFunction(
  ctx: CustomBuildContext,
  version: 1 | 2 = 1
): BuildFunction {
  const id = `start_aim_android_v${version}`;
  return new BuildFunction({
    namespace: 'eas',
    id,
    name: 'Start native Android',
    __metricsId: `eas/${id}`,
    inputProviders: [
      BuildStepInput.createProvider({
        id: 'device_identifier',
        required: true,
        allowedValueTypeName: BuildStepInputValueTypeName.STRING,
      }),
      BuildStepInput.createProvider({
        id: version === 1 ? 'runtime_sha256' : 'artifacts',
        required: true,
        allowedValueTypeName:
          version === 1 ? BuildStepInputValueTypeName.STRING : BuildStepInputValueTypeName.JSON,
      }),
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
    fn: (step, { inputs, env, signal }) =>
      bootAimAndroidDeviceSessionAsync(
        ctx,
        step,
        { inputs, env, signal },
        version === 1
          ? {
              runtimeSha256: z
                .string()
                .regex(/^[a-f0-9]{64}$/)
                .parse(inputs.runtime_sha256.value),
            }
          : AimAndroidArtifactsSchema.parse(inputs.artifacts.value)
      ),
  });
}

export async function bootAimAndroidDeviceSessionAsync(
  ctx: CustomBuildContext,
  { global, logger }: BuildStepContext,
  {
    inputs,
    env,
    signal,
  }: {
    inputs: Record<string, { value: unknown }>;
    env: BuildStepEnv;
    signal?: AbortSignal;
  },
  selection: AimAndroidArtifacts | { runtimeSha256: string } = AIM_ANDROID_ARTIFACTS
): ReturnType<typeof startAimAndroidAsync> {
  const requestedImage = inputs.system_image_package?.value;
  if (requestedImage != null && requestedImage !== AIM_ANDROID_SYSTEM_IMAGE) {
    throw new UserError(
      'EAS_AIM_ANDROID_INVALID_IMAGE',
      `Omit system_image_package or use ${AIM_ANDROID_SYSTEM_IMAGE} for native Android.`
    );
  }
  return withDeviceRunSessionTimeoutAsync(
    {
      name: 'Native AIM Android startup',
      timeoutMs:
        AIM_ANDROID_BOOT_STEP_TIMEOUT_MS +
        ('runtimeSha256' in selection ? 0 : AIM_ANDROID_ARTIFACT_TIMEOUT_MS),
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
      if (await readLocalEgressHandoffAsync()) {
        throw new UserError(
          'EAS_AIM_ANDROID_LOCAL_EGRESS',
          'Local egress requires the standard Android emulator. Omit local egress for a native Android session.'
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
        const sources = AndroidEmulatorLogSourcesSchema.parse(
          inputs.log_sources.value ?? ['emulator-output']
        );
        const release =
          'runtimeSha256' in selection
            ? selection
            : await withDeviceRunSessionTimeoutAsync(
                {
                  name: 'AIM workflow artifacts',
                  timeoutMs: AIM_ANDROID_ARTIFACT_TIMEOUT_MS,
                  signal: startup.signal,
                },
                artifactSignal =>
                  prepareAimAndroidReleaseAsync(ctx, selection, logger, artifactSignal)
              );
        const device = await startAimAndroidAsync(global, {
          release,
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
        return device;
      } finally {
        await watch.finishAsync();
      }
    }
  );
}
