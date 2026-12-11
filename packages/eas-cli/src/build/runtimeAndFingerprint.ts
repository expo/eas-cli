import { ExpoConfig } from '@expo/config';
import { Env, Platform, Workflow } from '@expo/eas-build-job';

import { createFingerprintAsync } from '../fingerprint/cli';
import { resolveRuntimeVersionAsync } from '../project/resolveRuntimeVersionAsync';

export interface LocalRuntimeAndFingerprint {
  runtimeVersion?: string;
  fingerprint?: {
    hash: string;
    sources: {
      fingerprintSources: object[];
      isDebugFingerprintSource: boolean;
    };
  };
}

/**
 * Resolves the runtime version and computes the project fingerprint for a platform, the same way
 * for every build. With the "fingerprint" runtime version policy, the runtime version from
 * expo-updates is the fingerprint hash. Otherwise, the fingerprint is computed with
 * @expo/fingerprint.
 *
 * Nothing is uploaded to EAS. The returned fingerprint hash is the one a build started from the
 * same project state records.
 */
export async function resolveRuntimeVersionAndFingerprintAsync({
  exp,
  platform,
  workflow,
  projectDir,
  env,
}: {
  exp: ExpoConfig;
  platform: Platform;
  workflow: Workflow;
  projectDir: string;
  env: Env;
}): Promise<LocalRuntimeAndFingerprint> {
  const resolvedRuntimeVersion = await resolveRuntimeVersionAsync({
    exp,
    platform,
    workflow,
    projectDir,
    env,
    cwd: projectDir,
  });

  /**
   * It's ok for fingerprintSources or runtimeVersion to be empty
   * fingerprintSources only exist if the project is using runtimeVersion.policy: fingerprint
   */
  if (
    resolvedRuntimeVersion?.expoUpdatesRuntimeFingerprint &&
    resolvedRuntimeVersion.runtimeVersion
  ) {
    return {
      runtimeVersion: resolvedRuntimeVersion.runtimeVersion,
      fingerprint: {
        hash: resolvedRuntimeVersion.runtimeVersion,
        sources: resolvedRuntimeVersion.expoUpdatesRuntimeFingerprint,
      },
    };
  }

  const runtimeVersion = resolvedRuntimeVersion?.runtimeVersion ?? undefined;
  const fingerprint = await createFingerprintAsync(projectDir, {
    workflow,
    platforms: [platform],
    env,
  });
  if (!fingerprint) {
    return { runtimeVersion };
  }
  return {
    runtimeVersion,
    fingerprint: {
      hash: fingerprint.hash,
      sources: {
        fingerprintSources: fingerprint.sources,
        isDebugFingerprintSource: false,
      },
    },
  };
}
