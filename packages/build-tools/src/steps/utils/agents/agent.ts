import { SystemError } from '@expo/eas-build-job';
import { z } from 'zod';

import { type AgentRunProviderCredentials } from '../agentRunLease';

export const MCP_SERVER_NAME = 'expo';

export interface McpServer {
  url: string;
  headers: Record<string, string>;
  allowedTools?: string[];
}

export interface AgentInvocation {
  args: string[];
  env: Record<string, string>;
  stdin: string;
  secrets: string[];
}

export interface AgentLogMessage {
  level: 'info' | 'warn' | 'error';
  message: string;
}

export interface AgentCli {
  packageSpec: string;
  bin: string;
  formatOutputLine(line: string): AgentLogMessage[];
  findFatalError?(outputLine: string): Error | undefined;
}

export function parseJsonLine(line: string): unknown {
  try {
    return JSON.parse(line);
  } catch {
    return undefined;
  }
}

export function tolerantArray<Element extends z.ZodType>(element: Element) {
  // `.catch(undefined)` turns an element the schema rejects into `undefined`.
  return z
    .array(element.optional().catch(undefined))
    .transform(elements =>
      elements.filter((parsed): parsed is z.output<Element> => parsed !== undefined)
    );
}

/** The text blocks of a content list, as both the Anthropic API and MCP shape them. */
export const ContentBlocksSchema = tolerantArray(
  z.object({ type: z.literal('text'), text: z.string() })
);

export function contentBlocksText(blocks: z.output<typeof ContentBlocksSchema>): string {
  return blocks.map(block => block.text).join('\n');
}

export function createProjectContextPrompt(appId: string): string {
  return `This agent run belongs to the Expo project with ID ${appId}. When an Expo MCP tool takes \`appId\` or \`appFullName\`, pass this ID as \`appId\`, unless the task names a different project.`;
}

// Repeats the task because Codex's `resume --last` starts a new session when none was saved,
// and that session would otherwise have no task.
export function createContinuationPrompt(prompt: string): string {
  return `Your previous run of this task stopped before it was finished. Continue it from where it stopped; do not start over. The task was:\n\n${prompt}`;
}

export function createProviderMismatchError(
  cliName: string,
  credentials: AgentRunProviderCredentials
): SystemError {
  return new SystemError(
    `The agent run uses ${cliName}, but Expo issued ${credentials.provider} credentials for it. This is a problem on our side; contact Expo support.`
  );
}
