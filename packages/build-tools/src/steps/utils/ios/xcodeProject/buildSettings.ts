import { UserError } from '@expo/eas-build-job';
import { bunyan } from '@expo/logger';
import { BuildStepEnv } from '@expo/steps';
import spawn from '@expo/turtle-spawn';
import { z } from 'zod';

import { findSdkOfTarget } from './platforms';

const ShowBuildSettingsOutputZ = z.array(
  z.object({
    target: z.string(),
    buildSettings: z.record(z.string(), z.string()),
  })
);

interface BuildSettingsQuery {
  xcodeprojPath: string;
  targetNames: string[];
  buildConfiguration: string;
  simulator: boolean;
  env: BuildStepEnv;
  logger: bunyan;
}

type BuildSettingsByTargetName = Record<string, Record<string, string>>;

// Without -sdk, xcodebuild answers for the base SDK of a target: for no platform when
// SDKROOT = auto, for macOS when SDKROOT = macosx. With -sdk iphoneos, it reports no
// PROVISIONING_PROFILE_REQUIRED for a watchOS app of the watchapp2 type and its extension.
export async function readBuildSettingsForSdkAsync(
  query: BuildSettingsQuery,
  sdk: string,
  baseSdkBuildSettingsByTargetName: BuildSettingsByTargetName
): Promise<BuildSettingsByTargetName> {
  const targetNamesBySdkToReadWith: Record<string, string[]> = {};
  for (const targetName of query.targetNames) {
    const { PLATFORM_NAME, SUPPORTED_PLATFORMS } =
      baseSdkBuildSettingsByTargetName[targetName] ?? {};
    const sdkOfTarget = findSdkOfTarget(SUPPORTED_PLATFORMS, {
      buildSdk: sdk,
      simulator: query.simulator,
    });
    if (sdkOfTarget && sdkOfTarget !== PLATFORM_NAME) {
      (targetNamesBySdkToReadWith[sdkOfTarget] ??= []).push(targetName);
    }
  }

  const buildSettingsByTargetName = { ...baseSdkBuildSettingsByTargetName };
  for (const [sdkOfTargets, targetNames] of Object.entries(targetNamesBySdkToReadWith)) {
    Object.assign(
      buildSettingsByTargetName,
      await showBuildSettingsAsync({ ...query, targetNames }, sdkOfTargets)
    );
  }
  return buildSettingsByTargetName;
}

export async function readBuildSettingsByTargetNameAsync(
  query: BuildSettingsQuery
): Promise<BuildSettingsByTargetName> {
  return await showBuildSettingsAsync(query);
}

async function showBuildSettingsAsync(
  { xcodeprojPath, targetNames, buildConfiguration, simulator, env, logger }: BuildSettingsQuery,
  sdk?: string
): Promise<BuildSettingsByTargetName> {
  let stdout: string;
  try {
    ({ stdout } = await spawn(
      'xcodebuild',
      [
        '-project',
        xcodeprojPath,
        ...targetNames.flatMap(targetName => ['-target', targetName]),
        '-configuration',
        buildConfiguration,
        ...(sdk ? ['-sdk', sdk] : []),
        // "xcodebuild archive" builds with ACTION = install, and a build setting can use $(ACTION).
        ...(simulator ? [] : ['install']),
        '-showBuildSettings',
        '-json',
      ],
      { stdio: 'pipe', env }
    ));
  } catch (err: any) {
    logger.error(err.stderr || err.stdout || err.message);
    throw new UserError(
      'XCODE_BUILD_SETTINGS_FAILED',
      `xcodebuild could not read the build settings of "${xcodeprojPath}" for the configuration "${buildConfiguration}". The xcodebuild output above has the reason. A common cause is a Swift package or an ".xcconfig" file that cannot be resolved on the builder.`,
      { cause: err }
    );
  }

  const buildSettingsOfTargets = ShowBuildSettingsOutputZ.parse(JSON.parse(stdout));
  for (const { target, buildSettings } of buildSettingsOfTargets) {
    if (buildSettings.CONFIGURATION !== buildConfiguration) {
      throw new UserError(
        'XCODE_BUILD_CONFIGURATION_NOT_FOUND',
        `xcodebuild read the build settings of the target "${target}" for the build configuration "${buildSettings.CONFIGURATION}" instead of "${buildConfiguration}". It uses another build configuration when "${xcodeprojPath}" has none with exactly the requested name. Set "xcode_configuration" to the name of a build configuration of the project.`
      );
    }
  }
  return Object.fromEntries(
    buildSettingsOfTargets.map(({ target, buildSettings }) => [target, buildSettings])
  );
}
