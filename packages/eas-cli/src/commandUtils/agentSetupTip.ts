import fs from 'fs-extra';
import os from 'os';
import path from 'path';

import { getAgentTelemetryContext } from '../analytics/agent';
import { AgentSetupEvent, Analytics } from '../analytics/AnalyticsManager';
import { ExpoGraphqlClient } from './context/contextUtils/createGraphqlClient';
import { LazyExperimentationClient } from '../experimentation/LazyExperimentationClient';
import { AccountFragment } from '../graphql/generated';
import { UserPreferenceMutation } from '../graphql/mutations/UserPreferenceMutation';
import { UserPreferenceQuery } from '../graphql/queries/UserPreferenceQuery';
import Log from '../log';
import { getOwnerAccountForProjectIdAsync } from '../project/projectUtils';
import { Actor } from '../user/User';
import { isCI } from '../utils/ci';
import { isJsonOutputEnabled } from '../utils/json';

export const AGENT_SETUP_TIP_EXPERIMENT_NAMESPACE = 'cli-agent-setup-tip';

export const AGENT_CLI_MANAGED_BLOCK_START = '<!-- BEGIN EXPO AGENT CLI MANAGED BLOCK -->';

const SETUP_AGENT_BY_DETECTED_AGENT_ID: Record<string, string> = {
  'claude-code': 'claude-code',
  codex: 'codex',
  cursor: 'cursor',
  opencode: 'opencode',
  grok: 'grok',
  gemini: 'gemini-cli',
};

const USER_PREFERENCE_KEY_PREFIX = 'agent-setup-tip';

export type AgentSetupTipVariant = 'control' | 'treatment';

export type AgentSetupTipProject = {
  projectDir: string;
  projectId: string;
};

/** UTC dates, YYYY-MM-DD. */
type AgentSetupTipPreference = {
  stateLoggedOn?: string;
  tipCheckedOn?: string;
};

let recordedProject: AgentSetupTipProject | null = null;

/** Commands that never load a project get no tip. */
export function recordAgentSetupTipProject(project: AgentSetupTipProject): void {
  recordedProject = project;
}

export function clearAgentSetupTipProject(): void {
  recordedProject = null;
}

export function getSetupAgent(): string | null {
  const agent = getAgentTelemetryContext();
  return agent ? (SETUP_AGENT_BY_DETECTED_AGENT_ID[agent.id] ?? null) : null;
}

export function formatAgentSetupTip(setupAgent: string): string {
  return [
    'Tip: Set up Expo for your agent in this project. It gives you current Expo skills and docs, so you do not rely on out-of-date training data for builds, config and updates.',
    `Run: npx @expo/agent-cli@1 agents:setup --yes --project --agent ${setupAgent} --json`,
  ].join('\n');
}

/** Claude Code gets the Expo skills from its plugin, not from a project skills folder. */
const PROJECT_SKILLS_DIR_BY_SETUP_AGENT: Record<string, string> = {
  codex: '.agents/skills',
  cursor: '.agents/skills',
  opencode: '.agents/skills',
  'gemini-cli': '.agents/skills',
  grok: '.grok/skills',
};

/** Every setup installs this skill. */
const EXPO_ENTRY_SKILL = 'expo-overview';

/** `.expo` is usually not committed. */
const AGENT_SKILL_LINKS_PATH = path.join('.expo', 'agent-skill-links.json');

const CLAUDE_CODE_EXPO_PLUGIN = 'expo@claude-plugins-official';

export type AgentSetupSource = 'skills' | 'claude_plugin' | 'skill_links' | 'none';

export async function hasAgentsMdBlockAsync(projectDir: string): Promise<boolean> {
  try {
    const agentsMd = await fs.readFile(path.join(projectDir, 'AGENTS.md'), 'utf8');
    return agentsMd.includes(AGENT_CLI_MANAGED_BLOCK_START);
  } catch {
    return false;
  }
}

async function hasExpoSkillsAsync(projectDir: string, setupAgent: string): Promise<boolean> {
  const skillsDir = PROJECT_SKILLS_DIR_BY_SETUP_AGENT[setupAgent];
  if (!skillsDir) {
    return false;
  }
  try {
    return await fs.pathExists(path.join(projectDir, skillsDir, EXPO_ENTRY_SKILL, 'SKILL.md'));
  } catch {
    return false;
  }
}

async function hasSkillLinksForAgentAsync(
  projectDir: string,
  setupAgent: string
): Promise<boolean> {
  try {
    const skillLinks = await fs.readJson(path.join(projectDir, AGENT_SKILL_LINKS_PATH));
    return Array.isArray(skillLinks?.agents) && skillLinks.agents.includes(setupAgent);
  } catch {
    return false;
  }
}

/**
 * Whether Claude Code installed the Expo plugin for the user or for this project. The file is not a
 * public format, so a missing or changed file counts as not installed.
 */
async function hasClaudeCodeExpoPluginAsync(projectDir: string): Promise<boolean> {
  try {
    const configDir = process.env.CLAUDE_CONFIG_DIR || path.join(os.homedir(), '.claude');
    const installed = await fs.readJson(path.join(configDir, 'plugins', 'installed_plugins.json'));
    const installs: unknown = installed?.plugins?.[CLAUDE_CODE_EXPO_PLUGIN];
    if (!Array.isArray(installs)) {
      return false;
    }
    return installs.some(install => {
      if (install?.scope === 'user') {
        return true;
      }
      if (typeof install?.projectPath !== 'string') {
        return false;
      }
      const relativePath = path.relative(
        path.resolve(install.projectPath),
        path.resolve(projectDir)
      );
      return !relativePath.startsWith('..') && !path.isAbsolute(relativePath);
    });
  } catch {
    return false;
  }
}

/** The app template can ship the AGENTS.md block, so only files that `agents:setup` writes count. */
export async function getAgentSetupSourceAsync(
  projectDir: string,
  setupAgent: string
): Promise<AgentSetupSource> {
  if (await hasExpoSkillsAsync(projectDir, setupAgent)) {
    return 'skills';
  }
  if (setupAgent === 'claude-code' && (await hasClaudeCodeExpoPluginAsync(projectDir))) {
    return 'claude_plugin';
  }
  if (await hasSkillLinksForAgentAsync(projectDir, setupAgent)) {
    return 'skill_links';
  }
  return 'none';
}

export function getAgentSetupTipPreferenceKey(projectId: string): string {
  return `${USER_PREFERENCE_KEY_PREFIX}/${projectId}`;
}

function parsePreference(value: unknown): AgentSetupTipPreference {
  if (!value || typeof value !== 'object') {
    return {};
  }
  const { stateLoggedOn, tipCheckedOn } = value as Record<string, unknown>;
  return {
    ...(typeof stateLoggedOn === 'string' ? { stateLoggedOn } : {}),
    ...(typeof tipCheckedOn === 'string' ? { tipCheckedOn } : {}),
  };
}

/** Whether stderr goes to /dev/null or shares a pipe with stdout. */
async function getOutputStreamPropertiesAsync(): Promise<{
  stderr_to_dev_null: boolean;
  stderr_merged_into_stdout: boolean;
}> {
  if (process.platform === 'win32') {
    return { stderr_to_dev_null: false, stderr_merged_into_stdout: false };
  }
  try {
    const [stdout, stderr, devNull] = await Promise.all([
      fs.fstat(1),
      fs.fstat(2),
      fs.stat(os.devNull),
    ]);
    return {
      stderr_to_dev_null: stderr.dev === devNull.dev && stderr.ino === devNull.ino,
      // A terminal also shares one device, so skip TTYs.
      stderr_merged_into_stdout:
        !process.stdout.isTTY && stdout.dev === stderr.dev && stdout.ino === stderr.ino,
    };
  } catch {
    return { stderr_to_dev_null: false, stderr_merged_into_stdout: false };
  }
}

export type MaybeShowAgentSetupTipOptions = {
  command: string;
  commandFailed: boolean;
  analytics: Analytics;
  getActorAsync: () => Promise<Actor | undefined>;
  getGraphqlClient: () => ExpoGraphqlClient;
  getExperimentationAsync: () => Promise<LazyExperimentationClient>;
  /** Once it fires, the check stops before the variant read, in either arm. */
  deadline?: AbortSignal;
  now?: Date;
};

/**
 * Suggests `agents:setup` to coding agents in projects that agent-cli has not set up. Runs at most
 * once per user, project and day, saved as a server user preference. Fails open on any error.
 */
export async function maybeShowAgentSetupTipAsync({
  command,
  commandFailed,
  analytics,
  getActorAsync,
  getGraphqlClient,
  getExperimentationAsync,
  deadline,
  now = new Date(),
}: MaybeShowAgentSetupTipOptions): Promise<void> {
  try {
    const project = recordedProject;
    const setupAgent = getSetupAgent();
    if (!project || !setupAgent || isCI() || process.env.EAS_BUILD) {
      return;
    }
    const actor = await getActorAsync();
    if (actor?.__typename !== 'User' && actor?.__typename !== 'SSOUser') {
      return;
    }

    const graphqlClient = getGraphqlClient();
    const preferenceKey = getAgentSetupTipPreferenceKey(project.projectId);
    const saved = parsePreference(
      await UserPreferenceQuery.getValueAsync(graphqlClient, preferenceKey)
    );
    const today = now.toISOString().slice(0, 10);
    const setupSource = await getAgentSetupSourceAsync(project.projectDir, setupAgent);
    const isSetUp = setupSource !== 'none';
    const logState = saved.stateLoggedOn !== today;
    const checkTip = !isSetUp && saved.tipCheckedOn !== today;
    if (!logState && !checkTip) {
      return;
    }

    // A failed lookup is not a check, so a later command retries.
    let account: AccountFragment | null = null;
    if (checkTip) {
      try {
        account = await getOwnerAccountForProjectIdAsync(graphqlClient, project.projectId);
      } catch (error: any) {
        Log.debug('Failed to look up the project owner account:', error?.message ?? error);
      }
    }
    if (!logState && !account) {
      return;
    }

    // Save first. If the save fails, log nothing, so the limit holds.
    try {
      await UserPreferenceMutation.setAsync(graphqlClient, preferenceKey, {
        ...saved,
        ...(logState ? { stateLoggedOn: today } : {}),
        ...(account ? { tipCheckedOn: today } : {}),
      });
    } catch (error: any) {
      Log.debug('Failed to save the agent setup tip preference:', error?.message ?? error);
      return;
    }

    if (logState) {
      analytics.logEvent(AgentSetupEvent.STATE, {
        project_id: project.projectId,
        set_up: isSetUp,
        setup_source: setupSource,
        agents_md_block: await hasAgentsMdBlockAsync(project.projectDir),
      });
    }
    if (!account) {
      return;
    }

    // Reading the variant logs the exposure, so a passed deadline stops the check before it.
    if (deadline?.aborted) {
      return;
    }
    const client = await (await getExperimentationAsync()).getClientAsync();
    if (deadline?.aborted) {
      return;
    }
    const variant = client
      .getAccountNamespace(AGENT_SETUP_TIP_EXPERIMENT_NAMESPACE, { accountId: account.id })
      .getParam<AgentSetupTipVariant>('variant', 'control');
    if (variant !== 'treatment') {
      return;
    }

    Log.newLine();
    Log.log(formatAgentSetupTip(setupAgent));
    analytics.logEvent(AgentSetupEvent.TIP_SHOWN, {
      account_id: account.id,
      project_id: project.projectId,
      command,
      command_failed: commandFailed,
      setup_agent: setupAgent,
      json: isJsonOutputEnabled(),
      ...(await getOutputStreamPropertiesAsync()),
    });
  } catch (error: any) {
    Log.debug('Failed to run the agent setup tip check:', error?.message ?? error);
  }
}
