import { ArchiveSourceType, SystemError, UserError } from '@expo/eas-build-job';
import { BuildFunction, BuildStepInput, BuildStepInputValueTypeName } from '@expo/steps';

import { configureGlobalGitIdentityAsync, stripRepositoryCredentialsAsync } from '../../common/git';
import { CustomBuildContext } from '../../customBuildContext';
import { withLogPhaseAsync } from '../../utils/logPhase';
import { startSandboxDaemonAsync } from '../utils/sandboxDaemon';
import { requireSandboxWorkerApi } from '../utils/sandboxWorkerApi';

const RECONNECT_DELAY_MS = 1_000;
const AWAIT_SANDBOX_STEP_NAME = 'Await sandbox completion';

export function createStartSandboxBuildFunction(ctx: CustomBuildContext): BuildFunction {
  return new BuildFunction({
    namespace: 'eas',
    id: 'start_sandbox',
    name: 'Start sandbox daemon',
    __metricsId: 'eas/start_sandbox',
    inputProviders: [
      BuildStepInput.createProvider({
        id: 'sandbox_id',
        required: true,
        allowedValueTypeName: BuildStepInputValueTypeName.STRING,
      }),
      BuildStepInput.createProvider({
        id: 'max_duration_seconds',
        required: false,
        allowedValueTypeName: BuildStepInputValueTypeName.NUMBER,
      }),
      BuildStepInput.createProvider({
        id: 'git_user_name',
        required: false,
        allowedValueTypeName: BuildStepInputValueTypeName.STRING,
      }),
      BuildStepInput.createProvider({
        id: 'git_user_email',
        required: false,
        allowedValueTypeName: BuildStepInputValueTypeName.STRING,
      }),
    ],
    fn: async (stepCtx, { inputs, signal, env }) => {
      const workerApi = requireSandboxWorkerApi(ctx);
      const mcpServerUrl = ctx.mcpServerUrl;
      if (!mcpServerUrl) {
        throw new SystemError('MCP server URL is required to start the sandbox daemon.');
      }
      const maxDurationSeconds = inputs.max_duration_seconds?.value;
      if (
        maxDurationSeconds !== undefined &&
        (typeof maxDurationSeconds !== 'number' ||
          !Number.isFinite(maxDurationSeconds) ||
          maxDurationSeconds <= 0)
      ) {
        throw new UserError(
          'EAS_SANDBOX_INVALID_DURATION',
          `Invalid sandbox maximum duration: ${String(maxDurationSeconds)}. Provide a finite number greater than zero, or omit max_duration_seconds.`
        );
      }
      if (ctx.job.projectArchive.type === ArchiveSourceType.GIT) {
        // Scripts and commands inside the sandbox could read the token from .git/config.
        await stripRepositoryCredentialsAsync({
          repositoryDirectory: stepCtx.global.wasCheckedOut()
            ? ctx.projectTargetDirectory
            : ctx.projectSourceDirectory,
        });
      }

      const gitUserName = inputs.git_user_name?.value;
      const gitUserEmail = inputs.git_user_email?.value;
      if (isNonEmptyString(gitUserName) && isNonEmptyString(gitUserEmail)) {
        try {
          // Global config is a default: repository config, `git -c` and the GIT_AUTHOR_* and
          // GIT_COMMITTER_* variables all override it. The step env gives git the HOME that
          // sandbox shells get.
          await configureGlobalGitIdentityAsync({ name: gitUserName, email: gitUserEmail, env });
        } catch (err) {
          stepCtx.logger.warn(
            { err },
            'Failed to set the default git identity. The identity in the sandbox can be missing or incomplete, so set user.name and user.email before you run git commit.'
          );
        }
      } else if (gitUserName !== undefined || gitUserEmail !== undefined) {
        stepCtx.logger.warn(
          'Skipped the default git identity, because it needs both git_user_name and git_user_email, and neither can be empty. The sandbox starts without one.'
        );
      }

      const daemon = await startSandboxDaemonAsync({
        credential: workerApi.token,
        serverUrl: mcpServerUrl,
        reconnectDelayMs: RECONNECT_DELAY_MS,
        logger: stepCtx.logger,
        signal,
        workingDirectory: stepCtx.workingDirectory,
        env,
        workerApi,
      });
      try {
        await daemon.ready;
        signal?.throwIfAborted();
        await workerApi.markReadyAsync({ signal }).catch((error: unknown) => {
          signal?.throwIfAborted();
          throw new SystemError(
            `Failed to mark sandbox ${String(inputs.sandbox_id.value)} as ready.`,
            { cause: error }
          );
        });
        signal?.throwIfAborted();
        stepCtx.logger.info('Sandbox daemon started.');

        await withLogPhaseAsync(stepCtx.logger, AWAIT_SANDBOX_STEP_NAME, async () => {
          const timeoutSignal =
            maxDurationSeconds === undefined
              ? undefined
              : AbortSignal.timeout(Math.ceil(maxDurationSeconds * 1000));
          await waitForCompletionAsync(
            AbortSignal.any([
              ...(signal ? [signal] : []),
              ...(timeoutSignal ? [timeoutSignal] : []),
            ])
          );
          if (timeoutSignal?.aborted) {
            stepCtx.logger.info(
              `Sandbox reached its maximum runtime of ${maxDurationSeconds} seconds. Stopping.`
            );
          }
        });
      } finally {
        await daemon.stopAsync();
      }
    },
  });
}

function isNonEmptyString(value: unknown): value is string {
  return typeof value === 'string' && value !== '';
}

async function waitForCompletionAsync(signal: AbortSignal): Promise<void> {
  if (signal.aborted) {
    return;
  }
  await new Promise<void>(resolve => {
    signal.addEventListener('abort', () => resolve(), { once: true });
  });
}
