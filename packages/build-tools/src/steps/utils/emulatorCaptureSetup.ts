import { UserError } from '@expo/eas-build-job';
import { type bunyan } from '@expo/logger';
import { type BuildStepEnv, BuildStepInput, BuildStepInputValueTypeName } from '@expo/steps';

import {
  EMULATOR_CAPTURE_BACKEND_ENV,
  type EmulatorCaptureBackend,
  assertNvidiaGpuAvailableAsync,
  createNvidiaUnavailableError,
  installEmulatorCaptureAsync,
  parseExperimentalEmulatorCaptureBackendInput,
  parseExperimentalEmulatorCaptureVersionInput,
} from './emulatorCapture';

// The experimental emulator capture setup of a step that starts an Android Emulator: parse the
// inputs, prepare the agent before the emulator start, and give expo-device-hub the capture after
// it. `eas/start_android_emulator` and `eas/start_agent_device_session` use the same rules.

/** The capture that the step inputs ask for. */
export type EmulatorCaptureRequest = {
  version: string;
  backend?: EmulatorCaptureBackend;
};

/** The agent that the emulator preloads. */
export type EmulatorCaptureAgent = EmulatorCaptureRequest & {
  library: string;
};

/** The two experimental inputs of a step that starts an Android Emulator. */
export function createEmulatorCaptureInputProviders(): ReturnType<
  typeof BuildStepInput.createProvider
>[] {
  return [
    // Experimental: the expo-emulator-capture version that the emulator preloads.
    BuildStepInput.createProvider({
      id: 'experimental_emulator_capture_version',
      required: false,
      allowedValueTypeName: BuildStepInputValueTypeName.STRING,
    }),
    // Experimental: `nvidia` asks for the NVIDIA capture agent and fails the step without a
    // working NVIDIA GPU. Empty uses the default agent.
    BuildStepInput.createProvider({
      id: 'experimental_emulator_capture_backend',
      required: false,
      allowedValueTypeName: BuildStepInputValueTypeName.STRING,
    }),
  ];
}

/** The requested capture, or undefined when the capture is off. */
export function parseEmulatorCaptureInputs({
  version: versionInput,
  backend: backendInput,
}: {
  version: unknown;
  backend: unknown;
}): EmulatorCaptureRequest | undefined {
  const version = parseExperimentalEmulatorCaptureVersionInput(versionInput);
  const backend = parseExperimentalEmulatorCaptureBackendInput(backendInput);
  if (backend && !version) {
    throw new UserError(
      'EAS_EMULATOR_CAPTURE_INVALID_INPUT',
      'experimental_emulator_capture_backend needs experimental_emulator_capture_version. Set experimental_emulator_capture_version, or remove experimental_emulator_capture_backend.'
    );
  }
  return version ? { version, backend } : undefined;
}

/**
 * Runs before the emulator start. For `nvidia`, it fails without a working NVIDIA GPU before the
 * install. Returns undefined when the emulator starts without the agent.
 */
export async function prepareEmulatorCaptureAsync(
  request: EmulatorCaptureRequest | undefined,
  { env, logger }: { env: BuildStepEnv; logger: bunyan }
): Promise<EmulatorCaptureAgent | undefined> {
  if (!request) {
    return undefined;
  }
  if (request.backend === 'nvidia') {
    await assertNvidiaGpuAvailableAsync(env);
  }
  const library = await installEmulatorCaptureAsync({
    version: request.version,
    backend: request.backend,
    env,
    logger,
  });
  return library ? { ...request, library } : undefined;
}

/**
 * Runs after the emulator start. It sets the variables that turn the capture on in `env`, which
 * the session then gives to expo-device-hub. It changes nothing and returns false when the
 * emulator does not preload the agent, or when the emulator runs on another serial and so has no
 * agent socket.
 */
export function enableEmulatorCaptureInHubEnv(
  env: BuildStepEnv,
  {
    agent,
    serialId,
    socketPath,
    logger,
  }: {
    agent: EmulatorCaptureAgent | undefined;
    serialId: string;
    socketPath: string | undefined;
    logger: bunyan;
  }
): boolean {
  if (!agent || !socketPath) {
    return false;
  }
  // A Hub version without the emulator capture ignores these variables. The Hub throws when the
  // backend variable and the library select different backends, so a stray variable goes.
  delete env[EMULATOR_CAPTURE_BACKEND_ENV];
  Object.assign(env, {
    EXPO_DEVICE_HUB_EXPERIMENTAL_EMULATOR_CAPTURE: '1',
    EXPO_DEVICE_HUB_EMULATOR_CAPTURE_LIBRARY: agent.library,
    ...(agent.backend ? { [EMULATOR_CAPTURE_BACKEND_ENV]: agent.backend } : {}),
  });
  logger.info(
    `${serialId} preloads expo-emulator-capture@${agent.version} with the ${agent.backend ?? 'default'} backend, and its agent socket is ${socketPath}. The session starts expo-device-hub with the emulator capture on.`
  );
  return true;
}

/**
 * For a session that starts no Android Emulator of its own, so no emulator can preload the agent.
 * `nvidia` fails the step. The default backend only gets a warning.
 */
export function skipEmulatorCapture(
  request: EmulatorCaptureRequest | undefined,
  { device, logger }: { device: string; logger: bunyan }
): void {
  if (!request) {
    return;
  }
  if (request.backend === 'nvidia') {
    throw createNvidiaUnavailableError(
      `This session runs on ${device} and starts no Android Emulator for the NVIDIA emulator capture.`
    );
  }
  logger.warn(
    `This session runs on ${device} and starts no Android Emulator, so it runs without the experimental emulator capture.`
  );
}
