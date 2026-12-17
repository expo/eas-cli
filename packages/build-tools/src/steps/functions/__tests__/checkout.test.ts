import { ArchiveSourceType } from '@expo/eas-build-job';
import { bunyan } from '@expo/logger';
import { vol } from 'memfs';

import { createGlobalContextMock } from '../../../__tests__/utils/context';
import { createMockLogger } from '../../../__tests__/utils/logger';
import { fetchAndCheckoutRefAsync, fetchHeadHistoryAsync } from '../../../common/git';
import { createCheckoutBuildFunction } from '../checkout';

jest.mock('../../../common/git');

const projectSourceDirectory = '/workingdir/source';
const projectTargetDirectory = '/workingdir/project';

const GIT_PROJECT_ARCHIVE = {
  type: ArchiveSourceType.GIT,
  gitRef: 'refs/heads/main',
  gitCommitHash: '0123456789abcdef0123456789abcdef01234567',
};

function createCheckoutStep({
  logger,
  callInputs = {},
  projectArchive,
}: {
  logger?: bunyan;
  callInputs?: Record<string, unknown>;
  projectArchive: Record<string, unknown>;
}): { globalCtx: ReturnType<typeof createGlobalContextMock>; executeAsync: () => Promise<void> } {
  const globalCtx = createGlobalContextMock({
    logger,
    projectSourceDirectory,
    projectTargetDirectory,
    staticContextContent: {
      job: { projectArchive },
    },
  });
  const buildStep = createCheckoutBuildFunction().createBuildStepFromFunctionCall(globalCtx, {
    callInputs,
  });
  return { globalCtx, executeAsync: () => buildStep.executeAsync() };
}

describe(createCheckoutBuildFunction, () => {
  beforeEach(async () => {
    await vol.promises.mkdir(projectSourceDirectory, { recursive: true });
    await vol.promises.writeFile(`${projectSourceDirectory}/app.json`, '{}');
  });

  it('moves project sources to the target directory when no inputs are given', async () => {
    const logger = createMockLogger();
    jest.mocked(logger.child).mockReturnValue(logger);
    const { globalCtx, executeAsync } = createCheckoutStep({
      logger,
      projectArchive: GIT_PROJECT_ARCHIVE,
    });

    await executeAsync();

    expect(await vol.promises.readFile(`${projectTargetDirectory}/app.json`, 'utf8')).toBe('{}');
    expect(globalCtx.wasCheckedOut()).toBe(true);
    expect(logger.info).toHaveBeenCalledWith(
      expect.stringContaining('Changing default working directory to')
    );
    expect(fetchAndCheckoutRefAsync).not.toHaveBeenCalled();
    expect(fetchHeadHistoryAsync).not.toHaveBeenCalled();
  });

  it('fetches and checks out the ref for git project sources', async () => {
    const { globalCtx, executeAsync } = createCheckoutStep({
      projectArchive: GIT_PROJECT_ARCHIVE,
      callInputs: { ref: 'feature/add-icon' },
    });

    await executeAsync();

    expect(fetchAndCheckoutRefAsync).toHaveBeenCalledWith({
      ref: 'feature/add-icon',
      repositoryDirectory: projectTargetDirectory,
    });
    expect(await vol.promises.readFile(`${projectTargetDirectory}/app.json`, 'utf8')).toBe('{}');
    expect(globalCtx.wasCheckedOut()).toBe(true);
  });

  it.each([
    [ArchiveSourceType.URL, { type: ArchiveSourceType.URL, url: 'https://example.com/app.tar.gz' }],
    [ArchiveSourceType.PATH, { type: ArchiveSourceType.PATH, path: '/artifacts/app.tar.gz' }],
    [ArchiveSourceType.NONE, { type: ArchiveSourceType.NONE }],
  ])('rejects the ref input for %s project sources', async (_type, projectArchive) => {
    const { globalCtx, executeAsync } = createCheckoutStep({
      projectArchive,
      callInputs: { ref: 'feature/add-icon' },
    });

    await expect(executeAsync()).rejects.toMatchObject({
      errorCode: 'EAS_CHECKOUT_REF_REQUIRES_GIT_SOURCES',
    });

    expect(await vol.promises.readFile(`${projectSourceDirectory}/app.json`, 'utf8')).toBe('{}');
    expect(vol.existsSync(`${projectTargetDirectory}/app.json`)).toBe(false);
    expect(globalCtx.wasCheckedOut()).toBe(false);
    expect(fetchAndCheckoutRefAsync).not.toHaveBeenCalled();
  });

  it('rejects the ref input when the project is already checked out', async () => {
    const { globalCtx, executeAsync } = createCheckoutStep({
      projectArchive: GIT_PROJECT_ARCHIVE,
      callInputs: { ref: 'feature/add-icon' },
    });
    globalCtx.markAsCheckedOut();

    await expect(executeAsync()).rejects.toMatchObject({
      errorCode: 'EAS_CHECKOUT_REF_AFTER_CHECKOUT',
    });

    expect(await vol.promises.readFile(`${projectSourceDirectory}/app.json`, 'utf8')).toBe('{}');
    expect(vol.existsSync(`${projectTargetDirectory}/app.json`)).toBe(false);
    expect(fetchAndCheckoutRefAsync).not.toHaveBeenCalled();
  });

  it('fetches the history of the checked out commit at the fetch depth', async () => {
    const { globalCtx, executeAsync } = createCheckoutStep({
      projectArchive: GIT_PROJECT_ARCHIVE,
      callInputs: { fetch_depth: 5 },
    });

    await executeAsync();

    expect(fetchHeadHistoryAsync).toHaveBeenCalledWith({
      depth: 5,
      repositoryDirectory: projectTargetDirectory,
    });
    expect(fetchAndCheckoutRefAsync).not.toHaveBeenCalled();
    expect(await vol.promises.readFile(`${projectTargetDirectory}/app.json`, 'utf8')).toBe('{}');
    expect(globalCtx.wasCheckedOut()).toBe(true);
  });

  it('fetches the ref at the fetch depth', async () => {
    const { executeAsync } = createCheckoutStep({
      projectArchive: GIT_PROJECT_ARCHIVE,
      callInputs: { ref: 'feature/add-icon', fetch_depth: 5 },
    });

    await executeAsync();

    expect(fetchAndCheckoutRefAsync).toHaveBeenCalledWith({
      ref: 'feature/add-icon',
      depth: 5,
      repositoryDirectory: projectTargetDirectory,
    });
    expect(fetchHeadHistoryAsync).not.toHaveBeenCalled();
  });

  it('fetches the full history when the fetch depth is 0', async () => {
    const { executeAsync } = createCheckoutStep({
      projectArchive: GIT_PROJECT_ARCHIVE,
      callInputs: { fetch_depth: 0 },
    });

    await executeAsync();

    expect(fetchHeadHistoryAsync).toHaveBeenCalledWith({
      depth: 0,
      repositoryDirectory: projectTargetDirectory,
    });
  });

  it('fetches the full history of the ref when the fetch depth is 0', async () => {
    const { executeAsync } = createCheckoutStep({
      projectArchive: GIT_PROJECT_ARCHIVE,
      callInputs: { ref: 'feature/add-icon', fetch_depth: 0 },
    });

    await executeAsync();

    expect(fetchAndCheckoutRefAsync).toHaveBeenCalledWith({
      ref: 'feature/add-icon',
      depth: 0,
      repositoryDirectory: projectTargetDirectory,
    });
  });

  it.each([-1, 1.5])('rejects %s as the fetch_depth input', async fetchDepth => {
    const { globalCtx, executeAsync } = createCheckoutStep({
      projectArchive: GIT_PROJECT_ARCHIVE,
      callInputs: { fetch_depth: fetchDepth },
    });

    await expect(executeAsync()).rejects.toMatchObject({
      errorCode: 'EAS_CHECKOUT_INVALID_FETCH_DEPTH',
    });

    expect(vol.existsSync(`${projectTargetDirectory}/app.json`)).toBe(false);
    expect(globalCtx.wasCheckedOut()).toBe(false);
    expect(fetchHeadHistoryAsync).not.toHaveBeenCalled();
  });

  it.each([
    [ArchiveSourceType.URL, { type: ArchiveSourceType.URL, url: 'https://example.com/app.tar.gz' }],
    [ArchiveSourceType.PATH, { type: ArchiveSourceType.PATH, path: '/artifacts/app.tar.gz' }],
    [ArchiveSourceType.NONE, { type: ArchiveSourceType.NONE }],
  ])('rejects the fetch_depth input for %s project sources', async (_type, projectArchive) => {
    const { globalCtx, executeAsync } = createCheckoutStep({
      projectArchive,
      callInputs: { fetch_depth: 5 },
    });

    await expect(executeAsync()).rejects.toMatchObject({
      errorCode: 'EAS_CHECKOUT_FETCH_DEPTH_REQUIRES_GIT_SOURCES',
    });

    expect(await vol.promises.readFile(`${projectSourceDirectory}/app.json`, 'utf8')).toBe('{}');
    expect(vol.existsSync(`${projectTargetDirectory}/app.json`)).toBe(false);
    expect(globalCtx.wasCheckedOut()).toBe(false);
    expect(fetchHeadHistoryAsync).not.toHaveBeenCalled();
  });

  it('rejects the fetch_depth input when the project is already checked out', async () => {
    const { globalCtx, executeAsync } = createCheckoutStep({
      projectArchive: GIT_PROJECT_ARCHIVE,
      callInputs: { fetch_depth: 5 },
    });
    globalCtx.markAsCheckedOut();

    await expect(executeAsync()).rejects.toMatchObject({
      errorCode: 'EAS_CHECKOUT_FETCH_DEPTH_AFTER_CHECKOUT',
    });

    expect(await vol.promises.readFile(`${projectSourceDirectory}/app.json`, 'utf8')).toBe('{}');
    expect(fetchHeadHistoryAsync).not.toHaveBeenCalled();
  });
});
