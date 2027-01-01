import { spawn } from 'node:child_process';
import { EventEmitter } from 'node:events';
import path from 'node:path';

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

type FakeTtyStream = NodeJS.WriteStream & EventEmitter & { output: () => string };

function createFakeTty(rows = 40): FakeTtyStream {
  const chunks: string[] = [];
  const emitter = new EventEmitter();
  const stream = Object.assign(emitter, {
    isTTY: true,
    columns: 100,
    rows,
    write: (chunk: string) => {
      chunks.push(chunk);
      return true;
    },
    output: () => chunks.join(''),
  });
  return stream as unknown as FakeTtyStream;
}

type FakeTtyStdin = NodeJS.ReadStream &
  EventEmitter & {
    rawModes: boolean[];
    resume: jest.Mock;
    pause: jest.Mock;
    ref: jest.Mock;
    unref: jest.Mock;
  };

function createFakeStdin(onEvent?: (event: string) => void): FakeTtyStdin {
  const rawModes: boolean[] = [];
  const stdin = Object.assign(new EventEmitter(), {
    isTTY: true,
    isRaw: false,
    rawModes,
    setRawMode: (mode: boolean): void => {
      stdin.isRaw = mode;
      rawModes.push(mode);
      onEvent?.(`stdin:raw:${mode}`);
    },
    resume: jest.fn((): void => {
      onEvent?.('stdin:resume');
    }),
    pause: jest.fn((): void => {
      onEvent?.('stdin:pause');
    }),
    ref: jest.fn((): void => {
      onEvent?.('stdin:ref');
    }),
    unref: jest.fn((): void => {
      onEvent?.('stdin:unref');
    }),
  });
  return stdin as unknown as FakeTtyStdin;
}

const LOADER_MODULE_PATH = path.resolve(__dirname, '../logoBannerLoader');
const ORA_MODULE_PATH = path.resolve(__dirname, '../../ora');

async function runBannerChildAsync(
  script: string,
  onReady?: (child: ReturnType<typeof spawn>) => void
): Promise<{
  code: number | null;
  signal: NodeJS.Signals | null;
  stdout: string;
  stderr: string;
}> {
  const child = spawn(
    process.execPath,
    ['-r', require.resolve('ts-node/register/transpile-only'), '-e', script],
    {
      cwd: path.resolve(__dirname, '../../..'),
      env: {
        PATH: process.env.PATH,
        HOME: process.env.HOME,
        TERM: 'xterm-256color',
        COLORTERM: '',
      },
      stdio: ['pipe', 'pipe', 'pipe'],
    }
  );
  let stdout = '';
  let stderr = '';
  let readyTriggered = false;
  child.stdout.setEncoding('utf8');
  child.stderr.setEncoding('utf8');
  child.stdout.on('data', (chunk: string) => {
    stdout += chunk;
    if (!readyTriggered && stdout.includes('READY\n')) {
      readyTriggered = true;
      onReady?.(child);
    }
  });
  child.stderr.on('data', (chunk: string) => {
    stderr += chunk;
  });

  return await new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      child.kill('SIGKILL');
      reject(new Error(`Child did not exit in time.\nstdout:\n${stdout}\nstderr:\n${stderr}`));
    }, 10_000);
    child.on('error', error => {
      clearTimeout(timer);
      reject(error);
    });
    child.on('exit', (code, signal) => {
      clearTimeout(timer);
      resolve({ code, signal, stdout, stderr });
    });
  });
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

  it.each(['SIGTERM', 'SIGHUP'] as const)(
    'exits on the first %s and restores the cursor even after an earlier ora spinner finished',
    async signal => {
      const script = `
        process.stdin.isTTY = true;
        process.stdout.isTTY = true;
        process.stdout.columns = 100;
        process.stderr.isTTY = true;
        process.stderr.columns = 100;
        process.stderr.rows = 40;
        process.stderr.clearLine = () => true;
        process.stderr.cursorTo = () => true;
        process.stderr.moveCursor = () => true;
        const { ora } = require(${JSON.stringify(ORA_MODULE_PATH)});
        const { startBannerWaitScreenAsync } = require(${JSON.stringify(LOADER_MODULE_PATH)});
        (async () => {
          const previous = ora('Linking project').start();
          previous.succeed('Linked project');
          const screen = await startBannerWaitScreenAsync({ argv: [] });
          screen.start('Creating session').succeed('Session created');
          screen.start('Waiting for session');
          process.stdout.write('READY\\n');
          setTimeout(() => {}, 30_000);
        })();
      `;
      const result = await runBannerChildAsync(script, child => {
        child.kill(signal);
      });
      expect(result.signal).toBe(signal);
      // Confirm the banner actually rendered (did not fall back to plain ora).
      expect(result.stderr).toMatch(/[\u2801-\u28ff]/);
      expect(rowsAfterLastErase(result.stderr)).toEqual(['✔ Session created']);
      expect(result.stderr.endsWith('\x1b[?25h')).toBe(true);
    },
    15_000
  );

  it('discards stdin while the banner is active, forwards Ctrl+C, and restores stdin on end', async () => {
    const stream = createFakeTty();
    const stdin = createFakeStdin();
    const sigintSpy = jest.fn();
    process.on('SIGINT', sigintSpy);
    try {
      const screen = await startBannerWaitScreenAsync({
        env: HUMAN_ENV,
        stream,
        stdin,
        argv: [],
      });
      screen.start('Waiting for session');

      expect(stdin.rawModes).toEqual([true]);
      expect(stdin.resume).toHaveBeenCalledTimes(1);
      expect(stdin.unref).toHaveBeenCalledTimes(1);
      expect(stdin.listenerCount('data')).toBe(1);

      const beforeInput = stream.output();
      stdin.emit('data', Buffer.from('test123\n'));
      expect(sigintSpy).not.toHaveBeenCalled();
      expect(stream.output()).toBe(beforeInput);

      // First and second Ctrl+C both forward SIGINT while the banner stays open.
      stdin.emit('data', Buffer.from('\u0003'));
      stdin.emit('data', Buffer.from('\u0003'));
      expect(sigintSpy).toHaveBeenCalledTimes(2);

      screen.end({ keepLogo: true });
      expect(stdin.rawModes).toEqual([true, false]);
      expect(stdin.pause).toHaveBeenCalledTimes(1);
      expect(stdin.ref).toHaveBeenCalledTimes(1);
      expect(stdin.listenerCount('data')).toBe(0);
    } finally {
      process.off('SIGINT', sigintSpy);
    }
  });

  it('restores stdin before handing off to ora on height limit and resize', async () => {
    const events: string[] = [];
    jest.mocked(ora).mockImplementationOnce(((text: string) => {
      const spinner = {
        text,
        start: jest.fn(),
        succeed: jest.fn(),
        fail: jest.fn(),
        stop: jest.fn(),
      };
      spinner.start.mockImplementation(() => {
        events.push('ora:start');
        return spinner;
      });
      return spinner;
    }) as unknown as typeof ora);

    const stream = createFakeTty(BANNER_ROWS + 5);
    const stdin = createFakeStdin(event => events.push(event));
    const screen = await startBannerWaitScreenAsync({ env: HUMAN_ENV, stream, stdin, argv: [] });
    screen.start('Step 1').succeed('Step 1 done');
    screen.start('Step 2').succeed('Step 2 done');
    screen.start('Step 3');

    expect(stdin.listenerCount('data')).toBe(0);
    expect(events.indexOf('stdin:raw:false')).toBeGreaterThan(-1);
    expect(events.indexOf('stdin:pause')).toBeGreaterThan(-1);
    expect(events.indexOf('stdin:pause')).toBeLessThan(events.indexOf('ora:start'));

    // Also verify resize handoff restores stdin before ora starts.
    const resizeEvents: string[] = [];
    jest.mocked(ora).mockImplementationOnce(((text: string) => {
      const spinner = {
        text,
        start: jest.fn(),
        succeed: jest.fn(),
        fail: jest.fn(),
        stop: jest.fn(),
      };
      spinner.start.mockImplementation(() => {
        resizeEvents.push('ora:start');
        return spinner;
      });
      return spinner;
    }) as unknown as typeof ora);
    const resizeStream = createFakeTty();
    const resizeStdin = createFakeStdin(event => resizeEvents.push(event));
    const resizeScreen = await startBannerWaitScreenAsync({
      env: HUMAN_ENV,
      stream: resizeStream,
      stdin: resizeStdin,
      argv: [],
    });
    resizeScreen.start('Waiting');
    resizeStream.emit('resize');

    expect(resizeStdin.listenerCount('data')).toBe(0);
    expect(resizeEvents.indexOf('stdin:raw:false')).toBeGreaterThan(-1);
    expect(resizeEvents.indexOf('stdin:pause')).toBeLessThan(resizeEvents.indexOf('ora:start'));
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
    const script = `
      process.stdin.isTTY = true;
      process.stdout.isTTY = true;
      process.stdout.columns = 100;
      process.stderr.isTTY = true;
      process.stderr.columns = 100;
      process.stderr.rows = 40;
      const { startBannerWaitScreenAsync } = require(${JSON.stringify(LOADER_MODULE_PATH)});
      (async () => {
        const screen = await startBannerWaitScreenAsync({ argv: [] });
        screen.start('Creating session').fail('Simulator session request canceled');
        process.exit(130);
      })();
    `;
    const result = await runBannerChildAsync(script);
    expect(result.code).toBe(130);
    expect(rowsAfterLastErase(result.stderr)).toEqual(['✖ Simulator session request canceled']);
    expect(result.stderr.endsWith('\x1b[?25h')).toBe(true);
  }, 15_000);
});
