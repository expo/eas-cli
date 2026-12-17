import { UserError } from '@expo/eas-build-job';
import { type bunyan } from '@expo/logger';
import { type BuildStepEnv, BuildStepInput, BuildStepInputValueTypeName } from '@expo/steps';
import spawn from '@expo/turtle-spawn';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

import { installIsolatedNpmPackageAsync } from '../../utils/installIsolatedNpmPackageAsync';

// Experimental emulator capture. The Android Emulator preloads the expo-emulator-capture agent,
// which serves the emulator screen as H.264 on a Unix socket, and expo-device-hub streams the
// screen from that socket. `eas/start_android_emulator` and `eas/start_agent_device_session` use
// the same setup: parse the inputs, prepare the agent before the emulator start, and give
// expo-device-hub the capture after it. The step input names the agent version, so a new agent
// release needs no change in build-tools or in the backend, while the package keeps its library
// at this path.

const PACKAGE_NAME = 'expo-emulator-capture';
const LINUX_AGENT_LIBRARY = path.join(
  'node_modules',
  PACKAGE_NAME,
  'dist',
  'linux-x64',
  'libexpo_emulator_capture.so'
);
/** The opt-in agent that encodes with NVENC on an NVIDIA GPU, in expo-emulator-capture 0.2.0+. */
const LINUX_NVIDIA_AGENT_LIBRARY = path.join(
  'node_modules',
  PACKAGE_NAME,
  'dist',
  'linux-x64',
  'libexpo_emulator_capture_nvidia.so'
);
/**
 * The capture agent that the emulator preloads: `nvidia` is the CUDA/NVENC agent. Without a
 * backend, the emulator preloads the default x264 agent.
 */
export type EmulatorCaptureBackend = 'nvidia';
/**
 * expo-device-hub reads this variable: `nvidia` or unset. It throws at startup when the variable
 * and the agent library select different backends.
 */
const EMULATOR_CAPTURE_BACKEND_ENV = 'EXPO_EMULATOR_CAPTURE_BACKEND';
/**
 * The NVIDIA agent copies frames from host GL, so the emulator renders with the host GPU and
 * without Vulkan composition.
 */
export const NVIDIA_EMULATOR_CAPTURE_ARGS = ['-gpu', 'host', '-feature', '-Vulkan'];
/**
 * An npm version, a simple range such as `0.1.x`, or a dist-tag: letters, digits, `.`, `_` and `-`.
 * It keeps out specs that install another package, such as `npm:`, `file:` or git URLs. eas-cli
 * and www check the same pattern.
 */
const VERSION_PATTERN = /^[0-9A-Za-z][0-9A-Za-z._-]{0,127}$/;
/** The registry normally answers in seconds; a stalled install must not hold the emulator. */
const INSTALL_TIMEOUT_MS = 5 * 60_000;
/** A working driver answers at once; a stuck driver must not hold the emulator. */
const NVIDIA_SMI_TIMEOUT_MS = 10_000;

/** The capture that the step inputs ask for. */
type EmulatorCaptureRequest = {
  version: string;
  backend?: EmulatorCaptureBackend;
};

/** The agent that the emulator preloads. */
type EmulatorCaptureAgent = EmulatorCaptureRequest & {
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

/** The expo-emulator-capture version to preload, or undefined when the capture is off. */
export function parseExperimentalEmulatorCaptureVersionInput(value: unknown): string | undefined {
  if (value === undefined || value === null || value === '') {
    return undefined;
  }
  if (typeof value !== 'string' || !VERSION_PATTERN.test(value)) {
    throw new UserError(
      'EAS_EMULATOR_CAPTURE_INVALID_VERSION',
      `experimental_emulator_capture_version must be an npm version or dist-tag of ${PACKAGE_NAME}, made of letters, digits, ".", "_" and "-".`
    );
  }
  return value;
}

/** The requested capture backend: `nvidia`, or undefined for the default backend. */
export function parseExperimentalEmulatorCaptureBackendInput(
  value: unknown
): EmulatorCaptureBackend | undefined {
  if (value === undefined || value === null || value === '') {
    return undefined;
  }
  if (value !== 'nvidia') {
    throw new UserError(
      'EAS_EMULATOR_CAPTURE_INVALID_BACKEND',
      'experimental_emulator_capture_backend must be "nvidia". Remove it to use the default backend.'
    );
  }
  return value;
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

/** Throws when `nvidia-smi` does not find a working NVIDIA driver and GPU on this host. */
export async function assertNvidiaGpuAvailableAsync(env: BuildStepEnv): Promise<void> {
  try {
    await spawn('nvidia-smi', [], {
      env,
      signal: AbortSignal.timeout(NVIDIA_SMI_TIMEOUT_MS),
    });
  } catch (err) {
    throw createNvidiaUnavailableError(
      `nvidia-smi did not find a working NVIDIA GPU (${err instanceof Error ? err.message : String(err)}).`,
      err
    );
  }
}

/**
 * Installs the agent package and returns the path of its library. For the default backend, it
 * returns undefined after a warning when the agent cannot run on this host or the install fails.
 * The emulator then starts as it does without the capture. For the `nvidia` backend, it throws
 * instead: a session that asks for the GPU must not run without it.
 */
export async function installEmulatorCaptureAsync({
  version,
  backend,
  env,
  logger,
}: {
  version: string;
  backend?: EmulatorCaptureBackend;
  env: BuildStepEnv;
  logger: bunyan;
}): Promise<string | undefined> {
  if (process.platform !== 'linux' || process.arch !== 'x64') {
    if (backend === 'nvidia') {
      throw createNvidiaUnavailableError(
        `The NVIDIA emulator capture runs only on Linux x86-64 hosts, and this host is ${process.platform} ${process.arch}.`
      );
    }
    logger.warn(
      `The experimental emulator capture runs only on Linux x86-64 hosts. The emulator starts without ${PACKAGE_NAME}.`
    );
    return undefined;
  }
  let directory: string;
  try {
    directory = await fs.promises.mkdtemp(path.join(os.tmpdir(), 'eas-emulator-capture-package-'));
    logger.info(`Installing ${PACKAGE_NAME}@${version} for the experimental emulator capture.`);
    await installIsolatedNpmPackageAsync({
      packageSpec: `${PACKAGE_NAME}@${version}`,
      directory,
      npmCacheUrl: env.EAS_BUILD_NPM_CACHE_URL,
      pathEnv: env.PATH,
      logger,
      signal: AbortSignal.timeout(INSTALL_TIMEOUT_MS),
    });
  } catch (err) {
    if (backend === 'nvidia') {
      throw createNvidiaUnavailableError(`Could not install ${PACKAGE_NAME}@${version}.`, err);
    }
    logger.warn(
      { err },
      `Could not install ${PACKAGE_NAME}@${version}. The emulator starts without it.`
    );
    return undefined;
  }
  if (backend === 'nvidia') {
    const nvidiaLibrary = path.join(directory, LINUX_NVIDIA_AGENT_LIBRARY);
    if (!fs.existsSync(nvidiaLibrary)) {
      throw createNvidiaUnavailableError(
        `${PACKAGE_NAME}@${version} has no NVIDIA agent at ${nvidiaLibrary}.`
      );
    }
    return nvidiaLibrary;
  }
  const library = path.join(directory, LINUX_AGENT_LIBRARY);
  if (!fs.existsSync(library)) {
    logger.warn(
      `${PACKAGE_NAME}@${version} has no Linux x86-64 agent at ${library}. The emulator starts without it.`
    );
    return undefined;
  }
  return library;
}

function createNvidiaUnavailableError(problem: string, cause?: unknown): UserError {
  return new UserError(
    'EAS_EMULATOR_CAPTURE_NVIDIA_UNAVAILABLE',
    `${problem} experimental_emulator_capture_backend is "nvidia", so the emulator does not start without the NVIDIA emulator capture. Run the job on a Linux runner with an NVIDIA GPU and use ${PACKAGE_NAME} 0.2.0 or later, or remove experimental_emulator_capture_backend.`,
    { cause }
  );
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
