import { UserError } from '@expo/eas-build-job';
import { bunyan } from '@expo/logger';
import {
  BuildFunction,
  type BuildRuntimePlatform,
  BuildStepEnv,
  BuildStepInput,
  BuildStepInputValueTypeName,
  BuildStepOutput,
} from '@expo/steps';
import spawn from '@expo/turtle-spawn';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { z } from 'zod';

import { getDeviceSessionPlatform } from '../../utils/deviceSessionPlatform';
import { resolveAndroidLauncherActivityAsync } from '../utils/android/launcherActivity';
import { classifySimctlInstallError, getSpawnOutputDetail } from '../utils/simctlErrors';

export function createInstallBuildFunction(): BuildFunction {
  return new BuildFunction({
    namespace: 'eas',
    id: 'install_build',
    name: 'Install build',
    __metricsId: 'eas/install_build',
    inputProviders: [
      BuildStepInput.createProvider({
        id: 'artifact_path',
        required: true,
        allowedValueTypeName: BuildStepInputValueTypeName.STRING,
      }),
    ],
    outputProviders: [
      BuildStepOutput.createProvider({
        id: 'application_identifier',
        required: true,
      }),
      BuildStepOutput.createProvider({
        id: 'activity_name',
        required: false,
      }),
    ],
    fn: async ({ global, logger }, { inputs, outputs, env }) => {
      const artifactPath = z.string().min(1).parse(inputs.artifact_path.value);
      const { applicationIdentifier, activityName } = await installBuildAsync({
        artifactPath,
        runtimePlatform: global.runtimePlatform,
        env,
        logger,
      });
      outputs.application_identifier.set(applicationIdentifier);
      if (activityName) {
        outputs.activity_name.set(activityName);
      }
    },
  });
}

export async function installBuildAsync({
  artifactPath,
  runtimePlatform,
  androidUser,
  env,
  logger,
}: {
  artifactPath: string;
  runtimePlatform: BuildRuntimePlatform;
  androidUser?: string;
  env: BuildStepEnv;
  logger: bunyan;
}): Promise<{ applicationIdentifier: string; activityName?: string }> {
  const artifactStat = await fs.promises.stat(artifactPath).catch(err => {
    if (isMissingFileError(err)) {
      throw new UserError(
        'EAS_INSTALL_BUILD_INVALID_ARTIFACT',
        `Build artifact does not exist at ${artifactPath}.`,
        { cause: err }
      );
    }
    throw err;
  });

  if (getDeviceSessionPlatform(runtimePlatform, env) === 'ios') {
    if (path.extname(artifactPath) !== '.app' || !artifactStat.isDirectory()) {
      throw new UserError(
        'EAS_INSTALL_BUILD_INVALID_ARTIFACT',
        'iOS Simulator sessions require a .app build artifact.'
      );
    }

    const infoPlistPath = path.join(artifactPath, 'Info.plist');
    const { stdout } = await spawn(
      'plutil',
      ['-extract', 'CFBundleIdentifier', 'raw', '-o', '-', infoPlistPath],
      { stdio: 'pipe', env }
    );
    const applicationIdentifier = stdout.trim();
    if (!applicationIdentifier) {
      throw new UserError(
        'EAS_INSTALL_BUILD_MISSING_IDENTIFIER',
        `Could not read CFBundleIdentifier from ${infoPlistPath}.`
      );
    }

    logger.info(`Installing ${artifactPath} on the iOS Simulator.`);
    try {
      await spawn('xcrun', ['simctl', 'install', 'booted', artifactPath], { env, logger });
    } catch (error) {
      throw classifySimctlInstallError(getSpawnOutputDetail(error), error) ?? error;
    }
    return { applicationIdentifier };
  }

  if (!artifactStat.isFile()) {
    throw new UserError(
      'EAS_INSTALL_BUILD_INVALID_ARTIFACT',
      'Android Emulator sessions require an .apk build artifact.'
    );
  }

  let stdout: string;
  try {
    ({ stdout } = await spawn('aapt2', ['dump', 'badging', artifactPath], {
      stdio: 'pipe',
      env,
    }));
  } catch (err) {
    if (isAapt2NonZeroExitError(err)) {
      const rawStderr = getStderrText(err.stderr);
      if (rawStderr && isAapt2InvalidArtifactStderr(rawStderr)) {
        const stderrDetails = truncateAapt2Stderr(rawStderr);
        throw new UserError(
          'EAS_INSTALL_BUILD_INVALID_ARTIFACT',
          `The build artifact (${path.basename(artifactPath)}) is not a valid Android .apk. ` +
            'Android Emulator sessions require a valid .apk build artifact (not an .aab, HTML page, or archive download). ' +
            `aapt2 stderr: ${stderrDetails}`,
          { cause: err }
        );
      }
    }
    throw err;
  }
  const applicationIdentifier = stdout.match(/package: name='([^']+)'/)?.[1];
  if (!applicationIdentifier) {
    throw new UserError(
      'EAS_INSTALL_BUILD_MISSING_IDENTIFIER',
      `Could not read an Android application identifier from ${artifactPath}.`
    );
  }

  await withApkInstallPathAsync(artifactPath, async installablePath => {
    logger.info(`Installing ${artifactPath} on the Android Emulator.`);
    await spawn('adb', ['install', '-r', installablePath], { env, logger });
  });

  // Ask the package manager of the emulator, not `aapt2 dump badging`, for the launcher activity.
  // Only the package manager knows which launcher activities and aliases are enabled, and whether
  // the device is an Android TV that prefers the Leanback launcher.
  let activityName: string | undefined;
  try {
    activityName = await resolveAndroidLauncherActivityAsync({
      applicationIdentifier,
      user: androidUser,
      env,
      logger,
    });
  } catch (err) {
    logger.warn({ err }, `Could not resolve the launcher activity of ${applicationIdentifier}.`);
    return { applicationIdentifier };
  }
  if (!activityName) {
    logger.warn(`${applicationIdentifier} has no launcher activity that adb can start.`);
  }
  return { applicationIdentifier, activityName };
}

const MAX_AAPT2_STDERR_LENGTH = 500;

const AAPT2_INVALID_ARTIFACT_STDERR_PATTERNS = [
  /failed opening zip:\s*Invalid file/i,
  /failed opening zip:\s*(?:Empty archive|Invalid offset|Invalid entry name|Unexpected end of file|Truncated file)/i,
  /failed opening zip:\s*Duplicate entries in archive/i,
  /failed to open APK:\s*Invalid file/i,
  /could not identify format of APK/i,
  /no AndroidManifest\.xml file found/i,
  /failed to find AndroidManifest\.xml/i,
  /failed to (?:parse|deserialize) (?:binary |proto )?AndroidManifest\.xml/i,
  /failed to read proto AndroidManifest\.xml/i,
  /failed to read resources\.pb/i,
  /corrupt resources\.arsc/i,
];

type SpawnExitError = {
  status: number;
  signal?: string | null;
  code?: string;
  stderr?: string | Buffer;
};

function isMissingFileError(err: unknown): boolean {
  const code =
    typeof err === 'object' && err !== null ? (err as NodeJS.ErrnoException).code : undefined;
  return code === 'ENOENT' || code === 'ENOTDIR';
}

function isAapt2NonZeroExitError(err: unknown): err is SpawnExitError {
  if (typeof err !== 'object' || err === null) {
    return false;
  }
  const candidate = err as Record<string, unknown>;
  if (typeof candidate.code === 'string' && candidate.code.length > 0) {
    return false;
  }
  if (candidate.signal != null) {
    return false;
  }
  return typeof candidate.status === 'number' && candidate.status > 0 && candidate.status < 126;
}

function getStderrText(stderr: string | Buffer | undefined): string | undefined {
  if (stderr === undefined) {
    return undefined;
  }
  const text = (typeof stderr === 'string' ? stderr : stderr.toString('utf8')).trim();
  return text || undefined;
}

function isAapt2InvalidArtifactStderr(stderr: string): boolean {
  return AAPT2_INVALID_ARTIFACT_STDERR_PATTERNS.some(pattern => pattern.test(stderr));
}

function truncateAapt2Stderr(stderr: string): string {
  if (stderr.length <= MAX_AAPT2_STDERR_LENGTH) {
    return stderr;
  }
  return `…${stderr.slice(-(MAX_AAPT2_STDERR_LENGTH - 1))}`;
}

async function withApkInstallPathAsync<T>(
  artifactPath: string,
  fn: (installablePath: string) => Promise<T>
): Promise<T> {
  if (path.extname(artifactPath).toLowerCase() === '.apk') {
    return await fn(artifactPath);
  }

  const tempDirectory = await fs.promises.mkdtemp(path.join(os.tmpdir(), 'install_build-apk-'));
  const installablePath = path.join(tempDirectory, 'application.apk');
  try {
    try {
      await fs.promises.symlink(path.resolve(artifactPath), installablePath);
    } catch {
      await fs.promises.copyFile(artifactPath, installablePath);
    }
    return await fn(installablePath);
  } finally {
    await fs.promises.rm(tempDirectory, { recursive: true, force: true });
  }
}
