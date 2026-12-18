import { SystemError, UserError } from '@expo/eas-build-job';
import { bunyan } from '@expo/logger';
import spawn from '@expo/turtle-spawn';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const BASE_REF = 'refs/eas/base';
const HEAD_REF = 'refs/eas/head';
const GITHUB_WORKFLOWS_DIRECTORY = '.github/workflows';
const EAS_WORKFLOWS_DIRECTORY = '.eas/workflows';
const GITHUB_WORKFLOWS_PATH_REGEX = /^\.github\/workflows(?:\/|$)/;
// EAS reads workflow files from the base directory of each project, which can be any directory
// of the repository.
const EAS_WORKFLOWS_PATH_REGEX = /(?:^|\/)\.eas\/workflows(?:\/|$)/;
const OBJECT_ID_REGEX = /^(?:[0-9a-f]{40}|[0-9a-f]{64})$/;
const MAX_LISTED_ITEMS = 10;

export type SandboxBundleHead = { objectId: string; ref: string };

export type SandboxBranchPushOperation = 'created' | 'unchanged';

type GitResult = { status: number; stdout: string; stderr: string };

type GitOptions = { cwd: string; signal?: AbortSignal };

/**
 * Pushes the head of a git bundle that an agent made in a sandbox as a new branch.
 *
 * The bundle is untrusted. It is only read into a new bare repository: nothing from it is checked
 * out or executed, its ref names never reach the remote, and the push cannot change a branch that
 * already exists.
 *
 * `allowedPaths` are git glob patterns relative to the root of the repository. When it is set,
 * each file that the commits change must match one of them.
 */
export async function pushSandboxBundleBranchAsync({
  logger,
  bundlePath,
  repositoryUrl,
  baseCommitHash,
  ref,
  branch,
  allowedPaths,
  signal,
}: {
  logger: bunyan;
  bundlePath: string;
  repositoryUrl: string;
  baseCommitHash: string;
  ref?: string;
  branch: string;
  allowedPaths?: string[];
  signal?: AbortSignal;
}): Promise<{ commitSha: string; operation: SandboxBranchPushOperation }> {
  if (!OBJECT_ID_REGEX.test(baseCommitHash)) {
    throw new SystemError(`The base commit of this job is not a commit hash: ${baseCommitHash}.`);
  }

  const repositoryDirectory = await fs.promises.mkdtemp(
    path.join(os.tmpdir(), 'push_sandbox_branch-')
  );
  const git: GitOptions = { cwd: repositoryDirectory, signal };
  try {
    await runGitOrThrowAsync(['init', '--quiet', '--bare'], git, 'create a git repository');
    await assertValidBranchNameAsync(branch, git);

    logger.info(`Fetching the base commit ${baseCommitHash}...`);
    await fetchBaseCommitAsync({ repositoryUrl, baseCommitHash, git });

    const commitSha = await fetchBundleHeadAsync({ bundlePath, baseCommitHash, ref, git, logger });
    await assertBundleHeadCanBePushedAsync({ commitSha, baseCommitHash, allowedPaths, git });

    logger.info(`Pushing commit ${commitSha} to the branch ${JSON.stringify(branch)}...`);
    const operation = await pushBranchAsync({ repositoryUrl, commitSha, branch, git });
    logger.info(
      operation === 'created'
        ? `Created the branch ${JSON.stringify(branch)} at commit ${commitSha}.`
        : `The branch ${JSON.stringify(branch)} is already at commit ${commitSha}.`
    );
    return { commitSha, operation };
  } finally {
    await fs.promises.rm(repositoryDirectory, { recursive: true, force: true });
  }
}

export function parseSandboxBundleHeads(listHeadsOutput: string): SandboxBundleHead[] {
  return listHeadsOutput
    .split('\n')
    .filter(line => line.length > 0)
    .map(line => {
      const separatorIndex = line.indexOf(' ');
      return {
        objectId: line.slice(0, separatorIndex),
        ref: line.slice(separatorIndex + 1),
      };
    });
}

export function selectSandboxBundleHead(
  heads: SandboxBundleHead[],
  ref: string | undefined
): SandboxBundleHead {
  if (heads.length === 0) {
    throw new UserError(
      'EAS_PUSH_SANDBOX_BRANCH_NO_HEAD',
      'The git bundle contains no branch to push. Create the bundle with ' +
        '`git bundle create <file> <base commit>..<branch>`, so that it names the branch.'
    );
  }

  if (ref !== undefined) {
    const head =
      heads.find(candidate => candidate.ref === ref) ??
      heads.find(candidate => candidate.ref === `refs/heads/${ref}`);
    if (!head) {
      throw new UserError(
        'EAS_PUSH_SANDBOX_BRANCH_REF_NOT_FOUND',
        `The git bundle has no ref named ${JSON.stringify(ref)}. It has: ${describeRefs(heads)}. ` +
          'Set `ref` to one of them, or omit it if the bundle has one branch.'
      );
    }
    return head;
  }

  if (new Set(heads.map(head => head.objectId)).size > 1) {
    throw new UserError(
      'EAS_PUSH_SANDBOX_BRANCH_AMBIGUOUS_HEAD',
      `The git bundle has more than one head: ${describeRefs(heads)}. ` +
        'Set `ref` to the one to push.'
    );
  }
  return heads.find(head => head.ref.startsWith('refs/heads/')) ?? heads[0];
}

async function assertValidBranchNameAsync(branch: string, git: GitOptions): Promise<void> {
  const isValid =
    !branch.startsWith('-') &&
    !branch.startsWith('refs/') &&
    (await runGitAsync(['check-ref-format', '--branch', branch], git)).status === 0;
  if (!isValid) {
    throw new UserError(
      'EAS_PUSH_SANDBOX_BRANCH_INVALID_BRANCH',
      `${JSON.stringify(branch)} is not a valid branch name. Set \`branch\` to a branch name ` +
        'such as "agent/fix-crash", without the "refs/heads/" prefix.'
    );
  }
}

async function fetchBaseCommitAsync({
  repositoryUrl,
  baseCommitHash,
  git,
}: {
  repositoryUrl: string;
  baseCommitHash: string;
  git: GitOptions;
}): Promise<void> {
  const result = await runGitAsync(
    [
      'fetch',
      '--quiet',
      '--no-tags',
      '--depth',
      '1',
      repositoryUrl,
      `${baseCommitHash}:${BASE_REF}`,
    ],
    git
  );
  if (result.status !== 0) {
    throw new SystemError(
      `Could not fetch the base commit ${baseCommitHash} from the repository: ` +
        `${redactCredentials(result.stderr, repositoryUrl)}`
    );
  }
}

async function fetchBundleHeadAsync({
  bundlePath,
  baseCommitHash,
  ref,
  git,
  logger,
}: {
  bundlePath: string;
  baseCommitHash: string;
  ref: string | undefined;
  git: GitOptions;
  logger: bunyan;
}): Promise<string> {
  const listHeadsResult = await runGitAsync(['bundle', 'list-heads', bundlePath], git);
  if (listHeadsResult.status !== 0) {
    throw new UserError(
      'EAS_PUSH_SANDBOX_BRANCH_NOT_A_BUNDLE',
      'The sandbox artifact is not a git bundle. Create it in the sandbox with ' +
        '`git bundle create <file> <base commit>..<branch>` and upload that file.'
    );
  }
  const head = selectSandboxBundleHead(parseSandboxBundleHeads(listHeadsResult.stdout), ref);
  if (!(await isBundleHeadSafeForRefspecAsync(head, git))) {
    throw new UserError(
      'EAS_PUSH_SANDBOX_BRANCH_INVALID_BUNDLE',
      `The git bundle has a ref with an invalid name: ${JSON.stringify(head.ref)}. ` +
        'Create the bundle from a branch with `git bundle create <file> <base commit>..<branch>`.'
    );
  }
  logger.info(`Using the bundle ref ${JSON.stringify(head.ref)} at ${head.objectId}.`);

  const verifyResult = await runGitAsync(['bundle', 'verify', '--quiet', bundlePath], git);
  if (verifyResult.status !== 0) {
    throw new UserError(
      'EAS_PUSH_SANDBOX_BRANCH_INVALID_BUNDLE',
      `The git bundle cannot be applied to the base commit ${baseCommitHash}: ` +
        `${verifyResult.stderr.trim()}\n` +
        'The bundle must contain every commit between that base commit and the branch head. ' +
        `Create it with \`git bundle create <file> ${baseCommitHash}..<branch>\`.`
    );
  }

  const fetchResult = await runGitAsync(
    [
      '-c',
      'fetch.fsckObjects=true',
      'fetch',
      '--quiet',
      '--no-tags',
      bundlePath,
      `${head.ref}:${HEAD_REF}`,
    ],
    git
  );
  if (fetchResult.status !== 0) {
    throw new UserError(
      'EAS_PUSH_SANDBOX_BRANCH_INVALID_BUNDLE',
      `Git did not accept the objects in the bundle: ${fetchResult.stderr.trim()}\n` +
        'Create the bundle again with `git bundle create` and upload the new file.'
    );
  }

  const fetchedObjectId = await readObjectIdAsync(HEAD_REF, git);
  const commitSha = await readObjectIdAsync(`${HEAD_REF}^{commit}`, git);
  if (fetchedObjectId !== head.objectId || commitSha === null) {
    throw new UserError(
      'EAS_PUSH_SANDBOX_BRANCH_INVALID_BUNDLE',
      `The bundle ref ${JSON.stringify(head.ref)} does not point to a commit. ` +
        'Create the bundle from a branch with `git bundle create <file> <base commit>..<branch>`.'
    );
  }
  return commitSha;
}

async function isBundleHeadSafeForRefspecAsync(
  head: SandboxBundleHead,
  git: GitOptions
): Promise<boolean> {
  if (!OBJECT_ID_REGEX.test(head.objectId)) {
    return false;
  }
  if (head.ref === 'HEAD') {
    return true;
  }
  return (
    head.ref.startsWith('refs/') &&
    (await runGitAsync(['check-ref-format', head.ref], git)).status === 0
  );
}

async function assertBundleHeadCanBePushedAsync({
  commitSha,
  baseCommitHash,
  allowedPaths,
  git,
}: {
  commitSha: string;
  baseCommitHash: string;
  allowedPaths: string[] | undefined;
  git: GitOptions;
}): Promise<void> {
  if (commitSha === baseCommitHash) {
    throw new UserError(
      'EAS_PUSH_SANDBOX_BRANCH_NO_COMMITS',
      `The head of the bundle is the base commit ${baseCommitHash}, so there is nothing to push. ` +
        'Check the logs of the agent job to see if the agent committed its changes before it ' +
        'created the bundle.'
    );
  }

  const ancestorResult = await runGitAsync(
    ['merge-base', '--is-ancestor', baseCommitHash, commitSha],
    git
  );
  if (ancestorResult.status === 1) {
    throw new UserError(
      'EAS_PUSH_SANDBOX_BRANCH_NOT_BASED_ON_BASE_COMMIT',
      `The head commit ${commitSha} of the bundle does not descend from the base commit ` +
        `${baseCommitHash} that the sandbox started from. Create the branch on top of the commit ` +
        'that the sandbox checked out, and do not rewrite that commit.'
    );
  }
  if (ancestorResult.status !== 0) {
    throw new SystemError(
      `Could not compare the bundle head with the base commit: ${ancestorResult.stderr.trim()}`
    );
  }

  const changedFiles = await listChangedFilesAsync({ commitSha, baseCommitHash, git });

  const changedGitHubWorkflowFiles = changedFiles.filter(file =>
    GITHUB_WORKFLOWS_PATH_REGEX.test(file)
  );
  if (changedGitHubWorkflowFiles.length > 0) {
    throw new UserError(
      'EAS_PUSH_SANDBOX_BRANCH_WORKFLOW_FILES_CHANGED',
      `The commits in the bundle change files in ${GITHUB_WORKFLOWS_DIRECTORY}: ` +
        `${describeItems(changedGitHubWorkflowFiles)}. GitHub does not let the Expo GitHub App ` +
        'push changes to GitHub Actions workflow files. Remove those changes from the commits ' +
        'and run the agent job again.'
    );
  }

  const changedEasWorkflowFiles = changedFiles.filter(file => EAS_WORKFLOWS_PATH_REGEX.test(file));
  if (changedEasWorkflowFiles.length > 0) {
    throw new UserError(
      'EAS_PUSH_SANDBOX_BRANCH_EAS_WORKFLOW_FILES_CHANGED',
      `The commits in the bundle change files in ${EAS_WORKFLOWS_DIRECTORY}: ` +
        `${describeItems(changedEasWorkflowFiles)}. This step does not push changes to EAS ` +
        'workflow files, because a pushed workflow file can start workflow runs with more ' +
        'permissions than the agent has. Remove those changes from the commits and run the ' +
        'agent job again.'
    );
  }

  if (allowedPaths === undefined) {
    return;
  }
  const disallowedFiles = await listChangedFilesAsync({
    commitSha,
    baseCommitHash,
    git,
    excludedPatterns: allowedPaths,
  });
  if (disallowedFiles.length > 0) {
    throw new UserError(
      'EAS_PUSH_SANDBOX_BRANCH_FILES_NOT_ALLOWED',
      'The commits in the bundle change files that `allowed_paths` does not allow: ' +
        `${describeItems(disallowedFiles)}. Add a pattern for those files to \`allowed_paths\`, ` +
        'or remove those changes from the commits and run the agent job again. A pattern is ' +
        'relative to the root of the repository: `*` matches in one directory, and `**` matches ' +
        'in all directories below.'
    );
  }
}

/**
 * Lists the files that the commits after the base change. With `excludedPatterns`, it lists only
 * the files that match none of those git glob patterns.
 */
async function listChangedFilesAsync({
  commitSha,
  baseCommitHash,
  git,
  excludedPatterns,
}: {
  commitSha: string;
  baseCommitHash: string;
  git: GitOptions;
  excludedPatterns?: string[];
}): Promise<string[]> {
  // The long form of pathspec magic makes git read the rest of the argument as the pattern only,
  // so a pattern cannot add magic of its own. A pattern that git does not support matches no
  // file, so it allows nothing.
  const pathspecs =
    excludedPatterns === undefined
      ? []
      : [':(top,glob)**', ...excludedPatterns.map(pattern => `:(top,glob,exclude)${pattern}`)];
  // Every commit counts, not only the difference between the base and the head: the push
  // publishes each commit, and GitHub also rejects a push in which a later commit reverts the
  // workflow change of an earlier one.
  const { stdout } = await runGitOrThrowAsync(
    [
      'log',
      // Without this option, git leaves out commits when it limits the history to pathspecs.
      '--full-history',
      '-m',
      '--format=',
      '--name-only',
      '-z',
      `${baseCommitHash}..${commitSha}`,
      '--',
      ...pathspecs,
    ],
    git,
    'list the files that the bundle changes'
  );
  // Git 2.49 ends each name with a NUL and prints nothing else. A newline that another version
  // puts between two commits must not hide a name from the checks on the start of a path.
  const files = stdout
    .split('\0')
    .map(file => file.replace(/^\n+/, ''))
    .filter(file => file.length > 0);
  return [...new Set(files)];
}

async function pushBranchAsync({
  repositoryUrl,
  commitSha,
  branch,
  git,
}: {
  repositoryUrl: string;
  commitSha: string;
  branch: string;
  git: GitOptions;
}): Promise<SandboxBranchPushOperation> {
  const branchRef = `refs/heads/${branch}`;
  const result = await runGitAsync(
    [
      'push',
      '--porcelain',
      // An empty expected value means that the branch must not exist. A push without it would
      // fast-forward an existing branch.
      `--force-with-lease=${branchRef}:`,
      repositoryUrl,
      `${commitSha}:${branchRef}`,
    ],
    git
  );
  const [, flag, summary = ''] = result.stdout.match(/^([ +\-*!=])\t[^\t\n]*\t([^\n]*)$/m) ?? [];
  if (result.status === 0 && flag === '*') {
    return 'created';
  }
  if (result.status === 0 && flag === '=') {
    return 'unchanged';
  }

  if (flag === '!') {
    if (summary.includes('stale info')) {
      throw new UserError(
        'EAS_PUSH_SANDBOX_BRANCH_BRANCH_EXISTS',
        `The branch ${JSON.stringify(branch)} already exists in the repository at a different ` +
          'commit, and this step never changes an existing branch. Set `branch` to a name that ' +
          'is not in use, or delete the existing branch.'
      );
    }
    throw new UserError(
      'EAS_PUSH_SANDBOX_BRANCH_PUSH_REJECTED',
      `GitHub rejected the push of the branch ${JSON.stringify(branch)}: ` +
        `${redactCredentials(summary, repositoryUrl)}. Check the rules of the repository for ` +
        'new branches, such as rulesets and required signatures.'
    );
  }
  const errorOutput = redactCredentials(result.stderr, repositoryUrl);
  if (/\b403\b|Permission to \S+ denied/.test(errorOutput)) {
    throw new UserError(
      'EAS_PUSH_SANDBOX_BRANCH_PUSH_DENIED',
      `GitHub denied the push of the branch ${JSON.stringify(branch)}: the GitHub token of ` +
        'this job cannot write to the repository. Check that the actor that started the run has ' +
        'the publish permission on the account, that the role of the job allows it, and that ' +
        'the Expo GitHub App has write access to the contents of the repository.'
    );
  }
  throw new SystemError(
    `Could not push the branch ${JSON.stringify(branch)} to the repository: ${errorOutput}`
  );
}

async function readObjectIdAsync(revision: string, git: GitOptions): Promise<string | null> {
  const result = await runGitAsync(['rev-parse', '--verify', '--quiet', revision], git);
  return result.status === 0 ? result.stdout.trim() : null;
}

async function runGitOrThrowAsync(
  args: string[],
  git: GitOptions,
  action: string
): Promise<GitResult> {
  const result = await runGitAsync(args, git);
  if (result.status !== 0) {
    throw new SystemError(`Could not ${action}: ${result.stderr.trim()}`);
  }
  return result;
}

async function runGitAsync(args: string[], { cwd, signal }: GitOptions): Promise<GitResult> {
  signal?.throwIfAborted();
  try {
    const { stdout, stderr } = await spawn('git', ['-c', 'core.hooksPath=/dev/null', ...args], {
      cwd,
      stdio: 'pipe',
      env: { ...process.env, GIT_TERMINAL_PROMPT: '0' },
      signal,
    });
    return { status: 0, stdout, stderr };
  } catch (error: any) {
    signal?.throwIfAborted();
    if (typeof error?.status === 'number') {
      return { status: error.status, stdout: error.stdout ?? '', stderr: error.stderr ?? '' };
    }
    // The error is not attached as a cause: its spawn arguments can contain the repository URL
    // with credentials.
    throw new SystemError(`Could not run git: ${error?.code ?? 'unknown error'}.`);
  }
}

function redactCredentials(text: string, repositoryUrl: string): string {
  let redacted = text.trim().replace(/\/\/[^/@\s]+@/g, '//');
  try {
    const { password } = new URL(repositoryUrl);
    if (password) {
      redacted = redacted.split(password).join('*******');
    }
  } catch {
    // A URL that does not parse has no password to remove.
  }
  return redacted;
}

function describeRefs(heads: SandboxBundleHead[]): string {
  return describeItems([...new Set(heads.map(head => head.ref))]);
}

function describeItems(items: string[]): string {
  const listed = items.slice(0, MAX_LISTED_ITEMS).map(item => JSON.stringify(item));
  const omittedCount = items.length - listed.length;
  return listed.join(', ') + (omittedCount > 0 ? ` and ${omittedCount} more` : '');
}
