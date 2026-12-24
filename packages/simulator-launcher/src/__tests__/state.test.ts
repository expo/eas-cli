import childProcess, { spawn } from 'node:child_process';
import { once } from 'node:events';
import { existsSync } from 'node:fs';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';

import { claimAsync } from '../commands/claim';
import { stopAsync } from '../commands/stop';
import { commands } from '../utils/processes';
import * as launcherState from '../utils/state';
import {
  LAUNCHER_STATE_FILE,
  readLauncherStateAsync,
  updateLauncherStateAsync,
  waitForLauncherStateAsync,
} from '../utils/state';
import { deferred, until } from './helpers';

const boot = 'boot-one';
let root: string;
const info = {
  device: { udid: 'PHONE', name: 'iPhone 17' },
  server: {
    startupDevice: 'PHONE',
    pid: 9001,
    nativeStartTime: 'native-start',
    port: 3200,
    url: 'http://127.0.0.1:3200',
    token: 'fixture-token',
  },
  controllerPid: 9000,
  controllerStartTime: 'Thu Oct 22 10:00:00 2026',
  agentDeviceStateDir: '/agent',
  argentEventLogPath: '/argent/events',
};
const legacyFailure = {
  launcherVersion: '27.6.0',
  error: 'Warm Simulator cleanup could not be confirmed; services or devices may still be running.',
};
const directory = () => path.join(root, 'control');
const pollLauncherStateAsync = waitForLauncherStateAsync;

const nativeFs = {
  readFile: fs.readFile.bind(fs),
  writeFile: fs.writeFile.bind(fs),
  rename: fs.rename.bind(fs),
  rm: fs.rm.bind(fs),
  mkdir: fs.mkdir.bind(fs),
  rmdir: fs.rmdir.bind(fs),
  stat: fs.stat.bind(fs),
};
const remap = (file: unknown): unknown =>
  typeof file === 'string' && file.startsWith(LAUNCHER_STATE_FILE)
    ? path.join(root, 'control', path.basename(file))
    : file;

beforeEach(async () => {
  jest.replaceProperty(process, 'env', { ...process.env, EAS_WARM_SIMULATOR_BACKGROUND_STOP: '1' });
  jest.spyOn(process.stderr, 'write').mockReturnValue(true);
  root = await fs.mkdtemp(path.join(os.tmpdir(), 'launcher-state-'));
  jest.spyOn(os, 'homedir').mockReturnValue(root);
  await fs.mkdir(path.join(root, 'control'));
  for (const name of ['readFile', 'writeFile', 'rename', 'rm', 'mkdir', 'rmdir', 'stat'] as const) {
    jest.spyOn(fs, name).mockImplementation(((...args: unknown[]) => {
      args[0] = remap(args[0]);
      if (name === 'rename') {
        args[1] = remap(args[1]);
      }
      return (nativeFs[name] as (...args: unknown[]) => unknown)(...args);
    }) as never);
  }
});
afterEach(async () => {
  jest.restoreAllMocks();
  await fs.rm(root, { recursive: true, force: true });
});

test('missing and old-boot state are unavailable, while access errors propagate', async () => {
  expect(await readLauncherStateAsync(boot)).toBeUndefined();
  await updateLauncherStateAsync('old-boot', () => ({ bootUuid: 'old-boot', status: 'disabled' }));
  expect(await readLauncherStateAsync(boot)).toBeUndefined();
  const error = Object.assign(new Error('state inaccessible'), { code: 'EACCES' });
  jest.spyOn(fs, 'readFile').mockRejectedValueOnce(error);
  await expect(readLauncherStateAsync(boot)).rejects.toBe(error);
});

test('old-boot locks are ignored without being removed or stolen', async () => {
  await fs.mkdir(`${LAUNCHER_STATE_FILE}.old-boot.lock`, { recursive: true });
  await stopAsync(boot);
  expect(await readLauncherStateAsync(boot)).toEqual({ bootUuid: boot, status: 'disabled' });
  expect((await fs.stat(`${LAUNCHER_STATE_FILE}.old-boot.lock`)).isDirectory()).toBe(true);
});

test('a current-boot crash lock times out fail-closed and remains untouched', async () => {
  const lock = `${LAUNCHER_STATE_FILE}.${boot}.lock`;
  await fs.mkdir(lock, { recursive: true });
  jest.spyOn(Date, 'now').mockReturnValueOnce(0).mockReturnValueOnce(0).mockReturnValue(5_001);
  await expect(stopAsync(boot)).rejects.toThrow('state is locked');
  expect((await fs.stat(lock)).isDirectory()).toBe(true);
  expect(await readLauncherStateAsync(boot)).toBeUndefined();
});

test.each(['27.6.0', '27.11.0'])(
  'stop force-kills only verified PIDs after launcher %s reports a cleanup failure',
  async launcherVersion => {
    await updateLauncherStateAsync(boot, () => ({
      ...info,
      ...legacyFailure,
      launcherVersion,
      bootUuid: boot,
      status: 'stopping',
      tools: { pid: 9002, port: 3201, token: 'fixture-token' },
    }));
    const uid = process.getuid!();
    const probe = jest.spyOn(childProcess, 'execFileSync').mockImplementation((_, args) => {
      const startTime =
        args?.[1] === '9000' ? info.controllerStartTime : info.server.nativeStartTime;
      return `${uid} ${startTime}\n`;
    });
    const kill = jest.spyOn(process, 'kill').mockReturnValue(true);
    // End the test without a real sleep if stop misses the terminal failure.
    jest.spyOn(Date, 'now').mockReturnValueOnce(0).mockReturnValueOnce(0).mockReturnValue(30_001);

    await expect(stopAsync(boot)).rejects.toThrow('services or devices may still be running');
    expect(probe.mock.calls.map(([, args]) => args?.[1]).sort()).toEqual(['9000', '9001']);
    expect(kill.mock.calls.sort()).toEqual([
      [9000, 'SIGKILL'],
      [9001, 'SIGKILL'],
    ]);
    expect((await readLauncherStateAsync(boot))?.status).toBe('stopping');
  }
);

test('stop skips recorded PIDs that now belong to a different process or user', async () => {
  await updateLauncherStateAsync(boot, () => ({
    ...info,
    ...legacyFailure,
    bootUuid: boot,
    status: 'stopping',
  }));
  const uid = process.getuid!();
  const probe = jest
    .spyOn(childProcess, 'execFileSync')
    .mockImplementation((_, args) =>
      args?.[1] === '9000' ? `${uid} different-start` : `${uid + 1} ${info.server.nativeStartTime}`
    );
  const kill = jest.spyOn(process, 'kill').mockReturnValue(true);
  jest.spyOn(Date, 'now').mockReturnValueOnce(0).mockReturnValueOnce(0).mockReturnValue(30_001);

  await expect(stopAsync(boot)).rejects.toThrow(
    'Skipped recorded processes whose identity did not match'
  );
  expect(probe).toHaveBeenCalledTimes(2);
  expect(kill).not.toHaveBeenCalled();
  expect((await readLauncherStateAsync(boot))?.status).toBe('stopping');
});

test.each([
  [1, false],
  [2, true],
] as const)(
  'stop still kills a matching PID if another PID probe exits with %s',
  async (status, failed) => {
    await updateLauncherStateAsync(boot, () => ({
      ...info,
      ...legacyFailure,
      bootUuid: boot,
      status: 'stopping',
    }));
    jest.spyOn(childProcess, 'execFileSync').mockImplementation((_, args) => {
      if (args?.[1] === String(info.controllerPid)) {
        throw Object.assign(new Error('PID probe failed'), { status });
      }
      return `${process.getuid!()} ${info.server.nativeStartTime}`;
    });
    const kill = jest.spyOn(process, 'kill').mockReturnValue(true);

    const result = await stopAsync(boot).catch((error: unknown) => error);
    expect(result).toMatchObject({ message: expect.stringContaining('Sent SIGKILL to 1') });
    const reportsFailure = (result as Error).message.includes('Could not inspect or kill');
    expect(reportsFailure).toBe(failed);
    expect(kill.mock.calls).toEqual([[info.server.pid, 'SIGKILL']]);
  }
);

test('stop lets the controller release the state lock after reporting failure before sending SIGKILL', async () => {
  await updateLauncherStateAsync(boot, () => ({ ...info, bootUuid: boot, status: 'ready' }));
  const uid = process.getuid!();
  jest.spyOn(childProcess, 'execFileSync').mockImplementation((_, args) => {
    const startTime = args?.[1] === '9000' ? info.controllerStartTime : info.server.nativeStartTime;
    return `${uid} ${startTime}\n`;
  });
  const kill = jest.spyOn(process, 'kill').mockReturnValue(true);
  const stopping = stopAsync(boot).catch((error: unknown) => error);
  await waitForLauncherStateAsync(boot, state => state?.status === 'stopping', 1_000);

  const failureVisible = deferred();
  const unlockController = deferred();
  let controllerHoldsLock = false;
  const mkdir = jest.mocked(fs.mkdir);
  jest.spyOn(fs, 'rmdir').mockImplementation(async file => {
    if (controllerHoldsLock) {
      controllerHoldsLock = false;
      failureVisible.resolve();
      await unlockController.promise;
    }
    await nativeFs.rmdir(remap(file) as string);
  });
  const earlierLockAttempts = mkdir.mock.calls.length;
  const publishing = updateLauncherStateAsync(boot, current => {
    controllerHoldsLock = true;
    return { ...current!, ...legacyFailure };
  });
  try {
    await failureVisible.promise;
    await until(
      () => kill.mock.calls.length > 0 || mkdir.mock.calls.length > earlierLockAttempts + 1
    );
    expect(kill).not.toHaveBeenCalled();
  } finally {
    unlockController.resolve();
    await publishing;
    await stopping;
  }
  expect(kill).toHaveBeenCalledWith(info.controllerPid, 'SIGKILL');
  expect(await stopping).toMatchObject({ message: expect.stringContaining('Sent SIGKILL') });
});

test('stop accepts cleanup that finishes within 30 seconds without signaling the controller', async () => {
  await updateLauncherStateAsync(boot, () => ({ ...info, bootUuid: boot, status: 'ready' }));
  const probe = jest.spyOn(childProcess, 'execFileSync').mockReturnValue('');
  const kill = jest.spyOn(process, 'kill').mockReturnValue(true);
  const wait = jest.spyOn(launcherState, 'waitForLauncherStateAsync');
  const checkedAt29Seconds = deferred();
  let now = 0;
  jest.spyOn(Date, 'now').mockImplementation(() => {
    if (now === 29_000) {
      checkedAt29Seconds.resolve();
    }
    return now;
  });
  const stopping = stopAsync(boot).catch((error: unknown) => error);
  try {
    await until(() => wait.mock.calls.length === 1);
    expect(wait).toHaveBeenCalledWith(boot, expect.any(Function), 30_000);
    now = 29_000;
    await checkedAt29Seconds.promise;
    await updateLauncherStateAsync(boot, state => ({ ...state!, status: 'disabled' }));
    expect(await stopping).toBe(0);
    expect(probe).not.toHaveBeenCalled();
    expect(kill).not.toHaveBeenCalled();
  } finally {
    now = 60_000;
    await stopping;
  }
});

test('stop accepts confirmed cleanup that wins the state lock before force-stop', async () => {
  await updateLauncherStateAsync(boot, () => ({ ...info, bootUuid: boot, status: 'ready' }));
  jest.spyOn(launcherState, 'waitForLauncherStateAsync').mockImplementationOnce(async () => {
    const disabled = await updateLauncherStateAsync(boot, state => ({
      ...state!,
      status: 'disabled',
    }));
    return { ...disabled, ...legacyFailure, status: 'stopping' };
  });
  const probe = jest.spyOn(childProcess, 'execFileSync').mockReturnValue('');
  const kill = jest.spyOn(process, 'kill').mockReturnValue(true);

  await expect(stopAsync(boot)).resolves.toBe(0);
  expect(probe).not.toHaveBeenCalled();
  expect(kill).not.toHaveBeenCalled();
});

test('stop records already-signaled processes even after the force-stop lock deadline', async () => {
  await updateLauncherStateAsync(boot, () => ({
    ...info,
    ...legacyFailure,
    bootUuid: boot,
    status: 'stopping',
  }));
  jest.spyOn(childProcess, 'execFileSync').mockImplementation((_, args) => {
    const startTime = args?.[1] === '9000' ? info.controllerStartTime : info.server.nativeStartTime;
    return `${process.getuid!()} ${startTime}\n`;
  });
  const kill = jest.spyOn(process, 'kill').mockReturnValue(true);
  const writeRemappedFile = jest.mocked(fs.writeFile).getMockImplementation()!;
  jest.mocked(fs.writeFile).mockImplementation(async (file, data, options) => {
    if (typeof data === 'string' && JSON.parse(data).forcedStopAttempted) {
      await new Promise(resolve => setTimeout(resolve, 3_100));
    }
    return await writeRemappedFile(file, data, options);
  });

  await expect(stopAsync(boot)).rejects.toThrow('Sent SIGKILL to 2 of the recorded processes');
  expect(await readLauncherStateAsync(boot)).toMatchObject({ forcedStopAttempted: true });
  expect(kill).toHaveBeenCalledTimes(2);
}, 10_000);

test('background stop confirms a recorded controller exits after the 30 second timeout', async () => {
  const ready = path.join(root, 'child-ready');
  const child = spawn(process.execPath, [
    path.join(__dirname, 'fixtures/stubborn-client.cjs'),
    ready,
  ]);
  const exited = once(child, 'exit');
  try {
    await until(() => existsSync(ready));
    const pid = child.pid!;
    const startTime = (
      await commands.runAsync('/bin/ps', ['-p', String(pid), '-o', 'lstart='])
    ).trim();
    await updateLauncherStateAsync(boot, () => ({
      launcherVersion: '27.6.0',
      bootUuid: boot,
      status: 'stopping',
      controllerPid: pid,
      controllerStartTime: startTime,
    }));
    jest
      .spyOn(launcherState, 'waitForLauncherStateAsync')
      .mockRejectedValueOnce(new launcherState.LauncherStateTimeoutError());
    await expect(stopAsync(boot)).rejects.toThrow('Sent SIGKILL to 1 of the recorded processes');
    await expect(exited).resolves.toEqual([null, 'SIGKILL']);
    expect(await readLauncherStateAsync(boot)).toMatchObject({
      status: 'stopping',
      forcedStopAttempted: true,
    });
  } finally {
    if (child.exitCode === null && child.signalCode === null) {
      child.kill('SIGKILL');
    }
    await exited;
  }
});

for (const operation of ['callback', 'writeFile', 'rename'] as const) {
  test(`${operation} failure preserves old state and releases only the owned temporary files/lock`, async () => {
    await updateLauncherStateAsync(boot, () => ({ bootUuid: boot, status: 'starting' }));
    const error = Object.assign(new Error('disk error'), { code: 'EIO' });
    if (operation !== 'callback') {
      jest.spyOn(fs, operation).mockRejectedValueOnce(error);
    }
    await expect(
      updateLauncherStateAsync(boot, state => {
        if (operation === 'callback') {
          throw error;
        }
        return { ...state!, status: 'ready' };
      })
    ).rejects.toBe(error);
    expect((await readLauncherStateAsync(boot))?.status).toBe('starting');
    expect(await fs.readdir(directory())).toEqual([path.basename(LAUNCHER_STATE_FILE)]);
  });
}

test('cancellation after the temporary write cannot publish the next state', async () => {
  await updateLauncherStateAsync(boot, () => ({ bootUuid: boot, status: 'starting' }));
  const abort = new AbortController();
  const write = nativeFs.writeFile;
  jest.spyOn(fs, 'writeFile').mockImplementation((async (file, data, ...args) => {
    await write(remap(file) as string, data, ...args);
    abort.abort(new Error('cancelled'));
  }) as typeof fs.writeFile);
  await expect(
    updateLauncherStateAsync(boot, state => ({ ...state!, status: 'ready' }), abort.signal)
  ).rejects.toThrow('cancelled');
  expect((await readLauncherStateAsync(boot))?.status).toBe('starting');
  expect(await fs.readdir(directory())).toEqual([path.basename(LAUNCHER_STATE_FILE)]);
});

test.each(['ready', 'claimed'] as const)(
  'a pending %s writer publishes complete JSON before a stop, which cannot be overwritten',
  async publication => {
    await updateLauncherStateAsync(boot, () => ({
      bootUuid: boot,
      status: publication === 'ready' ? 'starting' : 'claiming',
      engine: 'serve-sim',
      ...info,
    }));
    const writing = deferred();
    const release = deferred();
    const write = nativeFs.writeFile;
    jest.spyOn(fs, 'writeFile').mockImplementation((async (file, data, ...args) => {
      if (JSON.parse(String(data)).status === publication) {
        await write(remap(file) as string, '{"bootUuid":');
        writing.resolve();
        await release.promise;
        await write(remap(file) as string, data);
        return;
      }
      await write(remap(file) as string, data, ...args);
    }) as typeof fs.writeFile);
    const ready = updateLauncherStateAsync(boot, state => ({ ...state!, status: publication }));
    try {
      await writing.promise;
      expect((await readLauncherStateAsync(boot))?.status).toBe(
        publication === 'ready' ? 'starting' : 'claiming'
      );
      const stopping = stopAsync(boot);
      release.resolve();
      await ready;
      await waitForLauncherStateAsync(boot, state => state?.status === 'stopping', 1_000);
      await expect(
        updateLauncherStateAsync(boot, state => {
          if (state?.status !== 'ready') {
            throw new Error('stop already won');
          }
          return { ...state, status: 'claimed' };
        })
      ).rejects.toThrow('stop already won');
      await updateLauncherStateAsync(boot, state => ({ ...state!, status: 'disabled' }));
      expect(await stopping).toBe(0);
    } finally {
      release.resolve();
      await ready;
    }
  }
);

test('two job claims acquire only one ready session and the result includes its metadata', async () => {
  await updateLauncherStateAsync(boot, () => ({ bootUuid: boot, status: 'ready', ...info }));
  const output = jest.spyOn(process.stdout, 'write').mockReturnValue(true);
  const results: unknown[] = [];
  const claims = ['serve-sim', 'argent'].map(engine =>
    claimAsync(boot, engine).then(
      value => results.push(value),
      error => results.push(error)
    )
  );
  await waitForLauncherStateAsync(boot, state => state?.status === 'claiming', 1_000);
  for (let i = 0; i < 100 && results.length === 0; i++) {
    await new Promise(resolve => setTimeout(resolve, 5));
  }
  expect(results[0]).toBeInstanceOf(Error);
  await updateLauncherStateAsync(boot, state => ({ ...state!, status: 'claimed' }));
  await Promise.all(claims);
  expect(results.filter(value => value === 0)).toHaveLength(1);
  expect(process.stderr.write).not.toHaveBeenCalled();
  expect(JSON.parse(String(output.mock.calls[0][0]))).toMatchObject({
    ...info,
    status: 'claimed',
    bootUuid: boot,
  });
  await expect(claimAsync(boot, 'serve-sim')).rejects.toThrow('available');
});

async function beginStartingClaimAsync(engine = 'serve-sim') {
  let observedStarting = false;
  jest
    .spyOn(launcherState, 'waitForLauncherStateAsync')
    .mockImplementationOnce((bootUuid, isComplete, timeoutMs) =>
      pollLauncherStateAsync(
        bootUuid,
        state => {
          const complete = isComplete(state);
          observedStarting ||= state?.status === 'starting';
          return complete;
        },
        timeoutMs
      )
    );
  const result = claimAsync(boot, engine, 'iPhone 17').then(
    value => value,
    error => error as Error
  );
  await until(() => observedStarting);
  return { result };
}

test('a claim waits for the minimal starting record to become ready without changing it', async () => {
  const starting = {
    bootUuid: boot,
    status: 'starting' as const,
    controllerPid: info.controllerPid,
    launcherVersion: '27.4.0',
  };
  await updateLauncherStateAsync(boot, () => starting);
  const output = jest.spyOn(process.stdout, 'write').mockReturnValue(true);
  const { result } = await beginStartingClaimAsync();
  expect(await readLauncherStateAsync(boot)).toEqual(starting);
  expect(await fs.readdir(directory())).toEqual([path.basename(LAUNCHER_STATE_FILE)]);
  expect(output).not.toHaveBeenCalled();

  await updateLauncherStateAsync(boot, state => ({ ...state!, ...info, status: 'ready' }));
  await waitForLauncherStateAsync(boot, state => state?.status === 'claiming', 1_000);
  await updateLauncherStateAsync(boot, state => ({ ...state!, status: 'claimed' }));
  expect(await result).toBe(0);
  expect(JSON.parse(String(output.mock.calls[0][0]))).toMatchObject({
    ...info,
    status: 'claimed',
    engine: 'serve-sim',
    requestedDevice: 'iPhone 17',
  });
});

test('two claims waiting for startup still acquire only one session', async () => {
  await updateLauncherStateAsync(boot, () => ({
    bootUuid: boot,
    status: 'starting',
    controllerPid: info.controllerPid,
  }));
  jest.spyOn(process.stdout, 'write').mockReturnValue(true);
  const first = await beginStartingClaimAsync();
  const second = await beginStartingClaimAsync('argent');
  await updateLauncherStateAsync(boot, state => ({ ...state!, ...info, status: 'ready' }));
  await waitForLauncherStateAsync(boot, state => state?.status === 'claiming', 1_000);
  await updateLauncherStateAsync(boot, state => ({ ...state!, status: 'claimed' }));
  const results = await Promise.all([first.result, second.result]);
  expect(results.filter(value => value === 0)).toHaveLength(1);
  expect(results.filter(value => value instanceof Error)).toHaveLength(1);
});

test('startup wait progress is throttled and stdout remains the claim JSON', async () => {
  let now = 0;
  jest.spyOn(Date, 'now').mockImplementation(() => now);
  const output = jest.spyOn(process.stdout, 'write').mockReturnValue(true);
  const progress = jest.mocked(process.stderr.write);
  await updateLauncherStateAsync(boot, () => ({
    bootUuid: boot,
    status: 'starting',
    controllerPid: info.controllerPid,
  }));
  const { result } = await beginStartingClaimAsync();
  expect(progress.mock.calls).toEqual([
    ['Warm Simulator is still starting; waiting (0s elapsed, 420s limit).\n'],
  ]);
  const reads = jest.mocked(fs.readFile).mock.calls.length;
  now = 10_000;
  await until(() => jest.mocked(fs.readFile).mock.calls.length >= reads + 2);
  expect(progress).toHaveBeenCalledTimes(1);
  expect(output).not.toHaveBeenCalled();
  now = 30_000;
  await until(() => progress.mock.calls.length === 2);
  expect(progress.mock.calls[1]).toEqual([
    'Warm Simulator is still starting; waiting (30s elapsed, 420s limit).\n',
  ]);
  now = 31_000;
  await updateLauncherStateAsync(boot, state => ({ ...state!, ...info, status: 'ready' }));
  await waitForLauncherStateAsync(boot, state => state?.status === 'claiming', 1_000);
  await updateLauncherStateAsync(boot, state => ({ ...state!, status: 'claimed' }));
  expect(await result).toBe(0);
  expect(progress.mock.calls).toHaveLength(3);
  expect(progress.mock.calls[2]).toEqual(['Warm Simulator became ready after waiting 31s.\n']);
  expect(output).toHaveBeenCalledTimes(1);
  expect(JSON.parse(String(output.mock.calls[0][0]))).toMatchObject({
    status: 'claimed',
    server: { token: info.server.token },
  });
  expect(progress.mock.calls.flat().join('')).not.toContain(info.server.token);
});

test.each(['stopping', 'disabled'] as const)(
  'a waiting claim preserves a startup failure in %s state',
  async status => {
    await updateLauncherStateAsync(boot, () => ({
      bootUuid: boot,
      status: 'starting',
      controllerPid: info.controllerPid,
    }));
    const { result } = await beginStartingClaimAsync();
    await updateLauncherStateAsync(boot, state => ({
      ...state!,
      status,
      error: 'serve-sim exited',
    }));
    expect(await result).toEqual(
      new Error(
        'Simulator preparation was interrupted; cleanup may still be running. serve-sim exited'
      )
    );
    expect((await readLauncherStateAsync(boot))?.status).toBe(status);
  }
);

test.each(['missing', 'old boot', 'different controller', 'different start time'] as const)(
  'a waiting claim cannot acquire %s state',
  async replacement => {
    await updateLauncherStateAsync(boot, () => ({
      bootUuid: boot,
      status: 'starting',
      controllerPid: info.controllerPid,
      controllerStartTime: info.controllerStartTime,
    }));
    const { result } = await beginStartingClaimAsync();
    if (replacement === 'missing') {
      await fs.rm(LAUNCHER_STATE_FILE);
    } else if (replacement === 'old boot') {
      await updateLauncherStateAsync('other-boot', () => ({
        bootUuid: 'other-boot',
        status: 'ready',
        ...info,
      }));
    } else {
      await updateLauncherStateAsync(boot, state => ({
        ...state!,
        ...info,
        status: 'ready',
        ...(replacement === 'different controller'
          ? { controllerPid: info.controllerPid + 1 }
          : { controllerStartTime: 'replacement-start' }),
      }));
    }
    expect(await result).toBeInstanceOf(Error);
    expect((await readLauncherStateAsync(boot))?.status).not.toBe('claiming');
  }
);

test('a claim rechecks controller identity under the state lock', async () => {
  await updateLauncherStateAsync(boot, () => ({ bootUuid: boot, status: 'ready', ...info }));
  jest.spyOn(fs, 'mkdir').mockImplementationOnce(async file => {
    await nativeFs.writeFile(
      remap(LAUNCHER_STATE_FILE) as string,
      JSON.stringify({ bootUuid: boot, status: 'ready', ...info, controllerPid: 9002 })
    );
    await nativeFs.mkdir(remap(file) as string);
    return undefined;
  });
  await expect(claimAsync(boot, 'serve-sim')).rejects.toThrow('different session');
  expect(await readLauncherStateAsync(boot)).toMatchObject({
    status: 'ready',
    controllerPid: 9002,
  });
});

test('startup and claim acknowledgement share one timeout', async () => {
  let now = 0;
  jest.spyOn(Date, 'now').mockImplementation(() => now);
  await updateLauncherStateAsync(boot, () => ({
    bootUuid: boot,
    status: 'starting',
    controllerPid: info.controllerPid,
  }));
  const { result } = await beginStartingClaimAsync();
  now = 419_000;
  await updateLauncherStateAsync(boot, state => ({ ...state!, ...info, status: 'ready' }));
  await waitForLauncherStateAsync(boot, state => state?.status === 'claiming', 1_000);
  now = 420_001;
  let settled = false;
  void result.then(() => {
    settled = true;
  });
  try {
    await until(() => settled);
    expect(await result).toEqual(
      new Error('Timed out waiting for the Simulator launcher; cleanup may still be running.')
    );
  } finally {
    now = 1_000_000;
    await result;
  }
});

test('startup times out without acquiring or changing the starting record', async () => {
  let now = 0;
  jest.spyOn(Date, 'now').mockImplementation(() => now);
  await updateLauncherStateAsync(boot, () => ({
    bootUuid: boot,
    status: 'starting',
    controllerPid: info.controllerPid,
  }));
  const { result } = await beginStartingClaimAsync();
  now = 420_001;
  expect(await result).toEqual(
    new Error('Timed out waiting for the Simulator launcher; cleanup may still be running.')
  );
  expect((await readLauncherStateAsync(boot))?.status).toBe('starting');
});

test('a claim cannot acquire after the deadline expires while taking the state lock', async () => {
  let now = 0;
  jest.spyOn(Date, 'now').mockImplementation(() => now);
  await updateLauncherStateAsync(boot, () => ({ bootUuid: boot, status: 'ready', ...info }));
  jest.spyOn(fs, 'mkdir').mockImplementationOnce(async file => {
    now = 420_001;
    await nativeFs.mkdir(remap(file) as string);
    return undefined;
  });
  await expect(claimAsync(boot, 'serve-sim')).rejects.toThrow('Timed out');
  expect((await readLauncherStateAsync(boot))?.status).toBe('ready');
});

test.each(['missing', 'old boot', 'starting without a controller'] as const)(
  'a claim immediately rejects %s state',
  async state => {
    if (state !== 'missing') {
      const bootUuid = state === 'old boot' ? 'old-boot' : boot;
      await updateLauncherStateAsync(bootUuid, () => ({ bootUuid, status: 'starting' }));
    }
    await expect(claimAsync(boot, 'serve-sim')).rejects.toThrow('available');
  }
);

test('a claim fails when the launcher hands over a different device than requested', async () => {
  await updateLauncherStateAsync(boot, () => ({ bootUuid: boot, status: 'ready', ...info }));
  const claim = expect(claimAsync(boot, 'serve-sim', 'iPad Pro')).rejects.toThrow(
    'claimed iPhone 17, not iPad Pro'
  );
  await waitForLauncherStateAsync(boot, state => state?.status === 'claiming', 1_000);
  await updateLauncherStateAsync(boot, state => ({ ...state!, status: 'claimed' }));
  await claim;
});

test('an interrupted claim reports the launcher error', async () => {
  await updateLauncherStateAsync(boot, () => ({ bootUuid: boot, status: 'ready', ...info }));
  const claim = expect(claimAsync(boot, 'serve-sim')).rejects.toThrow(
    'cleanup may still be running. serve-sim exited'
  );
  await waitForLauncherStateAsync(boot, state => state?.status === 'claiming', 1_000);
  await updateLauncherStateAsync(boot, state => ({
    ...state!,
    status: 'stopping',
    error: 'serve-sim exited',
  }));
  await claim;
});

test('stop force-stops unclaimed warmup once after 30 seconds', async () => {
  await updateLauncherStateAsync(boot, () => ({
    ...info,
    bootUuid: boot,
    status: 'ready',
  }));
  jest.spyOn(childProcess, 'execFileSync').mockImplementation((_, args) => {
    const startTime = args?.[1] === '9000' ? info.controllerStartTime : info.server.nativeStartTime;
    return `${process.getuid!()} ${startTime}\n`;
  });
  const kill = jest.spyOn(process, 'kill').mockImplementation((_pid, signal) => {
    if (signal === 0) {
      throw Object.assign(new Error('gone'), { code: 'ESRCH' });
    }
    expect(existsSync(remap(`${LAUNCHER_STATE_FILE}.${boot}.lock`) as string)).toBe(true);
    return true;
  });
  const wait = jest.spyOn(launcherState, 'waitForLauncherStateAsync');
  const checkedAt29Seconds = deferred();
  let now = 0;
  jest.spyOn(Date, 'now').mockImplementation(() => {
    if (now === 29_000) {
      checkedAt29Seconds.resolve();
    }
    return now;
  });
  const stopping = Promise.all([
    stopAsync(boot).catch((error: unknown) => error),
    stopAsync(boot).catch((error: unknown) => error),
  ]);
  try {
    await until(() => wait.mock.calls.length === 2);
    expect(wait).toHaveBeenCalledWith(boot, expect.any(Function), 30_000);
    now = 29_000;
    await checkedAt29Seconds.promise;
    expect(kill).not.toHaveBeenCalled();

    now = 30_000;
    const outcomes = await stopping;
    expect(outcomes.every(outcome => outcome instanceof Error)).toBe(true);
    expect(outcomes).toContainEqual(
      expect.objectContaining({
        message: expect.stringContaining('Sent SIGKILL to 2 of the recorded processes'),
      })
    );
    expect(kill.mock.calls).toEqual([
      [info.controllerPid, 'SIGKILL'],
      [info.controllerPid, 0],
      [info.server.pid, 'SIGKILL'],
    ]);
    expect(await readLauncherStateAsync(boot)).toMatchObject({
      status: 'stopping',
      forcedStopAttempted: true,
    });
    const repeatError = await stopAsync(boot).catch((error: unknown) => error);
    expect(repeatError).toBeInstanceOf(Error);
    expect((repeatError as Error).message).toContain('[WARM_SIMULATOR_CLEANUP_UNCONFIRMED]');
    expect((repeatError as Error).message).toContain(
      'Graceful warm Simulator cleanup timed out after 30 seconds. Sent SIGKILL to 2 of the recorded processes.'
    );
    expect(kill).toHaveBeenCalledTimes(3);
  } finally {
    now = 60_000;
    await stopping;
  }
});

test.each(['unchanged', 'replaced'])(
  'background stop rechecks the %s controller after a delayed exit outside the lock',
  async ownership => {
    await updateLauncherStateAsync(boot, () => ({ ...info, bootUuid: boot, status: 'ready' }));
    const now = jest.spyOn(Date, 'now').mockReturnValue(0);
    const wait = jest.spyOn(launcherState, 'waitForLauncherStateAsync');
    jest.spyOn(childProcess, 'execFileSync').mockImplementation((_, args) => {
      const startTime =
        args?.[1] === '9000' ? info.controllerStartTime : info.server.nativeStartTime;
      return `${process.getuid!()} ${startTime}`;
    });
    let exited = false;
    const kill = jest.spyOn(process, 'kill').mockImplementation((_pid, signal) => {
      if (signal === 0 && exited) {
        throw Object.assign(new Error('gone'), { code: 'ESRCH' });
      }
      return true;
    });
    const stopping = stopAsync(boot).catch((error: unknown) => error);
    try {
      await until(() => wait.mock.calls.length === 1);
      now.mockReturnValue(30_000);
      await until(() => wait.mock.calls.length === 2);
      expect(existsSync(remap(`${LAUNCHER_STATE_FILE}.${boot}.lock`) as string)).toBe(false);
      expect((await readLauncherStateAsync(boot))?.forcedStopAttempted).toBeUndefined();
      if (ownership === 'replaced') {
        await updateLauncherStateAsync(boot, state => ({
          ...state!,
          controllerStartTime: 'new controller',
        }));
      }
      now.mockReturnValue(30_600);
      exited = true;
      if (ownership === 'replaced') {
        expect(await stopping).toMatchObject({ message: expect.stringContaining('state changed') });
        expect(kill).not.toHaveBeenCalledWith(info.server.pid, 'SIGKILL');
        expect((await readLauncherStateAsync(boot))?.forcedStopAttempted).toBeUndefined();
        return;
      }
      await until(() =>
        kill.mock.calls.some(([pid, signal]) => pid === info.server.pid && signal === 'SIGKILL')
      );
      expect(await stopping).toMatchObject({
        message: expect.stringContaining('Sent SIGKILL to 2'),
      });
      expect(kill.mock.calls.filter(([, signal]) => signal === 'SIGKILL')).toEqual([
        [info.controllerPid, 'SIGKILL'],
        [info.server.pid, 'SIGKILL'],
      ]);
      expect((await readLauncherStateAsync(boot))?.forcedStopAttempted).toBe(true);
    } finally {
      now.mockReturnValue(150_000);
      await stopping;
    }
  }
);

test.each(['mismatched identity', 'signal denied', 'still running'])(
  'background stop keeps waiting if the controller may still shut down the device (%s)',
  async scenario => {
    await updateLauncherStateAsync(boot, () => ({ ...info, bootUuid: boot, status: 'ready' }));
    const startTime = scenario === 'mismatched identity' ? 'different' : info.controllerStartTime;
    const probe = jest
      .spyOn(childProcess, 'execFileSync')
      .mockReturnValue(`${process.getuid!()} ${startTime}`);
    const kill = jest.spyOn(process, 'kill').mockImplementation(() => {
      if (scenario === 'signal denied') {
        throw Object.assign(new Error('not permitted'), { code: 'EPERM' });
      }
      return true;
    });
    const wait = jest.spyOn(launcherState, 'waitForLauncherStateAsync');
    const now = jest.spyOn(Date, 'now').mockReturnValue(0);
    const stopping = stopAsync(boot).catch((error: unknown) => error);
    try {
      await until(() => wait.mock.calls.length === 1);
      now.mockReturnValue(30_000);
      await until(() => wait.mock.calls.length === 2);
      expect(wait).toHaveBeenLastCalledWith(boot, expect.any(Function), 110_000);
      expect((await readLauncherStateAsync(boot))?.forcedStopAttempted).toBeUndefined();
      expect(probe).toHaveBeenCalledTimes(1);
      expect(kill.mock.calls.filter(([, signal]) => signal === 'SIGKILL')).toEqual(
        scenario === 'mismatched identity' ? [] : [[info.controllerPid, 'SIGKILL']]
      );
      if (scenario === 'still running') {
        now.mockReturnValue(140_001);
        expect(await stopping).toMatchObject({
          message: expect.stringContaining('Timed out waiting'),
        });
        expect((await readLauncherStateAsync(boot))?.forcedStopAttempted).toBeUndefined();
      } else {
        await updateLauncherStateAsync(boot, state => ({ ...state!, status: 'disabled' }));
        expect(await stopping).toBe(0);
      }
    } finally {
      now.mockReturnValue(150_000);
      await stopping;
    }
  }
);

test('stop reports lock timeout clearly without recording a forced stop attempt', async () => {
  await updateLauncherStateAsync(boot, () => ({
    ...info,
    ...legacyFailure,
    bootUuid: boot,
    status: 'stopping',
  }));
  const kill = jest.spyOn(process, 'kill').mockReturnValue(true);
  const lock = `${LAUNCHER_STATE_FILE}.${boot}.lock`;
  const mkdir = jest.mocked(fs.mkdir);
  const originalMkdir = mkdir.getMockImplementation()!;
  let lockCalls = 0;
  mkdir.mockImplementation(async (file, ...args) => {
    if (file === lock) {
      lockCalls += 1;
      if (lockCalls > 1) {
        throw Object.assign(new Error('locked'), { code: 'EEXIST' });
      }
    }
    return await originalMkdir(file, ...args);
  });

  const error = await stopAsync(boot).catch((err: unknown) => err);
  expect(error).toBeInstanceOf(Error);
  expect((error as Error).message).toBe(
    'Timed out waiting for the Simulator state lock before force-stopping.'
  );
  expect((error as Error).message).not.toContain('[WARM_SIMULATOR_CLEANUP_UNCONFIRMED]');
  expect(kill).not.toHaveBeenCalled();
  expect((await readLauncherStateAsync(boot))?.forcedStopAttempted).toBeUndefined();
}, 10_000);

test('stop fails closed without unconfirmed prefix if state changes before force-stop', async () => {
  await updateLauncherStateAsync(boot, () => ({ ...info, bootUuid: boot, status: 'ready' }));
  jest.spyOn(launcherState, 'waitForLauncherStateAsync').mockImplementationOnce(async () => {
    const claimed = await updateLauncherStateAsync(boot, state => ({
      ...state!,
      status: 'stopping',
      engine: 'serve-sim',
    }));
    return { ...claimed, ...legacyFailure, engine: undefined, status: 'stopping' };
  });
  const probe = jest.spyOn(childProcess, 'execFileSync').mockReturnValue('');
  const kill = jest.spyOn(process, 'kill').mockReturnValue(true);

  const error = await stopAsync(boot).catch((err: unknown) => err);
  expect(error).toBeInstanceOf(Error);
  expect((error as Error).message).toBe(
    'Warm Simulator state changed before force-stop could run.'
  );
  expect((error as Error).message).not.toContain('[WARM_SIMULATOR_CLEANUP_UNCONFIRMED]');
  expect(probe).not.toHaveBeenCalled();
  expect(kill).not.toHaveBeenCalled();
  expect((await readLauncherStateAsync(boot))?.forcedStopAttempted).toBeUndefined();
});

test('stop accepts confirmed cleanup from a previously claimed session', async () => {
  await updateLauncherStateAsync(boot, () => ({
    ...info,
    bootUuid: boot,
    status: 'disabled',
    engine: 'serve-sim',
  }));
  const kill = jest.spyOn(process, 'kill').mockReturnValue(true);

  await expect(stopAsync(boot)).resolves.toBe(0);
  expect(kill).not.toHaveBeenCalled();
});

test.each(['adopted recording', 'pre-claim cold fallback'])(
  'stop allows 45 seconds for cleanup during %s',
  async scenario => {
    const claimed = scenario === 'adopted recording';
    if (!claimed) {
      delete process.env.EAS_WARM_SIMULATOR_BACKGROUND_STOP;
    }
    await updateLauncherStateAsync(boot, () => ({
      ...info,
      bootUuid: boot,
      status: claimed ? 'claimed' : 'ready',
      engine: claimed ? 'serve-sim' : undefined,
    }));
    const kill = jest.spyOn(process, 'kill').mockReturnValue(true);
    const probe = jest.spyOn(childProcess, 'execFileSync').mockReturnValue('');
    const wait = jest.spyOn(launcherState, 'waitForLauncherStateAsync');
    const checkedAt45Seconds = deferred();
    let now = 0;
    jest.spyOn(Date, 'now').mockImplementation(() => {
      if (now === 45_000) {
        checkedAt45Seconds.resolve();
      }
      return now;
    });
    const stopping = stopAsync(boot).catch((error: unknown) => error);
    try {
      await until(() => wait.mock.calls.length === 1);
      expect(wait).toHaveBeenCalledWith(boot, expect.any(Function), 140_000);
      now = 45_000;
      await checkedAt45Seconds.promise;
      expect(kill).not.toHaveBeenCalled();
      expect(probe).not.toHaveBeenCalled();
      await updateLauncherStateAsync(boot, state => ({ ...state!, status: 'disabled' }));
      expect(await stopping).toBe(0);
    } finally {
      now = 150_000;
      await stopping;
    }
  }
);

test('plain stop allows the full 140 seconds after acquiring the state lock', async () => {
  delete process.env.EAS_WARM_SIMULATOR_BACKGROUND_STOP;
  await updateLauncherStateAsync(boot, () => ({ ...info, bootUuid: boot, status: 'ready' }));
  const now = jest.spyOn(Date, 'now').mockReturnValue(0);
  const mkdir = jest.mocked(fs.mkdir);
  const create = mkdir.getMockImplementation()!;
  mkdir.mockImplementationOnce(async (file, options) => {
    now.mockReturnValue(4_000);
    return await create(file, options);
  });
  const wait = jest.spyOn(launcherState, 'waitForLauncherStateAsync');
  const stopping = stopAsync(boot).catch((error: unknown) => error);
  try {
    await until(() => wait.mock.calls.length === 1);
    expect(wait).toHaveBeenCalledWith(boot, expect.any(Function), 140_000);
    now.mockReturnValue(142_000);
    await updateLauncherStateAsync(boot, state => ({ ...state!, status: 'disabled' }));
    expect(await stopping).toBe(0);
  } finally {
    now.mockReturnValue(150_000);
    await stopping;
  }
});

test('stop fails promptly without force-killing when a claimed session records cleanup failure', async () => {
  await updateLauncherStateAsync(boot, () => ({
    ...info,
    ...legacyFailure,
    bootUuid: boot,
    status: 'stopping',
    engine: 'serve-sim',
  }));
  const kill = jest.spyOn(process, 'kill').mockReturnValue(true);
  const probe = jest.spyOn(childProcess, 'execFileSync').mockReturnValue('');

  const error = await stopAsync(boot).catch((err: unknown) => err);
  expect(error).toBeInstanceOf(Error);
  expect((error as Error).message).toBe(legacyFailure.error);
  expect((error as Error).message).not.toContain('[WARM_SIMULATOR_CLEANUP_UNCONFIRMED]');
  expect(kill).not.toHaveBeenCalled();
  expect(probe).not.toHaveBeenCalled();
  expect((await readLauncherStateAsync(boot))?.forcedStopAttempted).toBeUndefined();
});

test('stop times out claimed session without force-killing after 140 seconds', async () => {
  await updateLauncherStateAsync(boot, () => ({
    ...info,
    bootUuid: boot,
    status: 'claimed',
    engine: 'serve-sim',
  }));
  const kill = jest.spyOn(process, 'kill').mockReturnValue(true);
  const probe = jest.spyOn(childProcess, 'execFileSync').mockReturnValue('');
  const wait = jest.spyOn(launcherState, 'waitForLauncherStateAsync');
  let now = 0;
  jest.spyOn(Date, 'now').mockImplementation(() => now);

  const stopping = stopAsync(boot).catch((err: unknown) => err);
  try {
    await until(() => wait.mock.calls.length === 1);
    expect(wait).toHaveBeenCalledWith(boot, expect.any(Function), 140_000);
    now = 140_001;
    const error = await stopping;
    expect(error).toBeInstanceOf(Error);
    expect((error as Error).message).toBe(
      'Timed out waiting for the Simulator launcher; cleanup may still be running.'
    );
    expect((error as Error).message).not.toContain('[WARM_SIMULATOR_CLEANUP_UNCONFIRMED]');
    expect(kill).not.toHaveBeenCalled();
    expect(probe).not.toHaveBeenCalled();
    expect((await readLauncherStateAsync(boot))?.forcedStopAttempted).toBeUndefined();
  } finally {
    now = 150_000;
    await stopping;
  }
});

test('stop skips signaling process.pid while still force-stopping verified server PID', async () => {
  await updateLauncherStateAsync(boot, () => ({
    ...info,
    ...legacyFailure,
    bootUuid: boot,
    status: 'stopping',
    controllerPid: process.pid,
  }));
  const uid = process.getuid!();
  const probe = jest
    .spyOn(childProcess, 'execFileSync')
    .mockReturnValue(`${uid} ${info.server.nativeStartTime}\n`);
  const kill = jest.spyOn(process, 'kill').mockReturnValue(true);

  const error = await stopAsync(boot).catch((err: unknown) => err);
  expect(error).toBeInstanceOf(Error);
  expect((error as Error).message).toContain('[WARM_SIMULATOR_CLEANUP_UNCONFIRMED]');
  expect((error as Error).message).toContain('Sent SIGKILL to 1 of the recorded processes.');
  expect(probe.mock.calls.map(([, args]) => args?.[1])).toEqual([String(info.server.pid)]);
  expect(kill.mock.calls).toEqual([[info.server.pid, 'SIGKILL']]);
});

test('stop treats ESRCH during SIGKILL as already exited without reporting failure', async () => {
  await updateLauncherStateAsync(boot, () => ({
    ...info,
    ...legacyFailure,
    bootUuid: boot,
    status: 'stopping',
  }));
  const uid = process.getuid!();
  jest.spyOn(childProcess, 'execFileSync').mockImplementation((_, args) => {
    const startTime =
      args?.[1] === String(info.controllerPid)
        ? info.controllerStartTime
        : info.server.nativeStartTime;
    return `${uid} ${startTime}\n`;
  });
  jest.spyOn(process, 'kill').mockImplementation(pid => {
    if (pid === info.controllerPid) {
      throw Object.assign(new Error('gone'), { code: 'ESRCH' });
    }
    return true;
  });

  const error = await stopAsync(boot).catch((err: unknown) => err);
  expect(error).toBeInstanceOf(Error);
  expect((error as Error).message).toContain('Sent SIGKILL to 1 of the recorded processes.');
  expect((error as Error).message).not.toContain('Could not inspect or kill');
  expect(await readLauncherStateAsync(boot)).toMatchObject({
    status: 'stopping',
    forcedStopAttempted: true,
  });
});

test('stop reports failure and preserves forcedStopAttempted when SIGKILL throws EPERM', async () => {
  await updateLauncherStateAsync(boot, () => ({
    ...info,
    ...legacyFailure,
    bootUuid: boot,
    status: 'stopping',
  }));
  const uid = process.getuid!();
  jest.spyOn(childProcess, 'execFileSync').mockImplementation((_, args) => {
    const startTime =
      args?.[1] === String(info.controllerPid)
        ? info.controllerStartTime
        : info.server.nativeStartTime;
    return `${uid} ${startTime}\n`;
  });
  jest.spyOn(process, 'kill').mockImplementation(() => {
    throw Object.assign(new Error('denied'), { code: 'EPERM' });
  });

  const error = await stopAsync(boot).catch((err: unknown) => err);
  expect(error).toBeInstanceOf(Error);
  expect((error as Error).message).toContain('[WARM_SIMULATOR_CLEANUP_UNCONFIRMED]');
  expect((error as Error).message).toContain(
    'Could not inspect or kill all recorded warm processes.'
  );
  expect((error as Error).message).not.toContain('Sent SIGKILL');
  expect(await readLauncherStateAsync(boot)).toMatchObject({
    status: 'stopping',
    forcedStopAttempted: true,
  });
});

test.each([
  [undefined, undefined],
  ['unsupported', undefined],
  ['serve-sim', '   '],
])(
  'invalid claim engine/selector %s/%s cannot mutate or acquire ready state',
  async (engine, selector) => {
    await updateLauncherStateAsync(boot, () => ({ bootUuid: boot, status: 'ready', ...info }));
    const before = await readLauncherStateAsync(boot);
    await expect(claimAsync(boot, engine, selector)).rejects.toThrow(
      'Invalid Simulator session request'
    );
    expect(await readLauncherStateAsync(boot)).toEqual(before);
    expect(await fs.readdir(directory())).toEqual([path.basename(LAUNCHER_STATE_FILE)]);
  }
);

test('concurrent resource-free stops leave one disabled record without extra ownership files', async () => {
  expect(await Promise.all([stopAsync(boot), stopAsync(boot)])).toEqual([0, 0]);
  expect(await fs.readdir(directory())).toEqual([path.basename(LAUNCHER_STATE_FILE)]);
  expect(await readLauncherStateAsync(boot)).toEqual({ bootUuid: boot, status: 'disabled' });
});

test('stopping is not cleanup completion and polling stays bounded', async () => {
  await updateLauncherStateAsync(boot, () => ({
    bootUuid: boot,
    status: 'stopping',
    error: 'cleanup incomplete',
  }));
  await expect(
    waitForLauncherStateAsync(boot, state => state?.status === 'disabled', 1)
  ).rejects.toThrow('cleanup may still be running');
  expect((await readLauncherStateAsync(boot))?.status).toBe('stopping');
});

test('the single state record keeps server credentials private to its OS user', async () => {
  await updateLauncherStateAsync(boot, () => ({ bootUuid: boot, status: 'ready', ...info }));
  expect((await fs.stat(LAUNCHER_STATE_FILE)).mode & 0o777).toBe(0o600);
});
