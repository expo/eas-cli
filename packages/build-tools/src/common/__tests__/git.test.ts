import { SystemError, UserError } from '@expo/eas-build-job';
import spawn from '@expo/turtle-spawn';
import { vol } from 'memfs';

import {
  configureGlobalGitIdentityAsync,
  fetchAndCheckoutRefAsync,
  fetchCommitAsync,
  fetchHeadHistoryAsync,
  isCommitHash,
  isCustomRefName,
  stripRepositoryCredentialsAsync,
} from '../git';

jest.mock('@expo/turtle-spawn');

const repositoryDirectory = '/repo';

describe(fetchAndCheckoutRefAsync, () => {
  beforeEach(async () => {
    await vol.promises.mkdir(`${repositoryDirectory}/.git`, { recursive: true });
  });

  it('fetches and checks out a qualified branch ref', async () => {
    await fetchAndCheckoutRefAsync({
      ref: 'refs/heads/feature/add-icon',
      repositoryDirectory,
    });

    expect(spawn).toHaveBeenNthCalledWith(
      1,
      'git',
      ['fetch', 'origin', '--depth', '1', '--no-tags', 'refs/heads/feature/add-icon'],
      { cwd: repositoryDirectory }
    );
    expect(spawn).toHaveBeenNthCalledWith(
      2,
      'git',
      ['checkout', '-B', 'feature/add-icon', 'FETCH_HEAD'],
      { cwd: repositoryDirectory }
    );
    expect(spawn).toHaveBeenCalledTimes(2);
  });

  it('fetches and checks out a bare branch name', async () => {
    await fetchAndCheckoutRefAsync({
      ref: 'feature/add-icon',
      repositoryDirectory,
    });

    expect(spawn).toHaveBeenNthCalledWith(
      1,
      'git',
      ['fetch', 'origin', '--depth', '1', '--no-tags', 'feature/add-icon'],
      { cwd: repositoryDirectory }
    );
    expect(spawn).toHaveBeenNthCalledWith(
      2,
      'git',
      ['checkout', '-B', 'feature/add-icon', 'FETCH_HEAD'],
      { cwd: repositoryDirectory }
    );
  });

  it('does not qualify a bare name containing "heads/" mid-path', async () => {
    await fetchAndCheckoutRefAsync({
      ref: 'docs/heads/update',
      repositoryDirectory,
    });

    expect(spawn).toHaveBeenNthCalledWith(
      1,
      'git',
      ['fetch', 'origin', '--depth', '1', '--no-tags', 'docs/heads/update'],
      { cwd: repositoryDirectory }
    );
    expect(spawn).toHaveBeenNthCalledWith(
      2,
      'git',
      ['checkout', '-B', 'docs/heads/update', 'FETCH_HEAD'],
      { cwd: repositoryDirectory }
    );
  });

  it('checks out a tag ref and recreates the tag', async () => {
    await fetchAndCheckoutRefAsync({
      ref: 'refs/tags/v1.2.3',
      repositoryDirectory,
    });

    expect(spawn).toHaveBeenNthCalledWith(
      1,
      'git',
      ['fetch', 'origin', '--depth', '1', '--no-tags', 'refs/tags/v1.2.3'],
      { cwd: repositoryDirectory }
    );
    expect(spawn).toHaveBeenNthCalledWith(2, 'git', ['checkout', 'FETCH_HEAD'], {
      cwd: repositoryDirectory,
    });
    expect(spawn).toHaveBeenNthCalledWith(3, 'git', ['tag', '--force', 'v1.2.3'], {
      cwd: repositoryDirectory,
    });
  });

  it.each([
    ['SHA-1', '0123456789abcdef0123456789abcdef01234567'],
    ['SHA-256', '0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef'],
  ])('checks out a bare %s commit hash as detached HEAD', async (_format, sha) => {
    await fetchAndCheckoutRefAsync({
      ref: sha,
      repositoryDirectory,
    });

    expect(spawn).toHaveBeenNthCalledWith(
      1,
      'git',
      ['fetch', 'origin', '--depth', '1', '--no-tags', sha],
      { cwd: repositoryDirectory }
    );
    expect(spawn).toHaveBeenNthCalledWith(2, 'git', ['checkout', 'FETCH_HEAD'], {
      cwd: repositoryDirectory,
    });
    expect(spawn).toHaveBeenCalledTimes(2);
  });

  it('fetches the ref at the given depth', async () => {
    await fetchAndCheckoutRefAsync({
      ref: 'refs/heads/feature/add-icon',
      depth: 5,
      repositoryDirectory,
    });

    expect(spawn).toHaveBeenNthCalledWith(
      1,
      'git',
      ['fetch', 'origin', '--depth', '5', '--no-tags', 'refs/heads/feature/add-icon'],
      { cwd: repositoryDirectory }
    );
  });

  it('fetches the full history of the ref at depth 0', async () => {
    await fetchAndCheckoutRefAsync({
      ref: 'refs/heads/feature/add-icon',
      depth: 0,
      repositoryDirectory,
    });

    expect(spawn).toHaveBeenNthCalledWith(
      1,
      'git',
      ['fetch', 'origin', '--unshallow', '--no-tags', 'refs/heads/feature/add-icon'],
      { cwd: repositoryDirectory }
    );
  });

  it('throws when the directory is not a git repository', async () => {
    await vol.promises.mkdir('/not-a-repo', { recursive: true });

    await expect(
      fetchAndCheckoutRefAsync({
        ref: 'main',
        repositoryDirectory: '/not-a-repo',
      })
    ).rejects.toMatchObject({ errorCode: 'EAS_CHECKOUT_NOT_A_GIT_REPOSITORY' });

    expect(spawn).not.toHaveBeenCalled();
  });

  it('wraps git errors in a UserError without relaying git output', async () => {
    const gitError = Object.assign(new Error('git exited with non-zero code: 128'), {
      stderr:
        "fatal: unable to access 'https://x-access-token:ghs_secret123@github.com/expo/app.git/': The requested URL returned error: 403",
    });
    jest.mocked(spawn).mockRejectedValueOnce(gitError);

    const promise = fetchAndCheckoutRefAsync({ ref: 'main', repositoryDirectory });

    await expect(promise).rejects.toBeInstanceOf(UserError);
    await expect(promise).rejects.toMatchObject({
      errorCode: 'EAS_CHECKOUT_FAILED_TO_CHECKOUT_REF',
      cause: gitError,
    });
    const error = await promise.catch(err => err);
    expect(error.message).toContain('Failed to fetch and check out ref "main"');
    expect(error.message).not.toContain('ghs_secret123');
  });
});

describe(fetchHeadHistoryAsync, () => {
  const headCommit = '0123456789abcdef0123456789abcdef01234567';

  beforeEach(async () => {
    await vol.promises.mkdir(`${repositoryDirectory}/.git`, { recursive: true });
  });

  it('fetches the checked out commit at the given depth', async () => {
    jest.mocked(spawn).mockResolvedValueOnce({ stdout: `${headCommit}\n` } as never);

    await fetchHeadHistoryAsync({ depth: 5, repositoryDirectory });

    expect(spawn).toHaveBeenNthCalledWith(1, 'git', ['rev-parse', 'HEAD'], {
      cwd: repositoryDirectory,
    });
    expect(spawn).toHaveBeenNthCalledWith(
      2,
      'git',
      ['fetch', 'origin', '--depth', '5', '--no-tags', headCommit],
      { cwd: repositoryDirectory }
    );
    expect(spawn).toHaveBeenCalledTimes(2);
  });

  it('fetches the full history of the checked out commit at depth 0', async () => {
    jest.mocked(spawn).mockResolvedValueOnce({ stdout: `${headCommit}\n` } as never);

    await fetchHeadHistoryAsync({ depth: 0, repositoryDirectory });

    expect(spawn).toHaveBeenNthCalledWith(
      2,
      'git',
      ['fetch', 'origin', '--unshallow', '--no-tags', headCommit],
      { cwd: repositoryDirectory }
    );
  });

  it('throws when the directory is not a git repository', async () => {
    await vol.promises.mkdir('/not-a-repo', { recursive: true });

    await expect(
      fetchHeadHistoryAsync({ depth: 5, repositoryDirectory: '/not-a-repo' })
    ).rejects.toMatchObject({ errorCode: 'EAS_CHECKOUT_NOT_A_GIT_REPOSITORY' });

    expect(spawn).not.toHaveBeenCalled();
  });

  it('wraps git errors in a UserError without relaying git output', async () => {
    const gitError = Object.assign(new Error('git exited with non-zero code: 128'), {
      stderr:
        "fatal: unable to access 'https://x-access-token:ghs_secret123@github.com/expo/app.git/': The requested URL returned error: 403",
    });
    jest
      .mocked(spawn)
      .mockResolvedValueOnce({ stdout: `${headCommit}\n` } as never)
      .mockRejectedValueOnce(gitError);

    const promise = fetchHeadHistoryAsync({ depth: 5, repositoryDirectory });

    await expect(promise).rejects.toBeInstanceOf(UserError);
    await expect(promise).rejects.toMatchObject({
      errorCode: 'EAS_CHECKOUT_FAILED_TO_FETCH_HISTORY',
      cause: gitError,
    });
    const error = await promise.catch(err => err);
    expect(error.message).toContain('fetch_depth: 5');
    expect(error.message).not.toContain('ghs_secret123');
  });
});

describe(fetchCommitAsync, () => {
  const commit = '89abcdef0123456789abcdef0123456789abcdef';
  const ref = 'refs/eas/base';

  beforeEach(async () => {
    await vol.promises.mkdir(`${repositoryDirectory}/.git`, { recursive: true });
  });

  const catFileArgs = ['cat-file', '-e', `${commit}^{commit}`];
  const isShallowArgs = ['rev-parse', '--is-shallow-repository'];
  const missingCommitError = new Error('git exited with non-zero code: 128');

  it('fetches a commit that a shallow repository does not have at depth 1 and points the ref at it', async () => {
    jest
      .mocked(spawn)
      .mockRejectedValueOnce(missingCommitError)
      .mockResolvedValueOnce({ stdout: 'true\n' } as never);

    await fetchCommitAsync({ commit, ref, repositoryDirectory });

    expect(spawn).toHaveBeenNthCalledWith(1, 'git', catFileArgs, { cwd: repositoryDirectory });
    expect(spawn).toHaveBeenNthCalledWith(2, 'git', isShallowArgs, { cwd: repositoryDirectory });
    expect(spawn).toHaveBeenNthCalledWith(
      3,
      'git',
      ['fetch', 'origin', '--depth', '1', '--no-tags', commit],
      { cwd: repositoryDirectory }
    );
    expect(spawn).toHaveBeenNthCalledWith(4, 'git', ['update-ref', ref, commit], {
      cwd: repositoryDirectory,
    });
    expect(spawn).toHaveBeenCalledTimes(4);
  });

  it('fetches a commit that a complete repository does not have without a depth', async () => {
    jest
      .mocked(spawn)
      .mockRejectedValueOnce(missingCommitError)
      .mockResolvedValueOnce({ stdout: 'false\n' } as never);

    await fetchCommitAsync({ commit, ref, repositoryDirectory });

    expect(spawn).toHaveBeenNthCalledWith(3, 'git', ['fetch', 'origin', '--no-tags', commit], {
      cwd: repositoryDirectory,
    });
    expect(spawn).toHaveBeenNthCalledWith(4, 'git', ['update-ref', ref, commit], {
      cwd: repositoryDirectory,
    });
    expect(spawn).toHaveBeenCalledTimes(4);
  });

  it('does not fetch a commit that the repository already has', async () => {
    await fetchCommitAsync({ commit, ref, repositoryDirectory });

    expect(spawn).toHaveBeenNthCalledWith(1, 'git', catFileArgs, { cwd: repositoryDirectory });
    expect(spawn).toHaveBeenNthCalledWith(2, 'git', ['update-ref', ref, commit], {
      cwd: repositoryDirectory,
    });
    expect(spawn).toHaveBeenCalledTimes(2);
  });

  it('throws when the directory is not a git repository', async () => {
    await vol.promises.mkdir('/not-a-repo', { recursive: true });

    await expect(
      fetchCommitAsync({ commit, ref, repositoryDirectory: '/not-a-repo' })
    ).rejects.toMatchObject({ errorCode: 'EAS_FETCH_COMMIT_NOT_A_GIT_REPOSITORY' });

    expect(spawn).not.toHaveBeenCalled();
  });

  it('wraps git errors in a UserError without relaying git output', async () => {
    const gitError = Object.assign(new Error('git exited with non-zero code: 128'), {
      stderr:
        "fatal: unable to access 'https://x-access-token:ghs_secret123@github.com/expo/app.git/': The requested URL returned error: 403",
    });
    jest
      .mocked(spawn)
      .mockRejectedValueOnce(missingCommitError)
      .mockResolvedValueOnce({ stdout: 'true\n' } as never)
      .mockRejectedValueOnce(gitError);

    const promise = fetchCommitAsync({ commit, ref, repositoryDirectory });

    await expect(promise).rejects.toBeInstanceOf(UserError);
    await expect(promise).rejects.toMatchObject({
      errorCode: 'EAS_FETCH_COMMIT_FAILED_TO_FETCH',
      cause: gitError,
    });
    const error = await promise.catch(err => err);
    expect(error.message).toContain(`Failed to fetch commit ${commit}`);
    expect(error.message).not.toContain('ghs_secret123');
    expect(spawn).toHaveBeenCalledTimes(3);
  });

  it('reports a ref that git cannot write separately from a failed fetch', async () => {
    const gitError = new Error('git exited with non-zero code: 128');
    jest
      .mocked(spawn)
      .mockRejectedValueOnce(missingCommitError)
      .mockResolvedValueOnce({ stdout: 'true\n' } as never)
      .mockResolvedValueOnce({} as Awaited<ReturnType<typeof spawn>>)
      .mockRejectedValueOnce(gitError);

    const promise = fetchCommitAsync({ commit, ref, repositoryDirectory });

    await expect(promise).rejects.toBeInstanceOf(UserError);
    await expect(promise).rejects.toMatchObject({
      errorCode: 'EAS_FETCH_COMMIT_FAILED_TO_WRITE_REF',
      cause: gitError,
    });
  });
});

describe(isCommitHash, () => {
  it.each([
    [true, '0123456789abcdef0123456789abcdef01234567'],
    [true, '0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef'],
    [false, '0123456789ABCDEF0123456789ABCDEF01234567'],
    [false, '0123456789abcdef'],
    [false, '0123456789abcdef0123456789abcdef01234567\n'],
    [false, 'main'],
    [false, ''],
  ])('returns %s for %j', (expected, value) => {
    expect(isCommitHash(value)).toBe(expected);
  });
});

describe(isCustomRefName, () => {
  it.each([
    [true, 'refs/eas/base'],
    [true, 'refs/my-tool/pull-request/base-1'],
    [false, 'refs/eas'],
    [false, 'refs/heads/main'],
    [false, 'refs/tags/v1'],
    [false, 'refs/remotes/origin/main'],
    [false, 'refs/replace/0123456789abcdef0123456789abcdef01234567'],
    [false, 'refs/notes/commits'],
    [false, 'HEAD'],
    [false, 'eas/base'],
    [false, '--stdin'],
    [false, 'refs/eas/Base'],
    [false, 'refs/eas/base.lock'],
    [false, 'refs/eas/../heads/main'],
    [false, 'refs/eas//base'],
    [false, 'refs/eas/base/'],
    [false, 'refs/eas/base name'],
    [false, 'refs/eas/`base`'],
    [false, 'refs/eas/base\n'],
    [false, `refs/eas/${'a'.repeat(200)}`],
    [false, ''],
  ])('returns %s for %j', (expected, value) => {
    expect(isCustomRefName(value)).toBe(expected);
  });
});

describe(stripRepositoryCredentialsAsync, () => {
  const token = 'ghs_secret123';

  function mockRemoteUrl(url: string): void {
    jest.mocked(spawn).mockResolvedValueOnce({ stdout: `${url}\n` } as never);
  }

  it('strips the token from the origin remote', async () => {
    mockRemoteUrl(`https://x-access-token:${token}@github.com/expo/app.git`);

    await stripRepositoryCredentialsAsync({ repositoryDirectory });

    expect(spawn).toHaveBeenNthCalledWith(1, 'git', ['remote', 'get-url', 'origin'], {
      cwd: repositoryDirectory,
    });
    expect(spawn).toHaveBeenNthCalledWith(
      2,
      'git',
      ['remote', 'set-url', 'origin', 'https://github.com/expo/app.git'],
      { cwd: repositoryDirectory }
    );
    expect(spawn).toHaveBeenCalledTimes(2);
  });

  it('keeps the host and port of a GitHub Enterprise remote', async () => {
    mockRemoteUrl(`https://x-access-token:${token}@ghe.example.com:8443/org/app.git`);

    await stripRepositoryCredentialsAsync({ repositoryDirectory });

    expect(spawn).toHaveBeenNthCalledWith(
      2,
      'git',
      ['remote', 'set-url', 'origin', 'https://ghe.example.com:8443/org/app.git'],
      { cwd: repositoryDirectory }
    );
  });

  it('does nothing when the origin remote carries no credentials', async () => {
    mockRemoteUrl('https://github.com/expo/app.git');

    await stripRepositoryCredentialsAsync({ repositoryDirectory });

    expect(spawn).toHaveBeenCalledTimes(1);
  });

  it('throws when the remote URL cannot be rewritten', async () => {
    mockRemoteUrl(`https://x-access-token:${token}@github.com/expo/app.git`);
    const gitError = Object.assign(new Error('git exited with non-zero code: 128'), {
      stderr: "fatal: No such remote 'origin'",
    });
    jest.mocked(spawn).mockRejectedValueOnce(gitError);

    const promise = stripRepositoryCredentialsAsync({ repositoryDirectory });

    await expect(promise).rejects.toBeInstanceOf(SystemError);
    await expect(promise).rejects.toMatchObject({ cause: gitError });
    const error = await promise.catch(err => err);
    expect(error.message).not.toContain(token);
  });
});

describe(configureGlobalGitIdentityAsync, () => {
  it('writes the name and the email to the global git config with the given env', async () => {
    const env = { HOME: '/home/expo' };

    await configureGlobalGitIdentityAsync({
      name: 'example[bot]',
      email: '1+example[bot]@users.noreply.github.com',
      env,
    });

    expect(spawn).toHaveBeenCalledTimes(2);
    expect(spawn).toHaveBeenNthCalledWith(
      1,
      'git',
      ['config', '--global', 'user.name', 'example[bot]'],
      { env }
    );
    expect(spawn).toHaveBeenNthCalledWith(
      2,
      'git',
      ['config', '--global', 'user.email', '1+example[bot]@users.noreply.github.com'],
      { env }
    );
  });

  it('rejects when git config fails', async () => {
    const error = new Error('git config failed');
    jest.mocked(spawn).mockRejectedValueOnce(error);

    await expect(
      configureGlobalGitIdentityAsync({ name: 'example[bot]', email: 'bot@example.com', env: {} })
    ).rejects.toBe(error);
  });
});
