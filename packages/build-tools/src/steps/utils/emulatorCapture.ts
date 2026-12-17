import { UserError } from '@expo/eas-build-job';
import { type bunyan } from '@expo/logger';
import { type BuildStepEnv } from '@expo/steps';
import spawn from '@expo/turtle-spawn';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

import { installIsolatedNpmPackageAsync } from '../../utils/installIsolatedNpmPackageAsync';

// Experimental emulator capture. The Android Emulator preloads the expo-emulator-capture agent,
// which serves the emulator screen as H.264 on a Unix socket, and expo-device-hub streams the
// screen from that socket. The step input names the agent version, so a new agent release needs
// no change in build-tools or in the backend, while the package keeps its library at this path.

const PACKAGE_NAME = 'expo-emulator-capture';
/**
 * `eas/start_android_emulator` sets this job env variable to the requested agent version. The
 * session host rejects it in every session type except web preview, the only one that runs an
 * expo-device-hub version that can use the capture for now.
 */
export const EMULATOR_CAPTURE_REQUESTED_ENV = 'EAS_EXPERIMENTAL_EMULATOR_CAPTURE_VERSION';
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
export const EMULATOR_CAPTURE_BACKEND_ENV = 'EXPO_EMULATOR_CAPTURE_BACKEND';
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
