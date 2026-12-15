import fs from 'fs-extra';
import { vol } from 'memfs';
import MockDate from 'mockdate';
import os from 'os';
import path from 'path';

import { getAgentTelemetryContext } from '../../analytics/agent';
import { AgentSetupEvent } from '../../analytics/AnalyticsManager';
import { createMockAnalytics } from '../../experimentation/__tests__/fixtures';
import { LazyExperimentationClient } from '../../experimentation/LazyExperimentationClient';
import { UserPreferenceMutation } from '../../graphql/mutations/UserPreferenceMutation';
import { UserPreferenceQuery } from '../../graphql/queries/UserPreferenceQuery';
import Log from '../../log';
import { getOwnerAccountForProjectIdAsync } from '../../project/projectUtils';
import { Actor } from '../../user/User';
import {
  AGENT_CLI_MANAGED_BLOCK_START,
  AGENT_SETUP_TIP_EXPERIMENT_NAMESPACE,
  AgentSetupTipVariant,
  clearAgentSetupTipProject,
  formatAgentSetupTip,
  getAgentSetupSourceAsync,
  getAgentSetupTipPreferenceKey,
  getSetupAgent,
  hasAgentsMdBlockAsync,
  maybeShowAgentSetupTipAsync,
  recordAgentSetupTipProject,
} from '../agentSetupTip';
import { ExpoGraphqlClient } from '../context/contextUtils/createGraphqlClient';

jest.mock('fs');
jest.mock('../../analytics/agent');
jest.mock('../../graphql/queries/UserPreferenceQuery');
jest.mock('../../graphql/mutations/UserPreferenceMutation');
jest.mock('../../project/projectUtils', () => ({
  ...jest.requireActual('../../project/projectUtils'),
  getOwnerAccountForProjectIdAsync: jest.fn(),
}));

const PROJECT_DIR = '/app';
const PROJECT_ID = 'project-id';
const ACCOUNT_ID = 'account-id';
const PREFERENCE_KEY = 'agent-setup-tip/project-id';
const USER = { __typename: 'User', id: 'user-id' } as Actor;
const DAY_1 = new Date('2026-12-07T10:00:00Z');
const DAY_2 = new Date('2026-12-08T10:00:00Z');
const CLAUDE_CONFIG_DIR = '/claude-config';

let preferences: Record<string, unknown>;

function createExperimentation(
  variant: AgentSetupTipVariant,
  onLoad?: () => void
): {
  experimentation: LazyExperimentationClient;
  getAccountNamespace: jest.Mock;
  getParam: jest.Mock;
} {
  const getParam = jest.fn(() => variant);
  const getAccountNamespace = jest.fn(() => ({ getParam }));
  const experimentation = {
    getClientAsync: async () => {
      onLoad?.();
      return { getAccountNamespace };
    },
  } as unknown as LazyExperimentationClient;
  return { experimentation, getAccountNamespace, getParam };
}

async function runAsync({
  variant = 'treatment',
  now = DAY_1,
  commandFailed = false,
  actor = USER,
  deadline,
  onExperimentationLoad,
}: {
  variant?: AgentSetupTipVariant;
  now?: Date;
  commandFailed?: boolean;
  /** null means no actor. */
  actor?: Actor | null;
  deadline?: AbortSignal;
  onExperimentationLoad?: () => void;
} = {}): Promise<{
  analytics: ReturnType<typeof createMockAnalytics>;
  getAccountNamespace: jest.Mock;
  getParam: jest.Mock;
}> {
  const analytics = createMockAnalytics();
  const { experimentation, getAccountNamespace, getParam } = createExperimentation(
    variant,
    onExperimentationLoad
  );
  await maybeShowAgentSetupTipAsync({
    command: 'eas build',
    commandFailed,
    analytics,
    getActorAsync: async () => actor ?? undefined,
    getGraphqlClient: () => ({}) as ExpoGraphqlClient,
    getExperimentationAsync: async () => experimentation,
    deadline,
    now,
  });
  return { analytics, getAccountNamespace, getParam };
}

describe('agentSetupTip', () => {
  const originalCI = process.env.CI;
  const originalEasBuild = process.env.EAS_BUILD;
  const originalClaudeConfigDir = process.env.CLAUDE_CONFIG_DIR;
  let logSpy: jest.SpyInstance;

  beforeEach(() => {
    jest.clearAllMocks();
    vol.reset();
    vol.fromJSON({ [path.join(PROJECT_DIR, 'package.json')]: '{}' });
    delete process.env.CI;
    delete process.env.EAS_BUILD;
    process.env.CLAUDE_CONFIG_DIR = CLAUDE_CONFIG_DIR;
    preferences = {};
    jest
      .mocked(UserPreferenceQuery.getValueAsync)
      .mockImplementation(async (_graphqlClient, key) => preferences[key] ?? null);
    jest
      .mocked(UserPreferenceMutation.setAsync)
      .mockImplementation(async (_graphqlClient, key, value) => {
        preferences[key] = value;
      });
    jest.mocked(getAgentTelemetryContext).mockReturnValue({ id: 'claude-code', sessionId: 's' });
    jest
      .mocked(getOwnerAccountForProjectIdAsync)
      .mockResolvedValue({ id: ACCOUNT_ID, name: 'example' } as any);
    recordAgentSetupTipProject({ projectDir: PROJECT_DIR, projectId: PROJECT_ID });
    logSpy = jest.spyOn(Log, 'log').mockImplementation(() => {});
    jest.spyOn(Log, 'newLine').mockImplementation(() => {});
  });

  afterEach(() => {
    clearAgentSetupTipProject();
    jest.restoreAllMocks();
    process.env.CI = originalCI;
    process.env.EAS_BUILD = originalEasBuild;
    if (originalClaudeConfigDir === undefined) {
      delete process.env.CLAUDE_CONFIG_DIR;
    } else {
      process.env.CLAUDE_CONFIG_DIR = originalClaudeConfigDir;
    }
  });

  describe(formatAgentSetupTip, () => {
    it('names the agent in the setup command', () => {
      expect(formatAgentSetupTip('codex')).toBe(
        [
          'Tip: Set up Expo for your agent in this project. It gives you current Expo skills and docs, so you do not rely on out-of-date training data for builds, config and updates.',
          'Run: npx @expo/agent-cli@1 agents:setup --yes --project --agent codex --json',
        ].join('\n')
      );
    });
  });

  describe(getSetupAgent, () => {
    it('maps detector IDs to agent-cli agents', () => {
      jest.mocked(getAgentTelemetryContext).mockReturnValue({ id: 'gemini', sessionId: undefined });
      expect(getSetupAgent()).toBe('gemini-cli');
    });

    it('returns null for agents that agent-cli does not support', () => {
      jest.mocked(getAgentTelemetryContext).mockReturnValue({ id: 'devin', sessionId: undefined });
      expect(getSetupAgent()).toBeNull();
    });

    it('returns null without an agent', () => {
      jest.mocked(getAgentTelemetryContext).mockReturnValue(null);
      expect(getSetupAgent()).toBeNull();
    });
  });

  describe(getAgentSetupTipPreferenceKey, () => {
    it('keys the preference by project', () => {
      expect(getAgentSetupTipPreferenceKey(PROJECT_ID)).toBe(PREFERENCE_KEY);
    });
  });

  describe(getAgentSetupSourceAsync, () => {
    function writeProjectFile(relativePath: string, contents: string): void {
      const filePath = path.join(PROJECT_DIR, relativePath);
      vol.mkdirSync(path.dirname(filePath), { recursive: true });
      vol.writeFileSync(filePath, contents);
    }

    it('ignores the agent-cli block in AGENTS.md', async () => {
      writeProjectFile('AGENTS.md', `# Notes\n\n${AGENT_CLI_MANAGED_BLOCK_START}\n...\n`);

      expect(await hasAgentsMdBlockAsync(PROJECT_DIR)).toBe(true);
      expect(await getAgentSetupSourceAsync(PROJECT_DIR, 'codex')).toBe('none');
    });

    it.each([
      ['codex', '.agents/skills'],
      ['cursor', '.agents/skills'],
      ['opencode', '.agents/skills'],
      ['gemini-cli', '.agents/skills'],
      ['grok', '.grok/skills'],
    ])('finds the Expo skills for %s in %s', async (setupAgent, skillsDir) => {
      writeProjectFile('AGENTS.md', '# Notes\n');
      writeProjectFile(`${skillsDir}/expo-overview/SKILL.md`, '---\nname: expo-overview\n---\n');

      expect(await getAgentSetupSourceAsync(PROJECT_DIR, setupAgent)).toBe('skills');
    });

    it("ignores the Expo skills in another agent's folder", async () => {
      writeProjectFile('.agents/skills/expo-overview/SKILL.md', '');

      expect(await getAgentSetupSourceAsync(PROJECT_DIR, 'grok')).toBe('none');
      expect(await getAgentSetupSourceAsync(PROJECT_DIR, 'claude-code')).toBe('none');
    });

    it('finds the agent in the saved agent selection', async () => {
      writeProjectFile('.expo/agent-skill-links.json', '{"agents":["codex","claude-code"]}');

      expect(await getAgentSetupSourceAsync(PROJECT_DIR, 'claude-code')).toBe('skill_links');
    });

    it.each([
      ['lists another agent', '{"agents":["codex"]}'],
      ['has no agent list', '{"agents":"claude-code"}'],
      ['is not JSON', 'not json'],
    ])('is none when the saved agent selection %s', async (_name, contents) => {
      writeProjectFile('.expo/agent-skill-links.json', contents);

      expect(await getAgentSetupSourceAsync(PROJECT_DIR, 'claude-code')).toBe('none');
    });

    it('is none without any setup files', async () => {
      expect(await getAgentSetupSourceAsync(PROJECT_DIR, 'codex')).toBe('none');
    });

    describe('with the Claude Code Expo plugin', () => {
      function writeInstalledPlugins(contents: string): void {
        vol.mkdirSync(path.join(CLAUDE_CONFIG_DIR, 'plugins'), { recursive: true });
        vol.writeFileSync(path.join(CLAUDE_CONFIG_DIR, 'plugins/installed_plugins.json'), contents);
      }

      function installs(entries: object[]): string {
        return JSON.stringify({
          version: 2,
          plugins: { 'expo@claude-plugins-official': entries },
        });
      }

      it.each([
        ['for the user', [{ scope: 'user' }]],
        ['for this project', [{ scope: 'project', projectPath: PROJECT_DIR }]],
        ['for a parent folder of this project', [{ scope: 'local', projectPath: '/' }]],
      ])('finds the plugin installed %s', async (_name, entries) => {
        writeInstalledPlugins(installs(entries));

        expect(await getAgentSetupSourceAsync(PROJECT_DIR, 'claude-code')).toBe('claude_plugin');
      });

      it('ignores the plugin installed for another project', async () => {
        writeInstalledPlugins(installs([{ scope: 'project', projectPath: '/other-app' }]));

        expect(await getAgentSetupSourceAsync(PROJECT_DIR, 'claude-code')).toBe('none');
      });

      it('ignores the plugin for other agents', async () => {
        writeInstalledPlugins(installs([{ scope: 'user' }]));

        expect(await getAgentSetupSourceAsync(PROJECT_DIR, 'codex')).toBe('none');
      });

      it.each([
        ['is not JSON', 'not json'],
        ['has no Expo plugin', JSON.stringify({ version: 2, plugins: {} })],
        ['has a project install without a path', installs([{ scope: 'project' }])],
      ])('is none when the installed plugins file %s', async (_name, contents) => {
        writeInstalledPlugins(contents);

        expect(await getAgentSetupSourceAsync(PROJECT_DIR, 'claude-code')).toBe('none');
      });
    });

    it('is none when the skills folder cannot be read', async () => {
      jest.spyOn(fs, 'pathExists').mockRejectedValue(new Error('EACCES') as never);

      expect(await getAgentSetupSourceAsync(PROJECT_DIR, 'codex')).toBe('none');
    });
  });

  describe(maybeShowAgentSetupTipAsync, () => {
    it('shows the tip in the treatment arm and logs both events', async () => {
      const { analytics, getAccountNamespace } = await runAsync({ commandFailed: true });

      expect(getAccountNamespace).toHaveBeenCalledWith(AGENT_SETUP_TIP_EXPERIMENT_NAMESPACE, {
        accountId: ACCOUNT_ID,
      });
      expect(logSpy).toHaveBeenCalledWith(formatAgentSetupTip('claude-code'));
      expect(analytics.logEvent).toHaveBeenCalledWith(AgentSetupEvent.STATE, {
        project_id: PROJECT_ID,
        set_up: false,
        setup_source: 'none',
        agents_md_block: false,
      });
      expect(analytics.logEvent).toHaveBeenCalledWith(
        AgentSetupEvent.TIP_SHOWN,
        expect.objectContaining({
          account_id: ACCOUNT_ID,
          project_id: PROJECT_ID,
          command: 'eas build',
          command_failed: true,
          setup_agent: 'claude-code',
          json: false,
          stderr_to_dev_null: expect.any(Boolean),
          stderr_merged_into_stdout: expect.any(Boolean),
        })
      );
      expect(UserPreferenceMutation.setAsync).toHaveBeenCalledTimes(1);
      expect(preferences).toEqual({
        [PREFERENCE_KEY]: { stateLoggedOn: '2026-12-07', tipCheckedOn: '2026-12-07' },
      });
    });

    it('shows the tip to SSO users', async () => {
      await runAsync({ actor: { __typename: 'SSOUser', id: 'sso-user-id' } as Actor });

      expect(logSpy).toHaveBeenCalledWith(formatAgentSetupTip('claude-code'));
    });

    it('logs the exposure and saves the date in the control arm, without a tip', async () => {
      const { analytics, getParam } = await runAsync({ variant: 'control' });

      expect(getParam).toHaveBeenCalledWith('variant', 'control');
      expect(logSpy).not.toHaveBeenCalled();
      expect(analytics.logEvent).not.toHaveBeenCalledWith(
        AgentSetupEvent.TIP_SHOWN,
        expect.anything()
      );
      expect(preferences[PREFERENCE_KEY]).toMatchObject({ tipCheckedOn: '2026-12-07' });
    });

    it('runs at most once per project per day', async () => {
      await runAsync();
      logSpy.mockClear();
      jest.mocked(UserPreferenceMutation.setAsync).mockClear();

      const sameDay = await runAsync();
      expect(sameDay.getParam).not.toHaveBeenCalled();
      expect(sameDay.analytics.logEvent).not.toHaveBeenCalled();
      expect(UserPreferenceMutation.setAsync).not.toHaveBeenCalled();
      expect(logSpy).not.toHaveBeenCalled();

      const nextDay = await runAsync({ now: DAY_2 });
      expect(nextDay.getParam).toHaveBeenCalled();
      expect(logSpy).toHaveBeenCalledWith(formatAgentSetupTip('claude-code'));
    });

    it('logs the setup state but no exposure when the project is set up', async () => {
      vol.mkdirSync(path.join(PROJECT_DIR, '.expo'), { recursive: true });
      vol.writeFileSync(
        path.join(PROJECT_DIR, '.expo/agent-skill-links.json'),
        '{"agents":["claude-code"]}'
      );

      const { analytics, getParam } = await runAsync();

      expect(analytics.logEvent).toHaveBeenCalledWith(AgentSetupEvent.STATE, {
        project_id: PROJECT_ID,
        set_up: true,
        setup_source: 'skill_links',
        agents_md_block: false,
      });
      expect(getParam).not.toHaveBeenCalled();
      expect(getOwnerAccountForProjectIdAsync).not.toHaveBeenCalled();
      expect(logSpy).not.toHaveBeenCalled();
      expect(preferences).toEqual({ [PREFERENCE_KEY]: { stateLoggedOn: '2026-12-07' } });
    });

    it('shows the tip when AGENTS.md has only the template block', async () => {
      vol.writeFileSync(path.join(PROJECT_DIR, 'AGENTS.md'), AGENT_CLI_MANAGED_BLOCK_START);

      const { analytics } = await runAsync();

      expect(analytics.logEvent).toHaveBeenCalledWith(AgentSetupEvent.STATE, {
        project_id: PROJECT_ID,
        set_up: false,
        setup_source: 'none',
        agents_md_block: true,
      });
      expect(logSpy).toHaveBeenCalledWith(formatAgentSetupTip('claude-code'));
    });

    it('stops before the variant read once the deadline has passed', async () => {
      const { analytics, getParam } = await runAsync({ deadline: AbortSignal.abort() });

      expect(analytics.logEvent).toHaveBeenCalledWith(AgentSetupEvent.STATE, expect.anything());
      expect(getParam).not.toHaveBeenCalled();
      expect(logSpy).not.toHaveBeenCalled();
      expect(preferences[PREFERENCE_KEY]).toMatchObject({ tipCheckedOn: '2026-12-07' });
    });

    it('stops before the variant read when the deadline passes during the config fetch', async () => {
      const controller = new AbortController();

      const { getParam } = await runAsync({
        deadline: controller.signal,
        onExperimentationLoad: () => {
          controller.abort();
        },
      });

      expect(getParam).not.toHaveBeenCalled();
      expect(logSpy).not.toHaveBeenCalled();
    });

    it('does nothing when the command loaded no project', async () => {
      clearAgentSetupTipProject();

      const { analytics, getParam } = await runAsync();

      expect(analytics.logEvent).not.toHaveBeenCalled();
      expect(getParam).not.toHaveBeenCalled();
    });

    it('does nothing without a supported agent', async () => {
      jest.mocked(getAgentTelemetryContext).mockReturnValue({ id: 'devin', sessionId: undefined });

      const { analytics, getParam } = await runAsync();

      expect(analytics.logEvent).not.toHaveBeenCalled();
      expect(getParam).not.toHaveBeenCalled();
    });

    it.each([
      ['CI', 'true'],
      ['EAS_BUILD', '1'],
    ])('does nothing when %s is set', async (name, value) => {
      process.env[name] = value;

      const { analytics, getParam } = await runAsync();

      expect(analytics.logEvent).not.toHaveBeenCalled();
      expect(getParam).not.toHaveBeenCalled();
    });

    it.each([
      ['a robot', { __typename: 'Robot', id: 'robot-id' } as Actor],
      ['no actor', null],
    ])('does nothing for %s', async (_name, actor) => {
      const { analytics, getParam } = await runAsync({ actor });

      expect(UserPreferenceQuery.getValueAsync).not.toHaveBeenCalled();
      expect(analytics.logEvent).not.toHaveBeenCalled();
      expect(getParam).not.toHaveBeenCalled();
      expect(logSpy).not.toHaveBeenCalled();
    });

    it('does nothing when the preference cannot be read', async () => {
      jest.mocked(UserPreferenceQuery.getValueAsync).mockRejectedValue(new Error('offline'));

      const { analytics, getParam } = await runAsync();

      expect(analytics.logEvent).not.toHaveBeenCalled();
      expect(getParam).not.toHaveBeenCalled();
      expect(logSpy).not.toHaveBeenCalled();
    });

    it('logs no events or exposure when the preference cannot be saved', async () => {
      jest.mocked(UserPreferenceMutation.setAsync).mockRejectedValue(new Error('offline'));

      const { analytics, getParam } = await runAsync();

      expect(analytics.logEvent).not.toHaveBeenCalled();
      expect(getParam).not.toHaveBeenCalled();
      expect(logSpy).not.toHaveBeenCalled();
    });

    it.each([
      ['a string', 'invalid'],
      ['dates that are not strings', { stateLoggedOn: 1, tipCheckedOn: true }],
    ])('ignores a saved preference that is %s', async (_name, value) => {
      preferences[PREFERENCE_KEY] = value;

      await runAsync();

      expect(logSpy).toHaveBeenCalledWith(formatAgentSetupTip('claude-code'));
      expect(preferences[PREFERENCE_KEY]).toEqual({
        stateLoggedOn: '2026-12-07',
        tipCheckedOn: '2026-12-07',
      });
    });

    it("uses today's date by default", async () => {
      MockDate.set(DAY_2);
      try {
        const { experimentation } = createExperimentation('treatment');
        await maybeShowAgentSetupTipAsync({
          command: 'eas build',
          commandFailed: false,
          analytics: createMockAnalytics(),
          getActorAsync: async () => USER,
          getGraphqlClient: () => ({}) as ExpoGraphqlClient,
          getExperimentationAsync: async () => experimentation,
        });
      } finally {
        MockDate.reset();
      }

      expect(preferences[PREFERENCE_KEY]).toEqual({
        stateLoggedOn: '2026-12-08',
        tipCheckedOn: '2026-12-08',
      });
    });

    it('logs the setup state but no exposure when the account lookup fails', async () => {
      jest.mocked(getOwnerAccountForProjectIdAsync).mockRejectedValue(new Error('offline'));

      const { analytics, getParam } = await runAsync();

      expect(analytics.logEvent).toHaveBeenCalledWith(AgentSetupEvent.STATE, {
        project_id: PROJECT_ID,
        set_up: false,
        setup_source: 'none',
        agents_md_block: false,
      });
      expect(getParam).not.toHaveBeenCalled();
      expect(logSpy).not.toHaveBeenCalled();
      expect(preferences).toEqual({ [PREFERENCE_KEY]: { stateLoggedOn: '2026-12-07' } });

      // Same day: the lookup runs again and nothing new is saved.
      jest.mocked(UserPreferenceMutation.setAsync).mockClear();
      await runAsync();
      expect(getOwnerAccountForProjectIdAsync).toHaveBeenCalledTimes(2);
      expect(UserPreferenceMutation.setAsync).not.toHaveBeenCalled();

      // The lookup works: the tip shows with no second state event.
      jest
        .mocked(getOwnerAccountForProjectIdAsync)
        .mockResolvedValue({ id: ACCOUNT_ID, name: 'example' } as any);
      const retry = await runAsync();
      expect(logSpy).toHaveBeenCalledWith(formatAgentSetupTip('claude-code'));
      expect(retry.analytics.logEvent).not.toHaveBeenCalledWith(
        AgentSetupEvent.STATE,
        expect.anything()
      );
      expect(preferences[PREFERENCE_KEY]).toEqual({
        stateLoggedOn: '2026-12-07',
        tipCheckedOn: '2026-12-07',
      });
    });

    describe('output streams', () => {
      const DEV_NULL = { dev: 1, ino: 1 };
      const originalIsTTY = process.stdout.isTTY;
      const originalPlatform = Object.getOwnPropertyDescriptor(process, 'platform')!;

      function mockOutputStreams({
        stdout,
        stderr,
        isTTY = false,
      }: {
        stdout: { dev: number; ino: number };
        stderr: { dev: number; ino: number };
        isTTY?: boolean;
      }): void {
        (process.stdout as any).isTTY = isTTY;
        jest
          .spyOn(fs, 'fstat')
          .mockImplementation((async (fd: number) => (fd === 1 ? stdout : stderr)) as any);
        const realStat = fs.stat;
        jest
          .spyOn(fs, 'stat')
          .mockImplementation((async (filePath: string) =>
            filePath === os.devNull ? DEV_NULL : await realStat(filePath)) as any);
      }

      async function getTipShownPropertiesAsync(): Promise<Record<string, unknown>> {
        const { analytics } = await runAsync();
        const call = jest
          .mocked(analytics.logEvent)
          .mock.calls.find(([event]) => event === AgentSetupEvent.TIP_SHOWN);
        return call?.[1] as Record<string, unknown>;
      }

      afterEach(() => {
        (process.stdout as any).isTTY = originalIsTTY;
        Object.defineProperty(process, 'platform', originalPlatform);
      });

      it('reports when stderr goes to /dev/null', async () => {
        mockOutputStreams({ stdout: { dev: 2, ino: 2 }, stderr: DEV_NULL });

        expect(await getTipShownPropertiesAsync()).toMatchObject({
          stderr_to_dev_null: true,
          stderr_merged_into_stdout: false,
        });
      });

      it('reports when stderr is merged into a piped stdout', async () => {
        mockOutputStreams({ stdout: { dev: 3, ino: 3 }, stderr: { dev: 3, ino: 3 } });

        expect(await getTipShownPropertiesAsync()).toMatchObject({
          stderr_to_dev_null: false,
          stderr_merged_into_stdout: true,
        });
      });

      it('does not count a terminal as merged output', async () => {
        mockOutputStreams({
          stdout: { dev: 3, ino: 3 },
          stderr: { dev: 3, ino: 3 },
          isTTY: true,
        });

        expect(await getTipShownPropertiesAsync()).toMatchObject({
          stderr_to_dev_null: false,
          stderr_merged_into_stdout: false,
        });
      });

      it('reports nothing on Windows', async () => {
        Object.defineProperty(process, 'platform', { value: 'win32' });
        const fstatSpy = jest.spyOn(fs, 'fstat');

        expect(await getTipShownPropertiesAsync()).toMatchObject({
          stderr_to_dev_null: false,
          stderr_merged_into_stdout: false,
        });
        expect(fstatSpy).not.toHaveBeenCalled();
      });
    });
  });
});
