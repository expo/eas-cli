import { SystemError, UserError } from '@expo/eas-build-job';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

import { createMockLogger } from '../../../__tests__/utils/logger';
import {
  parseSandboxBundleHeads,
  pushSandboxBundleBranchAsync,
  selectSandboxBundleHead,
} from '../sandboxBranchPush';

// These tests run git on real repositories in a temporary directory.
jest.unmock('fs');
jest.unmock('node:fs');
jest.unmock('fs/promises');
jest.unmock('node:fs/promises');

const GIT_ENV = {
  ...process.env,
  GIT_CONFIG_GLOBAL: '/dev/null',
  GIT_CONFIG_NOSYSTEM: '1',
  GIT_AUTHOR_NAME: 'Test Agent',
  GIT_AUTHOR_EMAIL: 'agent@example.com',
  GIT_COMMITTER_NAME: 'Test Agent',
  GIT_COMMITTER_EMAIL: 'agent@example.com',
};

function git(cwd: string, ...args: string[]): string {
  return execFileSync('git', args, {
    cwd,
    env: GIT_ENV,
    encoding: 'utf8',
    stdio: ['ignore', 'pipe', 'pipe'],
  }).trim();
}

function commitFile(repository: string, file: string, content: string): string {
  fs.mkdirSync(path.dirname(path.join(repository, file)), { recursive: true });
  fs.writeFileSync(path.join(repository, file), content);
  git(repository, 'add', '--all');
  git(repository, 'commit', '--quiet', '--message', `Change ${file}`);
  return git(repository, 'rev-parse', 'HEAD');
}

function createBundle(repository: string, name: string, ...revisions: string[]): string {
  const bundlePath = path.join(path.dirname(repository), name);
  git(repository, 'bundle', 'create', '--quiet', bundlePath, ...revisions);
  return bundlePath;
}

/**
 * A remote with one commit on `main`, and a sandbox repository that is on the new branch
 * `fix/crash` at that commit.
 */
function createFixture(): {
  remote: string;
  repositoryUrl: string;
  sandbox: string;
  baseCommitHash: string;
} {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'sandbox-branch-push-test-'));
  fixtureRoots.push(root);
  const remote = path.join(root, 'remote.git');
  git(root, 'init', '--quiet', '--bare', '--initial-branch=main', remote);
  git(remote, 'config', 'uploadpack.allowAnySHA1InWant', 'true');

  const sandbox = path.join(root, 'sandbox');
  git(root, 'init', '--quiet', '--initial-branch=main', sandbox);
  commitFile(sandbox, '.github/workflows/ci.yml', 'name: CI\n');
  const baseCommitHash = commitFile(sandbox, 'README.md', 'base\n');
  git(sandbox, 'push', '--quiet', remote, 'main');
  git(sandbox, 'checkout', '--quiet', '-b', 'fix/crash');

  return { remote, repositoryUrl: `file://${remote}`, sandbox, baseCommitHash };
}

function listRemoteBranches(remote: string): Record<string, string> {
  return Object.fromEntries(
    git(remote, 'for-each-ref', '--format=%(refname:short) %(objectname)', 'refs/heads')
      .split('\n')
      .map(line => line.split(' '))
  );
}

async function expectUserErrorAsync(promise: Promise<unknown>, errorCode: string): Promise<void> {
  const error = await promise.then(
    () => null,
    (reason: unknown) => reason
  );
  expect(error).toBeInstanceOf(UserError);
  expect((error as UserError).errorCode).toBe(errorCode);
}

const fixtureRoots: string[] = [];
const logger = createMockLogger();

afterEach(() => {
  for (const root of fixtureRoots.splice(0)) {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

describe(pushSandboxBundleBranchAsync, () => {
  it('creates the branch from a bundle of the commits after the base', async () => {
    const { remote, repositoryUrl, sandbox, baseCommitHash } = createFixture();
    const headCommitHash = commitFile(sandbox, 'README.md', 'fixed\n');
    const bundlePath = createBundle(sandbox, 'fix.bundle', `${baseCommitHash}..fix/crash`);

    const result = await pushSandboxBundleBranchAsync({
      logger,
      bundlePath,
      repositoryUrl,
      baseCommitHash,
      branch: 'agent/fix-crash',
    });

    expect(result).toEqual({ commitSha: headCommitHash, operation: 'created' });
    // The branch name of the bundle does not reach the remote.
    expect(listRemoteBranches(remote)).toEqual({
      main: baseCommitHash,
      'agent/fix-crash': headCommitHash,
    });
  });

  it('creates the branch from a bundle with the complete history of a shallow clone', async () => {
    const { remote, repositoryUrl, baseCommitHash } = createFixture();
    const shallowClone = path.join(path.dirname(remote), 'shallow');
    git(path.dirname(remote), 'init', '--quiet', '--initial-branch=fix/crash', shallowClone);
    git(shallowClone, 'fetch', '--quiet', '--depth', '1', repositoryUrl, baseCommitHash);
    git(shallowClone, 'reset', '--quiet', '--hard', 'FETCH_HEAD');
    const headCommitHash = commitFile(shallowClone, 'README.md', 'fixed\n');
    const bundlePath = createBundle(shallowClone, 'fix.bundle', 'fix/crash');

    const result = await pushSandboxBundleBranchAsync({
      logger,
      bundlePath,
      repositoryUrl,
      baseCommitHash,
      branch: 'agent/fix-crash',
    });

    expect(result).toEqual({ commitSha: headCommitHash, operation: 'created' });
    expect(listRemoteBranches(remote)['agent/fix-crash']).toBe(headCommitHash);
  });

  it('succeeds without a change when the branch is already at the bundle head', async () => {
    const { remote, repositoryUrl, sandbox, baseCommitHash } = createFixture();
    const headCommitHash = commitFile(sandbox, 'README.md', 'fixed\n');
    const bundlePath = createBundle(sandbox, 'fix.bundle', `${baseCommitHash}..fix/crash`);
    const params = { logger, bundlePath, repositoryUrl, baseCommitHash, branch: 'agent/fix-crash' };
    await pushSandboxBundleBranchAsync(params);

    const result = await pushSandboxBundleBranchAsync(params);

    expect(result).toEqual({ commitSha: headCommitHash, operation: 'unchanged' });
    expect(listRemoteBranches(remote)['agent/fix-crash']).toBe(headCommitHash);
  });

  it('does not fast-forward a branch that already exists', async () => {
    const { remote, repositoryUrl, sandbox, baseCommitHash } = createFixture();
    commitFile(sandbox, 'README.md', 'fixed\n');
    const bundlePath = createBundle(sandbox, 'fix.bundle', `${baseCommitHash}..fix/crash`);
    git(remote, 'branch', 'agent/fix-crash', baseCommitHash);

    await expectUserErrorAsync(
      pushSandboxBundleBranchAsync({
        logger,
        bundlePath,
        repositoryUrl,
        baseCommitHash,
        branch: 'agent/fix-crash',
      }),
      'EAS_PUSH_SANDBOX_BRANCH_BRANCH_EXISTS'
    );

    expect(listRemoteBranches(remote)['agent/fix-crash']).toBe(baseCommitHash);
  });

  it('pushes the head that `ref` names when the bundle has more than one', async () => {
    const { remote, repositoryUrl, sandbox, baseCommitHash } = createFixture();
    const crashCommitHash = commitFile(sandbox, 'README.md', 'fixed\n');
    git(sandbox, 'checkout', '--quiet', '-b', 'fix/typo', baseCommitHash);
    commitFile(sandbox, 'README.md', 'typo\n');
    const bundlePath = createBundle(
      sandbox,
      'fix.bundle',
      `${baseCommitHash}..fix/crash`,
      `${baseCommitHash}..fix/typo`
    );
    const params = { logger, bundlePath, repositoryUrl, baseCommitHash, branch: 'agent/fix' };

    await expectUserErrorAsync(
      pushSandboxBundleBranchAsync(params),
      'EAS_PUSH_SANDBOX_BRANCH_AMBIGUOUS_HEAD'
    );
    const result = await pushSandboxBundleBranchAsync({ ...params, ref: 'fix/crash' });

    expect(result).toEqual({ commitSha: crashCommitHash, operation: 'created' });
    expect(listRemoteBranches(remote)).toEqual({
      main: baseCommitHash,
      'agent/fix': crashCommitHash,
    });
  });

  it('rejects a file that is not a git bundle', async () => {
    const { remote, repositoryUrl, baseCommitHash } = createFixture();
    const bundlePath = path.join(path.dirname(remote), 'fix.bundle');
    fs.writeFileSync(bundlePath, 'not a bundle');

    await expectUserErrorAsync(
      pushSandboxBundleBranchAsync({
        logger,
        bundlePath,
        repositoryUrl,
        baseCommitHash,
        branch: 'agent/fix',
      }),
      'EAS_PUSH_SANDBOX_BRANCH_NOT_A_BUNDLE'
    );
  });

  it('rejects a bundle that needs commits that are not in the base commit', async () => {
    const { remote, repositoryUrl, sandbox, baseCommitHash } = createFixture();
    const unpushedCommitHash = commitFile(sandbox, 'README.md', 'not pushed\n');
    commitFile(sandbox, 'README.md', 'fixed\n');
    const bundlePath = createBundle(sandbox, 'fix.bundle', `${unpushedCommitHash}..fix/crash`);

    await expectUserErrorAsync(
      pushSandboxBundleBranchAsync({
        logger,
        bundlePath,
        repositoryUrl,
        baseCommitHash,
        branch: 'agent/fix',
      }),
      'EAS_PUSH_SANDBOX_BRANCH_INVALID_BUNDLE'
    );
    expect(listRemoteBranches(remote)).toEqual({ main: baseCommitHash });
  });

  it('rejects a head that does not descend from the base commit', async () => {
    const { remote, repositoryUrl, sandbox, baseCommitHash } = createFixture();
    git(sandbox, 'checkout', '--quiet', '--orphan', 'unrelated');
    commitFile(sandbox, 'README.md', 'unrelated\n');
    const bundlePath = createBundle(sandbox, 'fix.bundle', 'unrelated');

    await expectUserErrorAsync(
      pushSandboxBundleBranchAsync({
        logger,
        bundlePath,
        repositoryUrl,
        baseCommitHash,
        branch: 'agent/fix',
      }),
      'EAS_PUSH_SANDBOX_BRANCH_NOT_BASED_ON_BASE_COMMIT'
    );
    expect(listRemoteBranches(remote)).toEqual({ main: baseCommitHash });
  });

  it('rejects a bundle whose head is the base commit', async () => {
    const { repositoryUrl, sandbox, baseCommitHash } = createFixture();
    const bundlePath = createBundle(sandbox, 'fix.bundle', 'fix/crash');

    await expectUserErrorAsync(
      pushSandboxBundleBranchAsync({
        logger,
        bundlePath,
        repositoryUrl,
        baseCommitHash,
        branch: 'agent/fix',
      }),
      'EAS_PUSH_SANDBOX_BRANCH_NO_COMMITS'
    );
  });

  it.each([
    ['adds a workflow file', '.github/workflows/release.yml'],
    ['changes a workflow file', '.github/workflows/ci.yml'],
  ])(
    'rejects a bundle in which a commit %s, also when a later commit reverts it',
    async (_, file) => {
      const { remote, repositoryUrl, sandbox, baseCommitHash } = createFixture();
      commitFile(sandbox, file, 'name: Changed\n');
      git(sandbox, 'revert', '--no-edit', 'HEAD');
      commitFile(sandbox, 'README.md', 'fixed\n');
      const bundlePath = createBundle(sandbox, 'fix.bundle', `${baseCommitHash}..fix/crash`);

      const error = await pushSandboxBundleBranchAsync({
        logger,
        bundlePath,
        repositoryUrl,
        baseCommitHash,
        branch: 'agent/fix',
      }).catch((reason: unknown) => reason);

      expect(error).toBeInstanceOf(UserError);
      expect((error as UserError).errorCode).toBe('EAS_PUSH_SANDBOX_BRANCH_WORKFLOW_FILES_CHANGED');
      expect((error as UserError).message).toContain(file);
      expect(listRemoteBranches(remote)).toEqual({ main: baseCommitHash });
    }
  );

  it.each([
    ['at the root of the repository', '.eas/workflows/deploy.yml'],
    ['in a project directory', 'apps/mobile/.eas/workflows/deploy.yml'],
  ])(
    'rejects a bundle in which a commit adds an EAS workflow file %s, also when a later commit reverts it',
    async (_, file) => {
      const { remote, repositoryUrl, sandbox, baseCommitHash } = createFixture();
      commitFile(sandbox, file, 'name: Deploy\n');
      git(sandbox, 'revert', '--no-edit', 'HEAD');
      commitFile(sandbox, 'README.md', 'fixed\n');
      const bundlePath = createBundle(sandbox, 'fix.bundle', `${baseCommitHash}..fix/crash`);

      const error = await pushSandboxBundleBranchAsync({
        logger,
        bundlePath,
        repositoryUrl,
        baseCommitHash,
        branch: 'agent/fix',
      }).catch((reason: unknown) => reason);

      expect(error).toBeInstanceOf(UserError);
      expect((error as UserError).errorCode).toBe(
        'EAS_PUSH_SANDBOX_BRANCH_EAS_WORKFLOW_FILES_CHANGED'
      );
      expect((error as UserError).message).toContain(file);
      expect(listRemoteBranches(remote)).toEqual({ main: baseCommitHash });
    }
  );

  it('rejects a bundle that replaces the EAS workflows directory with a symbolic link', async () => {
    const { remote, repositoryUrl, sandbox, baseCommitHash } = createFixture();
    commitFile(sandbox, 'ci/deploy.yml', 'name: Deploy\n');
    fs.mkdirSync(path.join(sandbox, '.eas'));
    fs.symlinkSync('../ci', path.join(sandbox, '.eas', 'workflows'));
    git(sandbox, 'add', '--all');
    git(sandbox, 'commit', '--quiet', '--message', 'Link the workflows directory');
    const bundlePath = createBundle(sandbox, 'fix.bundle', `${baseCommitHash}..fix/crash`);

    await expectUserErrorAsync(
      pushSandboxBundleBranchAsync({
        logger,
        bundlePath,
        repositoryUrl,
        baseCommitHash,
        branch: 'agent/fix',
      }),
      'EAS_PUSH_SANDBOX_BRANCH_EAS_WORKFLOW_FILES_CHANGED'
    );
    expect(listRemoteBranches(remote)).toEqual({ main: baseCommitHash });
  });

  it('pushes a bundle that changes files with paths similar to workflow directories', async () => {
    const { remote, repositoryUrl, sandbox, baseCommitHash } = createFixture();
    commitFile(sandbox, '.eas/build/custom.yml', 'build:\n');
    commitFile(sandbox, 'docs/.eas/workflows.md', 'docs\n');
    commitFile(sandbox, 'docs/eas/workflows/deploy.yml', 'name: Example\n');
    const headCommitHash = commitFile(
      sandbox,
      'templates/.github/workflows/ci.yml',
      'name: Template\n'
    );
    const bundlePath = createBundle(sandbox, 'fix.bundle', `${baseCommitHash}..fix/crash`);

    await pushSandboxBundleBranchAsync({
      logger,
      bundlePath,
      repositoryUrl,
      baseCommitHash,
      branch: 'agent/fix',
    });

    expect(listRemoteBranches(remote)).toEqual({
      'agent/fix': headCommitHash,
      main: baseCommitHash,
    });
  });

  it('pushes a bundle in which each changed file matches a pattern of `allowedPaths`', async () => {
    const { remote, repositoryUrl, sandbox, baseCommitHash } = createFixture();
    commitFile(sandbox, 'src/screens/Home.tsx', 'export {};\n');
    commitFile(sandbox, 'src/.env.example', 'API_URL=\n');
    commitFile(sandbox, 'packages/ui/index.ts', 'export {};\n');
    const headCommitHash = commitFile(sandbox, 'README.md', 'fixed\n');
    const bundlePath = createBundle(sandbox, 'fix.bundle', `${baseCommitHash}..fix/crash`);

    await pushSandboxBundleBranchAsync({
      logger,
      bundlePath,
      repositoryUrl,
      baseCommitHash,
      branch: 'agent/fix',
      allowedPaths: ['src/**', 'packages/*/index.ts', '*.md'],
    });

    expect(listRemoteBranches(remote)).toEqual({
      'agent/fix': headCommitHash,
      main: baseCommitHash,
    });
  });

  it.each([
    ['is in a different directory', ['src/**'], 'docs/guide.md'],
    ['is deeper than a pattern with one `*`', ['*.md', 'src/*'], 'src/screens/Home.tsx'],
    ['matches only a negated pattern, which is not supported', ['!docs/**'], 'README.md'],
    ['matches only a pattern with a leading slash', ['/src/**'], 'src/index.ts'],
  ])(
    'rejects a bundle in which a commit changes a file that %s, also when a later commit reverts it',
    async (_, allowedPaths, file) => {
      const { remote, repositoryUrl, sandbox, baseCommitHash } = createFixture();
      commitFile(sandbox, file, 'changed\n');
      git(sandbox, 'revert', '--no-edit', 'HEAD');
      commitFile(sandbox, 'src/allowed.ts', 'export {};\n');
      const bundlePath = createBundle(sandbox, 'fix.bundle', `${baseCommitHash}..fix/crash`);

      const error = await pushSandboxBundleBranchAsync({
        logger,
        bundlePath,
        repositoryUrl,
        baseCommitHash,
        branch: 'agent/fix',
        allowedPaths: [...allowedPaths, 'src/allowed.ts'],
      }).catch((reason: unknown) => reason);

      expect(error).toBeInstanceOf(UserError);
      expect((error as UserError).errorCode).toBe('EAS_PUSH_SANDBOX_BRANCH_FILES_NOT_ALLOWED');
      expect((error as UserError).message).toContain(JSON.stringify(file));
      expect((error as UserError).message).not.toContain('src/allowed.ts');
      expect(listRemoteBranches(remote)).toEqual({ main: baseCommitHash });
    }
  );

  it('rejects EAS workflow files that `allowedPaths` matches', async () => {
    const { remote, repositoryUrl, sandbox, baseCommitHash } = createFixture();
    commitFile(sandbox, '.eas/workflows/deploy.yml', 'name: Deploy\n');
    const bundlePath = createBundle(sandbox, 'fix.bundle', `${baseCommitHash}..fix/crash`);

    await expectUserErrorAsync(
      pushSandboxBundleBranchAsync({
        logger,
        bundlePath,
        repositoryUrl,
        baseCommitHash,
        branch: 'agent/fix',
        allowedPaths: ['**'],
      }),
      'EAS_PUSH_SANDBOX_BRANCH_EAS_WORKFLOW_FILES_CHANGED'
    );
    expect(listRemoteBranches(remote)).toEqual({ main: baseCommitHash });
  });

  it.each(['refs/heads/agent/fix', '-agent', 'agent..fix', 'agent fix', ''])(
    'rejects the branch name %p',
    async branch => {
      const { remote, repositoryUrl, sandbox, baseCommitHash } = createFixture();
      commitFile(sandbox, 'README.md', 'fixed\n');
      const bundlePath = createBundle(sandbox, 'fix.bundle', `${baseCommitHash}..fix/crash`);

      await expectUserErrorAsync(
        pushSandboxBundleBranchAsync({ logger, bundlePath, repositoryUrl, baseCommitHash, branch }),
        'EAS_PUSH_SANDBOX_BRANCH_INVALID_BRANCH'
      );
      expect(listRemoteBranches(remote)).toEqual({ main: baseCommitHash });
    }
  );

  it('keeps the credentials of the repository URL out of error messages', async () => {
    const { sandbox, baseCommitHash } = createFixture();
    commitFile(sandbox, 'README.md', 'fixed\n');
    const bundlePath = createBundle(sandbox, 'fix.bundle', `${baseCommitHash}..fix/crash`);

    const error = await pushSandboxBundleBranchAsync({
      logger,
      bundlePath,
      repositoryUrl: 'http://x-access-token:secret-token@127.0.0.1:1/example/repository.git',
      baseCommitHash,
      branch: 'agent/fix',
    }).catch((reason: unknown) => reason);

    expect(error).toBeInstanceOf(SystemError);
    expect((error as SystemError).message).toContain('Could not fetch the base commit');
    expect((error as SystemError).message).not.toContain('secret-token');
    expect((error as SystemError).cause).toBeUndefined();
  });
});

describe(parseSandboxBundleHeads, () => {
  it('reads the object ID and the ref of each line', () => {
    const objectId = 'a'.repeat(40);

    expect(parseSandboxBundleHeads(`${objectId} refs/heads/fix/crash\n${objectId} HEAD\n`)).toEqual(
      [
        { objectId, ref: 'refs/heads/fix/crash' },
        { objectId, ref: 'HEAD' },
      ]
    );
  });
});

describe(selectSandboxBundleHead, () => {
  const crash = { objectId: 'a'.repeat(40), ref: 'refs/heads/fix/crash' };
  const typo = { objectId: 'b'.repeat(40), ref: 'refs/heads/fix/typo' };

  it('prefers the branch when HEAD is at the same commit', () => {
    expect(selectSandboxBundleHead([{ ...crash, ref: 'HEAD' }, crash], undefined)).toBe(crash);
  });

  it('accepts `ref` as a full ref name or as a branch name', () => {
    expect(selectSandboxBundleHead([crash, typo], 'refs/heads/fix/typo')).toBe(typo);
    expect(selectSandboxBundleHead([crash, typo], 'fix/typo')).toBe(typo);
  });

  it('fails when the bundle has no head, or does not have `ref`', () => {
    expect(() => selectSandboxBundleHead([], undefined)).toThrow(
      expect.objectContaining({ errorCode: 'EAS_PUSH_SANDBOX_BRANCH_NO_HEAD' })
    );
    expect(() => selectSandboxBundleHead([crash], 'fix/other')).toThrow(
      expect.objectContaining({ errorCode: 'EAS_PUSH_SANDBOX_BRANCH_REF_NOT_FOUND' })
    );
  });
});
