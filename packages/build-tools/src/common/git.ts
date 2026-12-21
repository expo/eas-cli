import { ArchiveSource, ArchiveSourceType, SystemError, UserError } from '@expo/eas-build-job';
import { bunyan } from '@expo/logger';
import spawn from '@expo/turtle-spawn';
import fs from 'fs-extra';
import path from 'path';

const COMMIT_HASH_REGEX = /^([0-9a-f]{40}|[0-9a-f]{64})$/;

export function isCommitHash(value: string): boolean {
  return COMMIT_HASH_REGEX.test(value);
}

const CUSTOM_REF_NAME_REGEX =
  /^refs\/(?!(heads|tags|remotes|replace|notes)\/)[a-z0-9-]+(\/[a-z0-9-]+)+$/;
const CUSTOM_REF_NAME_MAX_LENGTH = 200;

export function isCustomRefName(value: string): boolean {
  return value.length <= CUSTOM_REF_NAME_MAX_LENGTH && CUSTOM_REF_NAME_REGEX.test(value);
}

export async function shallowCloneRepositoryAsync({
  logger,
  archiveSource,
  destinationDirectory,
}: {
  logger: bunyan;
  archiveSource: ArchiveSource & { type: ArchiveSourceType.GIT; repositoryUrl: string };
  destinationDirectory: string;
}): Promise<void> {
  const { repositoryUrl } = archiveSource;
  try {
    await spawn('git', ['init'], { cwd: destinationDirectory });
    await spawn('git', ['remote', 'add', 'origin', repositoryUrl], { cwd: destinationDirectory });

    const { gitRef, gitCommitHash } = archiveSource;

    await spawn('git', ['fetch', 'origin', '--depth', '1', '--no-tags', gitCommitHash], {
      cwd: destinationDirectory,
    });

    await spawn('git', ['checkout', gitCommitHash], { cwd: destinationDirectory });

    // If we have a gitRef, we try to add it to the repo.
    if (gitRef) {
      const { name, type } = getStrippedBranchOrTagName(gitRef);
      switch (type) {
        // If the gitRef is for a tag, we add a lightweight tag to current commit.
        case 'tag': {
          await spawn('git', ['tag', name], { cwd: destinationDirectory });
          break;
        }
        // gitRef for a branch may come as:
        // - qualified ref (e.g. refs/heads/feature/add-icon), detected as "branch" for a push,
        // - unqualified ref (e.g. feature/add-icon), detected as "other" for a pull request.
        case 'branch':
        case 'other': {
          await spawn('git', ['checkout', '-b', name], { cwd: destinationDirectory });
          break;
        }
      }
    }
  } catch (err: any) {
    const sanitizedUrl = getSanitizedGitUrl(repositoryUrl);
    if (sanitizedUrl) {
      logger.error(`Failed to clone git repository: ${sanitizedUrl}.`);
    } else {
      logger.error('Failed to clone git repository.');
    }
    logger.error(err.stderr);
    throw err;
  }
}

function getFetchDepthArgs(depth: number): string[] {
  return depth === 0 ? ['--unshallow'] : ['--depth', String(depth)];
}

export async function fetchAndCheckoutRefAsync({
  ref,
  depth = 1,
  repositoryDirectory,
}: {
  ref: string;
  depth?: number;
  repositoryDirectory: string;
}): Promise<void> {
  if (!(await fs.pathExists(path.join(repositoryDirectory, '.git')))) {
    throw new UserError(
      'EAS_CHECKOUT_NOT_A_GIT_REPOSITORY',
      `Cannot check out ref "${ref}": ${repositoryDirectory} is not a Git repository.`
    );
  }

  const { name, type } = getStrippedBranchOrTagName(ref);
  const isRefCommitHash = type === 'other' && isCommitHash(name);
  const refToFetch =
    type === 'branch' ? `refs/heads/${name}` : type === 'tag' ? `refs/tags/${name}` : name;
  try {
    await spawn('git', ['fetch', 'origin', ...getFetchDepthArgs(depth), '--no-tags', refToFetch], {
      cwd: repositoryDirectory,
    });
    if (type === 'tag') {
      await spawn('git', ['checkout', 'FETCH_HEAD'], { cwd: repositoryDirectory });
      // --force because the initial clone may have already created this tag.
      await spawn('git', ['tag', '--force', name], { cwd: repositoryDirectory });
    } else if (isRefCommitHash) {
      await spawn('git', ['checkout', 'FETCH_HEAD'], { cwd: repositoryDirectory });
    } else {
      // -B because a branch with this name may exist from the initial clone.
      await spawn('git', ['checkout', '-B', name, 'FETCH_HEAD'], { cwd: repositoryDirectory });
    }
  } catch (err) {
    // Git output is not relayed because it may contain the credentialed repository URL.
    throw new UserError(
      'EAS_CHECKOUT_FAILED_TO_CHECKOUT_REF',
      `Failed to fetch and check out ref "${ref}". Make sure it is a branch, tag, or commit SHA reachable in the source repository.`,
      { cause: err }
    );
  }
}

export async function fetchHeadHistoryAsync({
  depth,
  repositoryDirectory,
}: {
  depth: number;
  repositoryDirectory: string;
}): Promise<void> {
  if (!(await fs.pathExists(path.join(repositoryDirectory, '.git')))) {
    throw new UserError(
      'EAS_CHECKOUT_NOT_A_GIT_REPOSITORY',
      `Cannot fetch the history of the checked out commit: ${repositoryDirectory} is not a Git repository.`
    );
  }

  try {
    const { stdout } = await spawn('git', ['rev-parse', 'HEAD'], { cwd: repositoryDirectory });
    await spawn(
      'git',
      ['fetch', 'origin', ...getFetchDepthArgs(depth), '--no-tags', stdout.trim()],
      { cwd: repositoryDirectory }
    );
  } catch (err) {
    // Git output is not relayed because it may contain the credentialed repository URL.
    throw new UserError(
      'EAS_CHECKOUT_FAILED_TO_FETCH_HISTORY',
      `Failed to fetch the history of the checked out commit (fetch_depth: ${depth}).`,
      { cause: err }
    );
  }
}

export async function fetchCommitAsync({
  commit,
  ref,
  repositoryDirectory,
}: {
  commit: string;
  ref: string;
  repositoryDirectory: string;
}): Promise<void> {
  if (!(await fs.pathExists(path.join(repositoryDirectory, '.git')))) {
    throw new UserError(
      'EAS_FETCH_COMMIT_NOT_A_GIT_REPOSITORY',
      `Cannot fetch commit ${commit}: ${repositoryDirectory} is not a Git repository.`
    );
  }

  // A depth 1 fetch of a commit that the repository already has moves the shallow boundary to that
  // commit, which removes the history below it.
  if (!(await hasCommitAsync({ commit, repositoryDirectory }))) {
    try {
      // A fetch without a depth into a shallow repository brings the full history of the commit.
      // A depth 1 fetch into a complete repository makes it shallow.
      const depthArgs = (await isShallowRepositoryAsync({ repositoryDirectory }))
        ? ['--depth', '1']
        : [];
      await spawn('git', ['fetch', 'origin', ...depthArgs, '--no-tags', commit], {
        cwd: repositoryDirectory,
      });
    } catch (err) {
      // Git output is not relayed because it may contain the credentialed repository URL.
      throw new UserError(
        'EAS_FETCH_COMMIT_FAILED_TO_FETCH',
        `Failed to fetch commit ${commit}. Make sure it is a commit SHA reachable from a branch or tag in the source repository.`,
        { cause: err }
      );
    }
  }

  try {
    await spawn('git', ['update-ref', ref, commit], { cwd: repositoryDirectory });
  } catch (err) {
    throw new UserError(
      'EAS_FETCH_COMMIT_FAILED_TO_WRITE_REF',
      `Failed to point ${ref} at commit ${commit}. Use a different "ref" value.`,
      { cause: err }
    );
  }
}

async function hasCommitAsync({
  commit,
  repositoryDirectory,
}: {
  commit: string;
  repositoryDirectory: string;
}): Promise<boolean> {
  try {
    await spawn('git', ['cat-file', '-e', `${commit}^{commit}`], { cwd: repositoryDirectory });
    return true;
  } catch {
    return false;
  }
}

async function isShallowRepositoryAsync({
  repositoryDirectory,
}: {
  repositoryDirectory: string;
}): Promise<boolean> {
  const { stdout } = await spawn('git', ['rev-parse', '--is-shallow-repository'], {
    cwd: repositoryDirectory,
  });
  return stdout.trim() === 'true';
}

export async function stripRepositoryCredentialsAsync({
  repositoryDirectory,
}: {
  repositoryDirectory: string;
}): Promise<void> {
  let remoteUrl: URL;
  try {
    const { stdout } = await spawn('git', ['remote', 'get-url', 'origin'], {
      cwd: repositoryDirectory,
    });
    remoteUrl = new URL(stdout.trim());
  } catch (err) {
    throw new SystemError('Failed to read the origin remote URL of the project repository.', {
      cause: err,
    });
  }

  if (!remoteUrl.username && !remoteUrl.password) {
    return;
  }

  try {
    await spawn('git', ['remote', 'set-url', 'origin', stripCredentialsFromGitUrl(remoteUrl)], {
      cwd: repositoryDirectory,
    });
  } catch (err) {
    throw new SystemError('Failed to strip credentials from the origin remote URL.', {
      cause: err,
    });
  }
}

export async function configureGlobalGitIdentityAsync({
  name,
  email,
  env,
}: {
  name: string;
  email: string;
  env: NodeJS.ProcessEnv;
}): Promise<void> {
  await spawn('git', ['config', '--global', 'user.name', name], { env });
  await spawn('git', ['config', '--global', 'user.email', email], { env });
}

function stripCredentialsFromGitUrl(url: URL): string {
  const strippedUrl = new URL(url.toString());
  strippedUrl.username = '';
  strippedUrl.password = '';
  return strippedUrl.toString();
}

function getSanitizedGitUrl(maybeGitUrl: string): string | null {
  try {
    const url = new URL(maybeGitUrl);
    if (url.password) {
      url.password = '*******';
    }
    return url.toString();
  } catch {
    return null;
  }
}

function getStrippedBranchOrTagName(ref: string): {
  name: string;
  type: 'branch' | 'tag' | 'other';
} {
  const branchRegex = /^\/?(refs\/)?heads\/(.+)$/;
  const branchMatch = ref.match(branchRegex);

  if (branchMatch) {
    return {
      name: branchMatch[2],
      type: 'branch',
    };
  }

  const tagRegex = /^\/?(refs\/)?tags\/(.+)$/;
  const tagMatch = ref.match(tagRegex);

  if (tagMatch) {
    return {
      name: tagMatch[2],
      type: 'tag',
    };
  }

  return {
    name: ref,
    type: 'other',
  };
}
