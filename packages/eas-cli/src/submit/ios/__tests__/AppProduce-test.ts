import { Session, User } from '@expo/apple-utils';
import { ExpoConfig } from '@expo/config';
import { IOSConfig } from '@expo/config-plugins';
import { Platform, Workflow } from '@expo/eas-build-job';
import { EasJsonUtils } from '@expo/eas-json';
import { MissingProfileError } from '@expo/eas-json/build/errors';

import { ApplePlatform } from '../../../credentials/ios/appstore/constants';
import {
  ensureAppExistsAsync,
  ensureBundleIdExistsWithNameAsync,
} from '../../../credentials/ios/appstore/ensureAppExists';
import { ensureTestFlightGroupExistsAsync } from '../../../credentials/ios/appstore/ensureTestFlightGroup';
import { getBundleIdentifierAsync } from '../../../project/ios/bundleIdentifier';
import { resolveWorkflowAsync } from '../../../project/workflow';
import { resolveVcsClient } from '../../../vcs';
import { ArchiveSourceType } from '../../ArchiveSource';
import { SubmissionContext } from '../../context';
import { ensureAppStoreConnectAppExistsAsync } from '../AppProduce';

jest.mock('../../../credentials/ios/appstore/authenticate', () => ({
  getRequestContext: jest.fn(() => ({ teamId: 'test-team-id' })),
}));
jest.mock('../../../credentials/ios/appstore/ensureAppExists', () => ({
  ensureAppExistsAsync: jest.fn(),
  ensureBundleIdExistsWithNameAsync: jest.fn(),
}));
jest.mock('../../../credentials/ios/appstore/ensureTestFlightGroup', () => ({
  ensureTestFlightGroupExistsAsync: jest.fn(),
}));
jest.mock('../../../project/ios/bundleIdentifier', () => ({
  getBundleIdentifierAsync: jest.fn(),
}));
jest.mock('../../../project/workflow', () => ({
  resolveWorkflowAsync: jest.fn(),
}));

describe(ensureAppStoreConnectAppExistsAsync, () => {
  const vcsClient = resolveVcsClient();
  const originalExpoTv = process.env.EXPO_TV;

  function createContext(
    overrides: Partial<SubmissionContext<Platform.IOS>> = {}
  ): SubmissionContext<Platform.IOS> {
    return {
      accountName: 'example',
      archiveFlags: {},
      credentialsCtx: {
        appStore: {
          ensureUserAuthenticatedAsync: jest.fn().mockResolvedValue({
            appleId: 'developer@example.com',
            team: { id: 'test-team-id', name: 'Example Team' },
          }),
        },
      } as any,
      analyticsEventProperties: {},
      exp: {
        name: 'MyApp',
        slug: 'my-app',
      } as ExpoConfig,
      nonInteractive: true,
      autoTestFlightSetup: true,
      isVerboseFastlaneEnabled: false,
      groups: [],
      platform: Platform.IOS,
      profile: {
        language: 'en-US',
      },
      projectDir: '/project',
      projectId: 'project-id',
      projectName: 'my-app',
      user: {} as any,
      graphqlClient: {} as any,
      analytics: {} as any,
      vcsClient,
      ...overrides,
    };
  }

  beforeEach(() => {
    jest.clearAllMocks();
    delete process.env.EXPO_TV;
    jest.mocked(resolveWorkflowAsync).mockResolvedValue(Workflow.MANAGED);
    jest.mocked(getBundleIdentifierAsync).mockResolvedValue('com.example.app');
    jest.spyOn(Session, 'getAnySessionInfo').mockReturnValue({
      user: { emailAddress: 'developer@example.com' },
    } as any);
    jest
      .spyOn(User, 'getAsync')
      .mockResolvedValue([{ attributes: { provisioningAllowed: true } } as any]);
    jest.mocked(ensureBundleIdExistsWithNameAsync).mockResolvedValue(undefined);
    jest.mocked(ensureAppExistsAsync).mockResolvedValue({ id: '1234567890' } as any);
    jest.mocked(ensureTestFlightGroupExistsAsync).mockResolvedValue(undefined as any);
  });

  afterEach(() => {
    jest.restoreAllMocks();
    if (originalExpoTv === undefined) {
      delete process.env.EXPO_TV;
    } else {
      process.env.EXPO_TV = originalExpoTv;
    }
  });

  test('sets up the internal TestFlight group when auto TestFlight setup is enabled', async () => {
    const ctx = createContext({ autoTestFlightSetup: true });

    const result = await ensureAppStoreConnectAppExistsAsync(ctx);

    expect(result).toEqual({ ascAppIdentifier: '1234567890' });
    expect(ensureTestFlightGroupExistsAsync).toHaveBeenCalledWith(
      { id: '1234567890' },
      { nonInteractive: true }
    );
  });

  test('skips the internal TestFlight group when auto TestFlight setup is disabled', async () => {
    const ctx = createContext({ autoTestFlightSetup: false });

    const result = await ensureAppStoreConnectAppExistsAsync(ctx);

    expect(result).toEqual({ ascAppIdentifier: '1234567890' });
    expect(ensureTestFlightGroupExistsAsync).not.toHaveBeenCalled();
  });

  test('uses pre-resolved applePlatform from submission context when present', async () => {
    const ctx = createContext({
      applePlatform: ApplePlatform.TV_OS,
    });

    const result = await ensureAppStoreConnectAppExistsAsync(ctx);

    expect(result).toEqual({ ascAppIdentifier: '1234567890' });
    expect(ensureAppExistsAsync).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({
        platforms: [ApplePlatform.TV_OS],
      })
    );
  });

  test('loads build profile env from eas.json for standalone EAS build submissions', async () => {
    jest.spyOn(EasJsonUtils, 'getBuildProfileAsync').mockResolvedValue({
      env: { EXPO_TV: '1' },
    } as any);

    const ctx = createContext();
    await ensureAppStoreConnectAppExistsAsync(ctx, {
      sourceType: ArchiveSourceType.build,
      build: {
        id: 'build-id',
        buildProfile: 'production_tv',
      } as any,
    });

    expect(ensureAppExistsAsync).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({
        platforms: [ApplePlatform.TV_OS],
      })
    );
  });

  test('loads build profile scheme and buildConfiguration for standalone bare EAS build submissions', async () => {
    jest.mocked(resolveWorkflowAsync).mockResolvedValue(Workflow.GENERIC);
    jest.spyOn(EasJsonUtils, 'getBuildProfileAsync').mockResolvedValue({
      scheme: 'MyApp-tvOS',
      buildConfiguration: 'Release',
    } as any);
    jest.spyOn(IOSConfig.XcodeUtils, 'getPbxproj').mockReturnValue({} as any);
    const findTargetSpy = jest
      .spyOn(IOSConfig.Target, 'findApplicationTargetWithDependenciesAsync')
      .mockResolvedValue({ name: 'MyApp-tvOS', type: 'application', signable: true } as any);
    const getConfigSpy = jest
      .spyOn(IOSConfig.Target, 'getXCBuildConfigurationFromPbxproj')
      .mockReturnValue({
        buildSettings: {
          SDKROOT: 'appletvos',
          TARGETED_DEVICE_FAMILY: '3',
        },
      } as any);

    const ctx = createContext();
    await ensureAppStoreConnectAppExistsAsync(ctx, {
      sourceType: ArchiveSourceType.build,
      build: {
        id: 'build-id',
        buildProfile: 'production_tv',
      } as any,
    });

    expect(findTargetSpy).toHaveBeenCalledWith('/project', 'MyApp-tvOS');
    expect(getConfigSpy).toHaveBeenCalledWith(expect.anything(), {
      targetName: 'MyApp-tvOS',
      buildConfiguration: 'Release',
    });
    expect(ensureAppExistsAsync).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({
        platforms: [ApplePlatform.TV_OS],
      })
    );
  });

  test('passes TV_OS platform when @react-native-tvos/config-tv enables isTV in app config', async () => {
    const ctx = createContext({
      exp: {
        name: 'MyTvApp',
        slug: 'my-tv-app',
        plugins: [['@react-native-tvos/config-tv', { isTV: true }]],
      } as ExpoConfig,
    });

    const result = await ensureAppStoreConnectAppExistsAsync(ctx);

    expect(result).toEqual({ ascAppIdentifier: '1234567890' });
    expect(ensureAppExistsAsync).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({
        name: 'MyTvApp',
        bundleIdentifier: 'com.example.app',
        platforms: [ApplePlatform.TV_OS],
      })
    );
  });

  test('falls back to IOS when build profile is missing and project is standard iOS', async () => {
    jest
      .spyOn(EasJsonUtils, 'getBuildProfileAsync')
      .mockRejectedValue(new MissingProfileError('Missing profile'));

    const ctx = createContext();
    await ensureAppStoreConnectAppExistsAsync(ctx, {
      sourceType: ArchiveSourceType.build,
      build: {
        id: 'build-id',
        buildProfile: 'unknown_profile',
      } as any,
    });

    expect(ensureAppExistsAsync).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({
        platforms: [ApplePlatform.IOS],
      })
    );
  });
});
