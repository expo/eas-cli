import { SystemError, UserError } from '@expo/eas-build-job';
import { type bunyan } from '@expo/logger';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import readline from 'node:readline';

import { leaseAgentRunProviderCredentialsAsync } from './agentRunLease';
import {
  type AgentCli,
  type AgentInvocation,
  type AgentLogMessage,
  type McpServer,
  createProjectContextPrompt,
} from './agents/agent';
import { CLAUDE_CODE_CLI, encodeUrlForClaudeCode, prepareClaudeCodeAsync } from './agents/claude';
import { CODEX_CLI, prepareCodexAsync } from './agents/codex';
import { Sentry } from '../../sentry';
import { installIsolatedNpmPackageAsync } from '../../utils/installIsolatedNpmPackageAsync';
import { killProcessGroup } from '../../utils/processes';

export type AgentKind = 'claude-code' | 'codex';

const AGENT_CLIS: Record<AgentKind, AgentCli> = {
  'claude-code': CLAUDE_CODE_CLI,
  codex: CODEX_CLI,
};
export const AGENT_KINDS = Object.keys(AGENT_CLIS) as AgentKind[];
const KILL_GRACE_PERIOD_MS = 10_000;
const OUTPUT_CLOSE_GRACE_PERIOD_MS = 5_000;

export async function runAgentAsync({
  agentKind,
  agentRunId,
  appId,
  additionalInstructions,
  prompt,
  model,
  effort,
  expoToken,
  agentRunWorkerToken,
  expoApiV2BaseUrl,
  mcpUrl,
  userMcpServers,
  pathEnv,
  npmCacheUrl,
  logger,
  addBuildLogMask,
  signal,
}: {
  agentKind: AgentKind;
  agentRunId: string;
  appId: string;
  additionalInstructions?: string;
  prompt: string;
  model?: string;
  effort?: string;
  expoToken: string;
  agentRunWorkerToken: string;
  expoApiV2BaseUrl: string;
  /** The Expo MCP server's streamable HTTP endpoint. */
  mcpUrl: string;
  userMcpServers: Record<string, McpServer>;
  pathEnv: string;
  npmCacheUrl?: string;
  logger: bunyan;
  addBuildLogMask: (secret: string) => void;
  signal: AbortSignal;
}): Promise<void> {
  const leaseOptions = { expoApiV2BaseUrl, agentRunWorkerToken, signal };
  let credentials = await leaseAgentRunProviderCredentialsAsync(leaseOptions);

  const runDirectory = await fs.mkdtemp(path.join(os.tmpdir(), 'eas-agent-run-'));
  try {
    const cliDirectory = path.join(runDirectory, 'cli');
    const homeDirectory = path.join(runDirectory, 'home');
    const tmpDirectory = path.join(runDirectory, 'tmp');
    const workingDirectory = path.join(runDirectory, 'cwd');
    await Promise.all(
      [cliDirectory, homeDirectory, tmpDirectory, workingDirectory].map(directory =>
        fs.mkdir(directory)
      )
    );
    // Of the job's environment, only `PATH` reaches npm and the agent.
    const minimalEnv = {
      PATH: pathEnv,
      HOME: homeDirectory,
      TMPDIR: tmpDirectory,
      LANG: 'C.UTF-8',
    };

    const { packageSpec, bin, formatOutputLine, findFatalError } = AGENT_CLIS[agentKind];
    logger.info(`Installing ${packageSpec}.`);
    try {
      await installIsolatedNpmPackageAsync({
        packageSpec,
        directory: cliDirectory,
        npmCacheUrl,
        pathEnv,
        signal,
      });
    } catch (error) {
      signal.throwIfAborted();
      throw new SystemError(
        `Could not install ${packageSpec} on the worker, so the agent cannot start. This is usually a temporary network or registry problem; start the agent run again.`,
        { cause: error }
      );
    }

    const mcpServer = {
      url: mcpUrl,
      headers: { Authorization: `Bearer ${expoToken}`, 'X-Expo-Agent-Run-Id': agentRunId },
    };
    for (const { url, headers } of Object.values(userMcpServers)) {
      for (const secret of new Set([
        url,
        new URL(url).href,
        encodeUrlForClaudeCode(url),
        ...Object.values(headers),
      ])) {
        addBuildLogMask(secret);
      }
    }
    const projectContextPrompt = createProjectContextPrompt(appId);
    const systemPrompt =
      additionalInstructions !== undefined
        ? `${projectContextPrompt}\n\n${additionalInstructions}`
        : projectContextPrompt;
    logger.info('Starting the agent.');
    for (let isResuming = false; ; isResuming = true) {
      signal.throwIfAborted();
      let invocation: AgentInvocation;
      switch (agentKind) {
        case 'claude-code':
          invocation = await prepareClaudeCodeAsync({
            homeDirectory,
            minimalEnv,
            mcpServer,
            userMcpServers,
            systemPrompt,
            prompt,
            model,
            effort,
            credentials,
            isResuming,
          });
          break;
        case 'codex':
          invocation = await prepareCodexAsync({
            homeDirectory,
            minimalEnv,
            mcpServer,
            userMcpServers,
            systemPrompt,
            prompt,
            model,
            effort,
            credentials,
            isResuming,
          });
          break;
      }

      for (const secret of invocation.secrets) {
        addBuildLogMask(secret);
      }
      const { exitCode, exitSignal } = await runAgentProcessAsync({
        command: path.join(cliDirectory, 'node_modules', '.bin', bin),
        ...invocation,
        cwd: workingDirectory,
        formatOutputLine,
        findFatalError,
        logger,
        signal,
      });
      if (exitCode === 0) {
        return;
      }
      const exitDescription = exitSignal
        ? `was terminated by ${exitSignal}`
        : `exited with code ${exitCode}`;

      // www hands out the stored token until it has expired, so a different token means the
      // one the agent used has expired.
      const nextCredentials = await leaseAgentRunProviderCredentialsAsync(leaseOptions);
      if (nextCredentials.accessToken === credentials.accessToken) {
        throw new UserError(
          'EAS_RUN_AGENT_FAILED',
          `The agent ${exitDescription} before it finished the task. Its output above shows what went wrong; fix the cause and start a new agent run.`
        );
      }
      logger.info(
        `The agent ${exitDescription} after its provider credentials expired. Resuming it with new credentials.`
      );
      credentials = nextCredentials;
    }
  } finally {
    await fs.rm(runDirectory, { recursive: true, force: true });
  }
}

async function runAgentProcessAsync({
  command,
  args,
  env,
  cwd,
  stdin,
  findFatalError,
  formatOutputLine,
  logger,
  signal,
}: {
  command: string;
  args: string[];
  env: Record<string, string>;
  cwd: string;
  stdin: string;
  findFatalError: AgentCli['findFatalError'];
  formatOutputLine: AgentCli['formatOutputLine'];
  logger: bunyan;
  signal: AbortSignal;
}): Promise<{ exitCode: number | null; exitSignal: NodeJS.Signals | null }> {
  signal.throwIfAborted();
  // Detached, so the agent leads a process group that can be signaled as a whole.
  const child = spawn(command, args, { cwd, env, detached: true });
  const outputClosed = new Promise<void>(resolve => child.once('close', () => resolve()));

  let killTimer: NodeJS.Timeout | undefined;
  let fatalError: Error | undefined;

  const stop = (): void => {
    if (killTimer) {
      return;
    }
    killProcessGroup(child, 'SIGTERM');
    killTimer = setTimeout(() => killProcessGroup(child, 'SIGKILL'), KILL_GRACE_PERIOD_MS);
  };

  const stdoutLogger = logger.child({ source: 'stdout' });
  readline.createInterface({ input: child.stdout }).on('line', line => {
    let messages: AgentLogMessage[];
    try {
      messages = formatOutputLine(line);
      fatalError ??= findFatalError?.(line);
    } catch (error) {
      // An exception in a readline listener is uncaught and would end the worker process.
      Sentry.capture('Could not format a line of the agent output', error as Error);
      return;
    }
    for (const { level, message } of messages) {
      stdoutLogger[level](message.trimEnd());
    }
    if (fatalError) {
      stop();
    }
  });
  const stderrLogger = logger.child({ source: 'stderr' });
  readline.createInterface({ input: child.stderr }).on('line', line => {
    stderrLogger.info(line);
  });

  // The agent may exit before it reads the prompt; its exit status reports that.
  child.stdin.on('error', () => {});
  child.stdin.end(stdin);

  signal.addEventListener('abort', stop);
  let exitCode: number | null;
  let exitSignal: NodeJS.Signals | null;
  try {
    [exitCode, exitSignal] = await once(child, 'exit');
  } catch (error: any) {
    // `once` rejects when the child emits `error`, which is how a failed spawn reports.
    throw new SystemError(
      `Could not start the agent CLI on the worker: ${error.message}. Start the agent run again, and contact Expo support if it keeps failing.`,
      { cause: error }
    );
  } finally {
    clearTimeout(killTimer);
    signal.removeEventListener('abort', stop);
  }

  // Whatever the agent left running ends with it. Something outside its process group could
  // still hold the output open, so the wait for the last lines is bounded.
  killProcessGroup(child, 'SIGKILL');
  let outputGraceTimer: NodeJS.Timeout | undefined;
  await Promise.race([
    outputClosed,
    new Promise<void>(resolve => {
      outputGraceTimer = setTimeout(resolve, OUTPUT_CLOSE_GRACE_PERIOD_MS);
    }),
  ]);
  clearTimeout(outputGraceTimer);

  signal.throwIfAborted();
  if (fatalError) {
    throw fatalError;
  }
  return { exitCode, exitSignal };
}
