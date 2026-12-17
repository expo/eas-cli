import { ArchiveSourceType } from '@expo/eas-build-job';
import { bunyan } from '@expo/logger';

import { createGlobalContextMock } from '../../../__tests__/utils/context';
import { createMockLogger } from '../../../__tests__/utils/logger';
import { fetchCommitAsync } from '../../../common/git';
import { createFetchCommitBuildFunction } from '../fetchCommit';

jest.mock('../../../common/git', () => ({
  ...jest.requireActual('../../../common/git'),
  fetchCommitAsync: jest.fn(),
}));

const projectTargetDirectory = '/workingdir/project';

const GIT_PROJECT_ARCHIVE = {
  type: ArchiveSourceType.GIT,
  gitRef: 'refs/heads/main',
  gitCommitHash: '0123456789abcdef0123456789abcdef01234567',
};
const COMMIT = '89abcdef0123456789abcdef0123456789abcdef';
const REF = 'refs/eas/base';

function createFetchCommitStep({
  logger,
  callInputs = { commit: COMMIT, ref: REF },
  projectArchive = GIT_PROJECT_ARCHIVE,
  checkedOut = true,
}: {
  logger?: bunyan;
  callInputs?: Record<string, unknown>;
  projectArchive?: Record<string, unknown>;
  checkedOut?: boolean;
} = {}): { executeAsync: () => Promise<void> } {
  const globalCtx = createGlobalContextMock({
    logger,
    projectTargetDirectory,
    staticContextContent: {
      job: { projectArchive },
    },
  });
  if (checkedOut) {
    globalCtx.markAsCheckedOut();
  }
  const buildStep = createFetchCommitBuildFunction().createBuildStepFromFunctionCall(globalCtx, {
    callInputs,
  });
  return { executeAsync: () => buildStep.executeAsync() };
}

describe(createFetchCommitBuildFunction, () => {
  it('fetches the commit into the project directory and points the ref at it', async () => {
    const logger = createMockLogger();
    jest.mocked(logger.child).mockReturnValue(logger);
    const { executeAsync } = createFetchCommitStep({ logger });

    await executeAsync();

    expect(fetchCommitAsync).toHaveBeenCalledWith({
      commit: COMMIT,
      ref: REF,
      repositoryDirectory: projectTargetDirectory,
    });
    expect(logger.info).toHaveBeenCalledWith(`Fetching commit ${COMMIT} as ${REF}`);
  });

  it.each([
    ['a branch name', 'main'],
    ['a short SHA', '89abcdef'],
    ['an uppercase SHA', COMMIT.toUpperCase()],
    ['a git option', '--upload-pack=touch /tmp/pwned'],
    ['a SHA with a trailing newline', `${COMMIT}\n`],
  ])('rejects %s as the commit input', async (_description, commit) => {
    const { executeAsync } = createFetchCommitStep({ callInputs: { commit, ref: REF } });

    await expect(executeAsync()).rejects.toMatchObject({
      errorCode: 'EAS_FETCH_COMMIT_INVALID_COMMIT',
    });

    expect(fetchCommitAsync).not.toHaveBeenCalled();
  });

  it.each([
    ['a branch', 'refs/heads/main'],
    ['a tag', 'refs/tags/v1'],
    ['a replace ref', `refs/replace/${COMMIT}`],
    ['HEAD', 'HEAD'],
    ['a git option', '--stdin'],
    ['a name with a space', 'refs/eas/base name'],
  ])('rejects %s as the ref input', async (_description, ref) => {
    const { executeAsync } = createFetchCommitStep({ callInputs: { commit: COMMIT, ref } });

    await expect(executeAsync()).rejects.toMatchObject({
      errorCode: 'EAS_FETCH_COMMIT_INVALID_REF',
    });

    expect(fetchCommitAsync).not.toHaveBeenCalled();
  });

  it.each([
    ['the commit input', { ref: REF }],
    ['the ref input', { commit: COMMIT }],
  ])('rejects a call without %s', async (_description, callInputs) => {
    const { executeAsync } = createFetchCommitStep({ callInputs });

    await expect(executeAsync()).rejects.toThrow();

    expect(fetchCommitAsync).not.toHaveBeenCalled();
  });

  it.each([
    [ArchiveSourceType.URL, { type: ArchiveSourceType.URL, url: 'https://example.com/app.tar.gz' }],
    [ArchiveSourceType.PATH, { type: ArchiveSourceType.PATH, path: '/artifacts/app.tar.gz' }],
    [ArchiveSourceType.NONE, { type: ArchiveSourceType.NONE }],
  ])('rejects %s project sources', async (_type, projectArchive) => {
    const { executeAsync } = createFetchCommitStep({ projectArchive });

    await expect(executeAsync()).rejects.toMatchObject({
      errorCode: 'EAS_FETCH_COMMIT_REQUIRES_GIT_SOURCES',
    });

    expect(fetchCommitAsync).not.toHaveBeenCalled();
  });

  it('rejects a project that is not checked out', async () => {
    const { executeAsync } = createFetchCommitStep({ checkedOut: false });

    await expect(executeAsync()).rejects.toMatchObject({
      errorCode: 'EAS_FETCH_COMMIT_BEFORE_CHECKOUT',
    });

    expect(fetchCommitAsync).not.toHaveBeenCalled();
  });
});
