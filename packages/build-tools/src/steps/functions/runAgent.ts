import { SystemError, UserError } from '@expo/eas-build-job';
import {
  BuildFunction,
  BuildRuntimePlatform,
  BuildStepInput,
  BuildStepInputValueTypeName,
} from '@expo/steps';
import { z } from 'zod';

import { CustomBuildContext } from '../../customBuildContext';
import { getStringEnvironmentSecretValue } from '../../utils/environmentSecrets';
import { AGENT_KINDS, runAgentAsync } from '../utils/agentRun';
import { AGENT_RUN_WORKER_TOKEN_ENV } from '../utils/agentRunLease';
import { MCP_SERVER_NAME, parseJsonLine } from '../utils/agents/agent';

const MAX_ADDITIONAL_INSTRUCTIONS_LENGTH = 8192;

export function createRunAgentBuildFunction(ctx: CustomBuildContext): BuildFunction {
  return new BuildFunction({
    namespace: 'eas',
    id: 'run_agent',
    name: 'Run agent',
    __metricsId: 'eas/run_agent',
    supportedRuntimePlatforms: [BuildRuntimePlatform.LINUX],
    inputProviders: [
      BuildStepInput.createProvider({
        id: 'agent_kind',
        required: true,
        allowedValueTypeName: BuildStepInputValueTypeName.STRING,
      }),
      BuildStepInput.createProvider({
        id: 'agent_run_id',
        required: true,
        allowedValueTypeName: BuildStepInputValueTypeName.STRING,
      }),
      BuildStepInput.createProvider({
        id: 'max_duration_seconds',
        required: true,
        allowedValueTypeName: BuildStepInputValueTypeName.NUMBER,
      }),
      BuildStepInput.createProvider({
        id: 'prompt',
        required: true,
        allowedValueTypeName: BuildStepInputValueTypeName.STRING,
      }),
      BuildStepInput.createProvider({
        id: 'model',
        required: false,
        allowedValueTypeName: BuildStepInputValueTypeName.STRING,
      }),
      BuildStepInput.createProvider({
        id: 'effort',
        required: false,
        allowedValueTypeName: BuildStepInputValueTypeName.STRING,
      }),
      BuildStepInput.createProvider({
        id: 'additional_instructions',
        required: false,
        allowedValueTypeName: BuildStepInputValueTypeName.STRING,
      }),
    ],
    fn: async (stepCtx, { inputs, env, signal }) => {
      const inputErrors = {
        agentKind: `The "agent_kind" input must be one of ${AGENT_KINDS.join(', ')}, but received "${String(inputs.agent_kind.value)}".`,
        agentRunId: `The "agent_run_id" input must be the UUID of an agent run, but received "${String(inputs.agent_run_id.value)}".`,
        maxDurationSeconds: `The "max_duration_seconds" input must be a positive whole number of seconds, but received "${String(inputs.max_duration_seconds.value)}".`,
        prompt: 'The "prompt" input must be a non-empty string.',
        model: `The "model" input must be a non-empty model name, but received "${String(inputs.model.value)}".`,
        effort: `The "effort" input must be a non-empty effort level, but received "${String(inputs.effort.value)}".`,
        additionalInstructions: `The "additional_instructions" input must be a non-empty string of at most ${MAX_ADDITIONAL_INSTRUCTIONS_LENGTH} characters.`,
      };
      const parsedInputs = z
        .object({
          agent_kind: z.enum(AGENT_KINDS, { error: inputErrors.agentKind }),
          agent_run_id: z.uuid({ error: inputErrors.agentRunId }),
          max_duration_seconds: z
            .number({ error: inputErrors.maxDurationSeconds })
            .int({ error: inputErrors.maxDurationSeconds })
            .positive({ error: inputErrors.maxDurationSeconds }),
          prompt: z.string({ error: inputErrors.prompt }).min(1, { error: inputErrors.prompt }),
          model: z
            .string({ error: inputErrors.model })
            .min(1, { error: inputErrors.model })
            .optional(),
          effort: z
            .string({ error: inputErrors.effort })
            .min(1, { error: inputErrors.effort })
            .optional(),
          additional_instructions: z
            .string({ error: inputErrors.additionalInstructions })
            .min(1, { error: inputErrors.additionalInstructions })
            .max(MAX_ADDITIONAL_INSTRUCTIONS_LENGTH, { error: inputErrors.additionalInstructions })
            .optional(),
        })
        .safeParse({
          agent_kind: inputs.agent_kind.value,
          agent_run_id: inputs.agent_run_id.value,
          max_duration_seconds: inputs.max_duration_seconds.value,
          prompt: inputs.prompt.value,
          model: inputs.model.value,
          effort: inputs.effort.value,
          additional_instructions: inputs.additional_instructions.value,
        });
      if (!parsedInputs.success) {
        throw createValidationError(parsedInputs.error);
      }
      const {
        agent_kind: agentKind,
        agent_run_id: agentRunId,
        max_duration_seconds: maxDurationSeconds,
        prompt,
        model,
        effort,
        additional_instructions: additionalInstructions,
      } = parsedInputs.data;
      const mcpServersError = `The EAS_AGENT_RUN_MCP_SERVERS environment variable must be a JSON object that maps server names made of letters, digits, underscores and hyphens, other than "${MCP_SERVER_NAME}", to objects with a "url", optional string "headers" and an optional "allowed_tools" list of tool names made of letters, digits, dots, underscores and hyphens.`;
      const parsedEnv = z
        .object({
          EXPO_TOKEN: z
            .string({ error: 'EXPO_TOKEN is required to run an agent.' })
            .min(1, { error: 'EXPO_TOKEN is required to run an agent.' }),
          PATH: z
            .string({ error: 'PATH is required to run an agent.' })
            .min(1, { error: 'PATH is required to run an agent.' }),
          EAS_BUILD_NPM_CACHE_URL: z.string().optional(),
          EAS_AGENT_RUN_MCP_SERVERS: z
            .string()
            .optional()
            .transform(value => (value === undefined ? {} : parseJsonLine(value)))
            .pipe(
              z.record(
                z
                  .string()
                  .regex(/^[a-zA-Z0-9_-]+$/)
                  .refine(name => name !== MCP_SERVER_NAME),
                z
                  .object(
                    {
                      url: z.url({ error: mcpServersError }),
                      headers: z
                        .record(z.string(), z.string({ error: mcpServersError }), {
                          error: mcpServersError,
                        })
                        .default({}),
                      allowed_tools: z
                        .array(
                          z
                            .string({ error: mcpServersError })
                            .regex(/^[A-Za-z0-9._-]{1,128}$/, { error: mcpServersError }),
                          { error: mcpServersError }
                        )
                        .optional(),
                    },
                    { error: mcpServersError }
                  )
                  .transform(({ allowed_tools: allowedTools, ...server }) => ({
                    ...server,
                    allowedTools,
                  })),
                { error: mcpServersError }
              )
            ),
        })
        .safeParse(env);
      if (!parsedEnv.success) {
        throw createValidationError(parsedEnv.error);
      }
      const {
        EXPO_TOKEN: expoToken,
        PATH: pathEnv,
        EAS_BUILD_NPM_CACHE_URL: npmCacheUrl,
        EAS_AGENT_RUN_MCP_SERVERS: userMcpServers,
      } = parsedEnv.data;
      // Unlike `EXPO_TOKEN`, this token is not in `env`. `BuildContext` leaves it out of the env
      // of the job, so it is read from the job secrets.
      const agentRunWorkerToken = getStringEnvironmentSecretValue(
        ctx.job.secrets?.environmentSecrets,
        AGENT_RUN_WORKER_TOKEN_ENV
      );
      if (!agentRunWorkerToken) {
        throw new SystemError(
          `This agent job has no ${AGENT_RUN_WORKER_TOKEN_ENV} secret. ` +
            'www gives one to every agent job, and the worker needs it to lease provider credentials. ' +
            'Start a new agent run, and contact support if it happens again.'
        );
      }
      if (!ctx.expoApiV2BaseUrl) {
        throw new SystemError('Expo API URL is required to run an agent.');
      }
      if (!ctx.mcpServerUrl) {
        throw new SystemError('MCP server URL is required to run an agent.');
      }
      if (!ctx.runtimeApi.addBuildLogMask) {
        throw new SystemError('A build log secrets filter is required to run an agent.');
      }
      // The worker config holds the MCP server's WebSocket URL; its HTTP endpoint is on the same host.
      const mcpUrl = new URL('/mcp', ctx.mcpServerUrl);
      mcpUrl.protocol = mcpUrl.protocol.replace(/^ws/, 'http');

      const timeoutError = new UserError(
        'EAS_RUN_AGENT_TIMEOUT',
        `The agent did not finish within its limit of ${maxDurationSeconds} seconds, so it was stopped. Raise the agent's maximum duration or give it a smaller task, then start a new agent run.`
      );
      const timeoutController = new AbortController();
      const timeout = setTimeout(
        () => timeoutController.abort(timeoutError),
        maxDurationSeconds * 1000
      );
      try {
        await runAgentAsync({
          agentKind,
          agentRunId,
          appId: ctx.job.appId,
          additionalInstructions,
          prompt,
          model,
          effort,
          expoToken,
          agentRunWorkerToken,
          expoApiV2BaseUrl: ctx.expoApiV2BaseUrl,
          mcpUrl: mcpUrl.toString(),
          userMcpServers,
          pathEnv,
          npmCacheUrl,
          logger: stepCtx.logger,
          addBuildLogMask: ctx.runtimeApi.addBuildLogMask,
          signal: signal
            ? AbortSignal.any([signal, timeoutController.signal])
            : timeoutController.signal,
        });
      } finally {
        clearTimeout(timeout);
      }
    },
  });
}

function createValidationError(error: z.ZodError): SystemError {
  return new SystemError(Array.from(new Set(error.issues.map(issue => issue.message))).join(' '));
}
