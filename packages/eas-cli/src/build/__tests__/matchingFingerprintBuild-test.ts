import { Platform, Workflow } from '@expo/eas-build-job';
import { BuildProfile } from '@expo/eas-json';

import { ExpoGraphqlClient } from '../../commandUtils/context/contextUtils/createGraphqlClient';
import {
  AppPlatform,
  BuildFragment,
  BuildStatus,
  DistributionType,
} from '../../graphql/generated';
import { BuildQuery } from '../../graphql/queries/BuildQuery';
import { resolveWorkflowAsync } from '../../project/workflow';
import { ProfileData } from '../../utils/profiles';
import { Client } from '../../vcs/vcs';
import {
  findBuildToReuseForFingerprintAsync,
  findBuildWithMatchingFingerprintAsync,
  isBuildExpired,
} from '../matchingFingerprintBuild';
import { resolveRuntimeVersionAndFingerprintAsync } from '../runtimeAndFingerprint';

jest.mock('../../graphql/queries/BuildQuery', () => ({
  BuildQuery: {
    latestBuildOnAppAsync: jest.fn(),
  },
}));
jest.mock('../../log');
jest.mock('../../project/workflow');
jest.mock('../runtimeAndFingerprint');

const mockLatestBuildOnAppAsync = jest.mocked(BuildQuery.latestBuildOnAppAsync);
const mockResolveRuntimeVersionAndFingerprintAsync = jest.mocked(
  resolveRuntimeVersionAndFingerprintAsync
);

const graphqlClient = {} as ExpoGraphqlClient;
const projectId = 'project-id';
const fingerprintHash = 'abc123';
const NOW = new Date('2026-12-04T12:00:00.000Z');

function makeBuild(overrides: Partial<BuildFragment> = {}): BuildFragment {
  return {
    id: 'build-id',
    platform: AppPlatform.Android,
    status: BuildStatus.Finished,
    expirationDate: '2026-12-30T00:00:00.000Z',
    artifacts: { applicationArchiveUrl: 'https://example.com/app.aab' },
    app: { id: projectId, ownerAccount: { id: 'account-id', name: 'example' } },
    ...overrides,
  } as unknown as BuildFragment;
}

function makeBuildProfile(
  profile: Partial<BuildProfile<Platform.ANDROID>> = {}
): ProfileData<'build'> {
  return {
    platform: Platform.ANDROID,
    profileName: 'production',
    profile: { ...profile } as BuildProfile<Platform.ANDROID>,
  };
}

function mockLookups({
  active,
  finished,
}: {
  active?: BuildFragment;
  finished?: BuildFragment;
}): void {
  mockLatestBuildOnAppAsync.mockImplementation(async (_client, { filter }) =>
    filter.statuses?.includes(BuildStatus.Finished) ? finished : active
  );
}

describe(findBuildWithMatchingFingerprintAsync, () => {
  beforeEach(() => {
    jest.clearAllMocks();
    jest.useFakeTimers({ now: NOW });
  });
  afterEach(() => {
    jest.useRealTimers();
  });

  it('filters by platform, fingerprint, build profile, distribution and the profile channel', async () => {
    mockLookups({});
    await findBuildWithMatchingFingerprintAsync(graphqlClient, {
      projectId,
      buildProfile: makeBuildProfile({ distribution: 'internal', channel: 'production' }),
      fingerprintHash,
    });

    expect(mockLatestBuildOnAppAsync).toHaveBeenCalledTimes(2);
    const expectedFilter = {
      platforms: [AppPlatform.Android],
      fingerprintHash,
      buildProfile: 'production',
      distributions: [DistributionType.Internal],
      channel: 'production',
    };
    // Active builds are looked up before finished builds.
    expect(mockLatestBuildOnAppAsync).toHaveBeenNthCalledWith(1, graphqlClient, {
      appId: projectId,
      filter: {
        ...expectedFilter,
        statuses: [BuildStatus.New, BuildStatus.InQueue, BuildStatus.InProgress],
      },
    });
    expect(mockLatestBuildOnAppAsync).toHaveBeenNthCalledWith(2, graphqlClient, {
      appId: projectId,
      filter: { ...expectedFilter, statuses: [BuildStatus.Finished] },
    });
  });

  it('defaults to the store distribution and does not filter by channel without one', async () => {
    mockLookups({});
    await findBuildWithMatchingFingerprintAsync(graphqlClient, {
      projectId,
      buildProfile: makeBuildProfile(),
      fingerprintHash,
    });

    const { filter } = mockLatestBuildOnAppAsync.mock.calls[0][1];
    expect(filter.distributions).toEqual([DistributionType.Store]);
    expect(filter).not.toHaveProperty('channel');
  });

  it('reuses a finished build that has not expired, even if another build is running', async () => {
    const finished = makeBuild({ id: 'finished' });
    mockLookups({ finished, active: makeBuild({ id: 'active', status: BuildStatus.InQueue }) });

    await expect(
      findBuildWithMatchingFingerprintAsync(graphqlClient, {
        projectId,
        buildProfile: makeBuildProfile(),
        fingerprintHash,
      })
    ).resolves.toBe(finished);
  });

  it.each([BuildStatus.New, BuildStatus.InQueue, BuildStatus.InProgress])(
    'reuses a build with status %s when no finished build exists',
    async status => {
      const active = makeBuild({ id: 'active', status, expirationDate: null, artifacts: null });
      mockLookups({ active });

      await expect(
        findBuildWithMatchingFingerprintAsync(graphqlClient, {
          projectId,
          buildProfile: makeBuildProfile(),
          fingerprintHash,
        })
      ).resolves.toBe(active);
    }
  );

  it('reuses a running build when the finished build has expired', async () => {
    const active = makeBuild({ id: 'active', status: BuildStatus.InProgress });
    mockLookups({
      finished: makeBuild({ id: 'expired', expirationDate: '2026-11-01T00:00:00.000Z' }),
      active,
    });

    await expect(
      findBuildWithMatchingFingerprintAsync(graphqlClient, {
        projectId,
        buildProfile: makeBuildProfile(),
        fingerprintHash,
      })
    ).resolves.toBe(active);
  });

  it('returns null when the only finished build has expired', async () => {
    mockLookups({
      finished: makeBuild({ id: 'expired', expirationDate: '2026-11-01T00:00:00.000Z' }),
    });

    await expect(
      findBuildWithMatchingFingerprintAsync(graphqlClient, {
        projectId,
        buildProfile: makeBuildProfile(),
        fingerprintHash,
      })
    ).resolves.toBeNull();
  });

  it('returns null when no build matches', async () => {
    mockLookups({});

    await expect(
      findBuildWithMatchingFingerprintAsync(graphqlClient, {
        projectId,
        buildProfile: makeBuildProfile(),
        fingerprintHash,
      })
    ).resolves.toBeNull();
  });
});

describe(isBuildExpired, () => {
  it('compares the expiration date with the current time', () => {
    expect(isBuildExpired(makeBuild({ expirationDate: '2026-12-04T11:59:59.000Z' }), NOW)).toBe(
      true
    );
    expect(isBuildExpired(makeBuild({ expirationDate: '2026-12-04T12:00:01.000Z' }), NOW)).toBe(
      false
    );
  });

  it('treats a build without an expiration date as expired only if it has no archive', () => {
    expect(isBuildExpired(makeBuild({ expirationDate: null }), NOW)).toBe(false);
    expect(isBuildExpired(makeBuild({ expirationDate: null, artifacts: null }), NOW)).toBe(true);
  });
});

describe(findBuildToReuseForFingerprintAsync, () => {
  const vcsClient = {} as Client;
  const exp = { name: 'MyApp', slug: 'my-app' };
  const env = { APP_ENV: 'production' };

  beforeEach(() => {
    jest.clearAllMocks();
    jest.mocked(resolveWorkflowAsync).mockResolvedValue(Workflow.MANAGED);
  });

  it('computes the fingerprint for the platform and looks up a build with it', async () => {
    const build = makeBuild();
    mockResolveRuntimeVersionAndFingerprintAsync.mockResolvedValue({
      runtimeVersion: fingerprintHash,
      fingerprint: {
        hash: fingerprintHash,
        sources: { fingerprintSources: [], isDebugFingerprintSource: false },
      },
    });
    mockLookups({ finished: build });

    await expect(
      findBuildToReuseForFingerprintAsync({
        graphqlClient,
        vcsClient,
        projectDir: '/app',
        projectId,
        buildProfile: makeBuildProfile(),
        exp,
        env,
      })
    ).resolves.toBe(build);

    expect(resolveWorkflowAsync).toHaveBeenCalledWith('/app', Platform.ANDROID, vcsClient);
    expect(mockResolveRuntimeVersionAndFingerprintAsync).toHaveBeenCalledWith({
      exp,
      platform: Platform.ANDROID,
      workflow: Workflow.MANAGED,
      projectDir: '/app',
      env,
    });
    expect(mockLatestBuildOnAppAsync.mock.calls[0][1].filter.fingerprintHash).toBe(
      fingerprintHash
    );
  });

  it('starts a new build when the fingerprint cannot be computed', async () => {
    mockResolveRuntimeVersionAndFingerprintAsync.mockResolvedValue({});

    await expect(
      findBuildToReuseForFingerprintAsync({
        graphqlClient,
        vcsClient,
        projectDir: '/app',
        projectId,
        buildProfile: makeBuildProfile(),
        exp,
        env,
      })
    ).resolves.toBeNull();
    expect(mockLatestBuildOnAppAsync).not.toHaveBeenCalled();
  });
});
