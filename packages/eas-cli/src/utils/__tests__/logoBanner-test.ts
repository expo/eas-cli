import {
  BANNER_ROWS,
  type BannerBackdropStyle,
  MIN_BANNER_COLS,
  renderLogoBannerFrame,
  resolveBackdropStyle,
} from '../logoBanner';
import {
  type BannerPolicyContext,
  parseColorFgBg,
  parseOscColorResponses,
  resolveBannerPolicy,
  resolveColorTier,
  selectShadingMode,
} from '../logoBannerTheme';

// eslint-disable-next-line no-control-regex
const ANSI_PATTERN = /\x1b\[[0-9;]*m/g;

function stripAnsi(input: string): string {
  return input.replace(ANSI_PATTERN, '');
}

function makeHumanContext(overrides: Partial<BannerPolicyContext> = {}): BannerPolicyContext {
  return {
    stdout: { isTTY: true, columns: 88 },
    stdin: { isTTY: true },
    env: { TERM: 'xterm-256color', COLORTERM: 'truecolor' },
    argv: [],
    isDebug: false,
    minCols: MIN_BANNER_COLS,
    ...overrides,
  };
}

describe('logoBannerTheme & display preferences', () => {
  it('only plays for interactive human sessions', () => {
    expect(resolveBannerPolicy(makeHumanContext())).toEqual({
      kind: 'animate',
      colorTier: 'truecolor',
    });

    expect(
      resolveBannerPolicy(makeHumanContext({ stdout: { isTTY: false, columns: 88 } }))
    ).toEqual({ kind: 'skip', reason: 'non_tty' });

    expect(resolveBannerPolicy(makeHumanContext({ stdin: { isTTY: false } }))).toEqual({
      kind: 'skip',
      reason: 'non_tty',
    });

    for (const ciEnv of [{ CI: 'true' }, { GITHUB_ACTIONS: 'true' }, { EAS_BUILD: '1' }]) {
      expect(
        resolveBannerPolicy(makeHumanContext({ env: { TERM: 'xterm-256color', ...ciEnv } }))
      ).toEqual({ kind: 'skip', reason: 'ci' });
    }

    for (const agentEnv of [
      { CLAUDECODE: '1' },
      { CODEX_THREAD_ID: 'thread-1' },
      { CURSOR_AGENT: '1' },
      { GEMINI_CLI: '1' },
      { T3_ACP_MCP_NODE: '/usr/local/bin/node' },
      { AGENT: '1' },
    ]) {
      expect(
        resolveBannerPolicy(makeHumanContext({ env: { TERM: 'xterm-256color', ...agentEnv } }))
      ).toEqual({ kind: 'skip', reason: 'agent' });
    }

    expect(resolveBannerPolicy(makeHumanContext({ argv: ['--non-interactive'] }))).toEqual({
      kind: 'skip',
      reason: 'non_interactive_flag',
    });
    expect(resolveBannerPolicy(makeHumanContext({ argv: ['--json'] }))).toEqual({
      kind: 'skip',
      reason: 'non_interactive_flag',
    });
  });

  it('respects NO_COLOR, FORCE_COLOR=0, TERM=dumb, and reduced-motion preferences', () => {
    expect(resolveColorTier({ NO_COLOR: '1', COLORTERM: 'truecolor' })).toBe('none');
    // Empty NO_COLOR does not disable color per https://no-color.org/
    expect(resolveColorTier({ NO_COLOR: '', COLORTERM: 'truecolor' })).toBe('truecolor');
    expect(resolveColorTier({ FORCE_COLOR: '0', COLORTERM: 'truecolor' })).toBe('none');

    expect(resolveBannerPolicy(makeHumanContext({ env: { TERM: 'dumb' } }))).toEqual({
      kind: 'skip',
      reason: 'dumb_term',
    });

    expect(
      resolveBannerPolicy(makeHumanContext({ env: { TERM: 'xterm-256color', REDUCE_MOTION: '1' } }))
    ).toEqual({ kind: 'static', colorTier: 'basic', reason: 'reduced_motion' });

    expect(resolveBannerPolicy(makeHumanContext({ argv: ['--reduced-motion'] }))).toEqual({
      kind: 'static',
      colorTier: 'truecolor',
      reason: 'reduced_motion',
    });

    expect(resolveBannerPolicy(makeHumanContext({ argv: ['--no-motion'] }))).toEqual({
      kind: 'static',
      colorTier: 'truecolor',
      reason: 'reduced_motion',
    });
  });

  it('parses OSC 10/11 themes and falls back cleanly through truecolor -> native_dim -> dither_only', () => {
    const osc16 = parseOscColorResponses(
      '\x1b]10;rgb:f2f2/f2f2/f2f2\x07\x1b]11;rgb:1e1e/1e1e/1e1e\x1b\\'
    );
    expect(osc16).toEqual({ fg: [242, 242, 242], bg: [30, 30, 30] });

    const osc8 = parseOscColorResponses('\x1b]10;rgb:11/14/1a\x07\x1b]11;rgb:ff/ff/ff\x07');
    expect(osc8).toEqual({ fg: [17, 20, 26], bg: [255, 255, 255] });

    expect(parseColorFgBg('0;15')).toEqual({ fg: [20, 22, 26], bg: [255, 255, 255] });
    expect(parseColorFgBg('15;0')).toEqual({ fg: [244, 244, 246], bg: [18, 18, 20] });

    expect(
      selectShadingMode({
        colorTier: 'truecolor',
        probedTheme: { fg: [17, 20, 26], bg: [255, 255, 255] },
        env: {},
      })
    ).toEqual({ kind: 'truecolor_theme', fg: [17, 20, 26], bg: [255, 255, 255] });

    // Unknown theme RGB falls back to native ink + dimming rather than guessing dark/light RGB
    expect(selectShadingMode({ colorTier: 'truecolor', probedTheme: null, env: {} })).toEqual({
      kind: 'native_dim',
    });

    expect(selectShadingMode({ colorTier: 'none', probedTheme: null, env: {} })).toEqual({
      kind: 'dither_only',
    });
  });
});

describe('renderLogoBannerFrame', () => {
  it('defaults to unified bayer-silk Braille backdrop without inline text or 0101 digits', () => {
    expect(resolveBackdropStyle({})).toBe('bayer-silk');
    expect(resolveBackdropStyle({ EAS_BANNER_STYLE: 'none' })).toBe('none');
    expect(resolveBackdropStyle({ EAS_BANNER_STYLE: 'unknown' })).toBe('bayer-silk');

    const lines = renderLogoBannerFrame({
      frameIndex: 18,
      cols: 80,
      shading: { kind: 'truecolor_theme', fg: [255, 255, 255], bg: [0, 0, 0] },
    });
    expect(lines).toHaveLength(BANNER_ROWS);
    const plain = lines.map(stripAnsi);
    for (const line of plain) {
      expect(line).toHaveLength(80);
      // Every non-space glyph belongs to the unified 2x4 sub-pixel Braille range
      expect(line).toMatch(/^[ \u2801-\u28ff]+$/);
    }
    const text = plain.join('\n');
    expect(text).toMatch(/[\u2801-\u28ff]/);
    // Right-hand equatorial silk field renders Braille dots past the sphere
    const equatorRight = plain[Math.floor(BANNER_ROWS / 2)].slice(32, 56);
    expect(equatorRight).toMatch(/[\u2801-\u28ff]/);
    expect(text).not.toContain('Expo');
    expect(text).not.toContain('Orbit');
    expect(text).not.toMatch(/[01]{4,}/);
  });

  it('draws the Expo mark and the orbit lines together, then fades in the backdrop', () => {
    const render = (reveal: number): string[] =>
      renderLogoBannerFrame({ frameIndex: 0, cols: 120, reveal }).map(stripAnsi);
    const hasDots = (line: string): boolean => /[\u2801-\u28ff]/.test(line);
    const backdropDots = (reveal: number): number =>
      render(reveal)
        .map(line => line.slice(40))
        .join('')
        .replace(/[^\u2801-\u28ff]/g, '').length;
    const middleRow = Math.floor(BANNER_ROWS / 2);

    expect(render(0).some(hasDots)).toBe(false);

    // Early on, the mark (middle rows) and the orbit lines from the top vertex (top row) are both
    // drawn, and the bottom of the orbit lines is not yet.
    const early = render(0.08);
    expect(hasDots(early[middleRow])).toBe(true);
    expect(hasDots(early[0])).toBe(true);
    expect(hasDots(early[BANNER_ROWS - 1])).toBe(false);

    // The logo is complete while the backdrop is still fading in.
    const logoDone = render(0.6);
    expect(hasDots(logoDone[BANNER_ROWS - 1])).toBe(true);

    // The backdrop fades in step by step instead of appearing at once.
    expect(backdropDots(0.2)).toBe(0);
    expect(backdropDots(0.35)).toBeGreaterThan(0);
    expect(backdropDots(0.35)).toBeLessThan(backdropDots(0.5));
    expect(backdropDots(0.5)).toBeLessThan(backdropDots(0.65));
  });

  it('moves the backdrop with the logo spin, in the same frame', () => {
    const dots = (frameIndex: number): number =>
      renderLogoBannerFrame({ frameIndex, cols: 120 })
        .map(stripAnsi)
        .join('')
        .replace(/[^\u2801-\u28ff]/g, '').length;
    // The backdrop on the right of the logo.
    const backdrop = (frameIndex: number): string =>
      renderLogoBannerFrame({ frameIndex, cols: 120 })
        .map(line => stripAnsi(line).slice(40))
        .join('\n');
    // The field is brighter while the logo spins fast than when it is at rest.
    expect(dots(19)).toBeGreaterThan(dots(57));
    // The bands move while the logo spins, and almost stop while it is at rest.
    const changedCells = (a: string, b: string): number =>
      Array.from(a).filter((char, i) => char !== Array.from(b)[i]).length;
    const whileSpinning = changedCells(backdrop(18), backdrop(19));
    const atRest = changedCells(backdrop(57), backdrop(58));
    expect(whileSpinning).toBeGreaterThan(20);
    expect(atRest).toBeLessThan(whileSpinning / 10);
  });

  it('fills the backdrop from the left edge and fades it out before the right edge', () => {
    const lines = renderLogoBannerFrame({ frameIndex: 0, cols: 120, settled: true }).map(stripAnsi);
    const middle = lines[Math.floor(BANNER_ROWS / 2)];
    // Left of the logo.
    expect(middle.slice(0, 4)).toMatch(/[\u2801-\u28ff]/);
    // The last columns are empty.
    expect(lines.every(line => line.slice(-3).trim() === '')).toBe(true);
  });

  it('emits zero ANSI escape codes in dither_only (NO_COLOR) mode', () => {
    const lines = renderLogoBannerFrame({
      frameIndex: 18,
      cols: 72,
      shading: { kind: 'dither_only' },
      backdrop: 'bayer-silk',
    });
    const raw = lines.join('\n');
    expect(raw).not.toContain('\x1b[');
    expect(raw).toMatch(/[\u2801-\u28ff]/);
    expect(lines[Math.floor(BANNER_ROWS / 2)].slice(30, 50)).toMatch(/[\u2801-\u28ff]/);
  });

  it('uses only native ink/dim SGR codes (no hardcoded RGB) in native_dim fallback mode', () => {
    const lines = renderLogoBannerFrame({
      frameIndex: 18,
      cols: 72,
      shading: { kind: 'native_dim' },
      backdrop: 'bayer-silk',
    });
    const raw = lines.join('\n');
    expect(raw).not.toContain('38;2;');
    expect(raw).toContain('\x1b[0;2m');
  });

  it('adapts RGB interpolation to light themes', () => {
    const lines = renderLogoBannerFrame({
      frameIndex: 0,
      cols: 72,
      settled: true,
      shading: { kind: 'truecolor_theme', fg: [17, 20, 26], bg: [255, 255, 255] },
      backdrop: 'bayer-silk',
    });
    const raw = lines.join('\n');
    // Peak Braille core on a light theme must render dark ink (near 17,20,26), never white (255,255,255)
    expect(raw).toContain('38;2;17;20;26m');
    expect(raw).not.toContain('38;2;255;255;255m');
  });

  it.each<BannerBackdropStyle>(['bayer-silk', 'none'])(
    'renders backdrop variant %s cleanly',
    backdrop => {
      const lines = renderLogoBannerFrame({ frameIndex: 15, cols: 72, backdrop });
      expect(lines).toHaveLength(BANNER_ROWS);
      const plain = lines.map(stripAnsi);
      expect(plain.every(l => l.length === 72)).toBe(true);
      if (backdrop === 'none') {
        expect(plain.every(l => l.slice(36).trim() === '')).toBe(true);
      }
    }
  );
});
