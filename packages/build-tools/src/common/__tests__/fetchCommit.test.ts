import { ArchiveSourceType } from '@expo/eas-build-job';
import spawn from '@expo/turtle-spawn';
import fs from 'fs-extra';
import os from 'node:os';
import path from 'node:path';

import { createMockLogger } from '../../__tests__/utils/logger';
import { fetchCommitAsync, fetchHeadHistoryAsync, shallowCloneRepositoryAsync } from '../git';

jest.unmock('fs');
jest.unmock('node:fs');
jest.unmock('fs/promises');
jest.unmock('node:fs/promises');

async function gitAsync(cwd: string, args: string[]): Promise<string> {
  const { stdout } = await spawn('git', args, { cwd });
  return stdout.trim();
}

async function commitFileAsync(cwd: string, file: string, contents: string): Promise<string> {
  await fs.writeFile(path.join(cwd, file), contents);
  await gitAsync(cwd, ['add', file]);
  await gitAsync(cwd, [
    ...['-c', 'user.name=Test', '-c', 'user.email=test@example.com'],
    ...['-c', 'commit.gpgsign=false'],
    ...['commit', '--message', `Change ${file}`],
  ]);
  return await gitAsync(cwd, ['rev-parse', 'HEAD']);
}

describe(fetchCommitAsync, () => {
  let workingDirectory: string;
  let repositoryDirectory: string;
  let baseCommit: string;
  let middleCommit: string;
  let headCommit: string;
  let sideCommit: string;

  beforeEach(async () => {
    workingDirectory = await fs.mkdtemp(path.join(os.tmpdir(), 'eas-fetch-commit-'));
    const originDirectory = path.join(workingDirectory, 'origin');
    repositoryDirectory = path.join(workingDirectory, 'project');
    await fs.mkdir(originDirectory);
    await fs.mkdir(repositoryDirectory);

    await gitAsync(originDirectory, ['init']);
    await gitAsync(originDirectory, ['config', 'uploadpack.allowAnySHA1InWant', 'true']);
    baseCommit = await commitFileAsync(originDirectory, 'changed.txt', 'one');
    middleCommit = await commitFileAsync(originDirectory, 'changed.txt', 'two');
    await gitAsync(originDirectory, ['checkout', '-b', 'side']);
    sideCommit = await commitFileAsync(originDirectory, 'side.txt', 'side');
    await gitAsync(originDirectory, ['checkout', '-']);
    headCommit = await commitFileAsync(originDirectory, 'added.txt', 'new');

    await shallowCloneRepositoryAsync({
      logger: createMockLogger(),
      archiveSource: {
        type: ArchiveSourceType.GIT,
        repositoryUrl: `file://${originDirectory}`,
        gitRef: null,
        gitCommitHash: headCommit,
      },
      destinationDirectory: repositoryDirectory,
    });
  });

  afterEach(async () => {
    await fs.remove(workingDirectory);
  });

  it('makes the changes since the commit readable with a diff of the ref and HEAD', async () => {
    await fetchCommitAsync({ commit: baseCommit, ref: 'refs/eas/base', repositoryDirectory });

    expect(await gitAsync(repositoryDirectory, ['rev-parse', 'refs/eas/base'])).toBe(baseCommit);
    expect(
      await gitAsync(repositoryDirectory, ['diff', '--name-only', 'refs/eas/base', 'HEAD'])
    ).toBe('added.txt\nchanged.txt');
    expect(await gitAsync(repositoryDirectory, ['rev-parse', 'HEAD'])).toBe(headCommit);
    expect(await gitAsync(repositoryDirectory, ['status', '--porcelain'])).toBe('');
  });

  it('fetches no history of the commit', async () => {
    await fetchCommitAsync({ commit: baseCommit, ref: 'refs/eas/base', repositoryDirectory });

    expect(await gitAsync(repositoryDirectory, ['rev-list', '--count', 'HEAD'])).toBe('1');
    await expect(
      gitAsync(repositoryDirectory, ['merge-base', 'refs/eas/base', 'HEAD'])
    ).rejects.toThrow();
  });

  it('keeps the full history when the repository already has the commit', async () => {
    await fetchHeadHistoryAsync({ depth: 0, repositoryDirectory });

    await fetchCommitAsync({ commit: middleCommit, ref: 'refs/eas/base', repositoryDirectory });

    expect(await gitAsync(repositoryDirectory, ['rev-parse', 'refs/eas/base'])).toBe(middleCommit);
    expect(await gitAsync(repositoryDirectory, ['rev-list', '--count', 'HEAD'])).toBe('3');
    expect(await gitAsync(repositoryDirectory, ['rev-parse', '--is-shallow-repository'])).toBe(
      'false'
    );
  });

  it('keeps a complete repository complete when it fetches a commit', async () => {
    await fetchHeadHistoryAsync({ depth: 0, repositoryDirectory });

    await fetchCommitAsync({ commit: sideCommit, ref: 'refs/eas/base', repositoryDirectory });

    expect(await gitAsync(repositoryDirectory, ['rev-parse', 'refs/eas/base'])).toBe(sideCommit);
    expect(await gitAsync(repositoryDirectory, ['rev-parse', '--is-shallow-repository'])).toBe(
      'false'
    );
    expect(await gitAsync(repositoryDirectory, ['merge-base', 'refs/eas/base', 'HEAD'])).toBe(
      middleCommit
    );
  });

  it('keeps the history below a commit that is above the shallow boundary', async () => {
    await fetchHeadHistoryAsync({ depth: 3, repositoryDirectory });

    await fetchCommitAsync({ commit: middleCommit, ref: 'refs/eas/base', repositoryDirectory });

    expect(await gitAsync(repositoryDirectory, ['rev-list', '--count', 'HEAD'])).toBe('3');
    expect(await gitAsync(repositoryDirectory, ['merge-base', 'refs/eas/base', 'HEAD'])).toBe(
      middleCommit
    );
  });
});
