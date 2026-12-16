import { EventEmitter } from 'node:events';

import { probeTerminalThemeAsync } from '../logoBannerTheme';

const OSC_REPLIES = '\x1b]10;rgb:ffff/ffff/ffff\x07\x1b]11;rgb:1e1e/1e1e/1e1e\x1b\\';
const DA1_REPLY = '\x1b[?62;22c';

/** A fake terminal. `reply` returns the bytes that the terminal sends back for each write. */
function createFakeTerminal(reply: (query: string) => string[]): {
  stdout: NodeJS.WriteStream;
  stdin: NodeJS.ReadStream;
  writes: string[];
  rawModes: boolean[];
  /** For each reply chunk, whether the probe still listened when the chunk arrived. */
  listening: boolean[];
} {
  const writes: string[] = [];
  const listening: boolean[] = [];
  const rawModes: boolean[] = [];
  const stdin = Object.assign(new EventEmitter(), {
    isTTY: true,
    isRaw: false,
    setRawMode: (mode: boolean) => {
      rawModes.push(mode);
    },
    resume: jest.fn(),
    pause: jest.fn(),
  });
  const stdout = {
    isTTY: true,
    write: (query: string) => {
      writes.push(query);
      for (const chunk of reply(query)) {
        setImmediate(() => {
          listening.push(stdin.listenerCount('data') > 0);
          stdin.emit('data', Buffer.from(chunk));
        });
      }
      return true;
    },
  };
  return {
    stdout: stdout as unknown as NodeJS.WriteStream,
    stdin: stdin as unknown as NodeJS.ReadStream,
    writes,
    rawModes,
    listening,
  };
}

describe(probeTerminalThemeAsync, () => {
  it('sends DA1 after the OSC queries and reads the colors that come before the DA1 reply', async () => {
    const terminal = createFakeTerminal(() => [
      OSC_REPLIES.slice(0, 10),
      OSC_REPLIES.slice(10),
      DA1_REPLY,
    ]);
    await expect(
      probeTerminalThemeAsync({ ...terminal, env: {}, timeoutMs: 5_000 })
    ).resolves.toEqual({ fg: [255, 255, 255], bg: [30, 30, 30] });
    expect(terminal.writes).toEqual(['\x1b]10;?\x07\x1b]11;?\x07\x1b[c']);
    expect(terminal.rawModes).toEqual([true, false]);
  });

  it('waits for the DA1 reply, so that no OSC reply is left after the probe', async () => {
    const terminal = createFakeTerminal(() => [OSC_REPLIES, DA1_REPLY]);
    await probeTerminalThemeAsync({ ...terminal, env: {}, timeoutMs: 5_000 });
    await new Promise(resolve => setImmediate(resolve));
    // After the OSC replies, the probe still listened, so the DA1 reply was read too.
    expect(terminal.listening).toEqual([true, true]);
    expect(terminal.stdin.listenerCount('data')).toBe(0);
  });

  it('stops at once when the terminal answers only DA1', async () => {
    jest.useFakeTimers({ doNotFake: ['setImmediate'] });
    try {
      const terminal = createFakeTerminal(() => [DA1_REPLY]);
      const result = probeTerminalThemeAsync({ ...terminal, env: {}, timeoutMs: 5_000 });
      await new Promise(resolve => setImmediate(resolve));
      await expect(result).resolves.toBeNull();
      expect(jest.getTimerCount()).toBe(0);
    } finally {
      jest.useRealTimers();
    }
  });

  it('gives up after the timeout when the terminal answers nothing', async () => {
    const terminal = createFakeTerminal(() => []);
    await expect(
      probeTerminalThemeAsync({ ...terminal, env: {}, timeoutMs: 10 })
    ).resolves.toBeNull();
    expect(terminal.rawModes).toEqual([true, false]);
  });

  it('does not query the terminal over SSH', async () => {
    const terminal = createFakeTerminal(() => [OSC_REPLIES, DA1_REPLY]);
    await expect(
      probeTerminalThemeAsync({ ...terminal, env: { SSH_TTY: '/dev/ttys001' } })
    ).resolves.toBeNull();
    expect(terminal.writes).toEqual([]);
    expect(terminal.rawModes).toEqual([]);
  });

  it('restores stdin and exits with 130 when Ctrl+C arrives while waiting for DA1', async () => {
    const exitSpy = jest.spyOn(process, 'exit').mockImplementation(code => {
      throw new Error(`process.exit(${code})`);
    });
    jest.useFakeTimers({ doNotFake: ['setImmediate'] });
    try {
      const terminal = createFakeTerminal(() => ['\u0003']);
      await expect(
        probeTerminalThemeAsync({ ...terminal, env: {}, timeoutMs: 5_000 })
      ).rejects.toThrow('process.exit(130)');
      expect(exitSpy).toHaveBeenCalledWith(130);
      expect(terminal.rawModes).toEqual([true, false]);
      expect(terminal.stdin.pause).toHaveBeenCalledTimes(1);
      expect(terminal.stdin.listenerCount('data')).toBe(0);
      expect(jest.getTimerCount()).toBe(0);
    } finally {
      jest.useRealTimers();
      exitSpy.mockRestore();
    }
  });

  it('still exits with 130 when Ctrl+C arrives after partial OSC replies', async () => {
    const exitSpy = jest.spyOn(process, 'exit').mockImplementation(code => {
      throw new Error(`process.exit(${code})`);
    });
    try {
      const terminal = createFakeTerminal(() => [OSC_REPLIES.slice(0, 12), '\u0003']);
      await expect(
        probeTerminalThemeAsync({ ...terminal, env: {}, timeoutMs: 5_000 })
      ).rejects.toThrow('process.exit(130)');
      expect(exitSpy).toHaveBeenCalledWith(130);
      expect(terminal.rawModes).toEqual([true, false]);
      expect(terminal.stdin.listenerCount('data')).toBe(0);
    } finally {
      exitSpy.mockRestore();
    }
  });
});
