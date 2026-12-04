import { Platform, Workflow } from '@expo/eas-build-job';

import { Analytics } from '../../analytics/AnalyticsManager';
import { ExpoGraphqlClient } from '../../commandUtils/context/contextUtils/createGraphqlClient';
import { AppPlatform, BuildFragment, BuildStatus } from '../../graphql/generated';
import { BuildQuery } from '../../graphql/queries/BuildQuery';
import { RequestedPlatform } from '../../platform';
import {
  submitAsync,
  waitToCompleteAsync as waitForSubmissionsToCompleteAsync,
} from '../../submit/submit';
import { Actor } from '../../user/User';
import { printJsonOnlyOutput } from '../../utils/json';
import { getProfilesAsync } from '../../utils/profiles';
import { Client } from '../../vcs/vcs';
import { prepareAndroidBuildAsync } from '../android/build';
import { waitForBuildEndAsync } from '../build';
import { createBuildContextAsync } from '../createContext';
import { evaluateConfigWithEnvVarsAsync } from '../evaluateConfigWithEnvVarsAsync';
import { prepareIosBuildAsync } from '../ios/build';
import { findBuildToReuseForFingerprintAsync } from '../matchingFingerprintBuild';
import { BuildFlags, runBuildAndSubmitAsync } from '../runBuildAndSubmit';

jest.mock('../../channel/queries');
jest.mock('../../graphql/queries/BuildQuery');
jest.mock('../../log');
jest.mock('../../project/customBuildConfig');
jest.mock('../../project/discourageExpoGoForProdAsync');
jest.mock('../../project/remoteVersionSource');
jest.mock('../../run/utils');
jest.mock('../../submit/context');
jest.mock('../../submit/submit');
jest.mock('../../submit/utils/urls');
jest.mock('../../utils/json');
jest.mock('../../utils/profiles');
jest.mock('../../utils/usage/checkForOverages');
jest.mock('../android/build');
jest.mock('../build');
jest.mock('../configure');
jest.mock('../createContext');
jest.mock('../evaluateConfigWithEnvVarsAsync');
jest.mock('../freeTierNearLimitAgentUpdatesTip');
jest.mock('../ios/build');
jest.mock('../matchingFingerprintBuild');
jest.mock('../utils/devClient');
jest.mock('../utils/printBuildInfo');
jest.mock('../utils/repository');
jest.mock('../validateLockfile');

const mockFindBuildToReuseForFingerprintAsync = jest.mocked(findBuildToReuseForFingerprintAsync);
const mockWaitForBuildEndAsync = jest.mocked(waitForBuildEndAsync);
const mockPrintJsonOnlyOutput = jest.mocked(printJsonOnlyOutput);
const mockSubmitAsync = jest.mocked(submitAsync);

const graphqlClient = {} as ExpoGraphqlClient;
const vcsClient = { ensureRepoExistsAsync: jest.fn() } as unknown as Client;
const projectId = 'project-id';

function makeBuild(
  id: string,
  platform: AppPlatform,
  status: BuildStatus = BuildStatus.Finished
): BuildFragment {
  return {
    id,
    platform,
    status,
    app: { id: projectId, ownerAccount: { id: 'account-id', name: 'example' } },
  } as unknown as BuildFragment;
}

const newAndroidBuild = makeBuild('new-android', AppPlatform.Android, BuildStatus.New);
const newIosBuild = makeBuild('new-ios', AppPlatform.Ios, BuildStatus.New);

function makeFlags(overrides: Partial<BuildFlags> = {}): BuildFlags {
  return {
    requestedPlatform: RequestedPlatform.All,
    profile: 'production',
    nonInteractive: true,
    wait: true,
    clearCache: false,
    json: true,
    autoSubmit: false,
    localBuildOptions: {},
    freezeCredentials: false,
    ...overrides,
  };
}

async function runAsync(flags: BuildFlags): ReturnType<typeof runBuildAndSubmitAsync> {
  return await runBuildAndSubmitAsync({
    graphqlClient,
    analytics: {} as Analytics,
    vcsClient,
    projectDir: '/app',
    flags,
    actor: {} as Actor,
    getDynamicPrivateProjectConfigAsync: jest.fn(),
  });
}

describe(runBuildAndSubmitAsync, () => {
  beforeEach(() => {
    jest.clearAllMocks();
    jest.mocked(getProfilesAsync).mockImplementation(async ({ platforms, type }) =>
      platforms.map(platform => ({
        platform,
        profileName: 'production',
        profile: type === 'build' ? { distribution: 'store' } : {},
      })) as any
    );
    jest.mocked(evaluateConfigWithEnvVarsAsync).mockResolvedValue({
      env: {},
      exp: { name: 'MyApp', slug: 'my-app' },
      projectId,
    } as any);
    jest.mocked(createBuildContextAsync).mockImplementation(
      async ({ platform }) =>
        ({
          platform,
          workflow: Workflow.GENERIC,
          exp: { name: 'MyApp', slug: 'my-app' },
          projectId,
          vcsClient,
          accountId: 'account-id',
          accountName: 'example',
        }) as any
    );
    jest.mocked(prepareAndroidBuildAsync).mockResolvedValue(async () => newAndroidBuild);
    jest.mocked(prepareIosBuildAsync).mockResolvedValue(async () => newIosBuild);
    mockWaitForBuildEndAsync.mockImplementation(async (_client, { buildIds }) =>
      buildIds.map(id => ({
        ...makeBuild(id, id.includes('android') ? AppPlatform.Android : AppPlatform.Ios),
      }))
    );
    jest
      .mocked(BuildQuery.withSubmissionsByIdAsync)
      .mockImplementation(async (_client, buildId) => ({ id: buildId }) as any);
    mockSubmitAsync.mockImplementation(async () => ({ id: 'submission-id' }) as any);
  });

  it('does not look for builds to reuse without the flag', async () => {
    await runAsync(makeFlags());

    expect(mockFindBuildToReuseForFingerprintAsync).not.toHaveBeenCalled();
    expect(prepareAndroidBuildAsync).toHaveBeenCalledTimes(1);
    expect(prepareIosBuildAsync).toHaveBeenCalledTimes(1);
    const [json] = mockPrintJsonOnlyOutput.mock.calls[0];
    expect(json).toEqual([
      expect.not.objectContaining({ reusedExistingBuild: expect.anything() }),
      expect.not.objectContaining({ reusedExistingBuild: expect.anything() }),
    ]);
  });

  it('checks each platform separately and only builds the platform without a match', async () => {
    const reusedAndroidBuild = makeBuild('reused-android', AppPlatform.Android);
    mockFindBuildToReuseForFingerprintAsync.mockImplementation(async ({ buildProfile }) =>
      buildProfile.platform === Platform.ANDROID ? reusedAndroidBuild : null
    );

    const result = await runAsync(makeFlags({ skipOnMatchingFingerprint: true }));

    expect(mockFindBuildToReuseForFingerprintAsync).toHaveBeenCalledTimes(2);
    expect(prepareAndroidBuildAsync).not.toHaveBeenCalled();
    expect(prepareIosBuildAsync).toHaveBeenCalledTimes(1);
    expect(mockWaitForBuildEndAsync).toHaveBeenCalledWith(graphqlClient, {
      buildIds: ['reused-android', 'new-ios'],
      accountName: 'example',
    });
    expect(result.buildIds).toEqual(['reused-android', 'new-ios']);
    expect(mockPrintJsonOnlyOutput).toHaveBeenCalledWith([
      expect.objectContaining({ id: 'reused-android', reusedExistingBuild: true }),
      expect.objectContaining({ id: 'new-ios', reusedExistingBuild: false }),
    ]);
  });

  it('does not wait when every platform reuses a finished build', async () => {
    mockFindBuildToReuseForFingerprintAsync.mockImplementation(async ({ buildProfile }) =>
      buildProfile.platform === Platform.ANDROID
        ? makeBuild('reused-android', AppPlatform.Android)
        : makeBuild('reused-ios', AppPlatform.Ios)
    );

    await runAsync(makeFlags({ skipOnMatchingFingerprint: true }));

    expect(createBuildContextAsync).not.toHaveBeenCalled();
    expect(mockWaitForBuildEndAsync).not.toHaveBeenCalled();
    expect(mockPrintJsonOnlyOutput).toHaveBeenCalledWith([
      expect.objectContaining({ id: 'reused-android', reusedExistingBuild: true }),
      expect.objectContaining({ id: 'reused-ios', reusedExistingBuild: true }),
    ]);
  });

  it('waits for a reused running build, using its account for the wait', async () => {
    mockFindBuildToReuseForFingerprintAsync.mockResolvedValue(
      makeBuild('reused-android', AppPlatform.Android, BuildStatus.InProgress)
    );

    await runAsync(
      makeFlags({ requestedPlatform: RequestedPlatform.Android, skipOnMatchingFingerprint: true })
    );

    expect(mockWaitForBuildEndAsync).toHaveBeenCalledWith(graphqlClient, {
      buildIds: ['reused-android'],
      accountName: 'example',
    });
  });

  it('returns a reused running build right away with --no-wait', async () => {
    mockFindBuildToReuseForFingerprintAsync.mockImplementation(async ({ buildProfile }) =>
      buildProfile.platform === Platform.ANDROID
        ? makeBuild('reused-android', AppPlatform.Android, BuildStatus.InQueue)
        : null
    );

    await runAsync(makeFlags({ skipOnMatchingFingerprint: true, wait: false }));

    expect(mockWaitForBuildEndAsync).not.toHaveBeenCalled();
    expect(mockPrintJsonOnlyOutput).toHaveBeenCalledWith([
      expect.objectContaining({
        id: 'reused-android',
        status: BuildStatus.InQueue,
        reusedExistingBuild: true,
      }),
      expect.objectContaining({ id: 'new-ios', reusedExistingBuild: false }),
    ]);
  });

  it('only submits builds started by the command', async () => {
    mockFindBuildToReuseForFingerprintAsync.mockImplementation(async ({ buildProfile }) =>
      buildProfile.platform === Platform.ANDROID
        ? makeBuild('reused-android', AppPlatform.Android)
        : null
    );

    await runAsync(
      makeFlags({ skipOnMatchingFingerprint: true, autoSubmit: true, wait: false })
    );

    expect(mockSubmitAsync).toHaveBeenCalledTimes(1);
    expect(BuildQuery.withSubmissionsByIdAsync).toHaveBeenCalledTimes(1);
    expect(BuildQuery.withSubmissionsByIdAsync).toHaveBeenCalledWith(graphqlClient, 'new-ios');
    expect(mockPrintJsonOnlyOutput).toHaveBeenCalledWith([
      expect.objectContaining({ id: 'reused-android', reusedExistingBuild: true }),
      expect.objectContaining({ id: 'new-ios', reusedExistingBuild: false }),
    ]);
  });

  it('does not wait for submissions when every build was reused', async () => {
    mockFindBuildToReuseForFingerprintAsync.mockImplementation(async ({ buildProfile }) =>
      buildProfile.platform === Platform.ANDROID
        ? makeBuild('reused-android', AppPlatform.Android)
        : makeBuild('reused-ios', AppPlatform.Ios)
    );

    await runAsync(makeFlags({ skipOnMatchingFingerprint: true, autoSubmit: true }));

    expect(mockSubmitAsync).not.toHaveBeenCalled();
    expect(waitForSubmissionsToCompleteAsync).not.toHaveBeenCalled();
    expect(mockPrintJsonOnlyOutput).toHaveBeenCalledWith([
      expect.objectContaining({ id: 'reused-android', reusedExistingBuild: true }),
      expect.objectContaining({ id: 'reused-ios', reusedExistingBuild: true }),
    ]);
  });
});
