import { ArchiveSourceType } from '@expo/eas-build-job';
import spawn from '@expo/turtle-spawn';
import fs from 'fs-extra';
import os from 'node:os';
import path from 'node:path';

import { createMockLogger } from '../../__tests__/utils/logger';
import {
  fetchAndCheckoutRefAsync,
  fetchHeadHistoryAsync,
  shallowCloneRepositoryAsync,
} from '../git';

// A mocked git cannot show which commits a fetch at a depth adds to a shallow clone.
jest.unmock('fs');
jest.unmock('node:fs');
jest.unmock('fs/promises');
jest.unmock('node:fs/promises');

async function gitAsync(cwd: string, args: string[]): Promise<string> {
  const { stdout } = await spawn('git', args, { cwd });
  return stdout.trim();
}

async function commitAsync(cwd: string, message: string): Promise<string> {
  await fs.appendFile(path.join(cwd, 'file.txt'), `${message}\n`);
  await gitAsync(cwd, ['add', 'file.txt']);
  await gitAsync(cwd, [
    ...['-c', 'user.name=Test', '-c', 'user.email=test@example.com'],
    ...['-c', 'commit.gpgsign=false'],
    ...['commit', '--message', message],
  ]);
  return await gitAsync(cwd, ['rev-parse', 'HEAD']);
}

describe('fetch depth of a shallow clone', () => {
  let workingDirectory: string;
  let originDirectory: string;
  let repositoryDirectory: string;
  let headCommit: string;

  beforeEach(async () => {
    workingDirectory = await fs.mkdtemp(path.join(os.tmpdir(), 'eas-fetch-depth-'));
    originDirectory = path.join(workingDirectory, 'origin');
    repositoryDirectory = path.join(workingDirectory, 'project');
    await fs.mkdir(originDirectory);
    await fs.mkdir(repositoryDirectory);

    await gitAsync(originDirectory, ['init', '--initial-branch', 'main']);
    // GitHub serves any reachable commit by its SHA. A local repository needs this setting for it.
    await gitAsync(originDirectory, ['config', 'uploadpack.allowAnySHA1InWant', 'true']);
    await commitAsync(originDirectory, 'one');
    await commitAsync(originDirectory, 'two');
    await commitAsync(originDirectory, 'three');
    headCommit = await commitAsync(originDirectory, 'four');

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

  it('adds the history of the checked out commit up to the depth', async () => {
    expect(await gitAsync(repositoryDirectory, ['log', '--format=%s'])).toBe('four');

    await fetchHeadHistoryAsync({ depth: 3, repositoryDirectory });

    expect(await gitAsync(repositoryDirectory, ['log', '--format=%s'])).toBe('four\nthree\ntwo');
    expect(await gitAsync(repositoryDirectory, ['rev-parse', 'HEAD'])).toBe(headCommit);
    expect(await gitAsync(repositoryDirectory, ['status', '--porcelain'])).toBe('');
  });

  it('adds the full history of the checked out commit at depth 0', async () => {
    await fetchHeadHistoryAsync({ depth: 0, repositoryDirectory });

    expect(await gitAsync(repositoryDirectory, ['log', '--format=%s'])).toBe(
      'four\nthree\ntwo\none'
    );
    expect(await gitAsync(repositoryDirectory, ['rev-parse', '--is-shallow-repository'])).toBe(
      'false'
    );
    expect(await gitAsync(repositoryDirectory, ['rev-parse', 'HEAD'])).toBe(headCommit);
    expect(await gitAsync(repositoryDirectory, ['status', '--porcelain'])).toBe('');
  });

  it('checks out a ref with its full history at depth 0', async () => {
    await gitAsync(originDirectory, ['checkout', '-b', 'feature']);
    const featureCommit = await commitAsync(originDirectory, 'five');

    await fetchAndCheckoutRefAsync({ ref: 'feature', depth: 0, repositoryDirectory });

    expect(await gitAsync(repositoryDirectory, ['log', '--format=%s'])).toBe(
      'five\nfour\nthree\ntwo\none'
    );
    expect(await gitAsync(repositoryDirectory, ['rev-parse', 'HEAD'])).toBe(featureCommit);
  });

  it('checks out a ref with its history up to the depth', async () => {
    await gitAsync(originDirectory, ['checkout', '-b', 'feature']);
    await commitAsync(originDirectory, 'five');
    const featureCommit = await commitAsync(originDirectory, 'six');

    await fetchAndCheckoutRefAsync({ ref: 'feature', depth: 3, repositoryDirectory });

    expect(await gitAsync(repositoryDirectory, ['log', '--format=%s'])).toBe('six\nfive\nfour');
    expect(await gitAsync(repositoryDirectory, ['rev-parse', 'HEAD'])).toBe(featureCommit);
    expect(await gitAsync(repositoryDirectory, ['branch', '--show-current'])).toBe('feature');
  });
});
