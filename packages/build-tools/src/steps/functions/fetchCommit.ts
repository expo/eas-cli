import { ArchiveSourceType, UserError } from '@expo/eas-build-job';
import { BuildFunction, BuildStepInput, BuildStepInputValueTypeName } from '@expo/steps';

import { fetchCommitAsync, isCommitHash, isCustomRefName } from '../../common/git';

export function createFetchCommitBuildFunction(): BuildFunction {
  return new BuildFunction({
    namespace: 'eas',
    id: 'fetch_commit',
    name: 'Fetch commit',
    __metricsId: 'eas/fetch_commit',
    inputProviders: [
      BuildStepInput.createProvider({
        id: 'commit',
        required: true,
        allowedValueTypeName: BuildStepInputValueTypeName.STRING,
      }),
      BuildStepInput.createProvider({
        id: 'ref',
        required: true,
        allowedValueTypeName: BuildStepInputValueTypeName.STRING,
      }),
    ],
    fn: async (stepsCtx, { inputs }) => {
      const commit = inputs.commit.value;
      if (typeof commit !== 'string' || !isCommitHash(commit)) {
        throw new UserError(
          'EAS_FETCH_COMMIT_INVALID_COMMIT',
          `The "commit" input must be a full commit SHA (40 or 64 lowercase hexadecimal characters), but received "${String(commit)}".`
        );
      }
      const ref = inputs.ref.value;
      if (typeof ref !== 'string' || !isCustomRefName(ref)) {
        throw new UserError(
          'EAS_FETCH_COMMIT_INVALID_REF',
          `The "ref" input must be a ref name such as "refs/eas/base": "refs/" and two or more segments of lowercase letters, digits and hyphens, outside of refs/heads, refs/tags, refs/remotes, refs/replace and refs/notes. Received "${String(ref)}".`
        );
      }

      const archiveType = stepsCtx.global.staticContext.job.projectArchive.type;
      if (archiveType !== ArchiveSourceType.GIT) {
        throw new UserError(
          'EAS_FETCH_COMMIT_REQUIRES_GIT_SOURCES',
          `eas/fetch_commit requires project sources to come from a git repository, e.g. a job triggered through the GitHub integration. It is not supported for local builds or uploaded project tarballs (this job's project archive type is "${archiveType}").`
        );
      }
      if (!stepsCtx.global.wasCheckedOut()) {
        throw new UserError(
          'EAS_FETCH_COMMIT_BEFORE_CHECKOUT',
          'Project directory is not checked out yet. Move this eas/fetch_commit step after the step that checks out the project (e.g. after eas/checkout).'
        );
      }

      stepsCtx.logger.info(`Fetching commit ${commit} as ${ref}`);
      await fetchCommitAsync({
        commit,
        ref,
        repositoryDirectory: stepsCtx.global.projectTargetDirectory,
      });
    },
  });
}
