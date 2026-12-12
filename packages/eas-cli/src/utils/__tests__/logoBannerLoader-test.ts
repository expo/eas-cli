import { ora } from '../../ora';
import { BANNER_ROWS } from '../logoBanner';
import { startBannerWaitScreenAsync } from '../logoBannerLoader';

jest.mock('../../ora', () => ({
  ora: jest.fn((text: string) => {
    const spinner = {
      text,
      start: jest.fn(),
      succeed: jest.fn(),
      fail: jest.fn(),
      stop: jest.fn(),
    };
    spinner.start.mockReturnValue(spinner);
    return spinner;
  }),
}));

const HUMAN_ENV = { TERM: 'xterm-256color', COLORTERM: '' } as NodeJS.ProcessEnv;

// eslint-disable-next-line no-control-regex
const ANSI_PATTERN = /\x1b\[[0-9;?]*[A-Za-z]/g;

function createFakeTty(rows = 40): NodeJS.WriteStream & { output: () => string } {
  const chunks: string[] = [];
  const stream = {
    isTTY: true,
    columns: 100,
    rows,
    write: (chunk: string) => {
      chunks.push(chunk);
      return true;
    },
    on: jest.fn(),
    off: jest.fn(),
    output: () => chunks.join(''),
  };
  return stream as unknown as NodeJS.WriteStream & { output: () => string };
}

/** The rows written after the last full erase, which is what stays on the screen. */
function rowsAfterLastErase(output: string): string[] {
  return output
    .slice(output.lastIndexOf('\x1b[0J'))
    .replace(ANSI_PATTERN, '')
    .split('\n')
    .slice(0, -1);
}

describe(startBannerWaitScreenAsync, () => {
  const originalStdinIsTTY = process.stdin.isTTY;
  const originalStdoutIsTTY = process.stdout.isTTY;

  beforeEach(() => {
    jest.mocked(ora).mockClear();
    process.stdin.isTTY = true;
    process.stdout.isTTY = true;
  });

  afterEach(() => {
    process.stdin.isTTY = originalStdinIsTTY;
    process.stdout.isTTY = originalStdoutIsTTY;
  });

  it('uses one plain spinner per step when disabled', async () => {
    const stream = createFakeTty();
    const screen = await startBannerWaitScreenAsync({ enabled: false, env: HUMAN_ENV, stream });
    screen.start('Creating').succeed('Created');
    screen.start('Waiting');
    screen.end({ keepLogo: true });
    expect(jest.mocked(ora).mock.calls).toEqual([['Creating'], ['Waiting']]);
    expect(stream.output()).toBe('');
  });

  it('uses plain spinners for agents and CI', async () => {
    const stream = createFakeTty();
    const screen = await startBannerWaitScreenAsync({ env: { ...HUMAN_ENV, CI: '1' }, stream });
    screen.start('Waiting');
    expect(ora).toHaveBeenCalledWith('Waiting');
    expect(stream.output()).toBe('');
  });

  it('uses plain spinners when the user prefers reduced motion', async () => {
    const stream = createFakeTty();
    const screen = await startBannerWaitScreenAsync({
      env: { ...HUMAN_ENV, REDUCE_MOTION: '1' },
      stream,
    });
    screen.start('Waiting');
    expect(ora).toHaveBeenCalledWith('Waiting');
    expect(stream.output()).toBe('');
  });

  it('draws the banner first and puts the step rows below it', async () => {
    const stream = createFakeTty();
    const screen = await startBannerWaitScreenAsync({ env: HUMAN_ENV, stream, argv: [] });
    const createSpinner = screen.start('Creating session');
    createSpinner.succeed('Session created');
    const pollSpinner = screen.start('Waiting for session');
    pollSpinner.text = 'Session queued';

    // The last frame: a blank row, the banner rows, a blank row, the finished step, then the
    // active step. Each full frame starts with a clear to the end of the screen.
    const output = stream.output();
    const text = output.slice(output.lastIndexOf('\x1b[0J')).replace(ANSI_PATTERN, '').split('\n');
    expect(text).toHaveLength(BANNER_ROWS + 4);
    expect(text[0]).toBe('');
    expect(text[BANNER_ROWS + 1]).toBe('');
    expect(text[BANNER_ROWS + 2]).toBe('✔ Session created');
    expect(text[BANNER_ROWS + 3]).toMatch(/^. Waiting for session$/);
    expect(ora).not.toHaveBeenCalled();

    pollSpinner.succeed('Session is ready');
    screen.end({ keepLogo: true });
    const finalRows = rowsAfterLastErase(stream.output());
    // A blank row, the settled logo, a blank row, and the step rows.
    expect(finalRows).toHaveLength(BANNER_ROWS + 4);
    expect(finalRows[0]).toBe('');
    expect(finalRows.slice(-3)).toEqual(['', '✔ Session created', '✔ Session is ready']);
    expect(stream.output().endsWith('\x1b[?25h')).toBe(true);
  });

  it('rewrites only the logo and the spinner row between frames', async () => {
    jest.useFakeTimers();
    try {
      const stream = createFakeTty();
      const screen = await startBannerWaitScreenAsync({ env: HUMAN_ENV, stream, argv: [] });
      screen.start('Creating session').succeed('Session created');
      screen.start('Simulator session active');
      const before = stream.output().length;
      jest.advanceTimersByTime(200);
      const frames = stream.output().slice(before);
      expect(frames).not.toBe('');
      expect(frames).not.toContain('Session created');
      expect(frames).toContain('Simulator session active');
      // From the last logo row down past the blank row and the finished step to the spinner.
      expect(frames).toContain('\x1b[3B');
      screen.end({ keepLogo: true });
    } finally {
      jest.useRealTimers();
    }
  });

  it('erases the banner and keeps the step rows when the wait fails', async () => {
    const stream = createFakeTty();
    const screen = await startBannerWaitScreenAsync({ env: HUMAN_ENV, stream, argv: [] });
    screen.start('Creating session').succeed('Session created');
    screen.start('Waiting').fail('Failed');
    screen.end({ keepLogo: false });
    expect(rowsAfterLastErase(stream.output())).toEqual(['✔ Session created', '✖ Failed']);
  });

  it('puts console output below the banner with the step rows', async () => {
    const stream = createFakeTty();
    const screen = await startBannerWaitScreenAsync({ env: HUMAN_ENV, stream, argv: [] });
    screen.start('Creating session');
    // eslint-disable-next-line no-console
    console.warn('Network capture %s', 'was requested');
    screen.end({ keepLogo: false });
    expect(rowsAfterLastErase(stream.output())).toEqual(['Network capture was requested']);
  });

  it('keeps a long log line as one line and counts the rows that the terminal wraps it to', async () => {
    jest.useFakeTimers();
    try {
      const stream = createFakeTty();
      const screen = await startBannerWaitScreenAsync({ env: HUMAN_ENV, stream, argv: [] });
      screen.start('Simulator session active');
      // 160 columns in a 100-column terminal: the terminal wraps this line to 2 rows.
      const exportLine = `export EAS_SIMULATOR_TOKEN='${'x'.repeat(131)}'`;
      // eslint-disable-next-line no-console
      console.log(exportLine);
      const before = stream.output().length;
      jest.advanceTimersByTime(100);
      const frames = stream.output().slice(before);
      // The rows: a blank row, the logo, a blank row, 2 rows for the line, and the spinner row.
      // From the spinner row up to the first logo row:
      expect(frames).toContain(`\x1b[${BANNER_ROWS + 3}A`);
      // From the last logo row down to the spinner row:
      expect(frames).toContain('\x1b[4B');

      screen.end({ keepLogo: false });
      const output = stream.output();
      expect(output).toContain(`${exportLine}\n`);
      expect(rowsAfterLastErase(output)).toEqual([exportLine]);
    } finally {
      jest.useRealTimers();
    }
  });

  it('restores the cursor and stops the process when it gets SIGTERM during the wait', async () => {
    const killSpy = jest.spyOn(process, 'kill').mockImplementation(() => true);
    const otherListeners = process.listeners('SIGTERM');
    process.removeAllListeners('SIGTERM');
    const sighupListenerCount = process.listenerCount('SIGHUP');
    try {
      const stream = createFakeTty();
      const screen = await startBannerWaitScreenAsync({ env: HUMAN_ENV, stream, argv: [] });
      screen.start('Creating session').succeed('Session created');
      process.emit('SIGTERM', 'SIGTERM');
      expect(rowsAfterLastErase(stream.output())).toEqual(['✔ Session created']);
      expect(stream.output().endsWith('\x1b[?25h')).toBe(true);
      expect(killSpy).toHaveBeenCalledWith(process.pid, 'SIGTERM');
      expect(process.listenerCount('SIGTERM')).toBe(0);
      expect(process.listenerCount('SIGHUP')).toBe(sighupListenerCount);
    } finally {
      for (const listener of otherListeners) {
        process.on('SIGTERM', listener);
      }
      killSpy.mockRestore();
    }
  });

  it('prints later result rows after it ended, like ora', async () => {
    const stream = createFakeTty();
    const screen = await startBannerWaitScreenAsync({ env: HUMAN_ENV, stream, argv: [] });
    const spinner = screen.start('Waiting');
    spinner.succeed('Ready');
    screen.end({ keepLogo: true });
    spinner.text = 'Stopping simulator session...';
    spinner.succeed('Simulator session stopped');
    expect(stream.output().endsWith('Simulator session stopped\n')).toBe(true);
  });

  it('keeps the settled logo and continues with a plain spinner before rows scroll away', async () => {
    const stream = createFakeTty(BANNER_ROWS + 5);
    const screen = await startBannerWaitScreenAsync({ env: HUMAN_ENV, stream, argv: [] });
    screen.start('Step 1').succeed('Step 1 done');
    screen.start('Step 2').succeed('Step 2 done');
    expect(ora).not.toHaveBeenCalled();
    screen.start('Step 3');
    expect(ora).toHaveBeenCalledWith('Step 3');
    expect(rowsAfterLastErase(stream.output())).toHaveLength(BANNER_ROWS + 4);
  });

  it('cleans up the screen when the process exits during the wait', async () => {
    const stream = createFakeTty();
    const screen = await startBannerWaitScreenAsync({ env: HUMAN_ENV, stream, argv: [] });
    screen.start('Creating session').fail('Simulator session request canceled');
    process.emit('exit', 130);
    expect(rowsAfterLastErase(stream.output())).toEqual(['✖ Simulator session request canceled']);
    expect(stream.output().endsWith('\x1b[?25h')).toBe(true);
  });
});
