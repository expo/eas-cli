import { isCI } from './ci';

export type Rgb = readonly [number, number, number];

export type ColorTier = 'truecolor' | 'basic' | 'none';

export type ShadingMode =
  | {
      readonly kind: 'truecolor_theme';
      readonly fg: Rgb;
      readonly bg: Rgb;
    }
  | {
      readonly kind: 'native_dim';
    }
  | {
      readonly kind: 'dither_only';
    };

export type BannerSkipReason =
  | 'non_tty'
  | 'ci'
  | 'agent'
  | 'non_interactive_flag'
  | 'dumb_term'
  | 'debug'
  | 'disabled'
  | 'narrow_terminal';

export type BannerPolicy =
  | { readonly kind: 'animate'; readonly colorTier: ColorTier }
  | { readonly kind: 'static'; readonly colorTier: ColorTier; readonly reason: 'reduced_motion' }
  | { readonly kind: 'skip'; readonly reason: BannerSkipReason };

export interface TerminalThemeColors {
  readonly fg: Rgb;
  readonly bg: Rgb;
}

export interface BannerPolicyContext {
  readonly stdout: Pick<NodeJS.WriteStream, 'isTTY' | 'columns'>;
  readonly stdin: Pick<NodeJS.ReadStream, 'isTTY'>;
  readonly env: NodeJS.ProcessEnv;
  readonly argv: readonly string[];
  readonly isDebug: boolean;
  readonly minCols: number;
}

const FALSY_ENV_VALUES = new Set(['', '0', 'false', 'no', 'off']);

const CI_VENDOR_ENV_VARS: readonly string[] = [
  'BUILDKITE',
  'GITHUB_ACTIONS',
  'GITLAB_CI',
  'CIRCLECI',
  'JENKINS_URL',
  'TRAVIS',
  'TF_BUILD',
  'BITRISE_IO',
  'EAS_BUILD',
  'CODEBUILD_BUILD_ID',
  'VERCEL',
  'NETLIFY',
];

const AI_AGENT_ENV_VARS: readonly string[] = [
  'CLAUDECODE',
  'CLAUDE_CODE',
  'CLAUDE_CODE_ENTRYPOINT',
  'CODEX_CI',
  'CODEX_SANDBOX',
  'CODEX_THREAD_ID',
  'OPENAI_CODEX',
  'CURSOR_AGENT',
  'CURSOR_TRACE_ID',
  'GEMINI_CLI',
  'ANTIGRAVITY_AGENT',
  'T3_ACP_MCP_NODE',
  'T3_CODE',
  'AIDER',
  'WINDSURF_AGENT',
  'AUGMENT_AGENT',
  'CLINE',
  'OPENCODE',
  'COPILOT_CLI',
  'AMP_CURRENT_THREAD_ID',
  'DEVIN',
  'AI_AGENT',
  'AGENT',
  'NONINTERACTIVE',
  'EXPO_NON_INTERACTIVE',
];

const REDUCED_MOTION_ENV_VARS: readonly string[] = [
  'REDUCE_MOTION',
  'REDUCED_MOTION',
  'PREFERS_REDUCED_MOTION',
  'EAS_REDUCED_MOTION',
];

const REDUCED_MOTION_FLAGS = new Set(['--reduced-motion', '--no-motion']);
const NON_INTERACTIVE_FLAGS = new Set(['--non-interactive', '--json']);

function isTruthyEnv(value: string | undefined): boolean {
  if (value === undefined) {
    return false;
  }
  return !FALSY_ENV_VALUES.has(value.trim().toLowerCase());
}

export function isAutomationOrAgentEnvironment(env: NodeJS.ProcessEnv): 'ci' | 'agent' | null {
  if (env === process.env ? isCI() : isTruthyEnv(env.CI)) {
    return 'ci';
  }
  for (const key of CI_VENDOR_ENV_VARS) {
    if (isTruthyEnv(env[key])) {
      return 'ci';
    }
  }
  for (const key of AI_AGENT_ENV_VARS) {
    if (isTruthyEnv(env[key])) {
      return 'agent';
    }
  }
  return null;
}

export function isReducedMotionPreferred(env: NodeJS.ProcessEnv, argv: readonly string[]): boolean {
  for (const key of REDUCED_MOTION_ENV_VARS) {
    if (isTruthyEnv(env[key])) {
      return true;
    }
  }
  for (const arg of argv) {
    if (REDUCED_MOTION_FLAGS.has(arg)) {
      return true;
    }
  }
  return false;
}

export function resolveColorTier(env: NodeJS.ProcessEnv): ColorTier {
  // Per https://no-color.org/ — any non-empty NO_COLOR disables ANSI color escapes
  if (env.NO_COLOR !== undefined && env.NO_COLOR.length > 0) {
    return 'none';
  }

  const forceColor = env.FORCE_COLOR?.trim().toLowerCase();
  if (forceColor === '0' || forceColor === 'false') {
    return 'none';
  }
  if (forceColor === '3') {
    return 'truecolor';
  }
  if (forceColor === '1' || forceColor === '2' || forceColor === 'true') {
    return 'basic';
  }

  const colorTerm = env.COLORTERM?.trim().toLowerCase() ?? '';
  if (colorTerm === 'truecolor' || colorTerm === '24bit') {
    return 'truecolor';
  }

  const termProgram = env.TERM_PROGRAM?.trim() ?? '';
  if (
    termProgram === 'iTerm.app' ||
    termProgram === 'WezTerm' ||
    termProgram === 'ghostty' ||
    termProgram === 'vscode' ||
    termProgram === 'Hyper' ||
    termProgram === 'Apple_Terminal'
  ) {
    return 'truecolor';
  }

  const term = env.TERM?.trim().toLowerCase() ?? '';
  if (term.includes('24bit') || term.includes('direct') || term.includes('kitty')) {
    return 'truecolor';
  }

  return 'basic';
}

export function resolveBannerPolicy(ctx: BannerPolicyContext): BannerPolicy {
  const { stdout, stdin, env, argv, isDebug, minCols } = ctx;

  if (!stdout.isTTY || !stdin.isTTY) {
    return { kind: 'skip', reason: 'non_tty' };
  }

  const term = env.TERM?.trim().toLowerCase();
  if (term === 'dumb' || term === 'unknown') {
    return { kind: 'skip', reason: 'dumb_term' };
  }

  if (isTruthyEnv(env.EAS_NO_ANIMATION)) {
    return { kind: 'skip', reason: 'disabled' };
  }

  if (isDebug || isTruthyEnv(env.DEBUG)) {
    return { kind: 'skip', reason: 'debug' };
  }

  for (const arg of argv) {
    if (NON_INTERACTIVE_FLAGS.has(arg)) {
      return { kind: 'skip', reason: 'non_interactive_flag' };
    }
  }

  const automationKind = isAutomationOrAgentEnvironment(env);
  if (automationKind !== null) {
    return { kind: 'skip', reason: automationKind };
  }

  const cols = stdout.columns ?? 80;
  if (cols < minCols) {
    return { kind: 'skip', reason: 'narrow_terminal' };
  }

  const colorTier = resolveColorTier(env);

  if (isReducedMotionPreferred(env, argv)) {
    return { kind: 'static', colorTier, reason: 'reduced_motion' };
  }

  return { kind: 'animate', colorTier };
}

function parseHexChannel(hex: string): number | null {
  if (!/^[0-9a-fA-F]{1,4}$/.test(hex)) {
    return null;
  }
  const value = parseInt(hex, 16);
  const max = (1 << (hex.length * 4)) - 1;
  return Math.round((value / max) * 255);
}

/**
 * Parses OSC 10 (foreground) and OSC 11 (background) replies of the form:
 * `\x1b]10;rgb:ffff/ffff/ffff\x07` or `\x1b]11;rgb:1e1e/1e1e/1e1e\x1b\\`
 */
export function parseOscColorResponses(raw: string): Partial<TerminalThemeColors> {
  const result: { fg?: Rgb; bg?: Rgb } = {};
  // eslint-disable-next-line no-control-regex
  const pattern =
    /\x1b\](10|11);rgb:([0-9a-fA-F]{1,4})\/([0-9a-fA-F]{1,4})\/([0-9a-fA-F]{1,4})(?:\x07|\x1b\\)/g;
  let match: RegExpExecArray | null = pattern.exec(raw);
  while (match !== null) {
    const code = match[1];
    const r = parseHexChannel(match[2]);
    const g = parseHexChannel(match[3]);
    const b = parseHexChannel(match[4]);
    if (r !== null && g !== null && b !== null) {
      if (code === '10') {
        result.fg = [r, g, b];
      } else {
        result.bg = [r, g, b];
      }
    }
    match = pattern.exec(raw);
  }
  return result;
}

/**
 * Parses `COLORFGBG` (e.g., "15;0" for dark, "0;15" for light) into conservative theme colors.
 */
export function parseColorFgBg(value: string | undefined): TerminalThemeColors | null {
  if (!value) {
    return null;
  }
  const parts = value.split(';').map(part => Number.parseInt(part.trim(), 10));
  if (parts.length < 2 || parts.some(n => Number.isNaN(n))) {
    return null;
  }
  const bgIndex = parts[parts.length - 1];
  // ANSI 7 (light gray) and 15 (white) indicate a light terminal background
  const isLight = bgIndex === 7 || bgIndex === 15;
  return isLight
    ? { fg: [20, 22, 26], bg: [255, 255, 255] }
    : { fg: [244, 244, 246], bg: [18, 18, 20] };
}

// The reply to the DA1 query (`\x1b[c`), for example `\x1b[?62;22c`.
// eslint-disable-next-line no-control-regex
const DA1_REPLY_PATTERN = /\x1b\[\?[0-9;]*c/;
const ASCII_ETX = '\u0003';

/**
 * Actively queries the terminal's foreground (OSC 10) and background (OSC 11) RGB colors.
 * A DA1 query follows the OSC queries. Almost all terminals answer DA1, and terminals answer in
 * order, so the DA1 reply shows that no OSC reply will come after it. Then no late reply is
 * echoed on the screen or left in the input for the shell. The timeout is only for terminals
 * that answer nothing. Over SSH, a slow link can make the replies arrive after the timeout, so
 * the probe is skipped and the caller uses `COLORFGBG`.
 */
export async function probeTerminalThemeAsync({
  stdout = process.stdout,
  stdin = process.stdin,
  env = process.env,
  timeoutMs = 250,
}: {
  stdout?: NodeJS.WriteStream;
  stdin?: NodeJS.ReadStream;
  env?: NodeJS.ProcessEnv;
  timeoutMs?: number;
} = {}): Promise<TerminalThemeColors | null> {
  if (!stdout.isTTY || !stdin.isTTY) {
    return null;
  }
  if (env.SSH_CONNECTION || env.SSH_TTY) {
    return null;
  }

  const wasRaw = Boolean(stdin.isRaw);
  try {
    stdin.setRawMode(true);
  } catch {
    return null;
  }

  return await new Promise<TerminalThemeColors | null>((resolve, reject) => {
    let buffer = '';
    let settled = false;

    const cleanup = (): void => {
      clearTimeout(timer);
      stdin.off('data', onData);
      try {
        stdin.setRawMode(wasRaw);
        stdin.pause();
      } catch {
        // Ignore cleanup errors on closed stdin.
      }
    };

    const finish = (theme: TerminalThemeColors | null): void => {
      if (settled) {
        return;
      }
      settled = true;
      cleanup();
      resolve(theme);
    };

    const onData = (chunk: Buffer | string): void => {
      const text = typeof chunk === 'string' ? chunk : chunk.toString('utf8');
      // Raw mode delivers Ctrl+C as ETX instead of SIGINT. Restore stdin and exit immediately
      // so the caller does not continue to create a session after the user tried to cancel.
      if (text.includes(ASCII_ETX)) {
        if (settled) {
          return;
        }
        settled = true;
        cleanup();
        try {
          process.exit(130);
        } catch (error) {
          reject(error);
        }
        return;
      }
      buffer += text;
      if (!DA1_REPLY_PATTERN.test(buffer)) {
        return;
      }
      const parsed = parseOscColorResponses(buffer);
      finish(parsed.fg && parsed.bg ? { fg: parsed.fg, bg: parsed.bg } : null);
    };

    const timer = setTimeout(() => {
      const parsed = parseOscColorResponses(buffer);
      if (parsed.fg && parsed.bg) {
        finish({ fg: parsed.fg, bg: parsed.bg });
      } else {
        finish(null);
      }
    }, timeoutMs);

    stdin.on('data', onData);
    try {
      stdin.resume();
    } catch {
      finish(null);
      return;
    }
    stdout.write('\x1b]10;?\x07\x1b]11;?\x07\x1b[c');
  });
}

export function selectShadingMode({
  colorTier,
  probedTheme,
  env,
}: {
  colorTier: ColorTier;
  probedTheme: TerminalThemeColors | null;
  env: NodeJS.ProcessEnv;
}): ShadingMode {
  if (colorTier === 'none') {
    return { kind: 'dither_only' };
  }

  if (colorTier === 'truecolor') {
    const theme = probedTheme ?? parseColorFgBg(env.COLORFGBG);
    if (theme) {
      return { kind: 'truecolor_theme', fg: theme.fg, bg: theme.bg };
    }
  }

  // Fallback when theme RGB is unavailable or truecolor is unsupported:
  // use native terminal ink (bold/default/dim) + spatial dithering so light and dark themes both stay crisp.
  return { kind: 'native_dim' };
}

export async function resolveShadingModeAsync({
  colorTier,
  stdout = process.stdout,
  stdin = process.stdin,
  env = process.env,
}: {
  colorTier: ColorTier;
  stdout?: NodeJS.WriteStream;
  stdin?: NodeJS.ReadStream;
  env?: NodeJS.ProcessEnv;
}): Promise<ShadingMode> {
  if (colorTier !== 'truecolor') {
    return selectShadingMode({ colorTier, probedTheme: null, env });
  }
  const probedTheme = await probeTerminalThemeAsync({ stdout, stdin, env });
  return selectShadingMode({ colorTier, probedTheme, env });
}
