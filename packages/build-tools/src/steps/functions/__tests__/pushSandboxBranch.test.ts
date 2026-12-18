import { ArchiveSourceType } from '@expo/eas-build-job';
import { randomUUID } from 'node:crypto';
import fs from 'node:fs';

import { createGlobalContextMock } from '../../../__tests__/utils/context';
import { createMockLogger } from '../../../__tests__/utils/logger';
import { fetchProjectArchiveSourceAsync } from '../../../common/projectSources';
import { downloadSandboxArtifactAsync } from '../../utils/sandboxArtifactDownload';
import { pushSandboxBundleBranchAsync } from '../../utils/sandboxBranchPush';
import { createPushSandboxBranchFunction } from '../pushSandboxBranch';

jest.mock('../../../common/projectSources');
jest.mock('../../utils/sandboxBranchPush');
jest.mock('../../utils/sandboxArtifactDownload', () => ({
  ...jest.requireActual('../../utils/sandboxArtifactDownload'),
  downloadSandboxArtifactAsync: jest.fn(),
}));

const REPOSITORY_URL = 'https://x-access-token:token@github.example.test/example/repository.git';
const BASE_COMMIT_HASH = 'a'.repeat(40);
const HEAD_COMMIT_HASH = 'b'.repeat(40);
const ARTIFACT_DIRECTORY = '/tmp/download_sandbox_artifact-test';
const ARTIFACT_PATH = `${ARTIFACT_DIRECTORY}/fix.bundle`;

function createStep(callInputs: Record<string, unknown>) {
  return createPushSandboxBranchFunction({
    graphqlClient: {},
  } as any).createBuildStepFromFunctionCall(
    createGlobalContextMock({ logger: createMockLogger(), staticContextContent: { job: {} } }),
    { callInputs }
  );
}

describe(createPushSandboxBranchFunction, () => {
  const artifactId = randomUUID();

  beforeEach(async () => {
    await fs.promises.mkdir(ARTIFACT_DIRECTORY, { recursive: true });
    await fs.promises.writeFile(ARTIFACT_PATH, 'bundle content');
    jest.mocked(fetchProjectArchiveSourceAsync).mockResolvedValue({
      type: ArchiveSourceType.GIT,
      repositoryUrl: REPOSITORY_URL,
      gitRef: null,
      gitCommitHash: BASE_COMMIT_HASH,
    });
    jest
      .mocked(downloadSandboxArtifactAsync)
      .mockResolvedValue({ artifactId, artifactPath: ARTIFACT_PATH });
    jest
      .mocked(pushSandboxBundleBranchAsync)
      .mockResolvedValue({ commitSha: HEAD_COMMIT_HASH, operation: 'created' });
  });

  it('pushes the bundle on the base commit of the job to the requested branch', async () => {
    const step = createStep({
      artifact_id: artifactId,
      ref: 'fix/crash',
      branch: 'agent/fix-crash',
    });

    await step.executeAsync();

    expect(downloadSandboxArtifactAsync).toHaveBeenCalledWith(
      expect.objectContaining({ artifactId })
    );
    expect(pushSandboxBundleBranchAsync).toHaveBeenCalledWith(
      expect.objectContaining({
        bundlePath: ARTIFACT_PATH,
        repositoryUrl: REPOSITORY_URL,
        baseCommitHash: BASE_COMMIT_HASH,
        ref: 'fix/crash',
        branch: 'agent/fix-crash',
      })
    );
    expect(step.outputById.branch.value).toBe('agent/fix-crash');
    expect(step.outputById.commit_sha.value).toBe(HEAD_COMMIT_HASH);
  });

  it('derives the branch name from the artifact ID when `branch` is not set', async () => {
    const step = createStep({ agent_run_id: randomUUID(), name: 'fix.bundle', branch: '' });

    await step.executeAsync();

    expect(pushSandboxBundleBranchAsync).toHaveBeenCalledWith(
      expect.objectContaining({ ref: undefined, branch: `eas-agent/${artifactId}` })
    );
    expect(step.outputById.branch.value).toBe(`eas-agent/${artifactId}`);
  });

  it('passes `allowed_paths` to the push, and no limit when it is not set', async () => {
    await createStep({ artifact_id: artifactId, allowed_paths: ['src/**', '*.md'] }).executeAsync();
    await createStep({ artifact_id: artifactId }).executeAsync();

    expect(jest.mocked(pushSandboxBundleBranchAsync).mock.calls.map(([args]) => args)).toEqual([
      expect.objectContaining({ allowedPaths: ['src/**', '*.md'] }),
      expect.objectContaining({ allowedPaths: undefined }),
    ]);
  });

  it.each([[[]], [['src/**', '']], [['src/**', 1]], [{ paths: ['src/**'] }], [['src/\0']]])(
    'rejects the `allowed_paths` value %j before the download',
    async allowedPaths => {
      await expect(
        createStep({ artifact_id: artifactId, allowed_paths: allowedPaths }).executeAsync()
      ).rejects.toMatchObject({ errorCode: 'EAS_PUSH_SANDBOX_BRANCH_INVALID_ALLOWED_PATHS' });

      expect(downloadSandboxArtifactAsync).not.toHaveBeenCalled();
      expect(pushSandboxBundleBranchAsync).not.toHaveBeenCalled();
    }
  );

  it('deletes the downloaded bundle, also when the push fails', async () => {
    jest.mocked(pushSandboxBundleBranchAsync).mockRejectedValue(new Error('push failed'));

    await expect(createStep({ artifact_id: artifactId }).executeAsync()).rejects.toThrow(
      'push failed'
    );

    expect(fs.existsSync(ARTIFACT_DIRECTORY)).toBe(false);
  });

  it('fails before the download when the job has no git repository', async () => {
    jest.mocked(fetchProjectArchiveSourceAsync).mockResolvedValue({ type: ArchiveSourceType.NONE });

    await expect(createStep({ artifact_id: artifactId }).executeAsync()).rejects.toMatchObject({
      errorCode: 'EAS_PUSH_SANDBOX_BRANCH_REQUIRES_GIT_SOURCES',
    });

    expect(downloadSandboxArtifactAsync).not.toHaveBeenCalled();
    expect(pushSandboxBundleBranchAsync).not.toHaveBeenCalled();
  });

  it('rejects an artifact source that is not complete', async () => {
    await expect(createStep({ agent_run_id: randomUUID() }).executeAsync()).rejects.toMatchObject({
      errorCode: 'EAS_DOWNLOAD_SANDBOX_ARTIFACT_INVALID_SOURCE',
    });

    expect(fetchProjectArchiveSourceAsync).not.toHaveBeenCalled();
  });
});
