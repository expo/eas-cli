import { IOSConfig } from '@expo/config-plugins';
import { Ios, UserError } from '@expo/eas-build-job';
import { bunyan } from '@expo/logger';
import {
  BuildFunction,
  BuildStepEnv,
  BuildStepInput,
  BuildStepInputValueTypeName,
  BuildStepOutput,
} from '@expo/steps';
import memoize from 'lodash/memoize';
import sortBy from 'lodash/sortBy';
import path from 'node:path';
import { XcodeProject } from 'xcode';

import {
  ProjectVersion,
  readEditableInfoPlistsAsync,
  readProjectVersion,
} from '../../utils/ios/xcodeProject/buildNumber';
import {
  readBuildSettingsByTargetNameAsync,
  readBuildSettingsForSdkAsync,
} from '../../utils/ios/xcodeProject/buildSettings';
import {
  XcodeTarget,
  XcodeTargetWithBundleIdentifier,
  findApplicationTargetById,
  findDependencyTargets,
  findEmbeddedProductNotBuiltBy,
  findWatchOnlyAppContainer,
  getBuildConfigurations,
  openXcodeProject,
} from '../../utils/ios/xcodeProject/pbxproj';
import {
  ApplePlatform,
  IOS_PLATFORM,
  findApplePlatforms,
  getSdkAndDestination,
} from '../../utils/ios/xcodeProject/platforms';
import { resolveProjectFilePathAsync } from '../../utils/ios/xcodeProject/projectFile';
import {
  XcodeScheme,
  findSharedSchemesAsync,
  readSchemeAsync,
  selectRequestedScheme,
} from '../../utils/ios/xcodeProject/schemes';
import { ProjectLocation, locateProjectInWorkingDirectory } from '../../utils/projectDirectory';

export function createDetectXcodeProjectBuildFunction(): BuildFunction {
  return new BuildFunction({
    namespace: 'eas',
    id: 'detect_xcode_project',
    name: 'Detect Xcode project',
    __metricsId: 'eas/detect_xcode_project',
    inputProviders: [
      BuildStepInput.createProvider({
        id: 'project_file',
        required: false,
        allowedValueTypeName: BuildStepInputValueTypeName.STRING,
      }),
      BuildStepInput.createProvider({
        id: 'scheme',
        required: false,
        allowedValueTypeName: BuildStepInputValueTypeName.STRING,
      }),
      BuildStepInput.createProvider({
        id: 'build_configuration',
        required: false,
        allowedValueTypeName: BuildStepInputValueTypeName.STRING,
      }),
      BuildStepInput.createProvider({
        id: 'expected_identifier',
        required: false,
        allowedValueTypeName: BuildStepInputValueTypeName.STRING,
      }),
      BuildStepInput.createProvider({
        id: 'read_version',
        required: false,
        allowedValueTypeName: BuildStepInputValueTypeName.BOOLEAN,
      }),
    ],
    outputProviders: [
      BuildStepOutput.createProvider({ id: 'project_file', required: true }),
      BuildStepOutput.createProvider({ id: 'scheme', required: true }),
      BuildStepOutput.createProvider({ id: 'build_configuration', required: true }),
      BuildStepOutput.createProvider({ id: 'xcodeproj_path', required: true }),
      BuildStepOutput.createProvider({ id: 'sdk', required: true }),
      BuildStepOutput.createProvider({ id: 'destination', required: true }),
      BuildStepOutput.createProvider({ id: 'targets', required: true }),
      BuildStepOutput.createProvider({ id: 'application_identifier', required: true }),
      BuildStepOutput.createProvider({ id: 'app_version', required: false }),
      BuildStepOutput.createProvider({ id: 'build_number', required: false }),
      BuildStepOutput.createProvider({ id: 'editable_info_plist_paths', required: false }),
    ],
    fn: async (stepsCtx, { inputs, outputs, env }) => {
      const { logger } = stepsCtx;
      const project = await detectXcodeProjectAsync(
        {
          location: locateProjectInWorkingDirectory(stepsCtx),
          projectFile: inputs.project_file.value as string | undefined,
          scheme: inputs.scheme.value as string | undefined,
          buildConfiguration: inputs.build_configuration.value as string | undefined,
          expectedIdentifier: inputs.expected_identifier.value as string | undefined,
          simulator: Boolean((stepsCtx.global.staticContext.job as Ios.Job).simulator),
        },
        { env, logger }
      );

      outputs.project_file.set(project.projectFilePath);
      outputs.scheme.set(project.scheme);
      outputs.build_configuration.set(project.buildConfiguration);
      outputs.xcodeproj_path.set(project.xcodeprojPath);
      outputs.sdk.set(project.sdk);
      outputs.destination.set(project.destination);
      outputs.targets.set(JSON.stringify(project.targets));
      outputs.application_identifier.set(project.targets[0].bundleIdentifier);

      if (inputs.read_version.value) {
        const { shortVersion, buildNumber, editableInfoPlistPaths } =
          await readXcodeProjectVersionAsync(project.buildSettingsOfTargets, { env, logger });
        outputs.app_version.set(shortVersion);
        outputs.build_number.set(buildNumber);
        outputs.editable_info_plist_paths.set(JSON.stringify(editableInfoPlistPaths));
      }
    },
  });
}

export interface XcodeSettings {
  location: ProjectLocation;
  projectFile?: string;
  scheme?: string;
  buildConfiguration?: string;
  expectedIdentifier?: string;
  simulator: boolean;
}

export interface DetectedXcodeProject {
  projectFilePath: string;
  scheme: string;
  buildConfiguration: string;
  xcodeprojPath: string;
  sdk: string;
  destination: string;
  targets: XcodeTargetWithBundleIdentifier[];
  buildSettingsOfTargets: Record<string, string>[];
}

export async function detectXcodeProjectAsync(
  {
    location,
    projectFile,
    scheme: requestedSchemeName,
    buildConfiguration: requestedBuildConfiguration,
    expectedIdentifier,
    simulator,
  }: XcodeSettings,
  { env, logger }: { env: BuildStepEnv; logger: bunyan }
): Promise<DetectedXcodeProject> {
  const needsSigning = !simulator;
  const projectFilePath = await resolveProjectFilePathAsync({ ...location, projectFile });
  const schemes = await findSharedSchemesAsync(projectFilePath);
  if (schemes.length === 0) {
    throw new UserError(
      'XCODE_NO_SHARED_SCHEME',
      'Found no shared scheme in the Xcode project. EAS builds a shared scheme, because only shared schemes are stored in the repository. In Xcode, open Product > Scheme > Manage Schemes, select "Shared" for the scheme of the app, and commit the ".xcscheme" file.'
    );
  }
  const scheme = requestedSchemeName
    ? await findRequestedSchemeWithApplicationAsync(schemes, requestedSchemeName, needsSigning)
    : await selectDefaultSchemeWithApplicationAsync(schemes, { needsSigning, logger });
  const { project, xcodeprojPath, target: applicationTarget } = scheme.application;
  const otherSchemeNames = listOtherSchemeNames(schemes, scheme.name);

  const watchOnlyAppContainer = needsSigning
    ? findWatchOnlyAppContainer(project, applicationTarget.id)
    : undefined;
  if (watchOnlyAppContainer) {
    throw new UserError(
      'XCODE_UNSUPPORTED_WATCH_ONLY_APP',
      `The scheme "${scheme.name}" builds a watch-only app: the watch app "${applicationTarget.name}" ships inside the target "${watchOnlyAppContainer.name}". The Xcode builder cannot build a watch-only app for a device, because it signs the watch app and not the target that it ships inside. To build this app for a device, archive it with Xcode.${
        otherSchemeNames.length > 0
          ? ` To build another app, set "xcode_scheme" to its scheme. Other shared schemes: ${otherSchemeNames.join(', ')}.`
          : ''
      }`
    );
  }

  const buildConfiguration = requestedBuildConfiguration ?? scheme.defaultBuildConfiguration;
  const buildConfigurationNames = getBuildConfigurations(project, applicationTarget.id).map(
    ({ name }) => IOSConfig.XcodeUtils.unquote(name)
  );
  if (!buildConfiguration || !buildConfigurationNames.includes(buildConfiguration)) {
    throw new UserError(
      'XCODE_BUILD_CONFIGURATION_NOT_FOUND',
      `${
        buildConfiguration
          ? `The target "${applicationTarget.name}" has no build configuration named "${buildConfiguration}".`
          : `The scheme "${scheme.name}" names no build configuration for its ${actionName(needsSigning)} action.`
      } Build configurations of the target: ${buildConfigurationNames.join(', ')}. Set "xcode_configuration" to one of them.`
    );
  }

  const dependencyTargetsOfAnyPlatform = needsSigning
    ? findDependencyTargets(project, applicationTarget.id)
    : [];
  const buildSettingsQuery = { xcodeprojPath, buildConfiguration, simulator, env, logger };
  const baseSdkBuildSettingsByTargetName = await readBuildSettingsByTargetNameAsync({
    ...buildSettingsQuery,
    targetNames: [applicationTarget, ...dependencyTargetsOfAnyPlatform].map(({ name }) => name),
  });
  const platform = selectApplePlatform(scheme, {
    supportedPlatforms:
      baseSdkBuildSettingsByTargetName[applicationTarget.name]?.SUPPORTED_PLATFORMS,
    simulator,
    buildConfiguration,
    otherSchemeNames,
    logger,
  });
  const embeddedProductOfUnknownTarget = needsSigning
    ? findEmbeddedProductNotBuiltBy(
        project,
        applicationTarget,
        dependencyTargetsOfAnyPlatform,
        platform
      )
    : undefined;
  if (embeddedProductOfUnknownTarget) {
    const { targetName, productPath } = embeddedProductOfUnknownTarget;
    const xcodeprojName = path.basename(xcodeprojPath);
    throw new UserError(
      'XCODE_EMBEDDED_PRODUCT_TARGET_NOT_FOUND',
      `The target "${targetName}" embeds "${productPath}", but none of the targets that "${applicationTarget.name}" depends on in "${xcodeprojName}" builds it. EAS signs the application target and the targets it depends on in the project that holds the application, so it has no provisioning profile for this product. The target that builds "${productPath}" must be in "${xcodeprojName}" and in the target dependencies of "${applicationTarget.name}": move it into the project if another project holds it, and add the dependency.`
    );
  }
  const { sdk, destination } = getSdkAndDestination(platform, { simulator });
  const dependencyTargetsOfPlatform = needsSigning
    ? findDependencyTargets(project, applicationTarget.id, platform)
    : [];
  const buildSettingsByTargetName = await readBuildSettingsForSdkAsync(
    {
      ...buildSettingsQuery,
      targetNames: [applicationTarget, ...dependencyTargetsOfPlatform].map(({ name }) => name),
    },
    sdk,
    baseSdkBuildSettingsByTargetName
  );
  const targets: XcodeTargetWithBundleIdentifier[] = [
    applicationTarget,
    // Xcode sets this on products that need a provisioning profile (DarwinProductTypes.xcspec).
    ...dependencyTargetsOfPlatform.filter(
      ({ name }) => buildSettingsByTargetName[name]?.PROVISIONING_PROFILE_REQUIRED === 'YES'
    ),
  ].map(target => {
    const bundleIdentifier = buildSettingsByTargetName[target.name]?.PRODUCT_BUNDLE_IDENTIFIER;
    if (!bundleIdentifier) {
      throw new UserError(
        'XCODE_NO_BUNDLE_IDENTIFIER',
        `The target "${target.name}" has no bundle identifier in the build configuration "${buildConfiguration}". EAS finds the built app and picks the signing credentials by bundle identifier, for the application target and for every target it depends on that needs a provisioning profile. Set PRODUCT_BUNDLE_IDENTIFIER for this target in Xcode.`
      );
    }
    return { ...target, bundleIdentifier };
  });

  const [{ bundleIdentifier: applicationIdentifier }] = targets;
  if (expectedIdentifier && applicationIdentifier !== expectedIdentifier) {
    throw new UserError(
      'XCODE_APP_IDENTIFIER_MISMATCH',
      `"app_identifier" is "${expectedIdentifier}", but the target "${applicationTarget.name}" has the bundle identifier "${applicationIdentifier}" in the build configuration "${buildConfiguration}". Set "app_identifier" to "${applicationIdentifier}", or set "xcode_scheme" and "xcode_configuration" to the ones that build "${expectedIdentifier}".`
    );
  }

  logger.info(
    `Building the scheme "${scheme.name}" of "${path.basename(projectFilePath)}" for ${simulator ? `the ${platform.name} Simulator` : platform.name} with the build configuration "${buildConfiguration}".`
  );
  for (const { name, bundleIdentifier } of targets) {
    logger.info(`Target "${name}": ${bundleIdentifier}`);
  }

  return {
    projectFilePath,
    scheme: scheme.name,
    buildConfiguration,
    xcodeprojPath,
    sdk,
    destination,
    targets,
    buildSettingsOfTargets: targets.map(({ name }) => buildSettingsByTargetName[name]),
  };
}

export async function readXcodeProjectVersionAsync(
  buildSettingsOfTargets: Record<string, string>[],
  { env, logger }: { env: BuildStepEnv; logger: bunyan }
): Promise<ProjectVersion & { editableInfoPlistPaths: string[] }> {
  const editableInfoPlistByPath = await readEditableInfoPlistsAsync(buildSettingsOfTargets, {
    env,
    logger,
  });
  const [buildSettingsOfApplication] = buildSettingsOfTargets;
  const { shortVersion, buildNumber } = readProjectVersion(
    buildSettingsOfApplication,
    editableInfoPlistByPath
  );
  logger.info(`Version: ${shortVersion ?? 'none'}. Build number: ${buildNumber ?? 'none'}.`);
  return { shortVersion, buildNumber, editableInfoPlistPaths: [...editableInfoPlistByPath.keys()] };
}

interface XcodeSchemeWithApplication extends XcodeScheme {
  application: { project: XcodeProject; xcodeprojPath: string; target: XcodeTarget };
  defaultBuildConfiguration?: string;
}

interface DefaultSchemeCandidate {
  schemeName: string;
  schemeWithApplication?: XcodeSchemeWithApplication;
  projectReadError?: UserError;
}

async function findRequestedSchemeWithApplicationAsync(
  schemes: XcodeScheme[],
  requestedName: string,
  needsSigning: boolean
): Promise<XcodeSchemeWithApplication> {
  const scheme = await findSchemeApplicationAsync(
    selectRequestedScheme(schemes, requestedName),
    needsSigning,
    memoize(openXcodeProject)
  );
  if (!scheme) {
    const otherSchemeNames = listOtherSchemeNames(schemes, requestedName);
    throw new UserError(
      'XCODE_NO_APPLICATION_TARGET',
      `The scheme "${requestedName}" builds no application target for its ${actionName(needsSigning)} action, so EAS has no app to upload. ${
        otherSchemeNames.length > 0
          ? `Other shared schemes: ${otherSchemeNames.join(', ')}. Set "xcode_scheme" to the scheme of the app.`
          : describeHowToAddTheApplication(needsSigning)
      }`
    );
  }
  return scheme;
}

async function selectDefaultSchemeWithApplicationAsync(
  schemes: XcodeScheme[],
  { needsSigning, logger }: { needsSigning: boolean; logger: bunyan }
): Promise<XcodeSchemeWithApplication> {
  const openProject = memoize(openXcodeProject);
  const candidates = await Promise.all(
    schemes.map(async (scheme): Promise<DefaultSchemeCandidate> => {
      try {
        return {
          schemeName: scheme.name,
          schemeWithApplication: await findSchemeApplicationAsync(
            scheme,
            needsSigning,
            openProject
          ),
        };
      } catch (err) {
        if (!(err instanceof UserError)) {
          throw err;
        }
        return { schemeName: scheme.name, projectReadError: err };
      }
    })
  );
  const schemesWithApplication = candidates.flatMap(
    ({ schemeWithApplication }) => schemeWithApplication ?? []
  );
  if (schemesWithApplication.length === 0) {
    const unreadableCandidate = candidates.find(({ projectReadError }) => projectReadError);
    if (unreadableCandidate?.projectReadError) {
      throw unreadableCandidate.projectReadError;
    }
    throw new UserError(
      'XCODE_NO_APPLICATION_TARGET',
      `None of the shared schemes builds an application target for its ${actionName(needsSigning)} action, so EAS has no app to upload. Shared schemes: ${schemes
        .map(({ name }) => name)
        .sort()
        .join(', ')}. ${describeHowToAddTheApplication(needsSigning)}`
    );
  }
  for (const { schemeName, projectReadError } of candidates) {
    if (projectReadError) {
      logger.warn(`Leaving out the scheme "${schemeName}": ${projectReadError.message}`);
    }
  }
  const [scheme] = sortBy(schemesWithApplication, ({ name }) => name);
  if (schemesWithApplication.length > 1) {
    logger.info(
      `Found ${schemesWithApplication.length} shared schemes that build an application: ${schemesWithApplication
        .map(({ name }) => name)
        .sort()
        .join(', ')}. Using "${scheme.name}". Set "xcode_scheme" to build another scheme.`
    );
  }
  return scheme;
}

async function findSchemeApplicationAsync(
  scheme: XcodeScheme,
  needsSigning: boolean,
  openProject: (xcodeprojPath: string) => XcodeProject
): Promise<XcodeSchemeWithApplication | undefined> {
  const { archiveAction, runAction } = await readSchemeAsync(scheme);
  const { targetReferences, buildConfiguration } = needsSigning ? archiveAction : runAction;
  for (const { targetId, xcodeprojPath } of targetReferences) {
    const project = openProject(xcodeprojPath);
    const target = findApplicationTargetById(project, targetId);
    if (target) {
      return {
        ...scheme,
        application: { project, xcodeprojPath, target },
        defaultBuildConfiguration: buildConfiguration,
      };
    }
  }
  return undefined;
}

function listOtherSchemeNames(schemes: XcodeScheme[], schemeName: string): string[] {
  return schemes
    .map(({ name }) => name)
    .filter(name => name !== schemeName)
    .sort();
}

function selectApplePlatform(
  scheme: XcodeSchemeWithApplication,
  {
    supportedPlatforms,
    simulator,
    buildConfiguration,
    otherSchemeNames,
    logger,
  }: {
    supportedPlatforms: string | undefined;
    simulator: boolean;
    buildConfiguration: string;
    otherSchemeNames: string[];
    logger: bunyan;
  }
): ApplePlatform {
  const platforms = findApplePlatforms(supportedPlatforms, { simulator });
  const [platform] = platforms;
  const subject = `The application target "${scheme.application.target.name}" of the scheme "${scheme.name}"`;
  const platformsSetting = `SUPPORTED_PLATFORMS in the build configuration "${buildConfiguration}" ("${supportedPlatforms ?? ''}")`;
  if (!platform) {
    const buildKind = simulator ? 'a simulator' : 'a device';
    throw new UserError(
      'XCODE_UNSUPPORTED_PLATFORM',
      `${subject} cannot be built for ${buildKind} by the Xcode builder: the builder builds none of the platforms in its ${platformsSetting} for ${buildKind}. ${
        otherSchemeNames.length > 0
          ? `Other shared schemes: ${otherSchemeNames.join(', ')}. Set "xcode_scheme" to the scheme of the app to build.`
          : 'Share the scheme of the app to build (Product > Scheme > Manage Schemes in Xcode) and commit the ".xcscheme" file.'
      }`
    );
  }
  if (platforms.length === 1) {
    return platform;
  }
  if (!platforms.includes(IOS_PLATFORM)) {
    throw new UserError(
      'XCODE_AMBIGUOUS_PLATFORM',
      `${subject} has several platforms in its ${platformsSetting}, and iOS is not one of them, so EAS cannot tell which platform to build for. Set "xcode_scheme" and "xcode_configuration" to ones in which the application target has one platform.`
    );
  }
  logger.info(
    `${subject} has several platforms in its ${platformsSetting}. EAS builds it for ${IOS_PLATFORM.name}.`
  );
  return IOS_PLATFORM;
}

function describeHowToAddTheApplication(needsSigning: boolean): string {
  return `In Xcode, share the scheme of the app (Product > Scheme > Manage Schemes), check "${actionName(needsSigning)}" for the application target in the Build list of the scheme (Product > Scheme > Edit Scheme), and commit the ".xcscheme" file.`;
}

function actionName(needsSigning: boolean): string {
  return needsSigning ? 'Archive' : 'Run';
}
