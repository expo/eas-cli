/**
 * EAS Workflow Run Command
 *
 * This command runs an EAS workflow with support for interactive input prompting.
 *
 * Input Sources (in order of precedence):
 * 1. Command line flags (-F key=value)
 * 2. STDIN JSON input (echo '{"key": "value"}' | eas workflow:run)
 * 3. Interactive prompts (when required inputs are missing and not in non-interactive mode)
 *
 * Interactive Prompting:
 * - When running in interactive mode (default), the command will automatically prompt
 *   for any required inputs that are not provided via flags or STDIN
 * - Input types supported: string, boolean, number, choice, environment
 * - Each input type has appropriate validation and default values
 * - Use --non-interactive flag to disable prompting and require all inputs via flags
 *
 * Example workflow with inputs:
 * ```yaml
 * on:
 *   workflow_dispatch:
 *     inputs:
 *       environment:
 *         type: string
 *         required: true
 *         description: "Environment to deploy to"
 *       debug:
 *         type: boolean
 *         default: false
 *         description: "Enable debug mode"
 *       version:
 *         type: number
 *         required: true
 *         description: "Version number"
 *       deployment_type:
 *         type: choice
 *         options: ["staging", "production"]
 *         default: "staging"
 *         description: "Type of deployment"
 * ```
 */

import spawnAsync from '@expo/spawn-async';
import { Args, Flags } from '@oclif/core';
import { CombinedError } from '@urql/core';
import chalk from 'chalk';
import * as path from 'node:path';
import slash from 'slash';

import { getWorkflowRunUrl } from '../../build/utils/url';
import { isPermissionDenied } from '../../commandUtils/commandError';
import EasCommand from '../../commandUtils/EasCommand';
import { EASNonInteractiveFlag, EasJsonOnlyFlag } from '../../commandUtils/flags';
import {
  maybePromptForMissingInputsAsync,
  parseInputs,
  parseJsonInputs,
  parseWorkflowInputsFromYaml,
} from '../../commandUtils/workflow/inputs';
import { collectReferencedWorkflowFilesAsync } from '../../commandUtils/workflow/referencedFiles';
import {
  fileExistsAsync,
  maybeReadStdinAsync,
  showWorkflowStatusAsync,
  workflowRunExitCodes,
} from '../../commandUtils/workflow/utils';
import {
  WorkflowProjectSourceType,
  WorkflowReferencedFileInput,
  WorkflowRevision,
  WorkflowRunGitInput,
  WorkflowRunStatus,
} from '../../graphql/generated';
import { WorkflowRevisionMutation } from '../../graphql/mutations/WorkflowRevisionMutation';
import { WorkflowRunMutation } from '../../graphql/mutations/WorkflowRunMutation';
import { WorkflowRunQuery } from '../../graphql/queries/WorkflowRunQuery';
import Log, { link } from '../../log';
import { getOwnerAccountForProjectIdAsync } from '../../project/projectUtils';
import { uploadAccountScopedFileAsync } from '../../project/uploadAccountScopedFileAsync';
import { uploadAccountScopedProjectSourceAsync } from '../../project/uploadAccountScopedProjectSourceAsync';
import { enableJsonOutput, printJsonOnlyOutput } from '../../utils/json';
import { WorkflowFile } from '../../utils/workflowFile';
import { isCI } from '../../utils/ci';

export function resolveWorkflowRunSshInput({
  ssh,
  idleTimeoutSeconds,
}: {
  ssh: boolean;
  idleTimeoutSeconds: number | undefined;
}): { idleTimeoutSeconds: number | undefined } | null {
  if (idleTimeoutSeconds !== undefined && !ssh) {
    throw new Error('--ssh-idle-timeout requires --ssh.');
  }
  return ssh ? { idleTimeoutSeconds } : null;
}

export function resolveWorkflowRunGitInput({
  branch,
  commitHash,
}: {
  branch: string | undefined;
  commitHash: string | undefined;
}): WorkflowRunGitInput | undefined {
  if (branch === undefined || commitHash === undefined) {
    return undefined;
  }
  const normalizedCommitHash = commitHash.toLowerCase();
  if (!/^[0-9a-f]{40}$/.test(normalizedCommitHash)) {
    throw new Error(
      `--git-commit-hash must be the full 40-character commit SHA, got "${commitHash}".`
    );
  }
  return { branch, commitHash: normalizedCommitHash };
}

export default class WorkflowRun extends EasCommand {
  static override description =
    'run an EAS workflow. The entire local project directory will be packaged and uploaded to EAS servers for the workflow run, unless the --ref flag is used';

  static override args = {
    file: Args.string({
      description: 'Path to the workflow file to run',
      required: true,
    }),
  };

  static override flags = {
    ...EASNonInteractiveFlag,
    wait: Flags.boolean({
      default: false,
      allowNo: true,
      description: 'Exit codes: 0 = success, 11 = failure, 12 = canceled, 13 = wait aborted.',
      summary: 'Wait for workflow run to complete. Defaults to false.',
    }),
    input: Flags.string({
      char: 'F',
      aliases: ['f', 'field'],
      multiple: true,
      description:
        'Add a parameter in key=value format. Use multiple instances of this flag to set multiple inputs.',
      summary: 'Set workflow inputs',
    }),
    ref: Flags.string({
      description:
        "The git reference must exist in the project's git repository, and the workflow file must exist at that reference. When this flag is used, the local project is not uploaded; instead, the workflow is run from the exact state of the project at the chosen reference.",
      summary: 'Git reference to run the workflow on',
      exclusive: ['git-branch', 'git-commit-hash'],
    }),
    'git-branch': Flags.string({
      description:
        'Name of the branch the uploaded project comes from, for example "main". The run is listed under this branch on the EAS dashboard. Requires --git-commit-hash. Cannot be used with --ref.',
      summary: 'Git branch of the uploaded project',
      dependsOn: ['git-commit-hash'],
      exclusive: ['ref'],
    }),
    'git-commit-hash': Flags.string({
      description:
        "Full 40-character SHA of the commit the uploaded project comes from. The commit must exist in the project's linked GitHub repository. Requires --git-branch. Cannot be used with --ref.",
      summary: 'Git commit of the uploaded project',
      dependsOn: ['git-branch'],
      exclusive: ['ref'],
    }),
    ssh: Flags.boolean({
      default: false,
      description: 'Open an SSH session on each VM job for live debugging with `eas workflow:ssh`.',
      summary: '[EXPERIMENTAL] Enable SSH on the run',
    }),
    'ssh-idle-timeout': Flags.integer({
      description:
        'Seconds to keep an SSH session open after its job finishes, while no client is connected. The session is always available for the whole job. Requires --ssh. Must be between 0 and 3600; defaults to 0 (close as soon as the job finishes and nobody is connected).',
      summary: '[EXPERIMENTAL] SSH idle timeout in seconds',
      min: 0,
      max: 3600,
    }),
    ...EasJsonOnlyFlag,
  };

  static override contextDefinition = {
    ...this.ContextOptions.DynamicProjectConfig,
    ...this.ContextOptions.ProjectDir,
    ...this.ContextOptions.Vcs,
    ...this.ContextOptions.LoggedIn,
  };

  async runAsync(): Promise<void> {
    const { flags, args } = await this.parse(WorkflowRun);

    if (flags.json) {
      enableJsonOutput();
    }

    const sshInput = resolveWorkflowRunSshInput({
      ssh: flags.ssh,
      idleTimeoutSeconds: flags['ssh-idle-timeout'],
    });
    const {
      getDynamicPrivateProjectConfigAsync,
      loggedIn: { graphqlClient },
      vcsClient,
      projectDir,
    } = await this.getContextAsync(WorkflowRun, {
      nonInteractive: flags['non-interactive'],
      withServerSideEnvironment: null,
    });

    const {
      projectId,
      exp: { slug: projectName },
    } = await getDynamicPrivateProjectConfigAsync({
      skipPlugins: true,
    });
    const account = await getOwnerAccountForProjectIdAsync(graphqlClient, projectId);

    let yamlConfig: string;
    let workflowRunId: string;
    let workflowRevisionId: string | undefined;
    let gitRef: string | undefined;
    let referencedFiles: WorkflowReferencedFileInput[] | undefined;

    if (flags.ref) {
      // Run from git ref
      const fileName = path.basename(args.file);
      // Find the real commit, make sure the ref is valid
      gitRef = (
        await spawnAsync('git', ['rev-parse', flags.ref], {
          cwd: projectDir,
        })
      ).output[0].trim();
      if (!gitRef) {
        throw new Error('Failed to resolve git reference');
      }
      Log.log(`Using workflow file ${fileName} at ${gitRef}`);
      let revisionResult: WorkflowRevision | undefined;
      try {
        revisionResult = await WorkflowRevisionMutation.getOrCreateWorkflowRevisionFromGitRefAsync(
          graphqlClient,
          {
            appId: projectId,
            fileName,
            gitRef,
          }
        );
      } catch (err) {
        if (
          err instanceof CombinedError &&
          isPermissionDenied(err.graphQLErrors, err.networkError)
        ) {
          throw err;
        }
        throw new Error(
          `Failed to find or create workflow revision for ${fileName} at ${flags.ref}: ${err}`
        );
      }
      Log.debug(`Workflow revision: ${JSON.stringify(revisionResult, null, 2)}`);
      if (!revisionResult) {
        throw new Error(
          `Failed to find or create workflow revision for ${fileName} at ${flags.ref}`
        );
      }
      yamlConfig = revisionResult.yamlConfig;
      workflowRevisionId = revisionResult.id;
    } else {
      // Run from local file
      try {
        const workflowFileContents = await WorkflowFile.readWorkflowFileContentsAsync({
          projectDir,
          filePath: args.file,
        });
        Log.log(`Using workflow file from ${workflowFileContents.filePath}`);
        yamlConfig = workflowFileContents.yamlConfig;
      } catch (err) {
        Log.error('Failed to read workflow file.');

        throw err;
      }
      referencedFiles = await collectReferencedWorkflowFilesAsync({
        projectDir,
        rootFileName: path.basename(args.file),
        rootYamlConfig: yamlConfig,
      });
    }

    // Validate workflow YAML
    try {
      await WorkflowRevisionMutation.validateWorkflowYamlConfigAsync(graphqlClient, {
        appId: projectId,
        yamlConfig,
        referencedFiles,
      });
    } catch (error) {
      if (error instanceof CombinedError) {
        WorkflowFile.maybePrintWorkflowFileValidationErrors({
          error,
        });

        throw error;
      }
    }

    let inputs: Record<string, unknown> | undefined;

    // Check for stdin input
    const stdinData = await maybeReadStdinAsync();

    const inputsFromFlags = [...(flags.input ?? [])];

    // Validate that both stdin and -F flags are not provided simultaneously
    if (stdinData && inputsFromFlags.length > 0) {
      throw new Error(
        'Cannot use both stdin JSON input and -F flags simultaneously. Please use only one input method.'
      );
    }

    if (stdinData) {
      inputs = parseJsonInputs(stdinData);
    } else if (inputsFromFlags.length > 0) {
      inputs = parseInputs(inputsFromFlags);
    }

    // Parse workflow inputs from YAML and prompt for missing required inputs
    const inputSpecs = parseWorkflowInputsFromYaml(yamlConfig);
    if (!flags['non-interactive']) {
      inputs = await maybePromptForMissingInputsAsync({ inputSpecs, inputs: inputs ?? {} });
    }

    if (inputs && Object.keys(inputs).length > 0) {
      Log.addNewLineIfNone();
      Log.newLine();
      Log.log('Running with inputs:');
      for (const [key, value] of Object.entries(inputs)) {
        Log.log(`- ${chalk.bold(key)}: ${JSON.stringify(value)}`);
      }
    }

    let projectArchiveBucketKey: string;
    let easJsonBucketKey: string | null = null;
    let packageJsonBucketKey: string | null = null;

    const easJsonPath = path.join(projectDir, 'eas.json');
    const packageJsonPath = path.join(projectDir, 'package.json');

    const projectRootDirectory = slash(
      path.relative(await vcsClient.getRootPathAsync(), projectDir) || '.'
    );

    if (gitRef) {
      // Run from git ref
      let runResult: { id: string };
      try {
        runResult = await WorkflowRunMutation.createWorkflowRunFromGitRefAsync(graphqlClient, {
          workflowRevisionId: workflowRevisionId ?? '',
          gitRef,
          inputs,
          ssh: sshInput,
        });
      } catch (err) {
        throw new Error(`Failed to create workflow run: ${err}`);
      }
      workflowRunId = runResult.id;
    } else {
      // Run from local file
      const gitInput = resolveWorkflowRunGitInput({
        branch: flags['git-branch'],
        commitHash: flags['git-commit-hash'],
      });
      try {
        ({ projectArchiveBucketKey } = await uploadAccountScopedProjectSourceAsync({
          graphqlClient,
          vcsClient,
          accountId: account.id,
        }));

        if (await fileExistsAsync(easJsonPath)) {
          ({ fileBucketKey: easJsonBucketKey } = await uploadAccountScopedFileAsync({
            graphqlClient,
            accountId: account.id,
            filePath: easJsonPath,
            maxSizeBytes: 1024 * 1024,
          }));
        } else {
          Log.warn(
            `⚠ No ${chalk.bold('eas.json')} found in the project directory. Running ${chalk.bold(
              'type: build'
            )} jobs will not work. Run ${chalk.bold(
              'eas build:configure'
            )} to configure your project for builds.`
          );
        }

        if (await fileExistsAsync(packageJsonPath)) {
          ({ fileBucketKey: packageJsonBucketKey } = await uploadAccountScopedFileAsync({
            graphqlClient,
            accountId: account.id,
            filePath: packageJsonPath,
            maxSizeBytes: 1024 * 1024,
          }));
        } else {
          Log.warn(
            `⚠ No ${chalk.bold(
              'package.json'
            )} found in the project directory. It is used to automatically infer best job configuration for your project. You may want to define ${chalk.bold(
              'image'
            )} property in your workflow to specify the image to use.`
          );
        }
      } catch (err) {
        Log.error('Failed to upload project sources.');

        throw err;
      }

      try {
        ({ id: workflowRunId } = await WorkflowRunMutation.createWorkflowRunAsync(graphqlClient, {
          appId: projectId,
          workflowRevisionInput: {
            fileName: path.basename(args.file),
            yamlConfig,
            referencedFiles,
          },
          workflowRunInput: {
            inputs,
            projectSource: {
              type: WorkflowProjectSourceType.Gcs,
              projectArchiveBucketKey,
              easJsonBucketKey,
              packageJsonBucketKey,
              projectRootDirectory,
            },
            ssh: sshInput,
            git: gitInput,
          },
        }));
      } catch (err) {
        Log.error('Failed to start the workflow with the API.');

        throw err;
      }
    }

    Log.newLine();
    Log.log(`See logs: ${link(getWorkflowRunUrl(account.name, projectName, workflowRunId))}`);

    if (sshInput) {
      Log.log('SSH enabled. Each VM job logs the `eas workflow:ssh` command to connect.');
    }

    if (!flags.wait) {
      if (flags.json) {
        printJsonOnlyOutput({
          id: workflowRunId,
          url: getWorkflowRunUrl(account.name, projectName, workflowRunId),
        });
      }

      return;
    }

    const spinnerUsesStdErr = isCI() || flags.json;

    const { status } = await showWorkflowStatusAsync(graphqlClient, {
      workflowRunId,
      spinnerUsesStdErr,
    });

    if (flags.json) {
      const workflowRun = await WorkflowRunQuery.withJobsByIdAsync(graphqlClient, workflowRunId, {
        useCache: false,
      });

      printJsonOnlyOutput({
        ...workflowRun,
        url: getWorkflowRunUrl(account.name, projectName, workflowRunId),
      });
    }

    if (status === WorkflowRunStatus.Failure) {
      process.exitCode = workflowRunExitCodes.WORKFLOW_FAILED;
    } else if (status === WorkflowRunStatus.Canceled) {
      process.exitCode = workflowRunExitCodes.WORKFLOW_CANCELED;
    }
  }
}
