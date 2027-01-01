import { type ChildProcess, spawn } from 'node:child_process';
import fs from 'node:fs';
import { EventEmitter } from 'node:events';
import { PassThrough } from 'node:stream';

jest.mock('node:child_process', () => ({ spawn: jest.fn() }));
jest.mock('node:timers/promises', () => ({
  setTimeout: (ms?: number) => new Promise(resolve => globalThis.setTimeout(resolve, ms)),
}));
let commands: typeof import('../utils/processes').commands;
let isProcessRunningWithStartTimeAsync: typeof import('../utils/processes').isProcessRunningWithStartTimeAsync;
let retireIfProcessGroupEmptyAsync: typeof import('../utils/processes').retireIfProcessGroupEmptyAsync;
let stopProcessAndDescendantsAsync: typeof import('../utils/processes').stopProcessAndDescendantsAsync;
let terminateProcessGroupAsync: typeof import('../utils/processes').terminateProcessGroupAsync;
let child: ChildProcess;

beforeEach(() => {
  jest.useFakeTimers();
  jest.isolateModules(() => {
    ({
      commands,
      isProcessRunningWithStartTimeAsync,
      retireIfProcessGroupEmptyAsync,
      stopProcessAndDescendantsAsync,
      terminateProcessGroupAsync,
    } = require('../utils/processes'));
  });
  child = Object.assign(new EventEmitter(), {
    pid: 90001,
    exitCode: null,
    signalCode: null,
    stdout: new PassThrough(),
    kill: jest.fn().mockReturnValue(true),
    unref: jest.fn(),
  }) as unknown as ChildProcess;
  jest.mocked(spawn).mockReturnValue(child);
});
afterEach(() => {
  jest.useRealTimers();
  jest.restoreAllMocks();
});

test('captures output and waits for close rather than wrapper exit', async () => {
  const job = commands.start('command', [], { captureStdout: true });
  let finished = false;
  const result = job.resultPromise.then(output => {
    finished = true;
    return output;
  });
  expect(child.listenerCount('close')).toBe(1);
  child.stdout!.emit('data', Buffer.from('output'));
  child.emit('exit', 0, null);
  await Promise.resolve();
  expect(finished).toBe(false);
  child.emit('close', 0, null);
  await expect(result).resolves.toBe('output');
  expect(() => commands.throwIfCommandCloseTimedOut()).not.toThrow();
});

for (const code of ['ABORT_ERR', 'ENOENT']) {
  test(`preserves original ${code} error and observes close before awaiting`, async () => {
    const error = Object.assign(new Error('original failure'), { code });
    const job = commands.start('command', []);
    let finished = false;
    const result = job.resultPromise.catch(error => {
      finished = true;
      return error;
    });
    expect(child.listenerCount('close')).toBe(1);
    child.emit('error', error);
    await Promise.resolve();
    expect(finished).toBe(false);
    child.emit('close', null, null);
    await expect(result).resolves.toBe(error);
  });
}

test('nonzero exits reject only after close and retain exit code', async () => {
  const job = commands.start('command', []);
  const result = job.resultPromise.catch(error => error);
  child.emit('exit', 7, null);
  child.emit('close', 7, null);
  expect((await result).code).toBe(7);
});

for (const event of ['error', 'exit']) {
  test(`bounded close drain fails teardown even after late close: ${event}`, async () => {
    const original = new Error('original abort');
    const job = commands.start('command', []);
    const result = job.resultPromise.catch(error => error);
    if (event === 'error') {
      child.emit('error', original);
    } else {
      child.emit('exit', 0, null);
    }
    await jest.advanceTimersByTimeAsync(130_000);
    const failure = await result;
    if (event === 'error') {
      expect(failure).toBe(original);
    } else {
      expect(failure.message).toContain('did not finish closing');
    }
    expect(child.kill).toHaveBeenCalledWith('SIGKILL');
    expect(child.unref).toHaveBeenCalled();
    expect(() => commands.throwIfCommandCloseTimedOut()).toThrow('did not finish closing');
    child.emit('close', 0, null);
    expect(() => commands.throwIfCommandCloseTimedOut()).toThrow('did not finish closing');
  });
}

test('descendants drain before their parent, then the owned child close is awaited', async () => {
  const alive = new Set([90001, 90002]);
  const signals: number[] = [];
  jest
    .mocked(child.kill)
    .mockImplementation(signal => process.kill(child.pid!, signal ?? 'SIGTERM'));
  jest.spyOn(process, 'kill').mockImplementation((pid, signal) => {
    if (!alive.has(pid)) {
      throw Object.assign(new Error('gone'), { code: 'ESRCH' });
    }
    if (signal === 'SIGTERM') {
      signals.push(pid);
      alive.delete(pid);
    }
    return true;
  });
  jest
    .spyOn(commands, 'runAsync')
    .mockImplementation(async (file, args) =>
      file === 'pgrep' && args[1] === '90001' ? '90002\n' : ''
    );
  let closed!: () => void;
  const resultPromise = new Promise<string>(resolve => {
    closed = () => resolve('');
  });
  let finished = false;
  const stopping = stopProcessAndDescendantsAsync({ child, resultPromise }).then(() => {
    finished = true;
  });
  await jest.advanceTimersByTimeAsync(1);
  expect(signals).toEqual([90002, 90001]);
  expect(finished).toBe(false);
  closed();
  await stopping;
  expect(finished).toBe(true);
});

test('an exited foreground wrapper is failed teardown; never inspect its possibly reused PID', async () => {
  Object.defineProperty(child, 'exitCode', { value: 0 });
  const kill = jest.spyOn(process, 'kill');
  await expect(
    stopProcessAndDescendantsAsync({ child, resultPromise: Promise.resolve('') })
  ).rejects.toThrow('child processes');
  expect(kill).not.toHaveBeenCalled();
  await expect(
    stopProcessAndDescendantsAsync({ child, resultPromise: Promise.resolve('') }, true)
  ).resolves.toBeUndefined();
});

test('a descendant that ignores TERM prevents stop success at the deadline', async () => {
  jest.spyOn(process, 'kill').mockImplementation((_pid, signal) => {
    if (signal === 'SIGTERM') {
      Object.defineProperty(child, 'exitCode', { value: 0 });
    }
    return true;
  });
  jest
    .spyOn(commands, 'runAsync')
    .mockImplementation(async (file, args) =>
      file === 'pgrep' ? (args[1] === '90001' ? '90002' : '') : 'S'
    );
  const result = stopProcessAndDescendantsAsync({
    child,
    resultPromise: Promise.resolve(''),
  }).catch(error => error);
  await jest.advanceTimersByTimeAsync(130_100);
  expect((await result).message).toContain('90002 is still running');
  expect(jest.mocked(process.kill).mock.calls.filter(([, signal]) => signal === 'SIGTERM')).toEqual(
    [[90002, 'SIGTERM']]
  );
});

test('ps failure cannot fabricate descendant teardown', async () => {
  jest.spyOn(process, 'kill').mockReturnValue(true);
  jest.spyOn(commands, 'runAsync').mockImplementation(async file => {
    if (file === 'pgrep') {
      return '';
    }
    throw new Error('ps failed');
  });
  await expect(
    stopProcessAndDescendantsAsync({ child, resultPromise: Promise.resolve('') })
  ).rejects.toThrow('ps failed');
});

test('normal wrapper exit during drain still drains every known child and awaits owned close without probing its reused PID', async () => {
  const job = commands.start('wrapper', []);
  const signals: number[] = [];
  jest.spyOn(process, 'kill').mockImplementation((pid, signal) => {
    if (pid === child.pid) {
      throw new Error('Possibly reused wrapper PID must not be probed or signalled.');
    }
    if (signal === 'SIGTERM') {
      signals.push(pid);
      Object.defineProperty(child, 'exitCode', { value: 0 });
      child.emit('exit', 0, null);
      return true;
    }
    if (signals.includes(pid)) {
      throw Object.assign(new Error('gone'), { code: 'ESRCH' });
    }
    return true;
  });
  jest
    .spyOn(commands, 'runAsync')
    .mockImplementation(async (file, args) =>
      file === 'pgrep' && args[1] === '90001' ? '90002\n90003' : ''
    );
  let finished = false;
  const stopping = stopProcessAndDescendantsAsync(job).then(() => {
    finished = true;
  });
  await jest.advanceTimersByTimeAsync(1);
  expect(signals).toEqual([90002, 90003]);
  expect(child.kill).not.toHaveBeenCalled();
  expect(finished).toBe(false);
  child.emit('close', 0, null);
  await stopping;
  expect(finished).toBe(true);
});

test('wrapper exit before completed descendant discovery fails without inspecting discovered PIDs', async () => {
  const kill = jest.spyOn(process, 'kill');
  jest.spyOn(commands, 'runAsync').mockImplementation(async () => {
    Object.defineProperty(child, 'exitCode', { value: 0 });
    return '90002';
  });
  await expect(
    stopProcessAndDescendantsAsync({ child, resultPromise: Promise.resolve('') })
  ).rejects.toThrow('before its child processes could be identified');
  expect(commands.runAsync).toHaveBeenCalledTimes(1);
  expect(kill).not.toHaveBeenCalled();
  expect(child.kill).not.toHaveBeenCalled();
});

test.each([
  { exitCode: 1, signalCode: null },
  { exitCode: null, signalCode: 'SIGTERM' },
])('unexpected wrapper exit during drain fails closed: %j', async exit => {
  const signals: number[] = [];
  jest.spyOn(process, 'kill').mockImplementation((pid, signal) => {
    if (signal === 'SIGTERM') {
      signals.push(pid);
      Object.assign(child, exit);
    }
    if (!signal && signals.includes(pid)) {
      throw Object.assign(new Error('gone'), { code: 'ESRCH' });
    }
    return true;
  });
  jest
    .spyOn(commands, 'runAsync')
    .mockImplementation(async (file, args) =>
      file === 'pgrep' && args[1] === '90001' ? '90002' : ''
    );
  await expect(
    stopProcessAndDescendantsAsync({ child, resultPromise: Promise.resolve('') })
  ).rejects.toThrow('exited unexpectedly while its child processes were stopping');
  expect(signals).toEqual([90002]);
  expect(child.kill).not.toHaveBeenCalled();
});

test('normal wrapper exit after draining does not bypass a missing close timeout', async () => {
  const job = commands.start('wrapper', []);
  let descendantAlive = true;
  jest.spyOn(process, 'kill').mockImplementation((pid, signal) => {
    if (pid !== 90002) {
      throw new Error('Possibly reused wrapper PID must not be probed or signalled.');
    }
    if (signal === 'SIGTERM') {
      descendantAlive = false;
      Object.defineProperty(child, 'exitCode', { value: 0 });
      child.emit('exit', 0, null);
    } else if (!descendantAlive) {
      throw Object.assign(new Error('gone'), { code: 'ESRCH' });
    }
    return true;
  });
  jest
    .spyOn(commands, 'runAsync')
    .mockImplementation(async (file, args) =>
      file === 'pgrep' && args[1] === '90001' ? '90002' : ''
    );
  const stopping = stopProcessAndDescendantsAsync(job).catch(error => error);
  await jest.advanceTimersByTimeAsync(130_001);
  expect((await stopping).message).toContain('did not finish closing');
  child.emit('close', 0, null);
  expect(() => commands.throwIfCommandCloseTimedOut()).toThrow('did not finish closing');
});

describe('terminateProcessGroupAsync', () => {
  /** Models the group led by 90001; `members` are its live processes. */
  function group(members: Set<number>, { ignoresTerm = false, survivesKill = false } = {}) {
    const signals: [number, string | number | undefined][] = [];
    jest.spyOn(process, 'kill').mockImplementation((pid, signal) => {
      if (pid !== -90001) {
        throw new Error(`Only the process group may be signalled, not ${pid}.`);
      }
      if (members.size === 0) {
        throw Object.assign(new Error('gone'), { code: 'ESRCH' });
      }
      if (signal) {
        signals.push([pid, signal]);
      }
      if ((signal === 'SIGTERM' && !ignoresTerm) || (signal === 'SIGKILL' && !survivesKill)) {
        members.clear();
      }
      return true;
    });
    return signals;
  }

  it('signals the whole group once and waits for it to empty', async () => {
    const signals = group(new Set([90001, 90002, 90003]));
    await terminateProcessGroupAsync({ child, resultPromise: Promise.resolve('') });
    expect(signals).toEqual([[-90001, 'SIGTERM']]);
  });

  it('kills a group that ignores TERM after the grace period', async () => {
    jest.useRealTimers();
    const signals = group(new Set([90001, 90004]), { ignoresTerm: true });
    await terminateProcessGroupAsync({ child, resultPromise: Promise.resolve('') }, 50);
    expect(signals).toEqual([
      [-90001, 'SIGTERM'],
      [-90001, 'SIGKILL'],
    ]);
  });

  it('fails when the group survives SIGKILL', async () => {
    jest.useRealTimers();
    group(new Set([90001, 90004]), { ignoresTerm: true, survivesKill: true });
    const stopping = terminateProcessGroupAsync(
      { child, resultPromise: Promise.resolve('') },
      50
    ).catch(error => error);
    expect((await stopping).message).toContain('process group 90001 is still running');
  });

  it('never signals a reused PID after its group has exited', async () => {
    jest.useRealTimers();
    const members = new Set([90001, 90002]);
    const signals = group(members);
    const groupKill = jest.mocked(process.kill).getMockImplementation()!;
    // After TERM empties the group, 90001's number belongs to an unrelated live process.
    jest
      .mocked(process.kill)
      .mockImplementation((pid, signal) => (pid === 90001 ? true : groupKill(pid, signal)));
    await terminateProcessGroupAsync({ child, resultPromise: Promise.resolve('') }, 50);
    expect(signals).toEqual([[-90001, 'SIGTERM']]);
    expect(jest.mocked(process.kill).mock.calls.some(([pid]) => pid > 0)).toBe(false);
  });
});

describe('EPERM from exited processes awaiting reap', () => {
  const eperm = (): never => {
    throw Object.assign(new Error('kill EPERM'), { code: 'EPERM' });
  };

  it('treats a group with only zombie members as stopped', async () => {
    jest.useRealTimers();
    let terminated = false;
    jest.spyOn(process, 'kill').mockImplementation((pid, signal) => {
      expect(pid).toBe(-90001);
      if (signal === 'SIGTERM') {
        terminated = true;
        return true;
      }
      // After TERM, the only member left is the leader awaiting reap.
      return terminated ? eperm() : true;
    });
    jest
      .spyOn(commands, 'runAsync')
      .mockImplementation(async file => (file === 'ps' ? '  90001 Z\n    412 Ss\n' : ''));
    await terminateProcessGroupAsync({ child, resultPromise: Promise.resolve('') }, 50);
    expect(
      jest.mocked(process.kill).mock.calls.filter(([, signal]) => signal === 'SIGKILL')
    ).toEqual([]);
  });

  it('still fails closed when a live member cannot be signalled', async () => {
    jest.useRealTimers();
    jest.spyOn(process, 'kill').mockImplementation(() => eperm());
    jest
      .spyOn(commands, 'runAsync')
      .mockImplementation(async file => (file === 'ps' ? '  90001 S\n' : ''));
    const stopping = terminateProcessGroupAsync(
      { child, resultPromise: Promise.resolve('') },
      50
    ).catch(error => error);
    expect((await stopping).message).toContain('process group 90001 is still running');
  });

  it('lets the tree stop finish a descendant that exited before its signal', async () => {
    jest
      .spyOn(process, 'kill')
      .mockImplementation((pid, signal) =>
        pid === 90002 && signal === 'SIGTERM' ? eperm() : pid === 90002 ? eperm() : true
      );
    jest.mocked(child.kill).mockImplementation(() => {
      Object.defineProperty(child, 'exitCode', { value: 0 });
      return true;
    });
    jest
      .spyOn(commands, 'runAsync')
      .mockImplementation(async (file, args) =>
        file === 'pgrep' ? (args[1] === '90001' ? '90002\n' : '') : file === 'ps' ? 'Z\n' : ''
      );
    await expect(
      stopProcessAndDescendantsAsync({ child, resultPromise: Promise.resolve('') })
    ).resolves.toBeUndefined();
  });
});

test('serve-sim leads its own process group', () => {
  const { startServeSim } = require('../utils/serveSim');
  jest.spyOn(fs, 'mkdirSync').mockReturnValue(undefined);
  jest.spyOn(fs, 'openSync').mockReturnValue(80);
  jest.spyOn(fs, 'fstatSync').mockReturnValue({ isFile: () => true } as fs.Stats);
  jest.spyOn(fs, 'fchmodSync').mockReturnValue(undefined);
  jest.spyOn(fs, 'closeSync').mockReturnValue(undefined);
  startServeSim(['PHONE'], new AbortController().signal);
  expect(spawn).toHaveBeenCalledWith(
    'bunx',
    expect.arrayContaining(['PHONE', '--port', '3200']),
    expect.objectContaining({ detached: true, stdio: ['ignore', 80, 80] })
  );
  expect(fs.openSync).toHaveBeenCalledWith(
    expect.stringContaining('serve-sim.log'),
    expect.any(Number),
    0o600
  );
  expect(fs.fchmodSync).toHaveBeenCalledWith(80, 0o600);
  expect(fs.closeSync).toHaveBeenCalledWith(80);
});

test('the fixture PID guard keeps tests away from the real process.kill', () => {
  expect(() => process.kill(90002, 0)).toThrow('fixture PID 90002');
  expect(() => process.kill(-90001, 'SIGKILL')).toThrow('fixture PID -90001');
  expect(() => process.kill(11, 0)).toThrow('fixture PID 11');
});

test.each([
  { exitCode: 23, signalCode: null },
  { exitCode: 143, signalCode: null },
  { exitCode: null, signalCode: 'SIGTERM' },
])(
  'owned-group wrapper exit after intentional child stop still drains siblings and owned close: %j',
  async exit => {
    const job = commands.start('wrapper', [], { captureStdout: true, detached: true });
    const signalled = new Set<number>();
    jest.spyOn(process, 'kill').mockImplementation((pid, signal) => {
      if (pid === -90001 || signalled.has(pid)) {
        throw Object.assign(new Error('gone'), { code: 'ESRCH' });
      }
      if (pid === child.pid) {
        throw new Error('An exited wrapper PID must not be probed.');
      }
      if (signal === 'SIGTERM') {
        signalled.add(pid);
        Object.assign(child, exit);
        child.emit('exit', exit.exitCode, exit.signalCode);
      }
      return true;
    });
    jest
      .spyOn(commands, 'runAsync')
      .mockImplementation(async (file, args) =>
        file === 'pgrep' && args[1] === '90001' ? '90002 90003' : ''
      );
    let finished = false;
    const stopping = stopProcessAndDescendantsAsync(job).then(() => {
      finished = true;
    });
    await jest.advanceTimersByTimeAsync(1);
    expect([...signalled]).toEqual([90002, 90003]);
    expect(finished).toBe(false);
    expect(child.kill).not.toHaveBeenCalled();
    child.emit('close', exit.exitCode, exit.signalCode);
    await stopping;
    expect(finished).toBe(true);
  }
);

test('detached wrapper exit during descendant discovery drains its group without signalling unverified pgrep PIDs', async () => {
  const job = commands.start('wrapper', [], { captureStdout: true, detached: true });
  let groupAlive = true;
  const kill = jest.spyOn(process, 'kill').mockImplementation((pid, signal) => {
    if (pid === 90001 || pid === 90002) {
      throw new Error(`Unverified positive PID ${pid} must not be probed or signalled.`);
    }
    if (pid === -90001) {
      if (!groupAlive) {
        throw Object.assign(new Error('gone'), { code: 'ESRCH' });
      }
      if (signal === 'SIGTERM') {
        groupAlive = false;
      }
      return true;
    }
    throw new Error(`Unexpected PID ${pid}`);
  });
  jest.spyOn(commands, 'runAsync').mockImplementation(async () => {
    Object.assign(child, { exitCode: 143 });
    child.emit('exit', 143, null);
    return '90002';
  });
  let finished = false;
  const stopping = stopProcessAndDescendantsAsync(job).then(() => {
    finished = true;
  });
  await jest.advanceTimersByTimeAsync(1);
  expect(groupAlive).toBe(false);
  expect(finished).toBe(false);
  expect(kill.mock.calls.filter(([, signal]) => signal === 'SIGTERM')).toEqual([
    [-90001, 'SIGTERM'],
  ]);
  child.emit('close', 143, null);
  await stopping;
  expect(finished).toBe(true);
});

test.each([0, 143])(
  'detached wrapper exit %s before the first descendant signal drains its exclusive group and awaits close',
  async exitCode => {
    const job = commands.start('wrapper', [], { captureStdout: true, detached: true });
    let signalled = false;
    let groupAlive = true;
    const kill = jest.spyOn(process, 'kill').mockImplementation((pid, signal) => {
      if (pid === 90001) {
        throw new Error('Exited wrapper must not be probed or signalled.');
      }
      if (pid === -90001) {
        if (!groupAlive) {
          throw Object.assign(new Error('gone'), { code: 'ESRCH' });
        }
        if (signal === 'SIGTERM') {
          groupAlive = false;
        }
        return true;
      }
      if (signal === 'SIGTERM') {
        signalled = true;
        return true;
      }
      if (signalled) {
        throw Object.assign(new Error('gone'), { code: 'ESRCH' });
      }
      Object.assign(child, { exitCode });
      child.emit('exit', exitCode, null);
      return true;
    });
    jest
      .spyOn(commands, 'runAsync')
      .mockImplementation(async (file, args) =>
        file === 'pgrep' && args[1] === '90001' ? '90002' : ''
      );
    let finished = false;
    const stopping = stopProcessAndDescendantsAsync(job).then(() => {
      finished = true;
    });
    await jest.advanceTimersByTimeAsync(1);
    expect(groupAlive).toBe(false);
    expect(finished).toBe(false);
    expect(kill.mock.calls.filter(([, signal]) => signal === 'SIGTERM')).toEqual([
      [90002, 'SIGTERM'],
      [-90001, 'SIGTERM'],
    ]);
    child.emit('close', exitCode, null);
    await stopping;
    expect(finished).toBe(true);
  }
);

test('owned group retirement drains a child respawned outside the initial snapshot before close', async () => {
  const job = commands.start('wrapper', [], { captureStdout: true, detached: true });
  let oldChild = true;
  let respawn = false;
  const kill = jest.spyOn(process, 'kill').mockImplementation((pid, signal) => {
    if (pid === 90001 || pid === 90003) {
      throw new Error('Do not probe an exited wrapper or guess a respawned PID.');
    }
    if (pid === -90001) {
      if (!respawn) {
        throw Object.assign(new Error('gone'), { code: 'ESRCH' });
      }
      if (signal === 'SIGTERM') {
        respawn = false;
      }
      return true;
    }
    if (!oldChild) {
      throw Object.assign(new Error('gone'), { code: 'ESRCH' });
    }
    if (signal === 'SIGTERM') {
      oldChild = false;
      respawn = true;
      Object.assign(child, { exitCode: 143 });
      child.emit('exit', 143, null);
    }
    return true;
  });
  jest
    .spyOn(commands, 'runAsync')
    .mockImplementation(async (file, args) =>
      file === 'pgrep' && args[1] === '90001' ? '90002' : ''
    );
  let finished = false;
  const stopping = stopProcessAndDescendantsAsync(job).then(() => {
    finished = true;
  });
  await jest.advanceTimersByTimeAsync(1);
  expect(respawn).toBe(false);
  expect(finished).toBe(false);
  expect(kill.mock.calls.filter(([, signal]) => signal === 'SIGTERM')).toEqual([
    [90002, 'SIGTERM'],
    [-90001, 'SIGTERM'],
  ]);
  child.emit('close', 143, null);
  await stopping;
});

test('expected owned wrapper termination cannot bypass the sticky close timeout', async () => {
  const job = commands.start('wrapper', [], { captureStdout: true, detached: true });
  let stopped = false;
  jest.spyOn(process, 'kill').mockImplementation((pid, signal) => {
    if (pid === -90001 || stopped) {
      throw Object.assign(new Error('gone'), { code: 'ESRCH' });
    }
    if (pid !== 90002) {
      throw new Error('The exited wrapper must not be probed.');
    }
    if (signal === 'SIGTERM') {
      stopped = true;
      Object.assign(child, { exitCode: 143 });
      child.emit('exit', 143, null);
    }
    return true;
  });
  jest
    .spyOn(commands, 'runAsync')
    .mockImplementation(async (file, args) =>
      file === 'pgrep' && args[1] === '90001' ? '90002' : ''
    );
  const stopping = stopProcessAndDescendantsAsync(job).catch(error => error);
  await jest.advanceTimersByTimeAsync(130_001);
  expect((await stopping).message).toContain('did not finish closing');
  child.emit('close', 143, null);
  expect(() => commands.throwIfCommandCloseTimedOut()).toThrow('did not finish closing');
});

test('tries every known sibling before reporting a descendant drain failure', async () => {
  const failure = new Error('first child could not be verified');
  const signalled = new Set<number>();
  jest.spyOn(process, 'kill').mockImplementation((pid, signal) => {
    if (signal === 'SIGTERM') {
      signalled.add(pid);
      return true;
    }
    if (pid === 90003 && signalled.has(pid)) {
      throw Object.assign(new Error('gone'), { code: 'ESRCH' });
    }
    return true;
  });
  jest.spyOn(commands, 'runAsync').mockImplementation(async (file, args) => {
    if (file === 'pgrep') {
      return args[1] === '90001' ? '90002 90003' : '';
    }
    if (args[1] === '90002') {
      throw failure;
    }
    return '';
  });
  await expect(
    stopProcessAndDescendantsAsync({ child, resultPromise: Promise.resolve('') })
  ).rejects.toBe(failure);
  expect([...signalled]).toEqual([90002, 90003]);
  expect(child.kill).not.toHaveBeenCalled();
});

test('rejects a process-group ID that does not belong to its owned child before any native probe', async () => {
  const kill = jest.spyOn(process, 'kill');
  const run = jest.spyOn(commands, 'runAsync');
  await expect(
    stopProcessAndDescendantsAsync({
      child,
      resultPromise: Promise.resolve(''),
      processGroupId: 90002,
    })
  ).rejects.toThrow('does not belong');
  expect(kill).not.toHaveBeenCalled();
  expect(run).not.toHaveBeenCalled();
});

test('closes the private log descriptor when service spawn fails', () => {
  jest.spyOn(fs, 'mkdirSync').mockReturnValue(undefined);
  jest.spyOn(fs, 'openSync').mockReturnValue(80);
  jest.spyOn(fs, 'fstatSync').mockReturnValue({ isFile: () => true } as fs.Stats);
  jest.spyOn(fs, 'fchmodSync').mockReturnValue(undefined);
  const close = jest.spyOn(fs, 'closeSync').mockReturnValue(undefined);
  jest.mocked(spawn).mockImplementationOnce(() => {
    throw new Error('spawn failed');
  });
  expect(() => commands.start('service', [], { logPath: '/logs/service.log' })).toThrow(
    'spawn failed'
  );
  expect(close).toHaveBeenCalledWith(80);
});

test('opens private service logs without blocking and rejects non-regular files', () => {
  jest.spyOn(fs, 'mkdirSync').mockReturnValue(undefined);
  const open = jest.spyOn(fs, 'openSync').mockReturnValue(80);
  jest.spyOn(fs, 'fstatSync').mockReturnValue({ isFile: () => false } as fs.Stats);
  const chmod = jest.spyOn(fs, 'fchmodSync').mockReturnValue(undefined);
  const close = jest.spyOn(fs, 'closeSync').mockReturnValue(undefined);

  expect(() => commands.start('service', [], { logPath: '/logs/service.log' })).toThrow(
    'The private service log is not a regular file.'
  );
  expect(Number(open.mock.calls[0][1]) & fs.constants.O_NONBLOCK).toBe(fs.constants.O_NONBLOCK);
  expect(chmod).not.toHaveBeenCalled();
  expect(close).toHaveBeenCalledWith(80);
});

test('already-exited detached service drains its exclusive process group without probing the wrapper PID', async () => {
  const job = commands.start('bunx', ['@expo/serve-sim@0.15.2'], { detached: true });
  Object.assign(child, { exitCode: 1 });
  child.emit('exit', 1, null);
  child.emit('close', 1, null);
  let remainingGroupMember = true;
  const kill = jest.spyOn(process, 'kill').mockImplementation((pid, signal) => {
    if (pid > 0) {
      throw new Error(`Exited detached wrapper PID ${pid} must not be probed.`);
    }
    expect(pid).toBe(-90001);
    if (!remainingGroupMember) {
      throw Object.assign(new Error('gone'), { code: 'ESRCH' });
    }
    if (signal === 'SIGTERM') {
      remainingGroupMember = false;
    }
    return true;
  });
  await expect(stopProcessAndDescendantsAsync(job)).resolves.toBeUndefined();
  expect(kill.mock.calls.filter(([, signal]) => signal === 'SIGTERM')).toEqual([
    [-90001, 'SIGTERM'],
  ]);
  expect(child.kill).not.toHaveBeenCalled();
});

test('already-exited detached service with an empty group resolves immediately', async () => {
  const job = commands.start('bunx', ['@expo/serve-sim@0.15.2'], { detached: true });
  Object.assign(child, { exitCode: 1 });
  child.emit('exit', 1, null);
  child.emit('close', 1, null);
  jest.spyOn(process, 'kill').mockImplementation(pid => {
    expect(pid).toBe(-90001);
    throw Object.assign(new Error('gone'), { code: 'ESRCH' });
  });
  await expect(stopProcessAndDescendantsAsync(job)).resolves.toBeUndefined();
});

test('already-exited detached service still fails closed when a group member survives SIGKILL', async () => {
  const job = commands.start('bunx', ['@expo/serve-sim@0.15.2'], { detached: true });
  Object.assign(child, { exitCode: 1 });
  child.emit('exit', 1, null);
  child.emit('close', 1, null);
  const signals: (string | number | undefined)[] = [];
  jest.spyOn(process, 'kill').mockImplementation((pid, signal) => {
    expect(pid).toBe(-90001);
    if (signal && signal !== 0) {
      signals.push(signal);
    }
    return true;
  });
  const stopping = stopProcessAndDescendantsAsync(job).catch(error => error);
  await jest.advanceTimersByTimeAsync(11_000);
  expect((await stopping).message).toContain('process group 90001 is still running');
  expect(signals).toEqual(['SIGTERM', 'SIGKILL']);
});

test('detached service escalates a SIGTERM-ignoring descendant in its own group to group SIGKILL after grace period', async () => {
  const job = commands.start('bunx', ['agent-device', 'prepare'], { detached: true });
  let alive = true;
  jest.mocked(child.kill).mockImplementation(() => true);
  const kill = jest.spyOn(process, 'kill').mockImplementation((pid, signal) => {
    if (!alive) {
      throw Object.assign(new Error('gone'), { code: 'ESRCH' });
    }
    if (pid === -90001 && signal === 'SIGKILL') {
      alive = false;
      Object.assign(child, { signalCode: 'SIGKILL' });
      child.emit('exit', null, 'SIGKILL');
      child.emit('close', null, 'SIGKILL');
    }
    return true;
  });
  jest.spyOn(commands, 'runAsync').mockImplementation(async (file, args) => {
    if (file === 'pgrep') {
      return args[1] === '90001' ? '90002' : '';
    }
    if (file === 'ps' && args.includes('pgid=')) {
      return '90001\n';
    }
    return 'S\n';
  });
  let settled = false;
  const stopping = stopProcessAndDescendantsAsync(job).then(() => {
    settled = true;
  });
  await jest.advanceTimersByTimeAsync(9_500);
  expect(settled).toBe(false);
  expect(kill.mock.calls.filter(([, signal]) => signal === 'SIGKILL')).toEqual([]);
  // Leaf hits the 10s deadline, parent gets 2s SIGTERM grace, then group SIGKILL drains.
  await jest.advanceTimersByTimeAsync(3_000);
  await stopping;
  expect(settled).toBe(true);
  expect(kill.mock.calls.filter(([, signal]) => signal === 'SIGTERM')).toEqual([
    [90002, 'SIGTERM'],
  ]);
  expect(child.kill).toHaveBeenCalledWith('SIGTERM');
  expect(kill.mock.calls.filter(([, signal]) => signal === 'SIGKILL')).toEqual([
    [-90001, 'SIGKILL'],
  ]);
});

test('detached service fails closed on both initial stop and retries when a descendant escaped its process group', async () => {
  const job = commands.start('bunx', ['agent-device', 'prepare'], { detached: true });
  let groupAlive = true;
  const kill = jest.spyOn(process, 'kill').mockImplementation((pid, signal) => {
    if (pid === -90001) {
      if (!groupAlive) {
        throw Object.assign(new Error('gone'), { code: 'ESRCH' });
      }
      if (signal === 'SIGTERM') {
        groupAlive = false;
        Object.assign(child, { signalCode: 'SIGTERM' });
        child.emit('exit', null, 'SIGTERM');
        child.emit('close', null, 'SIGTERM');
      }
      return true;
    }
    return true;
  });
  jest.spyOn(commands, 'runAsync').mockImplementation(async (file, args) => {
    if (file === 'pgrep') {
      return args[1] === '90001' ? '90002' : '';
    }
    if (file === 'ps' && args.includes('pgid=')) {
      return '99999\n';
    }
    return 'S\n';
  });
  const stopping = stopProcessAndDescendantsAsync(job).catch(error => error);
  await jest.advanceTimersByTimeAsync(11_000);
  expect((await stopping).message).toContain('90002 is still running');
  expect(kill.mock.calls.filter(([pid, signal]) => pid === -90001 && signal === 'SIGTERM')).toEqual(
    [[-90001, 'SIGTERM']]
  );
  // Retrying after the wrapper exited and its original group is empty must preserve the failure.
  await expect(stopProcessAndDescendantsAsync(job)).rejects.toThrow('90002 is still running');
});

test('retireIfProcessGroupEmptyAsync prevents signalling a reused PGID on later cleanup', async () => {
  const job = commands.start('bunx', ['agent-device', 'prepare'], { detached: true });
  Object.assign(child, { exitCode: 0 });
  child.emit('exit', 0, null);
  child.emit('close', 0, null);
  let pgidReused = false;
  const kill = jest.spyOn(process, 'kill').mockImplementation(pid => {
    expect(pid).toBe(-90001);
    if (!pgidReused) {
      throw Object.assign(new Error('gone'), { code: 'ESRCH' });
    }
    return true;
  });
  await expect(retireIfProcessGroupEmptyAsync(job)).resolves.toBe(true);
  // Simulate another service reusing numeric PGID 90001 later in the session.
  pgidReused = true;
  kill.mockClear();
  await expect(stopProcessAndDescendantsAsync(job, true)).resolves.toBeUndefined();
  expect(kill).not.toHaveBeenCalled();
});

test('custom sigtermGraceMs is respected for both live and early-exited wrappers while capping SIGKILL drain at 5s', async () => {
  const job = commands.start('bunx', ['@expo/serve-sim'], { detached: true });
  Object.assign(child, { exitCode: 1 });
  child.emit('exit', 1, null);
  child.emit('close', 1, null);
  let alive = true;
  const kill = jest.spyOn(process, 'kill').mockImplementation((pid, signal) => {
    expect(pid).toBe(-90001);
    if (!alive) {
      throw Object.assign(new Error('gone'), { code: 'ESRCH' });
    }
    if (signal === 'SIGKILL') {
      alive = false;
    }
    return true;
  });
  let settled = false;
  const stopping = stopProcessAndDescendantsAsync(job, false, 130_000).then(() => {
    settled = true;
  });
  await jest.advanceTimersByTimeAsync(120_000);
  expect(settled).toBe(false);
  expect(kill.mock.calls.filter(([, signal]) => signal === 'SIGKILL')).toEqual([]);
  await jest.advanceTimersByTimeAsync(10_500);
  await stopping;
  expect(settled).toBe(true);
  expect(kill.mock.calls.filter(([, signal]) => signal === 'SIGKILL')).toEqual([
    [-90001, 'SIGKILL'],
  ]);
});

test('custom sigtermGraceMs delays group SIGKILL escalation until the configured grace period', async () => {
  const job = commands.start('bunx', ['@expo/serve-sim'], { detached: true });
  let alive = true;
  jest.mocked(child.kill).mockImplementation(() => true);
  const kill = jest.spyOn(process, 'kill').mockImplementation((pid, signal) => {
    if (!alive) {
      throw Object.assign(new Error('gone'), { code: 'ESRCH' });
    }
    if (pid === -90001 && signal === 'SIGKILL') {
      alive = false;
      Object.assign(child, { signalCode: 'SIGKILL' });
      child.emit('exit', null, 'SIGKILL');
      child.emit('close', null, 'SIGKILL');
    }
    return true;
  });
  jest.spyOn(commands, 'runAsync').mockImplementation(async (file, args) => {
    if (file === 'pgrep') {
      return args[1] === '90001' ? '90002' : '';
    }
    if (file === 'ps' && args.includes('pgid=')) {
      return '90001\n';
    }
    return 'S\n';
  });
  let settled = false;
  const stopping = stopProcessAndDescendantsAsync(job, false, 130_000).then(() => {
    settled = true;
  });
  await jest.advanceTimersByTimeAsync(120_000);
  expect(settled).toBe(false);
  expect(kill.mock.calls.filter(([, signal]) => signal === 'SIGKILL')).toEqual([]);
  await jest.advanceTimersByTimeAsync(12_500);
  await stopping;
  expect(settled).toBe(true);
  expect(kill.mock.calls.filter(([, signal]) => signal === 'SIGKILL')).toEqual([
    [-90001, 'SIGKILL'],
  ]);
});

test('aborted command escalates to SIGKILL after 5s without poisoning teardown once closed', async () => {
  const abortController = new AbortController();
  const job = commands.start('bunx', ['agent-device', 'daemon', 'stop'], {
    signal: abortController.signal,
    captureStdout: true,
  });
  const result = job.resultPromise.catch(error => error);
  const abortError = Object.assign(new Error('The operation was aborted'), { code: 'ABORT_ERR' });
  abortController.abort(abortError);
  child.emit('error', abortError);
  await jest.advanceTimersByTimeAsync(4_900);
  expect(child.kill).not.toHaveBeenCalled();
  jest.mocked(child.kill).mockImplementation(signal => {
    if (signal === 'SIGKILL') {
      Object.assign(child, { signalCode: 'SIGKILL' });
      child.emit('exit', null, 'SIGKILL');
      child.emit('close', null, 'SIGKILL');
    }
    return true;
  });
  await jest.advanceTimersByTimeAsync(200);
  expect(child.kill).toHaveBeenCalledWith('SIGKILL');
  expect(await result).toBe(abortError);
  expect(() => commands.throwIfCommandCloseTimedOut()).not.toThrow();
});

describe('isProcessRunningWithStartTimeAsync', () => {
  it('returns false on ESRCH without spawning ps', async () => {
    jest.spyOn(process, 'kill').mockImplementation(() => {
      throw Object.assign(new Error('gone'), { code: 'ESRCH' });
    });
    const run = jest.spyOn(commands, 'runAsync');
    await expect(
      isProcessRunningWithStartTimeAsync(90001, 'Fri Dec 18 11:00:00 2026')
    ).resolves.toBe(false);
    expect(run).not.toHaveBeenCalled();
  });

  it('verifies non-zombie state and exact lstart timestamp', async () => {
    jest.spyOn(process, 'kill').mockReturnValue(true);
    const run = jest
      .spyOn(commands, 'runAsync')
      .mockResolvedValueOnce('Ss+  Fri Dec 18 11:00:00 2026\n')
      .mockResolvedValueOnce('Ss+  Fri Dec 18 12:00:00 2026\n')
      .mockResolvedValueOnce('Z+   Fri Dec 18 11:00:00 2026\n')
      .mockRejectedValueOnce(Object.assign(new Error('ps exited 1'), { code: 1 }));
    await expect(
      isProcessRunningWithStartTimeAsync(90001, 'Fri Dec 18 11:00:00 2026')
    ).resolves.toBe(true);
    await expect(
      isProcessRunningWithStartTimeAsync(90001, 'Fri Dec 18 11:00:00 2026')
    ).resolves.toBe(false);
    await expect(
      isProcessRunningWithStartTimeAsync(90001, 'Fri Dec 18 11:00:00 2026')
    ).resolves.toBe(false);
    await expect(
      isProcessRunningWithStartTimeAsync(90001, 'Fri Dec 18 11:00:00 2026')
    ).resolves.toBe(false);
    expect(run).toHaveBeenCalledTimes(4);
  });

  it('normalizes ps env, handles EPERM zombies, and returns false for invalid PIDs', async () => {
    const prevTz = process.env.TZ;
    const prevLcAll = process.env.LC_ALL;
    process.env.TZ = 'Asia/Tokyo';
    process.env.LC_ALL = 'fr_FR.UTF-8';
    try {
      await expect(isProcessRunningWithStartTimeAsync(0)).resolves.toBe(false);
      await expect(isProcessRunningWithStartTimeAsync(1)).resolves.toBe(false);
      jest.spyOn(process, 'kill').mockImplementation(() => {
        throw Object.assign(new Error('eperm'), { code: 'EPERM' });
      });
      const run = jest
        .spyOn(commands, 'runAsync')
        .mockResolvedValueOnce('Z\n')
        .mockResolvedValueOnce('S\n');
      await expect(isProcessRunningWithStartTimeAsync(90001)).resolves.toBe(false);
      await expect(isProcessRunningWithStartTimeAsync(90001)).resolves.toBe(true);
      const env = run.mock.calls[0][3]?.env;
      expect(env?.LC_ALL).toBe('C');
      expect(env?.TZ).toBeUndefined();
      expect(env?.LC_TIME).toBeUndefined();
      expect(env?.LANG).toBeUndefined();
      expect(run.mock.calls[0][2]).toBeInstanceOf(AbortSignal);
    } finally {
      if (prevTz === undefined) {
        delete process.env.TZ;
      } else {
        process.env.TZ = prevTz;
      }
      if (prevLcAll === undefined) {
        delete process.env.LC_ALL;
      } else {
        process.env.LC_ALL = prevLcAll;
      }
    }
  });

  it('propagates unexpected ps errors', async () => {
    jest.spyOn(process, 'kill').mockReturnValue(true);
    jest.spyOn(commands, 'runAsync').mockRejectedValueOnce(new Error('ps unavailable'));
    await expect(isProcessRunningWithStartTimeAsync(90001)).rejects.toThrow('ps unavailable');
  });
});

test('terminateProcessGroupAsync retires handle on first ESRCH during SIGTERM wait and never signals a reused PGID', async () => {
  const job = commands.start('bunx', ['@expo/serve-sim'], { detached: true });
  Object.assign(child, { exitCode: 0 });
  child.emit('exit', 0, null);
  child.emit('close', 0, null);
  let phase: 'live' | 'gone' | 'reused' = 'live';
  const signals: (string | number | undefined)[] = [];
  jest.spyOn(process, 'kill').mockImplementation((pid, signal) => {
    expect(pid).toBe(-90001);
    if (signal === 0) {
      if (phase === 'gone') {
        // Immediately simulate another unrelated process reusing PGID 90001 after this ESRCH.
        phase = 'reused';
        throw Object.assign(new Error('gone'), { code: 'ESRCH' });
      }
      return true;
    }
    signals.push(signal);
    if (signal === 'SIGTERM') {
      phase = 'gone';
    }
    return true;
  });
  await expect(terminateProcessGroupAsync(job)).resolves.toBeUndefined();
  expect(signals).toEqual(['SIGTERM']);
});

test('catches a deferred stubborn descendant that escapes its process group even after a transient ps probe failure', async () => {
  const job = commands.start('bunx', ['@expo/serve-sim'], { detached: true });
  let groupAlive = true;
  let psProbeAttempts = 0;
  jest.mocked(child.kill).mockImplementation(() => true);
  jest.spyOn(process, 'kill').mockImplementation((pid, signal) => {
    if (pid === -90001) {
      if (!groupAlive) {
        throw Object.assign(new Error('gone'), { code: 'ESRCH' });
      }
      if (signal === 'SIGKILL') {
        groupAlive = false;
        Object.assign(child, { signalCode: 'SIGKILL' });
        child.emit('exit', null, 'SIGKILL');
        child.emit('close', null, 'SIGKILL');
      }
      return true;
    }
    if (pid === 90002) {
      return true;
    }
    if (!groupAlive) {
      throw Object.assign(new Error('gone'), { code: 'ESRCH' });
    }
    return true;
  });
  jest.spyOn(commands, 'runAsync').mockImplementation(async (file, args) => {
    if (file === 'pgrep') {
      return args[1] === '90001' ? '90002' : '';
    }
    if (file === 'ps' && args.includes('pgid=')) {
      return '90001 Fri Dec 18 11:00:00 2026\n';
    }
    if (file === 'ps' && args.includes('state=,lstart=')) {
      psProbeAttempts++;
      if (psProbeAttempts === 1) {
        throw new Error('ps timed out');
      }
      return 'Ss+  Fri Dec 18 11:00:00 2026\n';
    }
    return 'S\n';
  });
  const stopping = stopProcessAndDescendantsAsync(job).catch(error => error);
  await jest.advanceTimersByTimeAsync(13_000);
  expect((await stopping).message).toBe('ps timed out');
  // Retrying after the wrapper exited and its group is empty must still verify the deferred child.
  await expect(stopProcessAndDescendantsAsync(job)).rejects.toThrow(
    '90002 escaped its process group'
  );
  await expect(stopProcessAndDescendantsAsync(job)).rejects.toThrow(
    '90002 escaped its process group'
  );
});

test('retains deferred descendant identities when terminateProcessGroupAsync fails during drain', async () => {
  const job = commands.start('bunx', ['@expo/serve-sim'], { detached: true });
  let groupDrainAttempts = 0;
  jest.mocked(child.kill).mockImplementation(() => true);
  jest.spyOn(process, 'kill').mockImplementation(pid => {
    if (pid === -90001) {
      groupDrainAttempts++;
      if (groupDrainAttempts === 1) {
        throw Object.assign(new Error('eperm'), { code: 'EPERM' });
      }
      throw Object.assign(new Error('gone'), { code: 'ESRCH' });
    }
    if (pid === 90002) {
      return true;
    }
    if (groupDrainAttempts > 0) {
      throw Object.assign(new Error('gone'), { code: 'ESRCH' });
    }
    return true;
  });
  jest.spyOn(commands, 'runAsync').mockImplementation(async (file, args) => {
    if (file === 'pgrep') {
      return args[1] === '90001' ? '90002' : '';
    }
    if (file === 'ps' && args.includes('pgid=')) {
      return '90001 Fri Dec 18 11:00:00 2026\n';
    }
    if (file === 'ps' && args.includes('pgid=,stat=')) {
      throw new Error('group ps timed out');
    }
    if (file === 'ps' && args.includes('state=,lstart=')) {
      return 'Ss+  Fri Dec 18 11:00:00 2026\n';
    }
    return 'S\n';
  });
  const stopping = stopProcessAndDescendantsAsync(job).catch(error => error);
  await jest.advanceTimersByTimeAsync(13_000);
  expect((await stopping).message).toBe('group ps timed out');
  Object.assign(child, { signalCode: 'SIGKILL' });
  child.emit('exit', null, 'SIGKILL');
  child.emit('close', null, 'SIGKILL');
  // Even after the wrapper group disappears, retry still checks the escaped deferred descendant.
  await expect(stopProcessAndDescendantsAsync(job)).rejects.toThrow(
    '90002 escaped its process group'
  );
});

test('preserves adopted sigtermGraceMs in fallback group drain when a tree probe fails', async () => {
  const job = commands.start('bunx', ['@expo/serve-sim'], { detached: true });
  let groupAlive = true;
  const kill = jest.spyOn(process, 'kill').mockImplementation((pid, signal) => {
    expect(pid).toBe(-90001);
    if (!groupAlive) {
      throw Object.assign(new Error('gone'), { code: 'ESRCH' });
    }
    if (signal === 'SIGKILL') {
      groupAlive = false;
      Object.assign(child, { signalCode: 'SIGKILL' });
      child.emit('exit', null, 'SIGKILL');
      child.emit('close', null, 'SIGKILL');
    }
    return true;
  });
  jest.spyOn(commands, 'runAsync').mockRejectedValueOnce(new Error('pgrep timed out'));
  let settled = false;
  const stopping = stopProcessAndDescendantsAsync(job, false, 130_000).catch(error => {
    settled = true;
    return error;
  });
  // Fallback sends SIGTERM immediately, then grants the full 130s recording grace before SIGKILL.
  await jest.advanceTimersByTimeAsync(120_000);
  expect(settled).toBe(false);
  expect(kill.mock.calls.filter(([, signal]) => signal === 'SIGTERM')).toEqual([
    [-90001, 'SIGTERM'],
  ]);
  expect(kill.mock.calls.filter(([, signal]) => signal === 'SIGKILL')).toEqual([]);
  await jest.advanceTimersByTimeAsync(11_000);
  expect((await stopping).message).toBe('pgrep timed out');
  expect(kill.mock.calls.filter(([, signal]) => signal === 'SIGKILL')).toEqual([
    [-90001, 'SIGKILL'],
  ]);
});

test('global close-drain error from one command does not sabotage cleanup of another process group', async () => {
  const stuckChild = child;
  const first = commands.start('stuck-cmd', [], { captureStdout: true });
  Object.assign(stuckChild, { exitCode: 0 });
  stuckChild.emit('exit', 0, null);
  await jest.advanceTimersByTimeAsync(130_000);
  await expect(first.resultPromise).rejects.toThrow('did not finish closing within 130 seconds');
  expect(() => commands.throwIfCommandCloseTimedOut()).toThrow('did not finish closing');

  const secondChild = Object.assign(new EventEmitter(), {
    pid: 90005,
    exitCode: 1,
    signalCode: null,
    stdout: new PassThrough(),
    kill: jest.fn().mockReturnValue(true),
    unref: jest.fn(),
  }) as unknown as ChildProcess;
  jest.mocked(spawn).mockReturnValueOnce(secondChild);
  const second = commands.start('bunx', ['@expo/serve-sim'], { detached: true });
  secondChild.emit('exit', 1, null);
  secondChild.emit('close', 1, null);
  jest.spyOn(process, 'kill').mockImplementation(pid => {
    expect(pid).toBe(-90005);
    throw Object.assign(new Error('gone'), { code: 'ESRCH' });
  });
  // Second handle's group cleanup still succeeds without being poisoned by the first handle.
  await expect(stopProcessAndDescendantsAsync(second)).resolves.toBeUndefined();
});

test('aborted runAsync surfaces failed group drain promptly instead of hanging on resultPromise', async () => {
  const abortController = new AbortController();
  jest.spyOn(process, 'kill').mockImplementation(() => {
    throw Object.assign(new Error('eperm'), { code: 'EPERM' });
  });
  // Make the ps EPERM fallback report the group is still alive on every poll.
  jest.spyOn(commands, 'runAsync').mockImplementationOnce(async (file, args, signal, options) => {
    // Let the outer call execute the real runAsync implementation.
    jest.mocked(commands.runAsync).mockRestore();
    const orig = commands.runAsync.bind(commands);
    jest.spyOn(commands, 'runAsync').mockImplementation(async (f, a) => {
      if (f === 'ps' && a.includes('pgid=,stat=')) {
        return '90001 S\n';
      }
      return '';
    });
    return await orig(file, args, signal, options);
  });
  const running = commands
    .runAsync('bunx', ['agent-device', 'daemon', 'stop'], abortController.signal)
    .catch(error => error);
  abortController.abort(new Error('timed out'));
  await jest.advanceTimersByTimeAsync(11_000);
  expect((await running).message).toContain('process group 90001 is still running');
  expect(() => commands.throwIfCommandCloseTimedOut()).toThrow(
    'Tool preparation cleanup could not be confirmed.'
  );
});
