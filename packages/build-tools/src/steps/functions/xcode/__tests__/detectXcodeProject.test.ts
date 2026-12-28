import spawn from '@expo/turtle-spawn';
import { vol } from 'memfs';
import { execFileSync } from 'node:child_process';
import path from 'path';

import { createGlobalContextMock } from '../../../../__tests__/utils/context';
import { createDetectXcodeProjectBuildFunction } from '../detectXcodeProject';

jest.mock('@expo/turtle-spawn', () => ({ __esModule: true, default: jest.fn() }));
jest.mock('node:child_process', () => ({
  ...jest.requireActual('node:child_process'),
  execFileSync: jest.fn(),
}));

const originalFs = jest.requireActual('fs');

const projectDirectory = '/project';
const fixturesDirectory = path.join(
  __dirname,
  '../../../utils/ios/xcodeProject/__tests__/fixtures'
);
const APPLICATION_TARGET_ID = '2870BA69F546F142D461562E';
const FRAMEWORK_TARGET_ID = 'BBCC7F97904CEBE3743A2D6F';
const FIXTURE_PBXPROJ: string = originalFs.readFileSync(
  path.join(fixturesDirectory, 'app.pbxproj'),
  'utf-8'
);
const FIXTURE_SCHEME: string = originalFs.readFileSync(
  path.join(fixturesDirectory, 'app.xcscheme'),
  'utf-8'
);

interface Buildable {
  targetId: string;
  xcodeproj?: string;
  buildForArchiving?: 'YES' | 'NO';
  buildForRunning?: 'YES' | 'NO';
}

function createBuildableReferenceXml({
  targetId,
  xcodeproj = 'NativeApp.xcodeproj',
}: Buildable): string {
  return `<BuildableReference BlueprintIdentifier = "${targetId}" ReferencedContainer = "container:${xcodeproj}"></BuildableReference>`;
}

function createSchemeXml({
  buildables,
  runExecutable,
}: {
  buildables: Buildable[];
  runExecutable?: Buildable;
}): string {
  return `<?xml version="1.0" encoding="UTF-8"?>
<Scheme version = "1.3">
  <BuildAction>
    <BuildActionEntries>${buildables
      .map(
        buildable => `
      <BuildActionEntry buildForArchiving = "${buildable.buildForArchiving ?? 'YES'}" buildForRunning = "${buildable.buildForRunning ?? 'YES'}">
        ${createBuildableReferenceXml(buildable)}
      </BuildActionEntry>`
      )
      .join('')}
    </BuildActionEntries>
  </BuildAction>
  <LaunchAction buildConfiguration = "Debug">${
    runExecutable
      ? `<BuildableProductRunnable>${createBuildableReferenceXml(runExecutable)}</BuildableProductRunnable>`
      : ''
  }</LaunchAction>
  <ArchiveAction buildConfiguration = "Release"></ArchiveAction>
</Scheme>`;
}

const FRAMEWORK_ONLY_SCHEME = createSchemeXml({ buildables: [{ targetId: FRAMEWORK_TARGET_ID }] });
const ADMIN_APPLICATION = { targetId: APPLICATION_TARGET_ID, xcodeproj: 'Admin/Admin.xcodeproj' };
const ADMIN_PROJECT_FILES = { 'Admin/Admin.xcodeproj/project.pbxproj': FIXTURE_PBXPROJ };

const PBXPROJ_THAT_NEEDS_CONVERSION = 'a project file that only plutil can read';

function mockPlutil(extraObjects: Record<string, object> = {}): void {
  jest.mocked(execFileSync).mockReturnValue(
    Buffer.from(
      JSON.stringify({
        objects: {
          [APPLICATION_TARGET_ID]: {
            isa: 'PBXNativeTarget',
            buildConfigurationList: 'AAAA01',
            buildPhases: [],
            dependencies: [],
            name: 'NativeApp',
            productType: 'com.apple.product-type.application',
          },
          AAAA01: { isa: 'XCConfigurationList', buildConfigurations: ['AAAA02'] },
          AAAA02: { isa: 'XCBuildConfiguration', buildSettings: {}, name: 'Release' },
          AAAA03: { isa: 'PBXProject' },
          ...extraObjects,
        },
      })
    )
  );
}

function schemePath(name: string): string {
  return `NativeApp.xcodeproj/xcshareddata/xcschemes/${name}.xcscheme`;
}

function writeProject(
  extraFiles: Record<string, string> = {},
  directory: string = projectDirectory
): void {
  vol.fromJSON(
    {
      'NativeApp.xcodeproj/project.pbxproj': FIXTURE_PBXPROJ,
      [schemePath('NativeApp')]: FIXTURE_SCHEME,
      ...extraFiles,
    },
    directory
  );
}

const APPLICATION_BUILD_SETTINGS = {
  PLATFORM_NAME: 'iphoneos',
  SUPPORTED_PLATFORMS: 'iphoneos iphonesimulator',
  PRODUCT_BUNDLE_IDENTIFIER: 'dev.expo.nativeapp',
  PROVISIONING_PROFILE_REQUIRED: 'YES',
};
const WIDGET_BUILD_SETTINGS = {
  PLATFORM_NAME: 'iphoneos',
  PRODUCT_BUNDLE_IDENTIFIER: 'dev.expo.nativeapp.widget',
  PROVISIONING_PROFILE_REQUIRED: 'YES',
};
const BUILD_SETTINGS_BY_TARGET_NAME = {
  NativeApp: APPLICATION_BUILD_SETTINGS,
  Widget: WIDGET_BUILD_SETTINGS,
  Core: { PLATFORM_NAME: 'iphoneos', PRODUCT_BUNDLE_IDENTIFIER: 'dev.expo.nativeapp.core' },
  Support: { PLATFORM_NAME: 'iphoneos' },
};

function mockBuildSettings(
  ...buildSettingsByTargetNameOfEachCall: Record<string, Record<string, string>>[]
): void {
  for (const buildSettingsByTargetName of buildSettingsByTargetNameOfEachCall) {
    jest.mocked(spawn).mockImplementationOnce((async (_command: string, args: string[]) => ({
      stdout: JSON.stringify(
        Object.entries(buildSettingsByTargetName).map(([target, buildSettings]) => ({
          action: 'build',
          target,
          buildSettings: {
            CONFIGURATION: args[args.indexOf('-configuration') + 1],
            ...buildSettings,
          },
        }))
      ),
    })) as any);
  }
}

function createDetectStep({
  job,
  callInputs = {},
  baseDirectory,
  workingDirectory,
}: {
  job: Record<string, unknown>;
  callInputs?: Record<string, unknown>;
  baseDirectory?: string;
  workingDirectory?: string;
}): ReturnType<
  ReturnType<typeof createDetectXcodeProjectBuildFunction>['createBuildStepFromFunctionCall']
> {
  const globalCtx = createGlobalContextMock({
    projectTargetDirectory: projectDirectory,
    relativeWorkingDirectory: baseDirectory,
    staticContextContent: { job },
  });
  globalCtx.markAsCheckedOut();
  return createDetectXcodeProjectBuildFunction().createBuildStepFromFunctionCall(globalCtx, {
    callInputs,
    workingDirectory,
  });
}

const signedJob = { simulator: false };

afterEach(() => {
  vol.reset();
  jest.mocked(spawn).mockReset();
  jest.mocked(execFileSync).mockReset();
});

describe(createDetectXcodeProjectBuildFunction, () => {
  it('detects the project, the scheme, the archive configuration and the targets that need a provisioning profile', async () => {
    writeProject();
    mockBuildSettings(BUILD_SETTINGS_BY_TARGET_NAME);
    const step = createDetectStep({
      job: signedJob,
      callInputs: { expected_identifier: 'dev.expo.nativeapp' },
    });

    await step.executeAsync();

    expect(step.outputById.project_file.value).toBe('/project/NativeApp.xcodeproj');
    expect(step.outputById.scheme.value).toBe('NativeApp');
    expect(step.outputById.build_configuration.value).toBe('Release');
    expect(step.outputById.xcodeproj_path.value).toBe('/project/NativeApp.xcodeproj');
    expect(step.outputById.sdk.value).toBe('iphoneos');
    expect(step.outputById.destination.value).toBe('generic/platform=iOS');
    expect(JSON.parse(step.outputById.targets.value as string)).toEqual([
      { id: '2870BA69F546F142D461562E', name: 'NativeApp', bundleIdentifier: 'dev.expo.nativeapp' },
      {
        id: '5CAE5500641C3F327B201839',
        name: 'Widget',
        bundleIdentifier: 'dev.expo.nativeapp.widget',
      },
    ]);
    expect(spawn).toHaveBeenCalledWith(
      'xcodebuild',
      [
        '-project',
        '/project/NativeApp.xcodeproj',
        '-target',
        'NativeApp',
        '-target',
        'Widget',
        '-target',
        'Core',
        '-target',
        'Support',
        '-configuration',
        'Release',
        'install',
        '-showBuildSettings',
        '-json',
      ],
      expect.anything()
    );
    expect(spawn).toHaveBeenCalledTimes(1);
  });

  it('detects the project in the working directory of the step', async () => {
    writeProject({}, '/project/apps/mobile/ios');
    mockBuildSettings(BUILD_SETTINGS_BY_TARGET_NAME);
    const step = createDetectStep({
      job: signedJob,
      baseDirectory: 'apps/mobile',
      workingDirectory: 'ios',
    });

    await step.executeAsync();

    expect(step.outputById.project_file.value).toBe('/project/apps/mobile/ios/NativeApp.xcodeproj');
  });

  it('fails with the directory it searched and the base directory when the working directory of the step does not exist', async () => {
    writeProject({}, '/project/apps/mobile/ios');
    const step = createDetectStep({
      job: signedJob,
      baseDirectory: 'apps/mobile',
      workingDirectory: 'apps/mobile/ios',
    });

    await expect(step.executeAsync()).rejects.toMatchObject({
      errorCode: 'XCODE_PROJECT_FILE_NOT_FOUND',
      message: expect.stringMatching(
        /in "\/apps\/mobile\/apps\/mobile\/ios" .*the app's base directory, which is "\/apps\/mobile"\./
      ),
    });
  });

  it('reads the settings again with the iOS SDK for the targets that support iOS and that Xcode answered for another platform', async () => {
    writeProject();
    const supportedPlatforms = { SUPPORTED_PLATFORMS: 'iphoneos iphonesimulator macosx' };
    mockBuildSettings(
      {
        ...BUILD_SETTINGS_BY_TARGET_NAME,
        NativeApp: {
          ...supportedPlatforms,
          PLATFORM_NAME: 'macosx',
          PRODUCT_BUNDLE_IDENTIFIER: 'dev.expo.nativeapp.mac',
        },
        Widget: { ...supportedPlatforms, PRODUCT_BUNDLE_IDENTIFIER: 'dev.expo.nativeapp.widget' },
      },
      { NativeApp: APPLICATION_BUILD_SETTINGS, Widget: WIDGET_BUILD_SETTINGS }
    );
    const step = createDetectStep({ job: signedJob });

    await step.executeAsync();

    expect(JSON.parse(step.outputById.targets.value as string)).toEqual([
      { id: '2870BA69F546F142D461562E', name: 'NativeApp', bundleIdentifier: 'dev.expo.nativeapp' },
      {
        id: '5CAE5500641C3F327B201839',
        name: 'Widget',
        bundleIdentifier: 'dev.expo.nativeapp.widget',
      },
    ]);
    expect(spawn).toHaveBeenCalledTimes(2);
    expect(jest.mocked(spawn).mock.calls[1][1]).toEqual([
      '-project',
      '/project/NativeApp.xcodeproj',
      '-target',
      'NativeApp',
      '-target',
      'Widget',
      '-configuration',
      'Release',
      '-sdk',
      'iphoneos',
      'install',
      '-showBuildSettings',
      '-json',
    ]);
  });

  it('includes a Watch app that Xcode answers for no platform, with the settings of the watchOS SDK', async () => {
    writeProject();
    mockBuildSettings(
      {
        ...BUILD_SETTINGS_BY_TARGET_NAME,
        Widget: {
          SUPPORTED_PLATFORMS: 'watchos watchsimulator',
          PRODUCT_BUNDLE_IDENTIFIER: 'dev.expo.nativeapp.watchkitapp',
        },
      },
      {
        Widget: {
          PLATFORM_NAME: 'watchos',
          PRODUCT_BUNDLE_IDENTIFIER: 'dev.expo.nativeapp.watchkitapp',
          PROVISIONING_PROFILE_REQUIRED: 'YES',
        },
      }
    );
    const step = createDetectStep({ job: signedJob });

    await step.executeAsync();

    expect(JSON.parse(step.outputById.targets.value as string)).toEqual([
      { id: '2870BA69F546F142D461562E', name: 'NativeApp', bundleIdentifier: 'dev.expo.nativeapp' },
      {
        id: '5CAE5500641C3F327B201839',
        name: 'Widget',
        bundleIdentifier: 'dev.expo.nativeapp.watchkitapp',
      },
    ]);
    expect(jest.mocked(spawn).mock.calls[1][1]).toEqual(
      expect.arrayContaining(['-target', 'Widget', '-sdk', 'watchos'])
    );
  });

  it.each<[string, Record<string, Record<string, string>>[]]>([
    [
      'that Xcode answers for no platform',
      [
        { Widget: { SUPPORTED_PLATFORMS: 'appletvos appletvsimulator' } },
        { Widget: { ...WIDGET_BUILD_SETTINGS, PLATFORM_NAME: 'appletvos' } },
      ],
    ],
    [
      'whose SDKROOT names its platform',
      [{ Widget: { ...WIDGET_BUILD_SETTINGS, PLATFORM_NAME: 'appletvos' } }],
    ],
  ])(
    'leaves out a tvOS extension %s when platform filters keep it out of an iOS build, and does not read its settings again',
    async (_description, [widgetBuildSettings, ...buildSettingsOfLaterCalls]) => {
      writeProject({
        'NativeApp.xcodeproj/project.pbxproj': FIXTURE_PBXPROJ.replace(
          '\t\t\tname = Widget;\n\t\t\ttarget = ',
          '\t\t\tname = Widget;\n\t\t\tplatformFilters = (tvos, );\n\t\t\ttarget = '
        ).replace(
          '/* Widget.appex in Embed Foundation Extensions */ = {isa = PBXBuildFile; ',
          '/* Widget.appex in Embed Foundation Extensions */ = {isa = PBXBuildFile; platformFilters = (tvos, ); '
        ),
      });
      mockBuildSettings(
        { ...BUILD_SETTINGS_BY_TARGET_NAME, ...widgetBuildSettings },
        ...buildSettingsOfLaterCalls
      );
      const step = createDetectStep({ job: signedJob });

      await step.executeAsync();

      expect(JSON.parse(step.outputById.targets.value as string)).toEqual([
        {
          id: '2870BA69F546F142D461562E',
          name: 'NativeApp',
          bundleIdentifier: 'dev.expo.nativeapp',
        },
      ]);
      expect(spawn).toHaveBeenCalledTimes(1);
    }
  );

  it('uses the Run configuration, the simulator SDK of the platform and only the application target for a simulator build', async () => {
    writeProject();
    mockBuildSettings(
      { NativeApp: APPLICATION_BUILD_SETTINGS },
      { NativeApp: { ...APPLICATION_BUILD_SETTINGS, PLATFORM_NAME: 'iphonesimulator' } }
    );
    const step = createDetectStep({ job: { simulator: true } });

    await step.executeAsync();

    expect(step.outputById.build_configuration.value).toBe('Debug');
    expect(step.outputById.sdk.value).toBe('iphonesimulator');
    expect(step.outputById.destination.value).toBe('generic/platform=iOS Simulator');
    expect(JSON.parse(step.outputById.targets.value as string)).toEqual([
      { id: '2870BA69F546F142D461562E', name: 'NativeApp', bundleIdentifier: 'dev.expo.nativeapp' },
    ]);
    const [platformReadArgs, simulatorReadArgs] = jest
      .mocked(spawn)
      .mock.calls.map(([, args]) => args);
    expect(platformReadArgs).not.toContain('-sdk');
    expect(simulatorReadArgs).not.toContain('install');
    expect(simulatorReadArgs).toEqual(
      expect.arrayContaining([
        '-target',
        'NativeApp',
        '-configuration',
        'Debug',
        '-sdk',
        'iphonesimulator',
      ])
    );
    expect(simulatorReadArgs).not.toContain('Widget');
  });

  it.each([
    {
      job: signedJob,
      sdk: 'appletvos',
      destination: 'generic/platform=tvOS',
      sdksOfReads: [undefined],
    },
    {
      job: { simulator: true },
      sdk: 'appletvsimulator',
      destination: 'generic/platform=tvOS Simulator',
      sdksOfReads: [undefined, 'appletvsimulator'],
    },
  ])(
    'builds a tvOS application for $destination',
    async ({ job, sdk, destination, sdksOfReads }) => {
      writeProject();
      const tvBuildSettings = {
        ...BUILD_SETTINGS_BY_TARGET_NAME,
        NativeApp: {
          ...APPLICATION_BUILD_SETTINGS,
          PLATFORM_NAME: 'appletvos',
          SUPPORTED_PLATFORMS: 'appletvos appletvsimulator',
        },
      };
      mockBuildSettings(tvBuildSettings, tvBuildSettings);
      const step = createDetectStep({ job });

      await step.executeAsync();

      expect(step.outputById.sdk.value).toBe(sdk);
      expect(step.outputById.destination.value).toBe(destination);
      expect(
        jest
          .mocked(spawn)
          .mock.calls.map(([, args]) =>
            args?.includes('-sdk') ? args[args.indexOf('-sdk') + 1] : undefined
          )
      ).toEqual(sdksOfReads);
    }
  );

  it('builds a simulator build of an application target that supports only the simulator SDK', async () => {
    writeProject();
    const simulatorOnlyBuildSettings = {
      NativeApp: { ...APPLICATION_BUILD_SETTINGS, SUPPORTED_PLATFORMS: 'iphonesimulator' },
    };
    mockBuildSettings(simulatorOnlyBuildSettings, simulatorOnlyBuildSettings);
    const step = createDetectStep({ job: { simulator: true } });

    await step.executeAsync();

    expect(step.outputById.sdk.value).toBe('iphonesimulator');
  });

  it('builds for iOS, and logs it, when the application target supports several platforms', async () => {
    writeProject();
    const multiplatformBuildSettings = {
      SUPPORTED_PLATFORMS: 'iphoneos iphonesimulator macosx xros xrsimulator',
      PRODUCT_BUNDLE_IDENTIFIER: 'dev.expo.nativeapp',
    };
    mockBuildSettings(
      { ...BUILD_SETTINGS_BY_TARGET_NAME, NativeApp: multiplatformBuildSettings },
      { NativeApp: APPLICATION_BUILD_SETTINGS }
    );
    const step = createDetectStep({ job: signedJob });

    await step.executeAsync();

    expect(step.outputById.sdk.value).toBe('iphoneos');
    expect(jest.mocked(spawn).mock.calls[1][1]).toEqual(
      expect.arrayContaining(['-target', 'NativeApp', '-sdk', 'iphoneos'])
    );
    expect(step.ctx.logger.info).toHaveBeenCalledWith(
      'The application target "NativeApp" of the scheme "NativeApp" has several platforms in its SUPPORTED_PLATFORMS in the build configuration "Release" ("iphoneos iphonesimulator macosx xros xrsimulator"). EAS builds it for iOS.'
    );
  });

  it('fails with the other schemes when the application target is for a platform that EAS does not build', async () => {
    writeProject({ [schemePath('NativeApp Phone')]: FIXTURE_SCHEME });
    mockBuildSettings({
      ...BUILD_SETTINGS_BY_TARGET_NAME,
      NativeApp: { PLATFORM_NAME: 'macosx', SUPPORTED_PLATFORMS: 'macosx' },
    });
    const step = createDetectStep({ job: signedJob });

    await expect(step.executeAsync()).rejects.toMatchObject({
      errorCode: 'XCODE_UNSUPPORTED_PLATFORM',
      message:
        'The application target "NativeApp" of the scheme "NativeApp" cannot be built for a device by the Xcode builder: the builder builds none of the platforms in its SUPPORTED_PLATFORMS in the build configuration "Release" ("macosx") for a device. Other shared schemes: NativeApp Phone. Set "xcode_scheme" to the scheme of the app to build.',
    });
  });

  it('fails when the application target supports several platforms and iOS is not one of them', async () => {
    writeProject();
    mockBuildSettings({
      ...BUILD_SETTINGS_BY_TARGET_NAME,
      NativeApp: { SUPPORTED_PLATFORMS: 'appletvos appletvsimulator xros xrsimulator' },
    });
    const step = createDetectStep({ job: signedJob });

    await expect(step.executeAsync()).rejects.toMatchObject({
      errorCode: 'XCODE_AMBIGUOUS_PLATFORM',
      message:
        'The application target "NativeApp" of the scheme "NativeApp" has several platforms in its SUPPORTED_PLATFORMS in the build configuration "Release" ("appletvos appletvsimulator xros xrsimulator"), and iOS is not one of them, so EAS cannot tell which platform to build for. Set "xcode_scheme" and "xcode_configuration" to ones in which the application target has one platform.',
    });
  });

  it('uses the given build configuration', async () => {
    writeProject();
    mockBuildSettings(BUILD_SETTINGS_BY_TARGET_NAME);
    const step = createDetectStep({
      job: signedJob,
      callInputs: { build_configuration: 'Debug' },
    });

    await step.executeAsync();

    expect(step.outputById.build_configuration.value).toBe('Debug');
  });

  it('fails with the build configurations of the target when the given one does not exist', async () => {
    writeProject();
    const step = createDetectStep({
      job: signedJob,
      callInputs: { build_configuration: 'Staging' },
    });

    await expect(step.executeAsync()).rejects.toMatchObject({
      errorCode: 'XCODE_BUILD_CONFIGURATION_NOT_FOUND',
      message: expect.stringContaining(
        '"Staging". Build configurations of the target: Debug, Release.'
      ),
    });
    expect(spawn).not.toHaveBeenCalled();
  });

  it('fails when the bundle identifier differs from the expected identifier', async () => {
    writeProject();
    mockBuildSettings(BUILD_SETTINGS_BY_TARGET_NAME);
    const step = createDetectStep({
      job: signedJob,
      callInputs: { expected_identifier: 'dev.expo.other' },
    });

    await expect(step.executeAsync()).rejects.toMatchObject({
      errorCode: 'XCODE_APP_IDENTIFIER_MISMATCH',
      message: expect.stringMatching(/"dev\.expo\.other".*"NativeApp".*"dev\.expo\.nativeapp"/),
    });
  });

  it('fails when a target that needs a provisioning profile has no bundle identifier', async () => {
    writeProject();
    mockBuildSettings({
      ...BUILD_SETTINGS_BY_TARGET_NAME,
      Widget: { PLATFORM_NAME: 'iphoneos', PROVISIONING_PROFILE_REQUIRED: 'YES' },
    });
    const step = createDetectStep({ job: signedJob });

    await expect(step.executeAsync()).rejects.toMatchObject({
      errorCode: 'XCODE_NO_BUNDLE_IDENTIFIER',
      message: expect.stringContaining('The target "Widget" has no bundle identifier'),
    });
  });

  it('fails when the project has no shared scheme', async () => {
    vol.fromJSON({ 'NativeApp.xcodeproj/project.pbxproj': FIXTURE_PBXPROJ }, projectDirectory);
    const step = createDetectStep({ job: signedJob });

    await expect(step.executeAsync()).rejects.toMatchObject({
      errorCode: 'XCODE_NO_SHARED_SCHEME',
    });
  });

  it('fails with the other schemes when the requested scheme builds no application', async () => {
    writeProject({ [schemePath('Core')]: FRAMEWORK_ONLY_SCHEME });
    const step = createDetectStep({ job: signedJob, callInputs: { scheme: 'Core' } });

    await expect(step.executeAsync()).rejects.toMatchObject({
      errorCode: 'XCODE_NO_APPLICATION_TARGET',
      message: expect.stringMatching(
        /scheme "Core" builds no application target for its Archive action.*Other shared schemes: NativeApp\./
      ),
    });
  });

  describe('the application of the scheme', () => {
    const TWO_APPLICATIONS_SCHEME = createSchemeXml({
      buildables: [
        { targetId: FRAMEWORK_TARGET_ID },
        { ...ADMIN_APPLICATION, buildForArchiving: 'NO' },
        { targetId: APPLICATION_TARGET_ID },
      ],
      runExecutable: { targetId: APPLICATION_TARGET_ID },
    });

    it('is the first application target that the scheme builds for archiving, for a signed build', async () => {
      writeProject({
        ...ADMIN_PROJECT_FILES,
        'Other/Other.xcodeproj/project.pbxproj': FIXTURE_PBXPROJ,
        [schemePath('NativeApp')]: createSchemeXml({
          buildables: [
            { targetId: FRAMEWORK_TARGET_ID },
            { ...ADMIN_APPLICATION, buildForArchiving: 'NO' },
            { targetId: APPLICATION_TARGET_ID },
            { targetId: APPLICATION_TARGET_ID, xcodeproj: 'Other/Other.xcodeproj' },
          ],
        }),
      });
      mockBuildSettings(BUILD_SETTINGS_BY_TARGET_NAME);
      const step = createDetectStep({ job: signedJob });

      await step.executeAsync();

      expect(step.outputById.xcodeproj_path.value).toBe('/project/NativeApp.xcodeproj');
      expect(JSON.parse(step.outputById.targets.value as string)[0]).toMatchObject({
        id: APPLICATION_TARGET_ID,
        name: 'NativeApp',
      });
    });

    it('is found behind a buildable of a Swift package and one of a project that does not exist', async () => {
      writeProject({
        'Packages/Networking/Package.swift': '',
        [schemePath('NativeApp')]: createSchemeXml({
          buildables: [
            { targetId: 'Networking', xcodeproj: 'Packages/Networking' },
            { targetId: 'REMOVED', xcodeproj: 'Removed.xcodeproj' },
            { targetId: APPLICATION_TARGET_ID },
          ],
        }),
      });
      mockBuildSettings(BUILD_SETTINGS_BY_TARGET_NAME);
      const step = createDetectStep({ job: signedJob, callInputs: { scheme: 'NativeApp' } });

      await step.executeAsync();

      expect(step.outputById.xcodeproj_path.value).toBe('/project/NativeApp.xcodeproj');
      expect(step.ctx.logger.warn).not.toHaveBeenCalled();
    });

    it('is the Run executable of the scheme, for a simulator build', async () => {
      writeProject({ ...ADMIN_PROJECT_FILES, [schemePath('NativeApp')]: TWO_APPLICATIONS_SCHEME });
      mockBuildSettings(BUILD_SETTINGS_BY_TARGET_NAME, BUILD_SETTINGS_BY_TARGET_NAME);
      const step = createDetectStep({ job: { simulator: true } });

      await step.executeAsync();

      expect(step.outputById.xcodeproj_path.value).toBe('/project/NativeApp.xcodeproj');
    });

    it('is the first application target that the scheme builds for running, for a simulator build of a scheme whose Run executable is not an application', async () => {
      writeProject({
        ...ADMIN_PROJECT_FILES,
        [schemePath('NativeApp')]: createSchemeXml({
          buildables: [
            { targetId: APPLICATION_TARGET_ID, buildForRunning: 'NO' },
            ADMIN_APPLICATION,
          ],
          runExecutable: { targetId: FRAMEWORK_TARGET_ID },
        }),
      });
      mockBuildSettings(BUILD_SETTINGS_BY_TARGET_NAME, BUILD_SETTINGS_BY_TARGET_NAME);
      const step = createDetectStep({ job: { simulator: true } });

      await step.executeAsync();

      expect(step.outputById.xcodeproj_path.value).toBe('/project/Admin/Admin.xcodeproj');
    });

    it('fails when the only application of the requested scheme is not built for archiving', async () => {
      writeProject({
        [schemePath('NativeApp')]: createSchemeXml({
          buildables: [{ targetId: APPLICATION_TARGET_ID, buildForArchiving: 'NO' }],
        }),
      });
      const step = createDetectStep({ job: signedJob, callInputs: { scheme: 'NativeApp' } });

      await expect(step.executeAsync()).rejects.toMatchObject({
        errorCode: 'XCODE_NO_APPLICATION_TARGET',
        message: expect.stringContaining(
          'check "Archive" for the application target in the Build list of the scheme'
        ),
      });
    });
  });

  describe('the scheme, when none is requested', () => {
    it('is the first scheme by name, also when that name contains tvOS', async () => {
      writeProject({ [schemePath('App-tvOS')]: FIXTURE_SCHEME });
      mockBuildSettings(BUILD_SETTINGS_BY_TARGET_NAME);
      const step = createDetectStep({ job: signedJob });

      await step.executeAsync();

      expect(step.outputById.scheme.value).toBe('App-tvOS');
    });

    it('is the first scheme by name that builds an application, and the schemes that build one are logged', async () => {
      writeProject({
        [schemePath('Core')]: FRAMEWORK_ONLY_SCHEME,
        [schemePath('NativeApp Staging')]: FIXTURE_SCHEME,
      });
      mockBuildSettings(BUILD_SETTINGS_BY_TARGET_NAME);
      const step = createDetectStep({ job: signedJob });

      await step.executeAsync();

      expect(step.outputById.scheme.value).toBe('NativeApp');
      expect(step.ctx.logger.info).toHaveBeenCalledWith(
        'Found 2 shared schemes that build an application: NativeApp, NativeApp Staging. Using "NativeApp". Set "xcode_scheme" to build another scheme.'
      );
    });

    it('is not a scheme whose project cannot be read, and the reason is logged', async () => {
      writeProject({
        'Legacy/Broken.xcodeproj/project.pbxproj': 'not a project file',
        [schemePath('Legacy')]: createSchemeXml({
          buildables: [{ targetId: APPLICATION_TARGET_ID, xcodeproj: 'Legacy/Broken.xcodeproj' }],
        }),
      });
      mockBuildSettings(BUILD_SETTINGS_BY_TARGET_NAME);
      const step = createDetectStep({ job: signedJob });

      await step.executeAsync();

      expect(step.outputById.scheme.value).toBe('NativeApp');
      expect(step.ctx.logger.info).not.toHaveBeenCalledWith(
        expect.stringContaining('shared schemes that build')
      );
      expect(step.ctx.logger.warn).toHaveBeenCalledWith(
        expect.stringMatching(
          /^Leaving out the scheme "Legacy": Failed to read the Xcode project file "\/project\/Legacy\/Broken\.xcodeproj\/project\.pbxproj"/
        )
      );
      expect(execFileSync).not.toHaveBeenCalled();
    });

    it('stays the same when the project of the scheme is converted', async () => {
      mockPlutil();
      writeProject({
        'NativeApp.xcodeproj/project.pbxproj': FIXTURE_PBXPROJ.replaceAll(
          ' /* PBXTargetDependency */,',
          ','
        ),
        'Admin/Admin.xcodeproj/project.pbxproj': PBXPROJ_THAT_NEEDS_CONVERSION,
        [schemePath('Admin')]: createSchemeXml({ buildables: [ADMIN_APPLICATION] }),
      });
      mockBuildSettings({ NativeApp: APPLICATION_BUILD_SETTINGS });
      const step = createDetectStep({ job: signedJob });

      await step.executeAsync();

      expect(step.outputById.scheme.value).toBe('NativeApp');
      expect(vol.readFileSync('/project/Admin/Admin.xcodeproj/project.pbxproj', 'utf-8')).toBe(
        PBXPROJ_THAT_NEEDS_CONVERSION
      );
    });

    it('builds its first application when that one can be read only after the conversion', async () => {
      mockPlutil({
        [FRAMEWORK_TARGET_ID]: {
          isa: 'PBXNativeTarget',
          buildConfigurationList: 'AAAA01',
          name: 'Core',
          productType: 'com.apple.product-type.application',
        },
      });
      writeProject({
        'NativeApp.xcodeproj/project.pbxproj': FIXTURE_PBXPROJ.replace(
          '"com.apple.product-type.application";',
          'com.apple.product-type.application ;'
        )
          .replaceAll('com.apple.product-type.framework', 'com.apple.product-type.application')
          .replaceAll(/(buildConfigurations = \([^)]*) \/\* Release \*\//g, '$1'),
        [schemePath('NativeApp')]: createSchemeXml({
          buildables: [{ targetId: APPLICATION_TARGET_ID }, { targetId: FRAMEWORK_TARGET_ID }],
        }),
      });
      mockBuildSettings({ NativeApp: APPLICATION_BUILD_SETTINGS });
      const step = createDetectStep({ job: signedJob });

      await step.executeAsync();

      expect(JSON.parse(step.outputById.targets.value as string)).toEqual([
        expect.objectContaining({ id: APPLICATION_TARGET_ID, name: 'NativeApp' }),
      ]);
    });

    it('builds its first application also when only the project of another one was readable', async () => {
      mockPlutil();
      writeProject({
        'NativeApp.xcodeproj/project.pbxproj': FIXTURE_PBXPROJ.replace(
          /^\/\* (Begin|End) PBXNativeTarget section \*\/\n/gm,
          ''
        ),
        'Admin/Admin.xcodeproj/project.pbxproj': FIXTURE_PBXPROJ.replaceAll(
          /(buildConfigurations = \([^)]*) \/\* Release \*\//g,
          '$1'
        ),
        [schemePath('NativeApp')]: createSchemeXml({
          buildables: [{ targetId: APPLICATION_TARGET_ID }, ADMIN_APPLICATION],
        }),
      });
      mockBuildSettings({ NativeApp: APPLICATION_BUILD_SETTINGS });
      const step = createDetectStep({ job: signedJob });

      await step.executeAsync();

      expect(step.outputById.xcodeproj_path.value).toBe('/project/NativeApp.xcodeproj');
    });

    it('is a scheme whose project needs conversion, when no other builds an application', async () => {
      mockPlutil();
      writeProject({ 'NativeApp.xcodeproj/project.pbxproj': PBXPROJ_THAT_NEEDS_CONVERSION });
      mockBuildSettings({ NativeApp: APPLICATION_BUILD_SETTINGS });
      const step = createDetectStep({ job: signedJob });

      await step.executeAsync();

      expect(step.outputById.scheme.value).toBe('NativeApp');
      expect(step.ctx.logger.info).toHaveBeenCalledWith(
        'EAS could not read the Xcode project, so it rewrote the project file in another format for this build: /project/NativeApp.xcodeproj.'
      );
    });

    it('fails with the read error, and does not warn, when the project of the only scheme with an application cannot be read', async () => {
      writeProject({
        'NativeApp.xcodeproj/project.pbxproj': 'not a project file',
        'Core/Core.xcodeproj/project.pbxproj': FIXTURE_PBXPROJ,
        [schemePath('Core')]: createSchemeXml({
          buildables: [{ targetId: FRAMEWORK_TARGET_ID, xcodeproj: 'Core/Core.xcodeproj' }],
        }),
      });
      const step = createDetectStep({ job: signedJob });

      await expect(step.executeAsync()).rejects.toMatchObject({
        errorCode: 'XCODE_PROJECT_UNREADABLE',
        message: expect.stringContaining('/project/NativeApp.xcodeproj/project.pbxproj'),
      });
      expect(step.ctx.logger.warn).not.toHaveBeenCalled();
    });

    it('fails with the shared schemes when none of them builds an application', async () => {
      writeProject({
        [schemePath('NativeApp')]: FRAMEWORK_ONLY_SCHEME,
        [schemePath('Core')]: FRAMEWORK_ONLY_SCHEME,
      });
      const step = createDetectStep({ job: signedJob });

      await expect(step.executeAsync()).rejects.toMatchObject({
        errorCode: 'XCODE_NO_APPLICATION_TARGET',
        message: expect.stringMatching(
          /^None of the shared schemes builds an application target for its Archive action.*Shared schemes: Core, NativeApp\./
        ),
      });
    });
  });

  describe('a watch-only app, whose application target ships inside a watch-only app container target', () => {
    const PBXPROJ_WITH_WATCH_ONLY_APP_CONTAINER = FIXTURE_PBXPROJ.replace(
      '/* Begin PBXBuildFile section */',
      `/* Begin PBXBuildFile section */
		CCCC00000000000000000003 /* NativeApp.app in Embed Watch Content */ = {isa = PBXBuildFile; fileRef = AA231F722FEC2EB357212099 /* NativeApp.app */; };`
    )
      .replace(
        '/* Begin PBXCopyFilesBuildPhase section */',
        `/* Begin PBXCopyFilesBuildPhase section */
		CCCC00000000000000000002 /* Embed Watch Content */ = {
			isa = PBXCopyFilesBuildPhase;
			dstPath = "$(CONTENTS_FOLDER_PATH)/Watch";
			dstSubfolderSpec = 16;
			files = (
				CCCC00000000000000000003 /* NativeApp.app in Embed Watch Content */,
			);
		};`
      )
      .replace(
        '/* Begin PBXNativeTarget section */',
        `/* Begin PBXNativeTarget section */
		CCCC00000000000000000001 /* NativeWatch */ = {
			isa = PBXNativeTarget;
			buildPhases = (
				CCCC00000000000000000002 /* Embed Watch Content */,
			);
			name = NativeWatch;
			productType = "com.apple.product-type.application.watchapp2-container";
		};`
      );
    const WATCH_APP_BUILD_SETTINGS = {
      PLATFORM_NAME: 'watchos',
      SUPPORTED_PLATFORMS: 'watchos watchsimulator',
      PRODUCT_BUNDLE_IDENTIFIER: 'dev.expo.nativeapp.watchkitapp',
    };

    it('fails a signed build before the build settings are read', async () => {
      writeProject({
        'NativeApp.xcodeproj/project.pbxproj': PBXPROJ_WITH_WATCH_ONLY_APP_CONTAINER,
      });
      const step = createDetectStep({ job: signedJob });

      await expect(step.executeAsync()).rejects.toMatchObject({
        errorCode: 'XCODE_UNSUPPORTED_WATCH_ONLY_APP',
        message:
          'The scheme "NativeApp" builds a watch-only app: the watch app "NativeApp" ships inside the target "NativeWatch". The Xcode builder cannot build a watch-only app for a device, because it signs the watch app and not the target that it ships inside. To build this app for a device, archive it with Xcode.',
      });
      expect(spawn).not.toHaveBeenCalled();
    });

    it('names the other schemes when a signed build fails', async () => {
      writeProject({
        'NativeApp.xcodeproj/project.pbxproj': PBXPROJ_WITH_WATCH_ONLY_APP_CONTAINER,
        [schemePath('NativeApp Phone')]: FIXTURE_SCHEME,
      });
      const step = createDetectStep({ job: signedJob });

      await expect(step.executeAsync()).rejects.toMatchObject({
        errorCode: 'XCODE_UNSUPPORTED_WATCH_ONLY_APP',
        message: expect.stringMatching(
          / archive it with Xcode\. To build another app, set "xcode_scheme" to its scheme\. Other shared schemes: NativeApp Phone\.$/
        ),
      });
    });

    it('builds a simulator build for the watchOS simulator', async () => {
      writeProject({
        'NativeApp.xcodeproj/project.pbxproj': PBXPROJ_WITH_WATCH_ONLY_APP_CONTAINER,
      });
      mockBuildSettings(
        { NativeApp: WATCH_APP_BUILD_SETTINGS },
        { NativeApp: WATCH_APP_BUILD_SETTINGS }
      );
      const step = createDetectStep({ job: { simulator: true } });

      await step.executeAsync();

      expect(step.outputById.sdk.value).toBe('watchsimulator');
      expect(step.outputById.destination.value).toBe('generic/platform=watchOS Simulator');
    });
  });

  describe('a product that the application embeds and that none of its dependency targets builds', () => {
    const PBXPROJ_WITHOUT_WIDGET_DEPENDENCY = FIXTURE_PBXPROJ.replace(
      /\n\t+E3FBA1ECC518F70A99D92C03 \/\* PBXTargetDependency \*\/,/,
      ''
    );
    const PBXPROJ_THAT_EMBEDS_WIDGET_ONLY_FOR_TVOS = PBXPROJ_WITHOUT_WIDGET_DEPENDENCY.replace(
      '/* Widget.appex in Embed Foundation Extensions */ = {isa = PBXBuildFile; ',
      '/* Widget.appex in Embed Foundation Extensions */ = {isa = PBXBuildFile; platformFilters = (tvos, ); '
    );

    it('fails a signed build', async () => {
      writeProject({ 'NativeApp.xcodeproj/project.pbxproj': PBXPROJ_WITHOUT_WIDGET_DEPENDENCY });
      mockBuildSettings({ NativeApp: APPLICATION_BUILD_SETTINGS });
      const step = createDetectStep({ job: signedJob });

      await expect(step.executeAsync()).rejects.toMatchObject({
        errorCode: 'XCODE_EMBEDDED_PRODUCT_TARGET_NOT_FOUND',
        message: expect.stringMatching(
          /^The target "NativeApp" embeds "Widget\.appex".*The target that builds "Widget\.appex" must be in "NativeApp\.xcodeproj" and in the target dependencies of "NativeApp"/
        ),
      });
    });

    it('does not fail a signed iOS build when the application embeds the product only for tvOS', async () => {
      writeProject({
        'NativeApp.xcodeproj/project.pbxproj': PBXPROJ_THAT_EMBEDS_WIDGET_ONLY_FOR_TVOS,
      });
      mockBuildSettings({ NativeApp: APPLICATION_BUILD_SETTINGS });
      const step = createDetectStep({ job: signedJob });

      await step.executeAsync();

      expect(JSON.parse(step.outputById.targets.value as string)).toEqual([
        {
          id: '2870BA69F546F142D461562E',
          name: 'NativeApp',
          bundleIdentifier: 'dev.expo.nativeapp',
        },
      ]);
    });

    it('fails a signed tvOS build when the application embeds the product only for tvOS', async () => {
      writeProject({
        'NativeApp.xcodeproj/project.pbxproj': PBXPROJ_THAT_EMBEDS_WIDGET_ONLY_FOR_TVOS,
      });
      mockBuildSettings({
        NativeApp: {
          ...APPLICATION_BUILD_SETTINGS,
          PLATFORM_NAME: 'appletvos',
          SUPPORTED_PLATFORMS: 'appletvos appletvsimulator',
        },
      });
      const step = createDetectStep({ job: signedJob });

      await expect(step.executeAsync()).rejects.toMatchObject({
        errorCode: 'XCODE_EMBEDDED_PRODUCT_TARGET_NOT_FOUND',
      });
    });

    it('does not fail a simulator build', async () => {
      writeProject({ 'NativeApp.xcodeproj/project.pbxproj': PBXPROJ_WITHOUT_WIDGET_DEPENDENCY });
      mockBuildSettings(
        { NativeApp: APPLICATION_BUILD_SETTINGS },
        { NativeApp: APPLICATION_BUILD_SETTINGS }
      );
      const step = createDetectStep({ job: { simulator: true } });

      await step.executeAsync();

      expect(step.outputById.scheme.value).toBe('NativeApp');
    });
  });

  it('outputs the version and the build number of the application target, and the Info.plist files that carry the number, when it is asked to read the version', async () => {
    writeProject();
    mockBuildSettings({
      ...BUILD_SETTINGS_BY_TARGET_NAME,
      NativeApp: {
        ...APPLICATION_BUILD_SETTINGS,
        GENERATE_INFOPLIST_FILE: 'YES',
        MARKETING_VERSION: '1.2.0',
        CURRENT_PROJECT_VERSION: '7',
      },
      Widget: { ...WIDGET_BUILD_SETTINGS, CURRENT_PROJECT_VERSION: '3' },
    });
    const step = createDetectStep({ job: signedJob, callInputs: { read_version: true } });

    await step.executeAsync();

    expect(step.outputById.application_identifier.value).toBe('dev.expo.nativeapp');
    expect(step.outputById.app_version.value).toBe('1.2.0');
    expect(step.outputById.build_number.value).toBe('7');
    expect(step.outputById.editable_info_plist_paths.value).toBe('[]');
    expect(step.ctx.logger.info).toHaveBeenCalledWith('Version: 1.2.0. Build number: 7.');
  });

  it('outputs no version and no build number when the application target names none', async () => {
    writeProject();
    mockBuildSettings(BUILD_SETTINGS_BY_TARGET_NAME);
    const step = createDetectStep({ job: signedJob, callInputs: { read_version: true } });

    await step.executeAsync();

    expect(step.outputById.app_version.value).toBeUndefined();
    expect(step.outputById.build_number.value).toBeUndefined();
    expect(step.ctx.logger.info).toHaveBeenCalledWith('Version: none. Build number: none.');
  });

  it('reads the build number from the Info.plist file of the application target and outputs the path of every file it can edit', async () => {
    writeProject();
    mockBuildSettings({
      ...BUILD_SETTINGS_BY_TARGET_NAME,
      NativeApp: {
        ...APPLICATION_BUILD_SETTINGS,
        SRCROOT: '/project',
        INFOPLIST_FILE: 'NativeApp/Info.plist',
        CURRENT_PROJECT_VERSION: '7',
      },
    });
    jest.mocked(spawn).mockResolvedValueOnce({
      stdout: `<?xml version="1.0" encoding="UTF-8"?>
<plist version="1.0"><dict><key>CFBundleVersion</key><string>42</string></dict></plist>`,
    } as any);
    const step = createDetectStep({ job: signedJob, callInputs: { read_version: true } });

    await step.executeAsync();

    expect(step.outputById.build_number.value).toBe('42');
    expect(JSON.parse(step.outputById.editable_info_plist_paths.value as string)).toEqual([
      '/project/NativeApp/Info.plist',
    ]);
  });

  it('does not read the build number from an Info.plist file that another signed target preprocesses', async () => {
    writeProject();
    const sharedInfoPlist = { SRCROOT: '/project', INFOPLIST_FILE: 'Shared/Info.plist' };
    mockBuildSettings({
      ...BUILD_SETTINGS_BY_TARGET_NAME,
      NativeApp: {
        ...APPLICATION_BUILD_SETTINGS,
        ...sharedInfoPlist,
        CURRENT_PROJECT_VERSION: '41',
      },
      Widget: { ...WIDGET_BUILD_SETTINGS, ...sharedInfoPlist, INFOPLIST_PREPROCESS: 'YES' },
    });
    const step = createDetectStep({ job: signedJob, callInputs: { read_version: true } });

    await step.executeAsync();

    expect(step.outputById.build_number.value).toBe('41');
    expect(step.outputById.editable_info_plist_paths.value).toBe('[]');
    expect(spawn).not.toHaveBeenCalledWith('plutil', expect.anything(), expect.anything());
  });

  it('does not read the version and the build number when it is not asked to', async () => {
    writeProject();
    mockBuildSettings({
      ...BUILD_SETTINGS_BY_TARGET_NAME,
      NativeApp: {
        ...APPLICATION_BUILD_SETTINGS,
        SRCROOT: '/project',
        INFOPLIST_FILE: 'NativeApp/Info.plist',
        CURRENT_PROJECT_VERSION: '7',
      },
    });
    const step = createDetectStep({ job: signedJob });

    await step.executeAsync();

    expect(step.outputById.build_number.value).toBeUndefined();
    expect(step.outputById.editable_info_plist_paths.value).toBeUndefined();
    expect(spawn).not.toHaveBeenCalledWith('plutil', expect.anything(), expect.anything());
    expect(step.ctx.logger.info).not.toHaveBeenCalledWith(expect.stringContaining('Version:'));
  });
});
