import { SystemError } from '@expo/eas-build-job';
import turtleSpawn from '@expo/turtle-spawn';
import { vol } from 'memfs';
import { spawn } from 'node:child_process';
import { EventEmitter, once } from 'node:events';
import os from 'node:os';
import path from 'node:path';
import { PassThrough } from 'node:stream';

import { createMockLogger } from '../../../__tests__/utils/logger';
import { Sentry } from '../../../sentry';
import { killProcessGroup } from '../../../utils/processes';
import { runAgentAsync } from '../agentRun';
import {
  type AgentRunProviderCredentials,
  leaseAgentRunProviderCredentialsAsync,
} from '../agentRunLease';
import { CLAUDE_CODE_CLI } from '../agents/claude';

jest.mock('@expo/turtle-spawn', () => ({ __esModule: true, default: jest.fn() }));
jest.mock('node:child_process', () => ({
  ...jest.requireActual('node:child_process'),
  spawn: jest.fn(),
}));
jest.mock('../agentRunLease');
jest.mock('../../../sentry');
jest.mock('../../../utils/processes', () => ({
  ...jest.requireActual('../../../utils/processes'),
  killProcessGroup: jest.fn(),
}));

const installMock = jest.mocked(turtleSpawn);
const spawnMock = jest.mocked(spawn);
const leaseMock = jest.mocked(leaseAgentRunProviderCredentialsAsync);
const killProcessGroupMock = jest.mocked(killProcessGroup);

const agentRunId = '0199b0a0-1111-7222-8333-444455556666';
const appId = '5d2f1c9e-7a3b-4e68-9b0c-2f4a6d8e1c35';
const projectContext = `This agent run belongs to the Expo project with ID ${appId}. When an Expo MCP tool takes \`appId\` or \`appFullName\`, pass this ID as \`appId\`, unless the task names a different project.`;
const additionalInstructions = 'This agent run is for a pull request.\nRead the changes first.';
const anthropicLease: AgentRunProviderCredentials = {
  provider: 'anthropic',
  accessToken: 'anthropic-access-token',
};
const openaiLease: AgentRunProviderCredentials = {
  provider: 'openai',
  idToken: 'openai-id-token',
  accessToken: 'openai-access-token',
  accountId: 'openai-account-id',
};

interface AgentInvocation {
  command: string;
  args: string[];
  env: Record<string, string>;
  cwd: string;
  stdin: jest.Mock;
  child: EventEmitter & { stdout: PassThrough; stderr: PassThrough };
  /** The run removes its files when it ends, so call this while the agent is running. */
  readHomeFile(relativePath: string): { content: string; mode: number };
  exit(status: number | null, signal?: NodeJS.Signals, options?: { closeOutput: boolean }): void;
  closeOutput(): void;
}

function mockSpawn({
  onAgent,
  onInstall,
}: {
  onAgent: (invocation: AgentInvocation) => void;
  onInstall?: () => void;
}): AgentInvocation[] {
  installMock.mockImplementation((() => {
    try {
      onInstall?.();
      return Promise.resolve({});
    } catch (error) {
      return Promise.reject(error);
    }
  }) as any);
  const invocations: AgentInvocation[] = [];
  spawnMock.mockImplementation(((command: string, args: string[], spawnOptions: any) => {
    const child = Object.assign(new EventEmitter(), {
      pid: 4242,
      stdin: { on: jest.fn(), end: jest.fn() },
      stdout: new PassThrough(),
      stderr: new PassThrough(),
    });
    // Like a real child: `close` comes after everything it printed has been read.
    const closeOutput = (): void => {
      child.stdout.end();
      child.stderr.end();
      void Promise.all([once(child.stdout, 'end'), once(child.stderr, 'end')]).then(() =>
        child.emit('close')
      );
    };
    const invocation: AgentInvocation = {
      command,
      args,
      env: spawnOptions.env,
      cwd: spawnOptions.cwd,
      stdin: child.stdin.end,
      child,
      readHomeFile(relativePath) {
        const filePath = path.join(spawnOptions.env.HOME, relativePath);
        return {
          content: vol.readFileSync(filePath, 'utf8') as string,
          mode: vol.statSync(filePath).mode & 0o777,
        };
      },
      exit(status, signal, options = { closeOutput: true }) {
        process.nextTick(() => {
          child.emit('exit', status, signal ?? null);
          if (options.closeOutput) {
            closeOutput();
          }
        });
      },
      closeOutput,
    };
    invocations.push(invocation);
    onAgent(invocation);
    return child;
  }) as any);
  return invocations;
}

function mockClaudeCodeStartingWithMcpServers(
  mcpServers: { name: string; status: string }[]
): AgentInvocation[] {
  return mockSpawn({
    onAgent: agent => {
      killProcessGroupMock.mockImplementationOnce((_child, signal) =>
        agent.exit(null, signal as NodeJS.Signals)
      );
      agent.child.stdout.write(
        `${JSON.stringify({ type: 'system', subtype: 'init', mcp_servers: mcpServers })}\n`
      );
      agent.child.stdout.write(
        '{"type":"assistant","message":{"content":[{"type":"text","text":"Working."}]}}\n'
      );
    },
  });
}

function runDirectories(): string[] {
  return (vol.readdirSync(os.tmpdir()) as string[]).filter(name =>
    name.startsWith('eas-agent-run-')
  );
}

function createOptions(
  overrides: Partial<Parameters<typeof runAgentAsync>[0]> = {}
): Parameters<typeof runAgentAsync>[0] {
  return {
    agentKind: 'claude-code',
    agentRunId,
    appId,
    prompt: 'Fix the failing test.',
    expoToken: 'expo-token',
    agentRunWorkerToken: 'agent-run-worker-token',
    expoApiV2BaseUrl: 'https://staging-api.expo.test/v2/',
    mcpUrl: 'https://staging-mcp.expo.test/mcp',
    userMcpServers: {},
    pathEnv: '/usr/local/bin:/usr/bin',
    npmCacheUrl: 'https://npm-cache.expo.test',
    logger: createMockLogger(),
    addBuildLogMask: jest.fn(),
    signal: new AbortController().signal,
    ...overrides,
  };
}

describe(runAgentAsync, () => {
  afterEach(() => {
    jest.useRealTimers();
    expect(runDirectories()).toEqual([]);
  });

  it('runs Claude Code with MCP as its only tool source and an allowlisted environment', async () => {
    leaseMock.mockResolvedValue(anthropicLease);
    const invocations = mockSpawn({
      onAgent: agent => {
        const mcpConfig = agent.readHomeFile('mcp.json');
        expect(JSON.parse(mcpConfig.content)).toEqual({
          mcpServers: {
            expo: {
              type: 'http',
              url: 'https://staging-mcp.expo.test/mcp',
              headersHelper: `cat '${path.join(agent.env.HOME, 'mcp-headers-expo.json')}'`,
            },
          },
        });
        expect(mcpConfig.mode).toBe(0o600);
        const headers = agent.readHomeFile('mcp-headers-expo.json');
        expect(JSON.parse(headers.content)).toEqual({
          Authorization: 'Bearer expo-token',
          'X-Expo-Agent-Run-Id': agentRunId,
        });
        expect(headers.mode).toBe(0o600);
        agent.exit(0);
      },
    });

    await runAgentAsync(createOptions());

    expect(installMock.mock.calls[0].slice(0, 2)).toEqual([
      'npm',
      [
        'install',
        '--prefix',
        expect.stringMatching(/eas-agent-run-.*\/cli$/),
        '--no-save',
        '--package-lock=false',
        '--no-audit',
        '--no-fund',
        '--no-update-notifier',
        '--registry',
        'https://npm-cache.expo.test',
        '@anthropic-ai/claude-code@2.1.347',
      ],
    ]);
    expect(invocations).toHaveLength(1);
    const [agent] = invocations;
    const runDirectory = path.dirname(agent.env.HOME);
    expect(path.dirname(runDirectory)).toBe(os.tmpdir());
    expect(agent.command).toBe(path.join(runDirectory, 'cli', 'node_modules', '.bin', 'claude'));
    expect(agent.args).toEqual([
      '-p',
      '--output-format',
      'stream-json',
      '--verbose',
      '--tools',
      '',
      '--permission-mode',
      'dontAsk',
      '--allowedTools',
      'mcp__expo__*',
      '--mcp-config',
      path.join(agent.env.HOME, 'mcp.json'),
      '--strict-mcp-config',
      '--append-system-prompt',
      projectContext,
    ]);
    expect(agent.env).toEqual({
      PATH: '/usr/local/bin:/usr/bin',
      HOME: path.join(runDirectory, 'home'),
      TMPDIR: path.join(runDirectory, 'tmp'),
      LANG: 'C.UTF-8',
      CLAUDE_CODE_OAUTH_TOKEN: 'anthropic-access-token',
      CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC: '1',
      CLAUDE_CODE_DISABLE_FILE_MENTIONS: '1',
    });
    expect(agent.cwd).toBe(path.join(runDirectory, 'cwd'));
    expect(agent.stdin).toHaveBeenCalledWith('Fix the failing test.');
  });

  it.each([
    ['the requested model', { model: 'claude-opus-4-5' }, ['--model=claude-opus-4-5']],
    ['the requested effort level', { effort: 'high' }, ['--effort=high']],
    [
      'the requested model and effort level',
      { model: 'claude-opus-4-5', effort: 'high' },
      ['--model=claude-opus-4-5', '--effort=high'],
    ],
    [
      'a model and effort level that start with a hyphen',
      { model: '--continue', effort: '-p' },
      ['--model=--continue', '--effort=-p'],
    ],
  ])('runs Claude Code with %s, also when it resumes', async (_name, options, flags) => {
    leaseMock
      .mockResolvedValueOnce(anthropicLease)
      .mockResolvedValueOnce({ ...anthropicLease, accessToken: 'renewed-access-token' });
    const invocations = mockSpawn({
      onAgent: agent => agent.exit(invocations.length === 1 ? 1 : 0),
    });

    await runAgentAsync(createOptions(options));

    expect(invocations).toHaveLength(2);
    const [first, resumed] = invocations;
    expect(first.args.slice(-flags.length)).toEqual(flags);
    expect(resumed.args).toContain('--continue');
    expect(resumed.args.slice(-flags.length)).toEqual(flags);
  });

  it('gives Claude Code the user MCP servers next to the Expo one and allows their tools', async () => {
    leaseMock.mockResolvedValue(anthropicLease);
    const invocations = mockSpawn({
      onAgent: agent => {
        const mcpConfig = agent.readHomeFile('mcp.json').content;
        expect(JSON.parse(mcpConfig).mcpServers).toEqual({
          expo: expect.objectContaining({ type: 'http', url: 'https://staging-mcp.expo.test/mcp' }),
          linear: {
            type: 'http',
            url: 'https://mcp.linear.test/mcp?team=$%7BLINEAR_TEAM%7D',
            headersHelper: `cat '${path.join(agent.env.HOME, 'mcp-headers-linear.json')}'`,
          },
          my__docs: {
            type: 'http',
            url: 'https://docs.example.test/mcp',
            headersHelper: `cat '${path.join(agent.env.HOME, 'mcp-headers-my__docs.json')}'`,
          },
        });
        expect(mcpConfig).not.toContain('${');
        expect(JSON.parse(agent.readHomeFile('mcp-headers-linear.json').content)).toEqual({
          Authorization: 'Bearer ${LINEAR_TOKEN}',
        });
        expect(JSON.parse(agent.readHomeFile('mcp-headers-my__docs.json').content)).toEqual({});
        agent.exit(0);
      },
    });

    await runAgentAsync(
      createOptions({
        userMcpServers: {
          linear: {
            url: 'https://mcp.linear.test/mcp?team=${LINEAR_TEAM}',
            headers: { Authorization: 'Bearer ${LINEAR_TOKEN}' },
          },
          my__docs: { url: 'https://docs.example.test/mcp', headers: {} },
        },
      })
    );

    const { args } = invocations[0];
    expect(args.slice(args.indexOf('--allowedTools'), args.indexOf('--mcp-config'))).toEqual([
      '--allowedTools',
      'mcp__expo__*',
      'mcp__linear__*',
      'mcp__my__docs__*',
    ]);
  });

  it('allows Claude Code only the listed tools of the user MCP servers that list them', async () => {
    leaseMock.mockResolvedValue(anthropicLease);
    const invocations = mockSpawn({
      onAgent: agent => {
        expect(JSON.parse(agent.readHomeFile('mcp.json').content).mcpServers.linear).toEqual({
          type: 'http',
          url: 'https://mcp.linear.test/mcp',
          headersHelper: `cat '${path.join(agent.env.HOME, 'mcp-headers-linear.json')}'`,
        });
        agent.exit(0);
      },
    });

    await runAgentAsync(
      createOptions({
        userMcpServers: {
          linear: {
            url: 'https://mcp.linear.test/mcp',
            headers: {},
            allowedTools: ['create_issue', 'issues.get'],
          },
          docs_: { url: 'https://docs.example.test/mcp', headers: {}, allowedTools: [] },
          jira: { url: 'https://mcp.jira.test/mcp', headers: {} },
        },
      })
    );

    const { args } = invocations[0];
    expect(args.slice(args.indexOf('--allowedTools'), args.indexOf('--mcp-config'))).toEqual([
      '--allowedTools',
      'mcp__expo__*',
      'mcp__linear__create_issue',
      'mcp__linear__issues_get',
      'mcp__jira__*',
    ]);
  });

  it('stops Claude Code before the task when a user MCP server did not connect, whatever the Expo one did', async () => {
    leaseMock.mockResolvedValue(anthropicLease);
    const invocations = mockClaudeCodeStartingWithMcpServers([
      { name: 'expo', status: 'failed' },
      { name: 'linear', status: 'connected' },
      { name: 'jira', status: 'needs-auth' },
      { name: 'docs', status: 'failed' },
    ]);

    await expect(
      runAgentAsync(
        createOptions({
          userMcpServers: {
            linear: { url: 'https://mcp.linear.test/mcp', headers: {} },
            jira: { url: 'https://mcp.jira.test/mcp', headers: {} },
            docs: { url: 'https://docs.example.test/mcp', headers: {} },
          },
        })
      )
    ).rejects.toMatchObject({
      errorCode: 'EAS_RUN_AGENT_MCP_SERVER_NOT_CONNECTED',
      message: expect.stringContaining(': jira (needs-auth), docs (failed).'),
    });

    expect(killProcessGroupMock.mock.calls[0]).toEqual([invocations[0].child, 'SIGTERM']);
    expect(invocations).toHaveLength(1);
    expect(leaseMock).toHaveBeenCalledTimes(1);
  });

  it('keeps Claude Code running when only the Expo MCP server did not connect', async () => {
    leaseMock.mockResolvedValue(anthropicLease);
    mockSpawn({
      onAgent: agent => {
        agent.child.stdout.write(
          `${JSON.stringify({ type: 'system', subtype: 'init', mcp_servers: [{ name: 'expo', status: 'failed' }] })}\n`
        );
        agent.exit(0);
      },
    });

    await expect(runAgentAsync(createOptions())).resolves.toBeUndefined();

    expect(killProcessGroupMock).not.toHaveBeenCalledWith(expect.anything(), 'SIGTERM');
  });

  it('writes the agent output as log lines', async () => {
    leaseMock.mockResolvedValue(anthropicLease);
    const logger = createMockLogger();
    mockSpawn({
      onAgent: agent => {
        const toolResultEvent =
          '{"type":"user","message":{"content":[{"type":"tool_result","tool_use_id":"toolu_1","content":"3 tests passed"}]}}\n';
        agent.child.stdout.write(toolResultEvent.slice(0, 40));
        agent.child.stdout.write(toolResultEvent.slice(40));
        agent.child.stdout.write(
          '{"type":"assistant","message":{"content":[{"type":"text","text":"Done.\\nThe tests pass.\\n"}]}}\n'
        );
        agent.child.stdout.write(
          '{"type":"result","subtype":"error_during_execution","is_error":true,"errors":["boom"]}\n'
        );
        agent.child.stderr.write('warning: deprecated flag\n');
        agent.exit(0);
      },
    });

    await runAgentAsync(createOptions({ logger }));

    const child = jest.mocked(logger.child);
    expect(child.mock.calls).toEqual([[{ source: 'stdout' }], [{ source: 'stderr' }]]);
    const [stdoutLogger, stderrLogger] = child.mock.results.map(result => result.value);
    expect(stdoutLogger.info.mock.calls).toEqual([
      ['Tool result: 3 tests passed'],
      ['Agent: Done.\nThe tests pass.'],
    ]);
    expect(stdoutLogger.error.mock.calls).toEqual([['Agent failed: boom']]);
    expect(stderrLogger.info.mock.calls).toEqual([['warning: deprecated flag']]);
  });

  it.each([
    ['claude-code', anthropicLease, ['anthropic-access-token']],
    ['codex', openaiLease, ['openai-access-token', 'openai-id-token']],
  ] as const)(
    'registers the credentials leased for %s with the build log secrets filter before starting the agent',
    async (agentKind, lease, secrets) => {
      leaseMock.mockResolvedValue(lease);
      const addBuildLogMask = jest.fn();
      const invocations = mockSpawn({
        onAgent: agent => {
          expect(addBuildLogMask.mock.calls).toEqual(secrets.map(secret => [secret]));
          agent.exit(0);
        },
      });

      await runAgentAsync(createOptions({ agentKind, addBuildLogMask }));

      expect(invocations).toHaveLength(1);
    }
  );

  it('registers the URLs, their normalized and percent-encoded forms and header values of the user MCP servers with the build log secrets filter before starting the agent', async () => {
    leaseMock.mockResolvedValue(anthropicLease);
    const addBuildLogMask = jest.fn();
    const invocations = mockSpawn({
      onAgent: agent => {
        expect(addBuildLogMask.mock.calls).toEqual([
          ['https://mcp.linear.test?token=url-token'],
          ['https://mcp.linear.test/?token=url-token'],
          ['Bearer linear-token'],
          ['linear-team'],
          ['https://docs.example.test/mcp?space={docs}'],
          ['https://docs.example.test/mcp?space=%7Bdocs%7D'],
          ['anthropic-access-token'],
        ]);
        agent.exit(0);
      },
    });

    await runAgentAsync(
      createOptions({
        addBuildLogMask,
        userMcpServers: {
          linear: {
            url: 'https://mcp.linear.test?token=url-token',
            headers: { Authorization: 'Bearer linear-token', 'X-Team': 'linear-team' },
          },
          docs: { url: 'https://docs.example.test/mcp?space={docs}', headers: {} },
        },
      })
    );

    expect(invocations).toHaveLength(1);
  });

  it('registers renewed credentials before resuming the agent', async () => {
    leaseMock
      .mockResolvedValueOnce(anthropicLease)
      .mockResolvedValueOnce({ ...anthropicLease, accessToken: 'renewed-access-token' });
    const addBuildLogMask = jest.fn();
    const invocations = mockSpawn({
      onAgent: agent => {
        if (invocations.length === 2) {
          expect(addBuildLogMask.mock.calls).toEqual([
            ['anthropic-access-token'],
            ['renewed-access-token'],
          ]);
        }
        agent.exit(invocations.length === 1 ? 1 : 0);
      },
    });

    await runAgentAsync(createOptions({ addBuildLogMask }));

    expect(invocations).toHaveLength(2);
  });

  it('reports a line the formatter cannot handle instead of ending the run', async () => {
    leaseMock.mockResolvedValue(anthropicLease);
    const logger = createMockLogger();
    const formatOutputLine = jest
      .spyOn(CLAUDE_CODE_CLI, 'formatOutputLine')
      .mockImplementationOnce(() => {
        throw new RangeError('Maximum call stack size exceeded');
      });
    mockSpawn({
      onAgent: agent => {
        agent.child.stdout.write(
          '{"type":"assistant","message":{"content":[{"type":"tool_use","name":"t","input":{}}]}}\n'
        );
        agent.child.stdout.write(
          '{"type":"assistant","message":{"content":[{"type":"text","text":"Still here."}]}}\n'
        );
        agent.exit(0);
      },
    });

    try {
      await runAgentAsync(createOptions({ logger }));
    } finally {
      formatOutputLine.mockRestore();
    }

    expect(Sentry.capture).toHaveBeenCalledWith(
      'Could not format a line of the agent output',
      expect.any(RangeError)
    );
    const [stdoutLogger] = jest.mocked(logger.child).mock.results.map(result => result.value);
    expect(stdoutLogger.info.mock.calls).toEqual([['Agent: Still here.']]);
  });

  it('adds the additional instructions to the system prompt of Claude Code', async () => {
    leaseMock.mockResolvedValue(anthropicLease);
    const invocations = mockSpawn({ onAgent: agent => agent.exit(0) });

    await runAgentAsync(createOptions({ additionalInstructions }));

    const [agent] = invocations;
    expect(agent.args[agent.args.indexOf('--append-system-prompt') + 1]).toBe(
      `${projectContext}\n\n${additionalInstructions}`
    );
  });

  it('adds the additional instructions to the developer instructions of Codex', async () => {
    leaseMock.mockResolvedValue(openaiLease);
    let config: string | undefined;
    mockSpawn({
      onAgent: agent => {
        config = agent.readHomeFile('.codex/config.toml').content;
        agent.exit(0);
      },
    });

    await runAgentAsync(createOptions({ agentKind: 'codex', additionalInstructions }));

    expect(config).toContain(
      `developer_instructions = ${JSON.stringify(`${projectContext}\n\n${additionalInstructions}`)}\n`
    );
  });

  it('runs Codex with its shell tool off and the credentials in a private home', async () => {
    leaseMock.mockResolvedValue(openaiLease);
    const invocations = mockSpawn({
      onAgent: agent => {
        const config = agent.readHomeFile('.codex/config.toml');
        expect(config.content).toContain(
          '[features]\nshell_tool = false\nview_image = false\nimage_generation = false\napps = false\nplugins = false\n'
        );
        expect(config.content).toContain('sandbox_mode = "read-only"');
        expect(config.content).toContain(
          `check_for_update_on_startup = false\ndeveloper_instructions = ${JSON.stringify(projectContext)}\n\n[features]\n`
        );
        expect(config.content).toContain('[agents]\nenabled = false\n');
        expect(config.content).toContain(
          [
            '[mcp_servers.expo]',
            'url = "http://localhost:8787/mcp"',
            'default_tools_approval_mode = "approve"',
            '',
            '[mcp_servers.expo.http_headers]',
            '"Authorization" = "Bearer expo-token"',
            `"X-Expo-Agent-Run-Id" = "${agentRunId}"`,
          ].join('\n')
        );
        expect(config.mode).toBe(0o600);
        const auth = agent.readHomeFile('.codex/auth.json');
        expect(JSON.parse(auth.content)).toEqual({
          auth_mode: 'chatgptAuthTokens',
          tokens: {
            id_token: 'openai-id-token',
            access_token: 'openai-access-token',
            refresh_token: '',
            account_id: 'openai-account-id',
          },
          last_refresh: expect.any(String),
        });
        expect(auth.mode).toBe(0o600);
        agent.exit(0);
      },
    });

    await runAgentAsync(
      createOptions({
        agentKind: 'codex',
        mcpUrl: 'http://localhost:8787/mcp',
        npmCacheUrl: undefined,
      })
    );

    const npmArgs = installMock.mock.calls[0][1]!;
    expect(npmArgs).not.toContain('--registry');
    expect(npmArgs.at(-1)).toBe('@openai/codex@0.177.3');
    const [agent] = invocations;
    const runDirectory = path.dirname(agent.env.HOME);
    expect(agent.command).toBe(path.join(runDirectory, 'cli', 'node_modules', '.bin', 'codex'));
    expect(agent.args).toEqual(['exec', '--strict-config', '--json', '--skip-git-repo-check']);
    expect(agent.cwd).toBe(path.join(runDirectory, 'cwd'));
    expect(agent.env).toEqual({
      PATH: '/usr/local/bin:/usr/bin',
      HOME: path.join(runDirectory, 'home'),
      TMPDIR: path.join(runDirectory, 'tmp'),
      LANG: 'C.UTF-8',
    });
    expect(agent.stdin).toHaveBeenCalledWith('Fix the failing test.');
  });

  it.each([
    ['the requested model', { model: 'gpt-5.1-codex' }, ['model = "gpt-5.1-codex"']],
    [
      'a model name that is escaped so that it cannot add settings',
      { model: 'gpt"\nshell_tool = true\n[features]' },
      ['model = "gpt\\"\\nshell_tool = true\\n[features]"'],
    ],
    ['the requested effort level', { effort: 'high' }, ['model_reasoning_effort = "high"']],
    [
      'an effort level that is escaped so that it cannot add settings',
      { effort: 'high"\nshell_tool = true' },
      ['model_reasoning_effort = "high\\"\\nshell_tool = true"'],
    ],
    [
      'the requested model and effort level',
      { model: 'gpt-5.1-codex', effort: 'xhigh' },
      ['model = "gpt-5.1-codex"', 'model_reasoning_effort = "xhigh"'],
    ],
    ['its default model and effort level when none are requested', {}, []],
  ])('runs Codex with %s, also when it resumes', async (_name, options, modelSettings) => {
    leaseMock
      .mockResolvedValueOnce(openaiLease)
      .mockResolvedValueOnce({ ...openaiLease, accessToken: 'renewed-access-token' });
    const invocations = mockSpawn({
      onAgent: agent => {
        const config = agent.readHomeFile('.codex/config.toml').content;
        const rootSettings = config.slice(0, config.indexOf('\n['));
        expect(rootSettings.split('\n').filter(line => line.startsWith('model'))).toEqual(
          modelSettings
        );
        agent.exit(invocations.length === 1 ? 1 : 0);
      },
    });

    await runAgentAsync(createOptions({ agentKind: 'codex', ...options }));

    expect(invocations).toHaveLength(2);
    expect(invocations[1].args).toContain('resume');
  });

  it('requires the user MCP servers of Codex but not the Expo one', async () => {
    leaseMock.mockResolvedValue(openaiLease);
    mockSpawn({
      onAgent: agent => {
        const config = agent.readHomeFile('.codex/config.toml').content;
        expect(config.slice(config.indexOf('[mcp_servers.'))).toBe(
          [
            '[mcp_servers.expo]',
            'url = "https://staging-mcp.expo.test/mcp"',
            'default_tools_approval_mode = "approve"',
            '',
            '[mcp_servers.expo.http_headers]',
            '"Authorization" = "Bearer expo-token"',
            `"X-Expo-Agent-Run-Id" = "${agentRunId}"`,
            '',
            '[mcp_servers.linear]',
            'url = "https://mcp.linear.test/mcp"',
            'default_tools_approval_mode = "approve"',
            'required = true',
            '',
            '[mcp_servers.linear.http_headers]',
            '"Authorization" = "Bearer \\"linear\\" token"',
            '',
          ].join('\n')
        );
        agent.exit(0);
      },
    });

    await runAgentAsync(
      createOptions({
        agentKind: 'codex',
        userMcpServers: {
          linear: {
            url: 'https://mcp.linear.test/mcp',
            headers: { Authorization: 'Bearer "linear" token' },
          },
        },
      })
    );
  });

  it('enables in Codex only the listed tools of the user MCP servers that list them', async () => {
    leaseMock.mockResolvedValue(openaiLease);
    mockSpawn({
      onAgent: agent => {
        const config = agent.readHomeFile('.codex/config.toml').content;
        expect(
          config.split('\n').filter(line => /^(\[mcp_servers\.|enabled_tools)/.test(line))
        ).toEqual([
          '[mcp_servers.expo]',
          '[mcp_servers.expo.http_headers]',
          '[mcp_servers.linear]',
          'enabled_tools = ["create_issue","issues.get"]',
          '[mcp_servers.linear.http_headers]',
          '[mcp_servers.docs_]',
          'enabled_tools = []',
          '[mcp_servers.docs_.http_headers]',
          '[mcp_servers.jira]',
          '[mcp_servers.jira.http_headers]',
        ]);
        agent.exit(0);
      },
    });

    await runAgentAsync(
      createOptions({
        agentKind: 'codex',
        userMcpServers: {
          linear: {
            url: 'https://mcp.linear.test/mcp',
            headers: {},
            allowedTools: ['create_issue', 'issues.get'],
          },
          docs_: { url: 'https://docs.example.test/mcp', headers: {}, allowedTools: [] },
          jira: { url: 'https://mcp.jira.test/mcp', headers: {} },
        },
      })
    );
  });

  it('escalates to SIGKILL when the agent ignores the stop', async () => {
    jest.useFakeTimers({ doNotFake: ['nextTick', 'setImmediate', 'queueMicrotask'] });
    leaseMock.mockResolvedValue(anthropicLease);
    const controller = new AbortController();
    let agentStarted!: () => void;
    const started = new Promise<void>(resolve => {
      agentStarted = resolve;
    });
    const invocations = mockSpawn({ onAgent: () => agentStarted() });

    const run = runAgentAsync(createOptions({ signal: controller.signal }));
    const rejection = expect(run).rejects.toMatchObject({ name: 'AbortError' });
    await started;
    const [agent] = invocations;

    controller.abort();
    expect(killProcessGroupMock.mock.calls).toEqual([[agent.child, 'SIGTERM']]);
    await jest.advanceTimersByTimeAsync(10_000);
    expect(killProcessGroupMock.mock.calls).toEqual([
      [agent.child, 'SIGTERM'],
      [agent.child, 'SIGKILL'],
    ]);
    agent.exit(null, 'SIGKILL');

    await rejection;
    expect(leaseMock).toHaveBeenCalledTimes(1);
  });

  it('ends what the agent left running and waits a bounded time for its output', async () => {
    jest.useFakeTimers({ doNotFake: ['nextTick', 'setImmediate', 'queueMicrotask'] });
    leaseMock.mockResolvedValue(anthropicLease);
    let agentStarted!: () => void;
    const started = new Promise<void>(resolve => {
      agentStarted = resolve;
    });
    const invocations = mockSpawn({ onAgent: () => agentStarted() });

    const run = runAgentAsync(createOptions());
    await started;
    invocations[0].exit(0, undefined, { closeOutput: false });
    await jest.advanceTimersByTimeAsync(5_000);

    await expect(run).resolves.toBeUndefined();
    expect(killProcessGroupMock.mock.calls).toEqual([[invocations[0].child, 'SIGKILL']]);
  });

  it('stops the agent when the step is aborted and fails with the abort reason', async () => {
    leaseMock.mockResolvedValue(anthropicLease);
    const controller = new AbortController();
    const reason = new Error('the step was canceled');
    const invocations = mockSpawn({
      onAgent: agent => {
        queueMicrotask(() => {
          controller.abort(reason);
          agent.exit(null, 'SIGTERM');
        });
      },
    });

    await expect(runAgentAsync(createOptions({ signal: controller.signal }))).rejects.toBe(reason);

    expect(killProcessGroupMock.mock.calls).toEqual([
      [invocations[0].child, 'SIGTERM'],
      [invocations[0].child, 'SIGKILL'],
    ]);
    expect(leaseMock).toHaveBeenCalledTimes(1);
  });

  it('resumes Claude Code with new credentials when the lease changed during the run', async () => {
    const renewedLease: AgentRunProviderCredentials = {
      ...anthropicLease,
      accessToken: 'renewed-access-token',
    };
    leaseMock.mockResolvedValueOnce(anthropicLease).mockResolvedValueOnce(renewedLease);
    const logger = createMockLogger();
    const invocations = mockSpawn({
      onAgent: agent => agent.exit(invocations.length === 1 ? 1 : 0),
    });

    await runAgentAsync(createOptions({ logger }));

    expect(installMock).toHaveBeenCalledTimes(1);
    expect(invocations).toHaveLength(2);
    const [first, resumed] = invocations;
    expect(resumed.args).toEqual(['-p', '--continue', ...first.args.slice(1)]);
    expect(resumed.args[resumed.args.indexOf('--append-system-prompt') + 1]).toBe(projectContext);
    expect(resumed.env.CLAUDE_CODE_OAUTH_TOKEN).toBe('renewed-access-token');
    expect(resumed.stdin).toHaveBeenCalledWith(
      expect.stringMatching(/^Your previous run of this task stopped.*\n\nFix the failing test\.$/s)
    );
    const child = jest.mocked(logger.child);
    expect(child.mock.calls).toEqual([
      [{ source: 'stdout' }],
      [{ source: 'stderr' }],
      [{ source: 'stdout' }],
      [{ source: 'stderr' }],
    ]);
  });

  it('resumes Codex with new credentials when the lease changed during the run', async () => {
    const renewedLease: AgentRunProviderCredentials = {
      ...openaiLease,
      accessToken: 'renewed-access-token',
      idToken: 'renewed-id-token',
    };
    leaseMock.mockResolvedValueOnce(openaiLease).mockResolvedValueOnce(renewedLease);
    const invocations = mockSpawn({
      onAgent: agent => {
        if (invocations.length === 1) {
          agent.exit(1);
          return;
        }
        expect(JSON.parse(agent.readHomeFile('.codex/auth.json').content).tokens).toMatchObject({
          id_token: 'renewed-id-token',
          access_token: 'renewed-access-token',
        });
        expect(agent.readHomeFile('.codex/config.toml').content).toContain(
          `developer_instructions = ${JSON.stringify(projectContext)}\n`
        );
        agent.exit(0);
      },
    });

    await runAgentAsync(createOptions({ agentKind: 'codex' }));

    expect(invocations).toHaveLength(2);
    expect(invocations[1].args).toEqual([
      'exec',
      '--strict-config',
      '--json',
      '--skip-git-repo-check',
      'resume',
      '--last',
      '-',
    ]);
    expect(invocations[1].stdin).toHaveBeenCalledWith(
      expect.stringContaining('\n\nFix the failing test.')
    );
    expect(invocations[1].cwd).toBe(invocations[0].cwd);
  });

  it('does not resume an agent when the step was aborted while its credentials were renewed', async () => {
    const controller = new AbortController();
    leaseMock.mockResolvedValueOnce(anthropicLease).mockImplementationOnce(async () => {
      controller.abort();
      return { ...anthropicLease, accessToken: 'renewed-access-token' };
    });
    const invocations = mockSpawn({ onAgent: agent => agent.exit(1) });

    await expect(runAgentAsync(createOptions({ signal: controller.signal }))).rejects.toMatchObject(
      { name: 'AbortError' }
    );

    expect(invocations).toHaveLength(1);
  });

  it.each([
    [2, undefined, 'exited with code 2'],
    [null, 'SIGKILL' as const, 'was terminated by SIGKILL'],
  ])(
    'fails when the agent fails and the lease is unchanged (status %p, signal %p)',
    async (status, signal, description) => {
      leaseMock.mockResolvedValue(anthropicLease);
      const invocations = mockSpawn({ onAgent: agent => agent.exit(status, signal) });

      await expect(runAgentAsync(createOptions())).rejects.toMatchObject({
        errorCode: 'EAS_RUN_AGENT_FAILED',
        message: expect.stringContaining(description),
      });

      expect(invocations).toHaveLength(1);
      expect(leaseMock).toHaveBeenCalledTimes(2);
    }
  );

  it('fails with the lease error when the lease cannot be renewed after the agent failed', async () => {
    leaseMock
      .mockResolvedValueOnce(anthropicLease)
      .mockRejectedValueOnce(new Error('lease refused'));
    const invocations = mockSpawn({ onAgent: agent => agent.exit(1) });

    await expect(runAgentAsync(createOptions())).rejects.toThrow('lease refused');

    expect(invocations).toHaveLength(1);
  });

  it('reports an agent CLI that cannot start', async () => {
    leaseMock.mockResolvedValue(anthropicLease);
    mockSpawn({
      onAgent: agent => {
        process.nextTick(() => agent.child.emit('error', new Error('spawn claude ENOENT')));
      },
    });

    await expect(runAgentAsync(createOptions())).rejects.toThrow(
      'Could not start the agent CLI on the worker: spawn claude ENOENT.'
    );

    expect(leaseMock).toHaveBeenCalledTimes(1);
  });

  it('cleans up when the installation fails', async () => {
    leaseMock.mockResolvedValue(anthropicLease);
    const invocations = mockSpawn({
      onInstall: () => {
        throw new Error('npm ERR! network');
      },
      onAgent: agent => agent.exit(0),
    });

    await expect(runAgentAsync(createOptions())).rejects.toBeInstanceOf(SystemError);

    expect(invocations).toHaveLength(0);
  });

  it('does not install or start anything when the lease is refused', async () => {
    leaseMock.mockRejectedValue(new Error('lease refused'));
    mockSpawn({ onAgent: agent => agent.exit(0) });

    await expect(runAgentAsync(createOptions())).rejects.toThrow('lease refused');

    expect(installMock).not.toHaveBeenCalled();
    expect(spawnMock).not.toHaveBeenCalled();
  });

  it('refuses credentials of the wrong provider', async () => {
    leaseMock.mockResolvedValue(openaiLease);
    const invocations = mockSpawn({ onAgent: agent => agent.exit(0) });

    await expect(runAgentAsync(createOptions({ agentKind: 'claude-code' }))).rejects.toBeInstanceOf(
      SystemError
    );

    expect(invocations).toHaveLength(0);
  });
});
