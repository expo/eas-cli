import fs from 'node:fs/promises';
import path from 'node:path';
import { z } from 'zod';

import {
  type AgentCli,
  type AgentInvocation,
  type AgentLogMessage,
  ContentBlocksSchema,
  MCP_SERVER_NAME,
  type McpServer,
  contentBlocksText,
  createContinuationPrompt,
  createProviderMismatchError,
  parseJsonLine,
} from './agent';
import { type AgentRunProviderCredentials } from '../agentRunLease';

// The flags, settings and output format below are only known to hold for this version.
export const CODEX_CLI: AgentCli = {
  packageSpec: '@openai/codex@0.160.1',
  bin: 'codex',
  formatOutputLine: formatCodexOutputLine,
};

export async function prepareCodexAsync({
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
}: {
  homeDirectory: string;
  minimalEnv: Record<string, string>;
  mcpServer: McpServer;
  userMcpServers: Record<string, McpServer>;
  systemPrompt: string;
  prompt: string;
  model: string | undefined;
  effort: string | undefined;
  credentials: AgentRunProviderCredentials;
  isResuming: boolean;
}): Promise<AgentInvocation> {
  if (credentials.provider !== 'openai') {
    throw createProviderMismatchError('Codex', credentials);
  }
  const codexHomeDirectory = path.join(homeDirectory, '.codex');
  await fs.mkdir(codexHomeDirectory, { recursive: true });
  await fs.writeFile(
    path.join(codexHomeDirectory, 'config.toml'),
    [
      'approval_policy = "never"',
      // Codex always offers `apply_patch`.
      'sandbox_mode = "read-only"',
      'web_search = "disabled"',
      'check_for_update_on_startup = false',
      // JSON strings are valid TOML basic strings.
      ...(model ? [`model = ${JSON.stringify(model)}`] : []),
      ...(effort ? [`model_reasoning_effort = ${JSON.stringify(effort)}`] : []),
      `developer_instructions = ${JSON.stringify(systemPrompt)}`,
      '',
      '[features]',
      'shell_tool = false',
      'view_image = false',
      'image_generation = false',
      // Apps and plugins installed on the credential owner's ChatGPT account.
      'apps = false',
      'plugins = false',
      '',
      // A subagent's session could otherwise be the one `resume --last` picks.
      '[agents]',
      'enabled = false',
      '',
      '[analytics]',
      'enabled = false',
      '',
      ...createMcpServerConfigLines(MCP_SERVER_NAME, mcpServer, { isRequired: false }),
      ...Object.entries(userMcpServers).flatMap(([name, server]) =>
        createMcpServerConfigLines(name, server, { isRequired: true })
      ),
    ].join('\n'),
    { mode: 0o600 }
  );
  await fs.writeFile(
    path.join(codexHomeDirectory, 'auth.json'),
    JSON.stringify({
      auth_mode: 'chatgptAuthTokens',
      tokens: {
        id_token: credentials.idToken,
        access_token: credentials.accessToken,
        // www keeps the refresh token.
        refresh_token: '',
        account_id: credentials.accountId,
      },
      // Codex sends no bearer token unless this is set.
      last_refresh: new Date().toISOString(),
    }),
    { mode: 0o600 }
  );
  return {
    args: [
      'exec',
      // Without it Codex skips settings it does not know, leaving on whatever they turn off.
      '--strict-config',
      ...['--json', '--skip-git-repo-check'],
      ...(isResuming ? ['resume', '--last', '-'] : []),
    ],
    env: minimalEnv,
    stdin: isResuming ? createContinuationPrompt(prompt) : prompt,
    secrets: [credentials.accessToken, credentials.idToken],
  };
}

function createMcpServerConfigLines(
  name: string,
  server: McpServer,
  { isRequired }: { isRequired: boolean }
): string[] {
  return [
    `[mcp_servers.${name}]`,
    // JSON strings are valid TOML basic strings.
    `url = ${JSON.stringify(server.url)}`,
    // `approval_policy` would otherwise refuse the server's tools that are not read-only.
    'default_tools_approval_mode = "approve"',
    ...(isRequired ? ['required = true'] : []),
    ...(server.allowedTools !== undefined
      ? [`enabled_tools = ${JSON.stringify(server.allowedTools)}`]
      : []),
    '',
    `[mcp_servers.${name}.http_headers]`,
    ...Object.entries(server.headers).map(
      ([headerName, value]) => `${JSON.stringify(headerName)} = ${JSON.stringify(value)}`
    ),
    '',
  ];
}

const CodexItemSchema = z.discriminatedUnion('type', [
  z.object({ type: z.literal('agent_message'), text: z.string() }),
  z.object({
    type: z.literal('mcp_tool_call'),
    server: z.string(),
    tool: z.string(),
    arguments: z.record(z.string(), z.unknown()).nullable(),
    result: z.object({ content: ContentBlocksSchema }).nullable(),
    error: z.object({ message: z.string() }).nullable(),
    status: z.string(),
  }),
  z.object({ type: z.literal('error'), message: z.string() }),
]);
const CodexEventSchema = z.discriminatedUnion('type', [
  z.object({ type: z.literal('item.started'), item: CodexItemSchema.optional().catch(undefined) }),
  z.object({
    type: z.literal('item.completed'),
    item: CodexItemSchema.optional().catch(undefined),
  }),
  z.object({ type: z.literal('error'), message: z.string() }),
  z.object({ type: z.literal('turn.failed'), error: z.object({ message: z.string() }) }),
]);

function formatCodexOutputLine(line: string): AgentLogMessage[] {
  const json = parseJsonLine(line);
  if (json === undefined) {
    return [{ level: 'info', message: line }];
  }
  const event = CodexEventSchema.safeParse(json);
  if (!event.success) {
    return [];
  }
  switch (event.data.type) {
    case 'item.started': {
      const item = event.data.item;
      if (item?.type !== 'mcp_tool_call') {
        return [];
      }
      return [
        {
          level: 'info',
          message: `Tool call: ${item.server}.${item.tool} ${JSON.stringify(item.arguments ?? {})}`,
        },
      ];
    }
    case 'item.completed':
      return formatCompletedItem(event.data.item);
    case 'error':
      return [{ level: 'warn', message: `Error: ${event.data.message}` }];
    case 'turn.failed':
      return [{ level: 'error', message: `Agent failed: ${event.data.error.message}` }];
  }
}

function formatCompletedItem(
  item: z.output<typeof CodexItemSchema> | undefined
): AgentLogMessage[] {
  switch (item?.type) {
    case 'agent_message':
      return [{ level: 'info', message: `Agent: ${item.text}` }];
    case 'mcp_tool_call': {
      const resultText = contentBlocksText(item.result?.content ?? []);
      return item.status === 'failed'
        ? [{ level: 'warn', message: `Tool error: ${item.error?.message ?? resultText}` }]
        : [{ level: 'info', message: `Tool result: ${resultText}` }];
    }
    case 'error':
      return [{ level: 'warn', message: `Error: ${item.message}` }];
    case undefined:
      return [];
  }
}
