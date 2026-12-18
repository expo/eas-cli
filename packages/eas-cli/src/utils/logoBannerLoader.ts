import chalk from 'chalk';
import logSymbols from 'log-symbols';
import { format } from 'node:util';
import onExit from 'signal-exit';
import wrapAnsi from 'wrap-ansi';

import { ORBIT_ATLAS_FRAMES, ORBIT_ATLAS_PERIOD_MS } from './logoBannerAtlas';
import {
  type BannerBackdropStyle,
  MIN_BANNER_COLS,
  renderLogoBannerFrame,
  resolveBackdropStyle,
} from './logoBanner';
import {
  type BannerPolicy,
  type ShadingMode,
  resolveBannerPolicy,
  resolveShadingModeAsync,
} from './logoBannerTheme';
import Log from '../log';
import { ora } from '../ora';

/** The part of an ora spinner that callers of a long wait use. A real `Ora` satisfies it. */
export interface WaitIndicator {
  text: string;
  succeed(text?: string): unknown;
  fail(text?: string): unknown;
  stop(): unknown;
}

/**
 * A wait screen with one or more steps. Each `start` begins a step and returns its spinner.
 * `end` closes the screen when the wait is over.
 */
export interface WaitScreen {
  start(text: string): WaitIndicator;
  /** `keepLogo: true` leaves the settled logo above the step rows. Otherwise the logo is erased. */
  end(options: { keepLogo: boolean }): void;
}

const FRAME_INTERVAL_MS = Math.round(ORBIT_ATLAS_PERIOD_MS / ORBIT_ATLAS_FRAMES);
const SPINNER_FRAMES = ['⠋', '⠙', '⠹', '⠸', '⠼', '⠴', '⠦', '⠧', '⠇', '⠏'];
const SPINNER_INTERVAL_MS = 80;
// When the wait screen opens, the logo is drawn in over this time, and then it starts to spin.
const INTRO_MS = 650;
// Rows must not wrap by surprise, or the cursor-up count no longer matches the drawn rows.
// Emoji widths differ between terminals, so keep a margin.
const ROW_MARGIN = 2;

const ASCII_ETX = '\u0003';

type ConsoleMethod = 'log' | 'info' | 'warn' | 'error';
const CONSOLE_METHODS: readonly ConsoleMethod[] = ['log', 'info', 'warn', 'error'];

/**
 * Starts a wait screen that loops the Expo orbit banner. The rows of each step go below the
 * banner, and the active step's spinner row is last. It uses the same human-only policy as the
 * other banner surfaces. When the policy skips the banner, or when `enabled` is false, each step
 * is a plain ora spinner, so automation output does not change.
 */
export async function startBannerWaitScreenAsync({
  enabled = true,
  argv = process.argv.slice(2),
  env = process.env,
  stream = process.stderr,
  stdin = process.stdin,
}: {
  enabled?: boolean;
  argv?: readonly string[];
  env?: NodeJS.ProcessEnv;
  stream?: NodeJS.WriteStream;
  stdin?: NodeJS.ReadStream;
} = {}): Promise<WaitScreen> {
  const policy: BannerPolicy = enabled
    ? resolveBannerPolicy({
        stdout: process.stdout,
        stdin,
        env,
        argv,
        isDebug: Log.isDebug,
        minCols: MIN_BANNER_COLS + 2,
      })
    : { kind: 'skip', reason: 'disabled' };

  // Reduced motion gets the plain spinner: a looping banner is the motion the user opted out of.
  if (policy.kind !== 'animate' || !stream.isTTY) {
    return new OraWaitScreen();
  }

  const shading = await resolveShadingModeAsync({ colorTier: policy.colorTier, stdin, env });
  return new BannerWaitScreen(stream, stdin, shading, resolveBackdropStyle(env));
}

/** Each step is its own ora spinner, as without the banner. */
class OraWaitScreen implements WaitScreen {
  start(text: string): WaitIndicator {
    return ora(text).start();
  }

  end(): void {}
}

type ScreenMode = 'banner' | 'ended';

class BannerWaitScreen implements WaitScreen, WaitIndicator {
  private mode: ScreenMode = 'banner';
  private currentText = '';
  private spinning = false;
  /**
   * Finished step rows and console output, one entry for each logical line. The lines are not
   * cut, so that a long URL or an `export KEY='…'` line stays one line when the user copies it.
   */
  private readonly historyRows: string[] = [];
  /** The number of terminal rows that `historyRows` uses after the terminal wraps them. */
  private historyRowCount = 0;
  private readonly startedAtMs = Date.now();
  private timer: ReturnType<typeof setInterval> | null = null;
  private drawnRows = 0;
  /** True when rows were added or removed since the last full draw. */
  private layoutChanged = true;
  /** After `end`, a new step runs as a plain ora spinner. */
  private fallback: WaitIndicator | null = null;
  private readonly originalConsole = new Map<ConsoleMethod, (...args: unknown[]) => void>();
  private removeExitListener: (() => void) | null = null;
  private discardingStdin = false;
  private stdinWasRaw = false;

  constructor(
    private readonly stream: NodeJS.WriteStream,
    private readonly stdin: NodeJS.ReadStream,
    private readonly shading: ShadingMode,
    private readonly backdrop: BannerBackdropStyle
  ) {
    this.stream.write('\x1b[?25l');
    // Share signal-exit with ora's cli-cursor/restore-cursor so SIGTERM and SIGHUP run both
    // cleanups and terminate on the first signal instead of deferring to each other.
    this.removeExitListener = onExit(() => {
      this.close({ keepLogo: false, continueSpinner: false });
    });
    this.stream.on('resize', this.onResize);
    this.startDiscardingStdin();
    this.wrapConsole();
    this.draw();
    if (this.mode === 'banner') {
      this.timer = setInterval(() => {
        this.draw();
      }, FRAME_INTERVAL_MS);
      this.timer.unref?.();
    }
  }

  start(text: string): WaitIndicator {
    if (this.mode !== 'banner') {
      this.fallback = ora(text).start();
      return this;
    }
    this.fallback = null;
    this.currentText = text;
    this.spinning = true;
    this.layoutChanged = true;
    this.draw();
    return this;
  }

  end({ keepLogo }: { keepLogo: boolean }): void {
    this.close({ keepLogo, continueSpinner: true });
  }

  get text(): string {
    return this.fallback ? this.fallback.text : this.currentText;
  }

  set text(value: string) {
    if (this.fallback) {
      this.fallback.text = value;
      return;
    }
    this.currentText = value;
  }

  succeed(text?: string): this {
    this.finishStep(`${chalk.green(logSymbols.success)} ${text ?? this.text}`, f =>
      f.succeed(text)
    );
    return this;
  }

  fail(text?: string): this {
    this.finishStep(`${chalk.red(logSymbols.error)} ${text ?? this.text}`, f => f.fail(text));
    return this;
  }

  stop(): this {
    this.finishStep(null, f => f.stop());
    return this;
  }

  private finishStep(resultRow: string | null, onFallback: (f: WaitIndicator) => unknown): void {
    if (this.fallback) {
      onFallback(this.fallback);
      return;
    }
    if (this.mode === 'ended') {
      // Matches ora: a finished spinner still prints later succeed/fail rows.
      if (resultRow !== null) {
        this.writeRaw(`${resultRow}\n`);
      }
      return;
    }
    this.spinning = false;
    this.layoutChanged = true;
    if (resultRow !== null) {
      this.pushHistory(resultRow);
    }
    this.draw();
  }

  /**
   * Stops the animation and leaves the step rows on the screen. With `continueSpinner`, a step
   * that is still running continues as a plain ora spinner.
   */
  private close({
    keepLogo,
    continueSpinner,
  }: {
    keepLogo: boolean;
    continueSpinner: boolean;
  }): void {
    if (this.mode !== 'banner') {
      return;
    }
    this.mode = 'ended';
    this.teardown();
    let output = this.eraseRegion();
    if (keepLogo) {
      output += ['', ...this.renderBanner({ settled: true })].join('\n') + '\n\n';
    }
    if (this.historyRows.length > 0) {
      output += this.historyRows.join('\n') + '\n';
    }
    this.writeRaw(`${output}\x1b[?25h`);
    if (continueSpinner && this.spinning) {
      this.spinning = false;
      this.fallback = ora(this.currentText).start();
    }
  }

  private teardown(): void {
    if (this.timer !== null) {
      clearInterval(this.timer);
      this.timer = null;
    }
    if (this.removeExitListener !== null) {
      this.removeExitListener();
      this.removeExitListener = null;
    }
    this.stream.off('resize', this.onResize);
    this.stopDiscardingStdin();
    this.unwrapConsole();
  }

  private get columns(): number {
    return this.stream.columns ?? 80;
  }

  private pushHistory(text: string): void {
    for (const row of text.split('\n')) {
      this.historyRows.push(row);
      this.historyRowCount += this.countTerminalRows(row);
    }
    this.layoutChanged = true;
  }

  /**
   * Counts the rows that the terminal uses for one line when it wraps the line at the last
   * column. Cutting at the column limit, not at word boundaries, matches the terminal, and a
   * wide character that does not fit at the end of a row goes to the next row.
   */
  private countTerminalRows(row: string): number {
    return wrapAnsi(row, this.columns, { hard: true, wordWrap: false, trim: false }).split('\n')
      .length;
  }

  private renderBanner({ settled }: { settled: boolean }): string[] {
    const elapsedMs = Date.now() - this.startedAtMs;
    // The intro is drawn in the rest pose (frame 0). The spin loop starts after it.
    const spinMs = Math.max(0, elapsedMs - INTRO_MS);
    const frameIndex =
      Math.floor((spinMs / ORBIT_ATLAS_PERIOD_MS) * ORBIT_ATLAS_FRAMES) % ORBIT_ATLAS_FRAMES;
    return renderLogoBannerFrame({
      frameIndex,
      cols: this.columns - 2,
      settled,
      shading: this.shading,
      backdrop: this.backdrop,
      reveal: Math.min(1, elapsedMs / INTRO_MS),
    });
  }

  private renderStatusRow(): string {
    const elapsedMs = Date.now() - this.startedAtMs;
    const glyph =
      SPINNER_FRAMES[Math.floor(elapsedMs / SPINNER_INTERVAL_MS) % SPINNER_FRAMES.length];
    const row = `${chalk.cyan(glyph)} ${this.currentText}`;
    // The status row changes every frame, so cut it to one row instead of wrapping it.
    const width = Math.max(10, this.columns - ROW_MARGIN);
    const [firstRow] = wrapAnsi(row, width - 1, { hard: true, trim: false }).split('\n');
    return firstRow === row ? row : `${firstRow}…`;
  }

  /** Moves the cursor to the first drawn row and clears from there down. */
  private eraseRegion(): string {
    if (this.drawnRows === 0) {
      return '';
    }
    const rowsUp = this.drawnRows - 1;
    this.drawnRows = 0;
    return `\r${rowsUp > 0 ? `\x1b[${rowsUp}A` : ''}\x1b[0J`;
  }

  private draw(): void {
    if (this.mode !== 'banner') {
      return;
    }
    const banner = this.renderBanner({ settled: false });
    // One blank row above and below the logo keeps it apart from the command line and the rows.
    const below = ['', ...this.historyRows, ...(this.spinning ? [this.renderStatusRow()] : [])];
    // History lines can use more than one terminal row each. The status row is cut to one row.
    const totalRows = 1 + banner.length + 1 + this.historyRowCount + (this.spinning ? 1 : 0);
    // Cursor-up cannot reach rows that scrolled off the top. Before that happens, leave the
    // settled logo in the scrollback and continue without the banner.
    if (totalRows >= (this.stream.rows ?? 24)) {
      this.close({ keepLogo: true, continueSpinner: true });
      return;
    }
    if (!this.layoutChanged && this.drawnRows === totalRows) {
      this.writeRaw(this.renderAnimatedRows(banner, totalRows));
      return;
    }
    const moveToTop =
      this.drawnRows > 0 ? `\r${this.drawnRows > 1 ? `\x1b[${this.drawnRows - 1}A` : ''}` : '';
    // Clear the old region first. `\x1b[2K` clears only the first row of a wrapped line, so old
    // text could stay in the rows that the wrapped part does not cover.
    const body = ['', ...banner, ...below].join('\n');
    this.drawnRows = totalRows;
    this.layoutChanged = false;
    this.writeRaw(`${moveToTop}\x1b[0J${body}`);
  }

  /**
   * Between frames only the logo and the spinner change. Rewrite those rows and skip the rest,
   * because a session can stay active for a long time.
   */
  private renderAnimatedRows(banner: string[], totalRows: number): string {
    // The cursor is on the last row. The logo starts on the second row.
    let output = `\r\x1b[${totalRows - 2}A`;
    output += banner.map(row => `\x1b[2K${row}`).join('\n');
    const rowsBelowLogo = totalRows - 1 - banner.length;
    output += `\x1b[${rowsBelowLogo}B`;
    if (this.spinning) {
      output += `\r\x1b[2K${this.renderStatusRow()}`;
    }
    return output;
  }

  private writeRaw(data: string): void {
    const corkable = this.stream as Partial<Pick<NodeJS.WriteStream, 'cork' | 'uncork'>>;
    corkable.cork?.();
    try {
      this.stream.write(data);
    } finally {
      corkable.uncork?.();
    }
  }

  private wrapConsole(): void {
    for (const method of CONSOLE_METHODS) {
      // eslint-disable-next-line no-console
      const original = console[method].bind(console) as (...args: unknown[]) => void;
      this.originalConsole.set(method, original);
      // eslint-disable-next-line no-console
      console[method] = (...args: unknown[]): void => {
        // Log rows go below the banner with the step rows.
        this.pushHistory(format(...args));
        this.draw();
      };
    }
  }

  private unwrapConsole(): void {
    for (const [method, original] of this.originalConsole) {
      // eslint-disable-next-line no-console
      console[method] = original;
    }
    this.originalConsole.clear();
  }

  private startDiscardingStdin(): void {
    if (!this.stdin.isTTY || typeof this.stdin.setRawMode !== 'function') {
      return;
    }
    this.stdinWasRaw = Boolean(this.stdin.isRaw);
    try {
      this.stdin.setRawMode(true);
    } catch {
      return;
    }
    this.discardingStdin = true;
    this.stdin.on('data', this.onStdinData);
    this.stdin.resume();
    this.stdin.unref?.();
  }

  private stopDiscardingStdin(): void {
    if (!this.discardingStdin) {
      return;
    }
    this.discardingStdin = false;
    this.stdin.off('data', this.onStdinData);
    try {
      this.stdin.setRawMode(this.stdinWasRaw);
    } catch {
      // Ignore cleanup errors on closed stdin.
    }
    this.stdin.pause();
    this.stdin.ref?.();
  }

  // Raw mode turns Ctrl+C into ETX instead of SIGINT. Forward it as SIGINT so command-level
  // interrupt handlers (and signal-exit when none is registered) run as usual, while dropping
  // other typed/pasted input so it neither echoes over the banner nor reaches the next shell.
  private readonly onStdinData = (chunk: Buffer | string): void => {
    const text = typeof chunk === 'string' ? chunk : chunk.toString('utf8');
    if (!text.includes(ASCII_ETX)) {
      return;
    }
    if (process.listenerCount('SIGINT') > 0) {
      process.emit('SIGINT', 'SIGINT');
    } else {
      this.close({ keepLogo: false, continueSpinner: false });
      process.exit(130);
    }
  };

  // After a resize, rows can wrap and the cursor-up count is no longer reliable. Clear the
  // screen below the cursor as well as we can, and continue without the banner.
  private readonly onResize = (): void => {
    this.close({ keepLogo: false, continueSpinner: true });
  };
}
