import { ArchiveSourceType, SystemError, UserError } from '@expo/eas-build-job';
import { asyncResult } from '@expo/results';
import {
  BuildFunction,
  BuildStepInput,
  BuildStepInputValueTypeName,
  BuildStepOutput,
} from '@expo/steps';
import fs from 'node:fs';
import path from 'node:path';
import { z } from 'zod';

import { fetchProjectArchiveSourceAsync } from '../../common/projectSources';
import { CustomBuildContext } from '../../customBuildContext';
import {
  downloadSandboxArtifactAsync,
  parseSandboxArtifactSource,
} from '../utils/sandboxArtifactDownload';
import { pushSandboxBundleBranchAsync } from '../utils/sandboxBranchPush';

// A pattern becomes an argument of git, and an argument cannot contain a NUL.
const AllowedPathsSchema = z
  .array(z.string().regex(/^[^\0]+$/))
  .min(1)
  .optional();

export function createPushSandboxBranchFunction(ctx: CustomBuildContext): BuildFunction {
  return new BuildFunction({
    namespace: 'eas',
    id: 'push_sandbox_branch',
    name: 'Push sandbox branch',
    __metricsId: 'eas/push_sandbox_branch',
    inputProviders: [
      BuildStepInput.createProvider({
        id: 'artifact_id',
        required: false,
        allowedValueTypeName: BuildStepInputValueTypeName.STRING,
      }),
      BuildStepInput.createProvider({
        id: 'agent_run_id',
        required: false,
        allowedValueTypeName: BuildStepInputValueTypeName.STRING,
      }),
      BuildStepInput.createProvider({
        id: 'name',
        required: false,
        allowedValueTypeName: BuildStepInputValueTypeName.STRING,
      }),
      BuildStepInput.createProvider({
        id: 'ref',
        required: false,
        allowedValueTypeName: BuildStepInputValueTypeName.STRING,
      }),
      BuildStepInput.createProvider({
        id: 'branch',
        required: false,
        allowedValueTypeName: BuildStepInputValueTypeName.STRING,
      }),
      BuildStepInput.createProvider({
        id: 'allowed_paths',
        required: false,
        allowedValueTypeName: BuildStepInputValueTypeName.JSON,
      }),
    ],
    outputProviders: [
      BuildStepOutput.createProvider({
        id: 'branch',
        required: true,
      }),
      BuildStepOutput.createProvider({
        id: 'commit_sha',
        required: true,
      }),
    ],
    fn: async (stepsCtx, { inputs, outputs, signal }) => {
      const source = parseSandboxArtifactSource({
        artifactId: inputs.artifact_id.value as string | undefined,
        agentRunId: inputs.agent_run_id.value as string | undefined,
        name: inputs.name.value as string | undefined,
      });
      const ref = (inputs.ref.value as string | undefined) || undefined;
      const requestedBranch = (inputs.branch.value as string | undefined) || undefined;
      const allowedPathsResult = AllowedPathsSchema.safeParse(inputs.allowed_paths.value);
      if (!allowedPathsResult.success) {
        throw new UserError(
          'EAS_PUSH_SANDBOX_BRANCH_INVALID_ALLOWED_PATHS',
          '`allowed_paths` must be a list of one or more patterns, such as ["src/**", "*.md"]. ' +
            'Set it to the patterns of the files that the commits may change, or remove it to ' +
            'allow all files.',
          { cause: allowedPathsResult.error }
        );
      }

      const projectArchiveResult = await asyncResult(fetchProjectArchiveSourceAsync(ctx));
      if (!projectArchiveResult.ok) {
        throw new SystemError('Failed to fetch the repository of the project. Re-run the job.', {
          cause: projectArchiveResult.reason,
        });
      }
      const projectArchive = projectArchiveResult.value;
      if (projectArchive.type !== ArchiveSourceType.GIT) {
        throw new UserError(
          'EAS_PUSH_SANDBOX_BRANCH_REQUIRES_GIT_SOURCES',
          'This job has no git repository to push to. The project sources of the job must come ' +
            `from the GitHub repository of the project, and they are of the type "${projectArchive.type}".`
        );
      }

      const { artifactId, artifactPath } = await downloadSandboxArtifactAsync({
        logger: stepsCtx.logger,
        graphqlClient: ctx.graphqlClient,
        ...source,
        signal,
      });
      try {
        // The artifact ID makes the name the same for each run of the job on the same bundle.
        const branch = requestedBranch ?? `eas-agent/${artifactId}`;
        const { commitSha } = await pushSandboxBundleBranchAsync({
          logger: stepsCtx.logger,
          bundlePath: artifactPath,
          repositoryUrl: projectArchive.repositoryUrl,
          baseCommitHash: projectArchive.gitCommitHash,
          ref,
          branch,
          allowedPaths: allowedPathsResult.data,
          signal,
        });
        outputs.branch.set(branch);
        outputs.commit_sha.set(commitSha);
      } finally {
        await fs.promises.rm(path.dirname(artifactPath), { recursive: true, force: true });
      }
    },
  });
}
