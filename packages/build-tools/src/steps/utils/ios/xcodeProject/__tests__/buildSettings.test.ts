import spawn from '@expo/turtle-spawn';

import { createMockLogger } from '../../../../../__tests__/utils/logger';
import {
  readBuildSettingsByTargetNameAsync,
  readBuildSettingsForSdkAsync,
  readSchemeBuildSettingsAsync,
} from '../buildSettings';

jest.mock('@expo/turtle-spawn', () => ({ __esModule: true, default: jest.fn() }));

const IOS_BUILD_SETTINGS = {
  CONFIGURATION: 'Release',
  PLATFORM_NAME: 'iphoneos',
  SUPPORTED_PLATFORMS: 'iphoneos iphonesimulator',
};
const MULTIPLATFORM_SUPPORTED_PLATFORMS = 'iphoneos iphonesimulator macosx';

function mockXcodebuildAnswers(
  ...buildSettingsByTargetNameOfEachCall: Record<string, Record<string, string>>[]
): void {
  for (const buildSettingsByTargetName of buildSettingsByTargetNameOfEachCall) {
    jest.mocked(spawn).mockResolvedValueOnce({
      stdout: JSON.stringify(
        Object.entries(buildSettingsByTargetName).map(([target, buildSettings]) => ({
          action: 'build',
          target,
          buildSettings,
        }))
      ),
    } as any);
  }
}

const QUERY = {
  xcodeprojPath: '/project/App.xcodeproj',
  buildConfiguration: 'Release',
  simulator: false,
  env: {},
  logger: createMockLogger(),
};

afterEach(() => {
  jest.mocked(spawn).mockReset();
});

describe(readBuildSettingsByTargetNameAsync, () => {
  it('reads the settings of the targets with one xcodebuild call', async () => {
    mockXcodebuildAnswers({ App: IOS_BUILD_SETTINGS, Widget: IOS_BUILD_SETTINGS });

    await expect(
      readBuildSettingsByTargetNameAsync({ ...QUERY, targetNames: ['App', 'Widget'] })
    ).resolves.toEqual({ App: IOS_BUILD_SETTINGS, Widget: IOS_BUILD_SETTINGS });
    expect(jest.mocked(spawn).mock.calls.map(([, args]) => args)).toEqual([
      [
        '-project',
        '/project/App.xcodeproj',
        ...['App', 'Widget'].flatMap(name => ['-target', name]),
        '-configuration',
        'Release',
        'install',
        '-showBuildSettings',
        '-json',
      ],
    ]);
  });

  it('reads the settings of a simulator build without the install action', async () => {
    mockXcodebuildAnswers({ App: IOS_BUILD_SETTINGS });

    await readBuildSettingsByTargetNameAsync({ ...QUERY, simulator: true, targetNames: ['App'] });

    expect(jest.mocked(spawn).mock.calls[0][1]).not.toContain('install');
  });

  it('fails when Xcode answers for another build configuration than the requested one', async () => {
    mockXcodebuildAnswers({ App: { ...IOS_BUILD_SETTINGS, CONFIGURATION: 'Debug' } });

    await expect(
      readBuildSettingsByTargetNameAsync({ ...QUERY, targetNames: ['App'] })
    ).rejects.toMatchObject({
      errorCode: 'XCODE_BUILD_CONFIGURATION_NOT_FOUND',
      message: expect.stringMatching(
        /target "App" for the build configuration "Debug" instead of "Release"/
      ),
    });
  });
});

describe(readBuildSettingsForSdkAsync, () => {
  const WATCH_BUILD_SETTINGS = {
    CONFIGURATION: 'Release',
    PLATFORM_NAME: 'watchos',
    SUPPORTED_PLATFORMS: 'watchos watchsimulator',
  };

  it('returns the given settings when Xcode answered for the SDK, or the target does not support it', async () => {
    const baseSdkBuildSettingsByTargetName = {
      App: IOS_BUILD_SETTINGS,
      Watch: WATCH_BUILD_SETTINGS,
    };

    await expect(
      readBuildSettingsForSdkAsync(
        { ...QUERY, targetNames: ['App', 'Watch'] },
        'iphoneos',
        baseSdkBuildSettingsByTargetName
      )
    ).resolves.toEqual(baseSdkBuildSettingsByTargetName);
    expect(spawn).not.toHaveBeenCalled();
  });

  it('reads the settings of an iOS target again with the simulator SDK', async () => {
    const simulatorBuildSettings = { ...IOS_BUILD_SETTINGS, PLATFORM_NAME: 'iphonesimulator' };
    mockXcodebuildAnswers({ App: simulatorBuildSettings });

    await expect(
      readBuildSettingsForSdkAsync(
        { ...QUERY, simulator: true, targetNames: ['App'] },
        'iphonesimulator',
        { App: IOS_BUILD_SETTINGS }
      )
    ).resolves.toEqual({ App: simulatorBuildSettings });
    expect(jest.mocked(spawn).mock.calls[0][1]).toEqual(
      expect.arrayContaining(['-target', 'App', '-sdk', 'iphonesimulator'])
    );
  });

  it('reads the settings again with the SDK for the targets that support it and that Xcode answered for another SDK or for none', async () => {
    mockXcodebuildAnswers({
      Multiplatform: IOS_BUILD_SETTINGS,
      MacFirst: { ...IOS_BUILD_SETTINGS, PRODUCT_BUNDLE_IDENTIFIER: 'dev.expo.app' },
    });

    await expect(
      readBuildSettingsForSdkAsync(
        { ...QUERY, targetNames: ['App', 'Multiplatform', 'MacFirst', 'Watch'] },
        'iphoneos',
        {
          App: IOS_BUILD_SETTINGS,
          Multiplatform: {
            CONFIGURATION: 'Release',
            SUPPORTED_PLATFORMS: MULTIPLATFORM_SUPPORTED_PLATFORMS,
          },
          MacFirst: {
            CONFIGURATION: 'Release',
            PLATFORM_NAME: 'macosx',
            SUPPORTED_PLATFORMS: MULTIPLATFORM_SUPPORTED_PLATFORMS,
            PRODUCT_BUNDLE_IDENTIFIER: 'dev.expo.app.mac',
          },
          Watch: WATCH_BUILD_SETTINGS,
        }
      )
    ).resolves.toEqual({
      App: IOS_BUILD_SETTINGS,
      Multiplatform: IOS_BUILD_SETTINGS,
      MacFirst: { ...IOS_BUILD_SETTINGS, PRODUCT_BUNDLE_IDENTIFIER: 'dev.expo.app' },
      Watch: WATCH_BUILD_SETTINGS,
    });
    expect(jest.mocked(spawn).mock.calls.map(([, args]) => args)).toEqual([
      [
        '-project',
        '/project/App.xcodeproj',
        ...['Multiplatform', 'MacFirst'].flatMap(name => ['-target', name]),
        '-configuration',
        'Release',
        '-sdk',
        'iphoneos',
        'install',
        '-showBuildSettings',
        '-json',
      ],
    ]);
  });

  it('reads the settings again with the SDK of its own platform for a target that does not support the SDK and that Xcode answered for no platform', async () => {
    const watchBuildSettingsForNoPlatform = {
      CONFIGURATION: 'Release',
      SUPPORTED_PLATFORMS: 'watchos watchsimulator',
    };
    const watchBuildSettings = { ...WATCH_BUILD_SETTINGS, PROVISIONING_PROFILE_REQUIRED: 'YES' };
    mockXcodebuildAnswers({ Multiplatform: IOS_BUILD_SETTINGS }, { Watch: watchBuildSettings });

    await expect(
      readBuildSettingsForSdkAsync(
        { ...QUERY, targetNames: ['App', 'Multiplatform', 'Watch'] },
        'iphoneos',
        {
          App: IOS_BUILD_SETTINGS,
          Multiplatform: {
            CONFIGURATION: 'Release',
            SUPPORTED_PLATFORMS: MULTIPLATFORM_SUPPORTED_PLATFORMS,
          },
          Watch: watchBuildSettingsForNoPlatform,
        }
      )
    ).resolves.toEqual({
      App: IOS_BUILD_SETTINGS,
      Multiplatform: IOS_BUILD_SETTINGS,
      Watch: watchBuildSettings,
    });
    expect(jest.mocked(spawn).mock.calls.map(([, args]) => args)).toEqual(
      [
        ['Multiplatform', 'iphoneos'],
        ['Watch', 'watchos'],
      ].map(([targetName, sdk]) => [
        '-project',
        '/project/App.xcodeproj',
        '-target',
        targetName,
        '-configuration',
        'Release',
        '-sdk',
        sdk,
        'install',
        '-showBuildSettings',
        '-json',
      ])
    );
  });
});

describe(readSchemeBuildSettingsAsync, () => {
  async function readSchemeAsync(
    projectFilePath: string
  ): ReturnType<typeof readSchemeBuildSettingsAsync> {
    return await readSchemeBuildSettingsAsync({
      projectFilePath,
      scheme: 'App Store',
      buildConfiguration: 'Release',
      destination: 'generic/platform=iOS Simulator',
      derivedDataPath: '/build/derived-data',
      env: {},
      logger: createMockLogger(),
    });
  }

  it.each([
    ['-workspace', '/project/App.xcworkspace'],
    ['-project', '/project/App.xcodeproj'],
  ])(
    'reads the settings of the targets of the scheme with %s, the destination and the derived data path of the build',
    async (projectFileFlag, projectFilePath) => {
      const buildSettings = { ...IOS_BUILD_SETTINGS, TARGET_BUILD_DIR: '/build/products' };
      mockXcodebuildAnswers({ App: buildSettings });

      await expect(readSchemeAsync(projectFilePath)).resolves.toEqual([
        { target: 'App', buildSettings },
      ]);
      expect(jest.mocked(spawn).mock.calls).toEqual([
        [
          'xcodebuild',
          [
            projectFileFlag,
            projectFilePath,
            '-scheme',
            'App Store',
            '-configuration',
            'Release',
            '-destination',
            'generic/platform=iOS Simulator',
            '-derivedDataPath',
            '/build/derived-data',
            '-showBuildSettings',
            '-json',
          ],
          expect.anything(),
        ],
      ]);
    }
  );

  it('returns the settings of a target that Xcode built with another build configuration', async () => {
    const toolBuildSettings = { ...IOS_BUILD_SETTINGS, CONFIGURATION: 'Debug' };
    mockXcodebuildAnswers({ App: IOS_BUILD_SETTINGS, Tool: toolBuildSettings });

    await expect(readSchemeAsync('/project/App.xcworkspace')).resolves.toEqual([
      { target: 'App', buildSettings: IOS_BUILD_SETTINGS },
      { target: 'Tool', buildSettings: toolBuildSettings },
    ]);
  });
});
