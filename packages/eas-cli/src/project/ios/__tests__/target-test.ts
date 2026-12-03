import { ExpoConfig } from '@expo/config';
import { IOSConfig } from '@expo/config-plugins';
import { Workflow } from '@expo/eas-build-job';

import { testTarget } from '../../../credentials/__tests__/fixtures-ios';
import { ApplePlatform } from '../../../credentials/ios/appstore/constants';
import { Target } from '../../../credentials/ios/types';
import { resolveVcsClient } from '../../../vcs';
import { resolveWorkflowAsync } from '../../workflow';
import {
  getApplePlatformFromDeviceFamily,
  getApplePlatformFromSdkRoot,
  getApplePlatformFromTarget,
  getManagedTvBuildSettings,
  isTvConfigPluginEnabled,
  resolveApplePlatformForProjectAsync,
} from '../target';

jest.mock('../../workflow');

function getApplePlatformWithSdkRoot(sdkRoot: string): ApplePlatform | null {
  const target = {
    ...testTarget,
    buildSettings: {
      SDKROOT: sdkRoot,
    },
  };
  return getApplePlatformFromSdkRoot(target);
}

function getApplePlatformWithDeviceFamily(
  deviceFamily: string | number | undefined
): ApplePlatform | null {
  const target: Target = {
    ...testTarget,
    buildSettings: {
      TARGETED_DEVICE_FAMILY: deviceFamily,
    },
  };
  return getApplePlatformFromDeviceFamily(target);
}

describe(getApplePlatformFromSdkRoot, () => {
  // Update `getApplePlatformFromSdkRoot` to be compatible with new Apple Platforms
  test('all enumerations work with the function', () => {
    expect(Object.values(ApplePlatform).sort()).toEqual(
      [ApplePlatform.IOS, ApplePlatform.TV_OS, ApplePlatform.MAC_OS, ApplePlatform.VISION_OS].sort()
    );
  });
  test('existing SDKs work with the function', () => {
    // sdks from `xcodebuild -showsdks`
    expect(getApplePlatformWithSdkRoot('iphoneos14.4')).toBe(ApplePlatform.IOS);
    expect(getApplePlatformWithSdkRoot('iphonesimulator14.4')).toBe(null);
    expect(getApplePlatformWithSdkRoot('driverkit.macosx20.2 ')).toBe(ApplePlatform.MAC_OS);
    expect(getApplePlatformWithSdkRoot('macosx11.1')).toBe(ApplePlatform.MAC_OS);
    expect(getApplePlatformWithSdkRoot('appletvos14.3')).toBe(ApplePlatform.TV_OS);
    expect(getApplePlatformWithSdkRoot('appletvsimulator14.3')).toBe(null);
    expect(getApplePlatformWithSdkRoot('watchos7.2')).toBe(null);
    expect(getApplePlatformWithSdkRoot('watchsimulator7.2')).toBe(null);
  });
});

describe(getApplePlatformFromDeviceFamily, () => {
  test('apple platform can be obtained from device family types', () => {
    expect(getApplePlatformWithDeviceFamily('1,2')).toBe(ApplePlatform.IOS);
    expect(getApplePlatformWithDeviceFamily('1')).toBe(ApplePlatform.IOS);
    expect(getApplePlatformWithDeviceFamily('3')).toBe(ApplePlatform.TV_OS);
    expect(getApplePlatformWithDeviceFamily(1)).toBe(ApplePlatform.IOS);
    expect(getApplePlatformWithDeviceFamily(3)).toBe(ApplePlatform.TV_OS);
    expect(getApplePlatformWithDeviceFamily(undefined)).toBe(null);
    expect(getApplePlatformWithDeviceFamily('ilovecats')).toBe(null);
  });
});

describe(getManagedTvBuildSettings, () => {
  const originalExpoTv = process.env.EXPO_TV;
  afterEach(() => {
    if (originalExpoTv === undefined) {
      delete process.env.EXPO_TV;
    } else {
      process.env.EXPO_TV = originalExpoTv;
    }
  });

  test('returns undefined when EXPO_TV is not set in env or process.env', () => {
    delete process.env.EXPO_TV;
    expect(getManagedTvBuildSettings(undefined)).toBeUndefined();
    expect(getManagedTvBuildSettings({})).toBeUndefined();
    expect(getManagedTvBuildSettings({ EXPO_TV: '' })).toBeUndefined();
    expect(getManagedTvBuildSettings({ EXPO_TV: '0' })).toBeUndefined();
    expect(getManagedTvBuildSettings({ EXPO_TV: 'false' })).toBeUndefined();
    expect(getManagedTvBuildSettings({ EXPO_TV: 'no' })).toBeUndefined();
  });

  test('returns TARGETED_DEVICE_FAMILY=3 when EXPO_TV is truthy in the env parameter (eas.json case)', () => {
    delete process.env.EXPO_TV;
    for (const value of ['1', 'true', 'yes', 'TRUE', 'Yes']) {
      expect(getManagedTvBuildSettings({ EXPO_TV: value })).toEqual({
        TARGETED_DEVICE_FAMILY: '3',
      });
    }
  });

  test('falls back to process.env when env is missing EXPO_TV (shell case)', () => {
    process.env.EXPO_TV = '1';
    expect(getManagedTvBuildSettings(undefined)).toEqual({ TARGETED_DEVICE_FAMILY: '3' });
    expect(getManagedTvBuildSettings({})).toEqual({ TARGETED_DEVICE_FAMILY: '3' });
  });

  test('env-parameter EXPO_TV takes precedence over process.env (eas.json overrides shell)', () => {
    process.env.EXPO_TV = '0';
    expect(getManagedTvBuildSettings({ EXPO_TV: '1' })).toEqual({
      TARGETED_DEVICE_FAMILY: '3',
    });

    process.env.EXPO_TV = '1';
    expect(getManagedTvBuildSettings({ EXPO_TV: '0' })).toBeUndefined();
  });

  test('feeds into getApplePlatformFromTarget so managed tvOS targets resolve to TV_OS', () => {
    delete process.env.EXPO_TV;
    const target: Target = {
      ...testTarget,
      buildSettings: getManagedTvBuildSettings({ EXPO_TV: '1' }),
    };
    expect(getApplePlatformFromTarget(target)).toBe(ApplePlatform.TV_OS);

    const iosTarget: Target = {
      ...testTarget,
      buildSettings: getManagedTvBuildSettings({}),
    };
    expect(getApplePlatformFromTarget(iosTarget)).toBe(ApplePlatform.IOS);
  });

  test('returns TARGETED_DEVICE_FAMILY=3 when @react-native-tvos/config-tv sets isTV: true in app config', () => {
    delete process.env.EXPO_TV;
    const tvExp = {
      name: 'MyTvApp',
      slug: 'my-tv-app',
      plugins: [['@react-native-tvos/config-tv', { isTV: true }]],
    } as ExpoConfig;

    expect(getManagedTvBuildSettings(undefined, tvExp)).toEqual({ TARGETED_DEVICE_FAMILY: '3' });
    expect(getManagedTvBuildSettings({}, tvExp)).toEqual({ TARGETED_DEVICE_FAMILY: '3' });
    expect(getManagedTvBuildSettings({ EXPO_TV: '0' }, tvExp)).toEqual({
      TARGETED_DEVICE_FAMILY: '3',
    });
  });

  test('returns undefined when @react-native-tvos/config-tv does not enable isTV and EXPO_TV is unset', () => {
    delete process.env.EXPO_TV;
    expect(
      getManagedTvBuildSettings(undefined, {
        name: 'MyApp',
        slug: 'my-app',
        plugins: ['@react-native-tvos/config-tv'],
      } as ExpoConfig)
    ).toBeUndefined();
    expect(
      getManagedTvBuildSettings(undefined, {
        name: 'MyApp',
        slug: 'my-app',
        plugins: [['@react-native-tvos/config-tv', { isTV: false }]],
      } as ExpoConfig)
    ).toBeUndefined();
  });
});

describe(isTvConfigPluginEnabled, () => {
  test('returns true only when @react-native-tvos/config-tv has truthy isTV', () => {
    expect(isTvConfigPluginEnabled(undefined)).toBe(false);
    expect(isTvConfigPluginEnabled({ name: 'MyApp', slug: 'my-app' } as ExpoConfig)).toBe(false);
    expect(
      isTvConfigPluginEnabled({
        name: 'MyApp',
        slug: 'my-app',
        plugins: ['@react-native-tvos/config-tv'],
      } as ExpoConfig)
    ).toBe(false);
    expect(
      isTvConfigPluginEnabled({
        name: 'MyApp',
        slug: 'my-app',
        plugins: [['@react-native-tvos/config-tv', { isTV: false }]],
      } as ExpoConfig)
    ).toBe(false);
    expect(
      isTvConfigPluginEnabled({
        name: 'MyApp',
        slug: 'my-app',
        plugins: [['other-plugin', { isTV: true }]],
      } as ExpoConfig)
    ).toBe(false);
    expect(
      isTvConfigPluginEnabled({
        name: 'MyApp',
        slug: 'my-app',
        plugins: [['@react-native-tvos/config-tv-extra', { isTV: true }]],
      } as ExpoConfig)
    ).toBe(false);
    expect(
      isTvConfigPluginEnabled({
        name: 'MyApp',
        slug: 'my-app',
        plugins: [['@react-native-tvos/config-tv', { isTV: true }]],
      } as ExpoConfig)
    ).toBe(true);
    expect(
      isTvConfigPluginEnabled({
        name: 'MyApp',
        slug: 'my-app',
        plugins: [['@react-native-tvos/config-tv/app.plugin.js', { isTV: true }]],
      } as ExpoConfig)
    ).toBe(true);
    // createRunOncePlugin runs only the first declaration
    expect(
      isTvConfigPluginEnabled({
        name: 'MyApp',
        slug: 'my-app',
        plugins: [
          ['@react-native-tvos/config-tv', { isTV: false }],
          ['@react-native-tvos/config-tv', { isTV: true }],
        ],
      } as ExpoConfig)
    ).toBe(false);
    expect(
      isTvConfigPluginEnabled({
        name: 'MyApp',
        slug: 'my-app',
        plugins: ['@react-native-tvos/config-tv', ['@react-native-tvos/config-tv', { isTV: true }]],
      } as ExpoConfig)
    ).toBe(false);
  });
});

describe(resolveApplePlatformForProjectAsync, () => {
  const vcsClient = resolveVcsClient();
  const originalExpoTv = process.env.EXPO_TV;

  afterEach(() => {
    jest.restoreAllMocks();
    if (originalExpoTv === undefined) {
      delete process.env.EXPO_TV;
    } else {
      process.env.EXPO_TV = originalExpoTv;
    }
  });

  test('resolves TV_OS for managed projects with isTV: true or EXPO_TV=1', async () => {
    delete process.env.EXPO_TV;
    jest.mocked(resolveWorkflowAsync).mockResolvedValue(Workflow.MANAGED);

    await expect(
      resolveApplePlatformForProjectAsync({
        projectDir: '/project',
        exp: {
          name: 'MyTvApp',
          slug: 'my-tv-app',
          plugins: [['@react-native-tvos/config-tv', { isTV: true }]],
        } as ExpoConfig,
        vcsClient,
      })
    ).resolves.toBe(ApplePlatform.TV_OS);

    await expect(
      resolveApplePlatformForProjectAsync({
        projectDir: '/project',
        exp: { name: 'MyApp', slug: 'my-app' } as ExpoConfig,
        env: { EXPO_TV: '1' },
        vcsClient,
      })
    ).resolves.toBe(ApplePlatform.TV_OS);

    await expect(
      resolveApplePlatformForProjectAsync({
        projectDir: '/project',
        exp: { name: 'MyApp', slug: 'my-app' } as ExpoConfig,
        vcsClient,
      })
    ).resolves.toBe(ApplePlatform.IOS);
  });

  test('resolves TV_OS for bare projects from Xcode target build settings', async () => {
    delete process.env.EXPO_TV;
    jest.mocked(resolveWorkflowAsync).mockResolvedValue(Workflow.GENERIC);
    jest.spyOn(IOSConfig.BuildScheme, 'getSchemesFromXcodeproj').mockReturnValue(['MyTvApp']);
    jest.spyOn(IOSConfig.XcodeUtils, 'getPbxproj').mockReturnValue({} as any);
    jest
      .spyOn(IOSConfig.Target, 'findApplicationTargetWithDependenciesAsync')
      .mockResolvedValue({ name: 'MyTvApp', type: 'application', signable: true } as any);
    jest
      .spyOn(IOSConfig.BuildScheme, 'getArchiveBuildConfigurationForSchemeAsync')
      .mockResolvedValue('Release');
    jest.spyOn(IOSConfig.Target, 'getXCBuildConfigurationFromPbxproj').mockReturnValue({
      buildSettings: {
        SDKROOT: 'appletvos',
        TARGETED_DEVICE_FAMILY: '3',
      },
    } as any);

    await expect(
      resolveApplePlatformForProjectAsync({
        projectDir: '/project',
        exp: { name: 'MyTvApp', slug: 'my-tv-app' } as ExpoConfig,
        vcsClient,
      })
    ).resolves.toBe(ApplePlatform.TV_OS);
  });

  test('prefers Xcode target settings over EXPO_TV or isTV hint in bare projects', async () => {
    process.env.EXPO_TV = '1';
    jest.mocked(resolveWorkflowAsync).mockResolvedValue(Workflow.GENERIC);
    jest.spyOn(IOSConfig.BuildScheme, 'getSchemesFromXcodeproj').mockReturnValue(['MyIosApp']);
    jest.spyOn(IOSConfig.XcodeUtils, 'getPbxproj').mockReturnValue({} as any);
    jest
      .spyOn(IOSConfig.Target, 'findApplicationTargetWithDependenciesAsync')
      .mockResolvedValue({ name: 'MyIosApp', type: 'application', signable: true } as any);
    jest
      .spyOn(IOSConfig.BuildScheme, 'getArchiveBuildConfigurationForSchemeAsync')
      .mockResolvedValue('Release');
    jest.spyOn(IOSConfig.Target, 'getXCBuildConfigurationFromPbxproj').mockReturnValue({
      buildSettings: {
        SDKROOT: 'iphoneos',
        TARGETED_DEVICE_FAMILY: '1,2',
      },
    } as any);

    await expect(
      resolveApplePlatformForProjectAsync({
        projectDir: '/project',
        exp: {
          name: 'MyIosApp',
          slug: 'my-ios-app',
          plugins: [['@react-native-tvos/config-tv', { isTV: true }]],
        } as ExpoConfig,
        env: { EXPO_TV: '1' },
        vcsClient,
      })
    ).resolves.toBe(ApplePlatform.IOS);
  });

  test('inspects the provided scheme in multi-scheme bare projects', async () => {
    delete process.env.EXPO_TV;
    jest.mocked(resolveWorkflowAsync).mockResolvedValue(Workflow.GENERIC);
    jest
      .spyOn(IOSConfig.BuildScheme, 'getSchemesFromXcodeproj')
      .mockReturnValue(['MyApp', 'MyApp-tvOS']);
    jest.spyOn(IOSConfig.XcodeUtils, 'getPbxproj').mockReturnValue({} as any);
    const findTargetSpy = jest
      .spyOn(IOSConfig.Target, 'findApplicationTargetWithDependenciesAsync')
      .mockResolvedValue({ name: 'MyApp-tvOS', type: 'application', signable: true } as any);
    jest
      .spyOn(IOSConfig.BuildScheme, 'getArchiveBuildConfigurationForSchemeAsync')
      .mockResolvedValue('Release');
    jest.spyOn(IOSConfig.Target, 'getXCBuildConfigurationFromPbxproj').mockReturnValue({
      buildSettings: {
        SDKROOT: 'appletvos',
        TARGETED_DEVICE_FAMILY: '3',
      },
    } as any);

    await expect(
      resolveApplePlatformForProjectAsync({
        projectDir: '/project',
        exp: { name: 'MyApp', slug: 'my-app' } as ExpoConfig,
        scheme: 'MyApp-tvOS',
        vcsClient,
      })
    ).resolves.toBe(ApplePlatform.TV_OS);
    expect(findTargetSpy).toHaveBeenCalledWith('/project', 'MyApp-tvOS');
  });

  test('falls back to TV hint or IOS for multi-scheme bare projects without a scheme', async () => {
    delete process.env.EXPO_TV;
    jest.mocked(resolveWorkflowAsync).mockResolvedValue(Workflow.GENERIC);
    jest
      .spyOn(IOSConfig.BuildScheme, 'getSchemesFromXcodeproj')
      .mockReturnValue(['MyApp', 'MyApp-tvOS']);

    await expect(
      resolveApplePlatformForProjectAsync({
        projectDir: '/project',
        exp: { name: 'MyApp', slug: 'my-app' } as ExpoConfig,
        vcsClient,
      })
    ).resolves.toBe(ApplePlatform.IOS);

    await expect(
      resolveApplePlatformForProjectAsync({
        projectDir: '/project',
        exp: { name: 'MyApp', slug: 'my-app' } as ExpoConfig,
        env: { EXPO_TV: '1' },
        vcsClient,
      })
    ).resolves.toBe(ApplePlatform.TV_OS);
  });

  test('falls back to TV hint or IOS when bare target omits SDKROOT and TARGETED_DEVICE_FAMILY', async () => {
    delete process.env.EXPO_TV;
    jest.mocked(resolveWorkflowAsync).mockResolvedValue(Workflow.GENERIC);
    jest.spyOn(IOSConfig.BuildScheme, 'getSchemesFromXcodeproj').mockReturnValue(['MyApp']);
    jest.spyOn(IOSConfig.XcodeUtils, 'getPbxproj').mockReturnValue({} as any);
    jest
      .spyOn(IOSConfig.Target, 'findApplicationTargetWithDependenciesAsync')
      .mockResolvedValue({ name: 'MyApp', type: 'application', signable: true } as any);
    jest
      .spyOn(IOSConfig.BuildScheme, 'getArchiveBuildConfigurationForSchemeAsync')
      .mockResolvedValue('Release');
    jest.spyOn(IOSConfig.Target, 'getXCBuildConfigurationFromPbxproj').mockReturnValue({
      buildSettings: {},
    } as any);

    await expect(
      resolveApplePlatformForProjectAsync({
        projectDir: '/project',
        exp: { name: 'MyApp', slug: 'my-app' } as ExpoConfig,
        env: { EXPO_TV: '1' },
        vcsClient,
      })
    ).resolves.toBe(ApplePlatform.TV_OS);

    await expect(
      resolveApplePlatformForProjectAsync({
        projectDir: '/project',
        exp: { name: 'MyApp', slug: 'my-app' } as ExpoConfig,
        vcsClient,
      })
    ).resolves.toBe(ApplePlatform.IOS);
  });

  test('falls back to TV hint or IOS when workflow or bare Xcode inspection throws', async () => {
    delete process.env.EXPO_TV;
    jest.mocked(resolveWorkflowAsync).mockResolvedValue(Workflow.GENERIC);
    jest.spyOn(IOSConfig.BuildScheme, 'getSchemesFromXcodeproj').mockImplementation(() => {
      throw new Error('No Xcode project found');
    });

    await expect(
      resolveApplePlatformForProjectAsync({
        projectDir: '/project',
        exp: { name: 'MyApp', slug: 'my-app' } as ExpoConfig,
        vcsClient,
      })
    ).resolves.toBe(ApplePlatform.IOS);

    await expect(
      resolveApplePlatformForProjectAsync({
        projectDir: '/project',
        exp: { name: 'MyApp', slug: 'my-app' } as ExpoConfig,
        env: { EXPO_TV: '1' },
        vcsClient,
      })
    ).resolves.toBe(ApplePlatform.TV_OS);

    jest.mocked(resolveWorkflowAsync).mockRejectedValue(new Error('Git root lookup failed'));

    await expect(
      resolveApplePlatformForProjectAsync({
        projectDir: '/project',
        exp: { name: 'MyApp', slug: 'my-app' } as ExpoConfig,
        vcsClient,
      })
    ).resolves.toBe(ApplePlatform.IOS);

    await expect(
      resolveApplePlatformForProjectAsync({
        projectDir: '/project',
        exp: { name: 'MyApp', slug: 'my-app' } as ExpoConfig,
        env: { EXPO_TV: '1' },
        vcsClient,
      })
    ).resolves.toBe(ApplePlatform.TV_OS);
  });
});
