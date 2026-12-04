jest.unmock('fs');
jest.unmock('node:fs');
jest.unmock('fs/promises');
jest.unmock('node:fs/promises');

import { type bunyan } from '@expo/logger';
import spawn from '@expo/turtle-spawn';
import { randomUUID } from 'node:crypto';
import { EventEmitter } from 'node:events';
import nodeFs from 'node:fs';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { setTimeout as sleepAsync } from 'node:timers/promises';
import { z } from 'zod';

import {
  LAUNCHER_STATE_FILE,
  claimWarmSimulatorAsync,
  prepareWarmSimulatorToolsAsync,
  readPreparedSimulatorToolAsync,
  stopWarmSimulatorAsync,
} from '../warmSimulator';

jest.mock('@expo/turtle-spawn');
jest.mock('node:timers/promises', () => ({
  ...jest.requireActual<typeof import('node:timers/promises')>('node:timers/promises'),
  setTimeout: jest.fn(),
}));

const originalPlatform = process.platform;
const boot = 'boot-uuid-1';
const info = {
  device: { udid: 'PHONE-UDID', name: 'iPhone 17' },
  server: {
    startupDevice: 'PHONE-UDID',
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

const nativeFs = {
  readFile: fs.readFile.bind(fs),
  writeFile: fs.writeFile.bind(fs),
  rename: fs.rename.bind(fs),
  rm: fs.rm.bind(fs),
  mkdir: fs.mkdir.bind(fs),
  rmdir: fs.rmdir.bind(fs),
  access: fs.access.bind(fs),
  mkdtemp: fs.mkdtemp.bind(fs),
};

let root: string;
const remap = (file: unknown): unknown =>
  typeof file === 'string' && file.startsWith(LAUNCHER_STATE_FILE)
    ? path.join(root, 'control', path.basename(file))
    : file;
const realSleep =
  jest.requireActual<typeof import('node:timers/promises')>('node:timers/promises').setTimeout;

async function writeStateAsync(state: Record<string, unknown>): Promise<void> {
  const controlDir = path.join(root, 'control');
  const tmpFile = path.join(
    controlDir,
    `${path.basename(LAUNCHER_STATE_FILE)}.${randomUUID()}.tmp`
  );
  await nativeFs.writeFile(tmpFile, `${JSON.stringify(state)}\n`);
  await nativeFs.rename(tmpFile, path.join(controlDir, path.basename(LAUNCHER_STATE_FILE)));
}

async function readStateAsync(): Promise<Record<string, unknown>> {
  return JSON.parse(
    await nativeFs.readFile(path.join(root, 'control', path.basename(LAUNCHER_STATE_FILE)), 'utf8')
  );
}

beforeEach(async () => {
  Object.defineProperty(process, 'platform', { value: 'darwin' });
  jest.resetAllMocks();
  root = await nativeFs.mkdtemp(path.join(os.tmpdir(), 'build-tools-warm-sim-'));
  await nativeFs.mkdir(path.join(root, 'control'));
  for (const name of ['readFile', 'writeFile', 'rename', 'rm', 'mkdir', 'rmdir'] as const) {
    jest.spyOn(fs, name).mockImplementation(((...args: unknown[]) => {
      args[0] = remap(args[0]);
      if (name === 'rename') {
        args[1] = remap(args[1]);
      }
      return (nativeFs[name] as (...args: unknown[]) => unknown)(...args);
    }) as never);
  }
  jest.spyOn(fs, 'access').mockImplementation((async (file: unknown, ...rest: unknown[]) => {
    if (file === '/usr/local/share/vm-tools/startup.sh') {
      throw Object.assign(new Error('no startup script'), { code: 'ENOENT' });
    }
    return await nativeFs.access(remap(file) as string, ...(rest as []));
  }) as typeof fs.access);
  jest.mocked(spawn).mockResolvedValue({ stdout: `${boot}\n` } as never);
  jest.spyOn(os, 'uptime').mockReturnValue(600);
  jest
    .mocked(sleepAsync)
    .mockImplementation(((delay: number, value: unknown, options?: { signal?: AbortSignal }) =>
      realSleep(Math.min(delay ?? 5, 5), value, options)) as typeof sleepAsync);
});

afterEach(async () => {
  jest.restoreAllMocks();
  Object.defineProperty(process, 'platform', { value: originalPlatform });
  await nativeFs.rm(root, { recursive: true, force: true });
});

it('reads different prepared tool schemas without Appium-specific fields', async () => {
  const directory = path.join(os.homedir(), 'Library', 'Caches', 'expo-simulator-startup');
  const appium = { home: path.join(directory, 'appium'), version: '3.9.0', xcuitest: '12.22.8' };
  const otherTool = { version: '2.4.0' };
  const expoGo = { sdk: '55.0.0', url: 'https://example.test/ExpoGo.tar.gz' };
  const read = jest
    .spyOn(fs, 'readFile')
    .mockResolvedValue(
      JSON.stringify({ tools: { appium, 'other-tool': otherTool, 'expo-go': expoGo } })
    );

  await expect(
    readPreparedSimulatorToolAsync(
      'appium',
      z.object({ home: z.string(), version: z.string(), xcuitest: z.string() })
    )
  ).resolves.toEqual(appium);
  const prepared = await readPreparedSimulatorToolAsync(
    'other-tool',
    z.object({ version: z.string() })
  );
  expect(prepared?.version).toBe('2.4.0');
  await expect(
    readPreparedSimulatorToolAsync('expo-go', z.object({ sdk: z.string(), url: z.string() }))
  ).resolves.toEqual(expoGo);
  expect(read.mock.calls).toEqual([
    [path.join(directory, 'prepared.json'), 'utf8'],
    [path.join(directory, 'prepared.json'), 'utf8'],
    [path.join(directory, 'prepared.json'), 'utf8'],
  ]);
  expect(spawn).not.toHaveBeenCalled();
});

it.each(['missing-tool', 'toString'])(
  'does not invent %s metadata from schema defaults or inherited properties',
  async tool => {
    jest.spyOn(fs, 'readFile').mockResolvedValue('{"tools":{}}');
    await expect(
      readPreparedSimulatorToolAsync(tool, z.unknown().default({ version: '1.2.3' }))
    ).resolves.toBeUndefined();
  }
);

it.each(['missing', 'invalid JSON', 'invalid fields', 'missing tool', 'older format'])(
  'ignores prepared tool metadata with %s',
  async failure => {
    const read = jest.spyOn(fs, 'readFile');
    switch (failure) {
      case 'missing':
        read.mockRejectedValue(Object.assign(new Error('missing'), { code: 'ENOENT' }));
        break;
      case 'invalid JSON':
        read.mockResolvedValue('not JSON');
        break;
      case 'invalid fields':
        read.mockResolvedValue(JSON.stringify({ tools: { tool: { version: 42 } } }));
        break;
      case 'missing tool':
        read.mockResolvedValue('{"tools":{}}');
        break;
      case 'older format':
        read.mockResolvedValue('{"appium":"3.9.0","xcuitest":"12.22.8","home":"/old/home"}');
        break;
    }
    await expect(
      readPreparedSimulatorToolAsync('tool', z.object({ version: z.string() }))
    ).resolves.toBeUndefined();
    expect(spawn).not.toHaveBeenCalled();
  }
);

it('claims a ready session in-process without spawning bunx and preserves unknown top-level and nested fields', async () => {
  await writeStateAsync({
    bootUuid: boot,
    status: 'ready',
    launcherVersion: '28.0.0',
    futureField: 'keep-me',
    ...info,
    device: { ...info.device, futureNestedDeviceField: 'keep-nested-device' },
    server: { ...info.server, futureNestedServerField: 'keep-nested-server' },
  });

  const claiming = claimWarmSimulatorAsync({
    engine: 'serve-sim',
    requestedDevice: 'iPhone 17',
    env: { EAS_USE_WARM_SIMULATOR: '1' },
  });

  for (let i = 0; i < 100; i++) {
    const current = await readStateAsync();
    if (current.status === 'claiming') {
      expect(current).toMatchObject({
        engine: 'serve-sim',
        requestedDevice: 'iPhone 17',
        futureField: 'keep-me',
        device: { ...info.device, futureNestedDeviceField: 'keep-nested-device' },
        server: { ...info.server, futureNestedServerField: 'keep-nested-server' },
      });
      await writeStateAsync({ ...current, status: 'claimed' });
      break;
    }
    await realSleep(5);
  }

  const result = await claiming;
  expect(result.bootUuid).toBe(boot);
  expect(result.state).toMatchObject({
    ...info,
    status: 'claimed',
    engine: 'serve-sim',
    requestedDevice: 'iPhone 17',
    futureField: 'keep-me',
    device: { ...info.device, futureNestedDeviceField: 'keep-nested-device' },
    server: { ...info.server, futureNestedServerField: 'keep-nested-server' },
  });
  expect(spawn).toHaveBeenCalledTimes(1);
  expect(spawn).toHaveBeenCalledWith(
    '/usr/sbin/sysctl',
    ['-n', 'kern.bootsessionuuid'],
    expect.objectContaining({ stdio: 'pipe' })
  );
});

it.each(['27.2.0', '27.3.0', undefined])(
  'rejects an Appium claim without mutating state when launcherVersion is %s',
  async launcherVersion => {
    await writeStateAsync({
      bootUuid: boot,
      status: 'ready',
      ...(launcherVersion ? { launcherVersion } : {}),
      ...info,
    });

    await expect(
      claimWarmSimulatorAsync({
        engine: 'appium',
        env: { EAS_USE_WARM_SIMULATOR: '1' },
        bootUuid: boot,
      })
    ).rejects.toThrow('does not support Appium');

    // The state record must remain untouched so stopWarmSimulatorAsync can cleanly disable warmup.
    expect(await readStateAsync()).toMatchObject({
      bootUuid: boot,
      status: 'ready',
    });
    expect(await readStateAsync()).not.toHaveProperty('engine');
  }
);

it('allows an Appium claim when launcherVersion is 27.4.0 or newer', async () => {
  await writeStateAsync({
    bootUuid: boot,
    status: 'ready',
    launcherVersion: '27.4.0',
    ...info,
  });

  const claiming = claimWarmSimulatorAsync({
    engine: 'appium',
    env: { EAS_USE_WARM_SIMULATOR: '1' },
    bootUuid: boot,
  });
  for (let i = 0; i < 100; i++) {
    const current = await readStateAsync();
    if (current.status === 'claiming') {
      expect(current.engine).toBe('appium');
      await writeStateAsync({ ...current, status: 'claimed' });
      break;
    }
    await realSleep(5);
  }
  await expect(claiming).resolves.toMatchObject({
    state: { status: 'claimed', engine: 'appium' },
  });
});

it('does not leak raw state.error secrets in claim failure errors', async () => {
  const secretUrl = 'http://user:sentinel-secret@127.0.0.1:9999/?token=sentinel-token';
  await writeStateAsync({
    bootUuid: boot,
    status: 'stopping',
    error: `serve-sim on PHONE-UDID reports ${secretUrl}, not http://127.0.0.1:3200.`,
    ...info,
  });

  const error = await claimWarmSimulatorAsync({
    engine: 'serve-sim',
    env: { EAS_USE_WARM_SIMULATOR: '1' },
    bootUuid: boot,
  }).catch(err => err);

  expect(error).toBeInstanceOf(Error);
  expect(String(error)).toContain('Simulator preparation was interrupted');
  expect(String(error)).not.toContain('sentinel-secret');
  expect(String(error)).not.toContain('sentinel-token');
});

it.each(['ready', 'disabled'] as const)(
  'rejects with the abort reason when cancelled while a state read returning %s is in flight',
  async status => {
    await writeStateAsync({ bootUuid: boot, status, ...info });
    const controller = new AbortController();
    let releaseRead!: () => void;
    const readBlocked = new Promise<void>(resolve => {
      releaseRead = resolve;
    });
    jest.spyOn(fs, 'readFile').mockImplementationOnce((async (file: unknown, encoding: unknown) => {
      await readBlocked;
      return await nativeFs.readFile(remap(file) as string, encoding as BufferEncoding);
    }) as typeof fs.readFile);

    const claiming = claimWarmSimulatorAsync({
      engine: 'serve-sim',
      env: { EAS_USE_WARM_SIMULATOR: '1' },
      bootUuid: boot,
      signal: controller.signal,
    });
    await realSleep(10);
    controller.abort(new Error('in-flight cancel'));
    releaseRead();

    await expect(claiming).rejects.toThrow('in-flight cancel');
    expect((await readStateAsync()).status).toBe(status);
  }
);

it('wakes immediately via fs.watch on atomic state rename without relying on the fallback timer', async () => {
  const controlDir = path.join(root, 'control');
  const nativeWatch = nodeFs.watch.bind(nodeFs);
  jest
    .spyOn(nodeFs, 'watch')
    .mockImplementation(((target: unknown, ...rest: unknown[]) =>
      nativeWatch(
        target === path.dirname(LAUNCHER_STATE_FILE) ? controlDir : (target as string),
        ...(rest as [never])
      )) as typeof nodeFs.watch);

  // Hold the fallback poll pending unless aborted by fs.watch wakeup.
  jest.mocked(sleepAsync).mockImplementation(
    ((_delay: number, _value: unknown, options?: { signal?: AbortSignal }) =>
      new Promise((_resolve, reject) => {
        if (options?.signal?.aborted) {
          reject(options.signal.reason);
          return;
        }
        options?.signal?.addEventListener('abort', () => reject(options.signal!.reason), {
          once: true,
        });
      })) as typeof sleepAsync
  );

  await writeStateAsync({
    bootUuid: boot,
    status: 'claimed',
    engine: 'serve-sim',
    ...info,
  });
  const preparing = prepareWarmSimulatorToolsAsync({ bootUuid: boot });
  for (let i = 0; i < 100; i++) {
    const current = await readStateAsync();
    if (current.prepareToolsRequested === true) {
      const tmp = path.join(controlDir, 'next-state.tmp');
      await nativeFs.writeFile(tmp, `${JSON.stringify({ ...current, toolsReady: true })}\n`);
      await nativeFs.rename(tmp, path.join(controlDir, path.basename(LAUNCHER_STATE_FILE)));
      break;
    }
    await realSleep(5);
  }
  await expect(preparing).resolves.toMatchObject({ toolsReady: true });
});

it('falls back to polling when fs.watch emits an error', async () => {
  const fakeWatcher = Object.assign(new EventEmitter(), { close: jest.fn() });
  jest
    .spyOn(nodeFs, 'watch')
    .mockImplementationOnce((() => fakeWatcher) as unknown as typeof nodeFs.watch);

  await writeStateAsync({
    bootUuid: boot,
    status: 'claimed',
    engine: 'serve-sim',
    ...info,
  });
  const preparing = prepareWarmSimulatorToolsAsync({ bootUuid: boot });
  await realSleep(10);
  fakeWatcher.emit('error', new Error('EMFILE'));
  for (let i = 0; i < 100; i++) {
    const current = await readStateAsync();
    if (current.prepareToolsRequested === true) {
      await writeStateAsync({ ...current, toolsReady: true });
      break;
    }
    await realSleep(5);
  }
  await expect(preparing).resolves.toMatchObject({ toolsReady: true });
  expect(fakeWatcher.close).toHaveBeenCalled();
});

it('prepares tools in-process using the claimed bootUuid without spawning any process', async () => {
  await writeStateAsync({
    bootUuid: boot,
    status: 'claimed',
    engine: 'argent',
    ...info,
  });

  const preparing = prepareWarmSimulatorToolsAsync({ bootUuid: boot });
  for (let i = 0; i < 100; i++) {
    const current = await readStateAsync();
    if (current.prepareToolsRequested === true) {
      await writeStateAsync({
        ...current,
        toolsReady: true,
        tools: { pid: 30, port: 3201, token: 'argent-token' },
      });
      break;
    }
    await realSleep(5);
  }

  const prepared = await preparing;
  expect(prepared.toolsReady).toBe(true);
  expect(prepared.tools).toEqual({ pid: 30, port: 3201, token: 'argent-token' });
  expect(spawn).not.toHaveBeenCalled();
});

it('stops warmup in-process, writing disabled when absent and waiting for disabled when running', async () => {
  await stopWarmSimulatorAsync({}, { bootUuid: boot });
  expect(await readStateAsync()).toEqual({ bootUuid: boot, status: 'disabled' });
  expect(spawn).not.toHaveBeenCalled();

  await writeStateAsync({ bootUuid: boot, status: 'ready', ...info });
  const stopping = stopWarmSimulatorAsync({});
  for (let i = 0; i < 100; i++) {
    const current = await readStateAsync();
    if (current.status === 'stopping') {
      await writeStateAsync({ ...current, status: 'disabled' });
      break;
    }
    await realSleep(5);
  }
  await stopping;
  expect((await readStateAsync()).status).toBe('disabled');
  expect(spawn).toHaveBeenCalledTimes(1);
  expect(spawn).toHaveBeenCalledWith(
    '/usr/sbin/sysctl',
    ['-n', 'kern.bootsessionuuid'],
    expect.anything()
  );
});

it('does nothing on other platforms when stopping', async () => {
  Object.defineProperty(process, 'platform', { value: 'linux' });
  await stopWarmSimulatorAsync({});
  expect(spawn).not.toHaveBeenCalled();
});

it('waits for startup to write state on a fresh boot, then claims', async () => {
  jest.mocked(os.uptime).mockReturnValue(10);
  jest.spyOn(fs, 'access').mockImplementation((async (file: unknown) => {
    if (file === '/usr/local/share/vm-tools/startup.sh') {
      return;
    }
    return await nativeFs.access(remap(file) as string);
  }) as typeof fs.access);

  const warmEnv = { EAS_USE_WARM_SIMULATOR: '1' };
  const claiming = claimWarmSimulatorAsync({ engine: 'serve-sim', env: warmEnv });

  await realSleep(15);
  await writeStateAsync({ bootUuid: boot, status: 'ready', ...info });
  for (let i = 0; i < 100; i++) {
    const current = await readStateAsync();
    if (current.status === 'claiming') {
      await writeStateAsync({ ...current, status: 'claimed' });
      break;
    }
    await realSleep(5);
  }
  const result = await claiming;
  expect(result.state.status).toBe('claimed');
});

it('times out waiting for startup state file on a fresh boot without mutating state', async () => {
  jest.mocked(os.uptime).mockReturnValue(10);
  jest.spyOn(fs, 'access').mockImplementation((async (file: unknown) => {
    if (file === '/usr/local/share/vm-tools/startup.sh') {
      return;
    }
    throw Object.assign(new Error('missing'), { code: 'ENOENT' });
  }) as typeof fs.access);
  let now = 0;
  jest.spyOn(Date, 'now').mockImplementation(() => now);
  jest.mocked(sleepAsync).mockImplementation((async (delay: number) => {
    now += delay ?? 0;
  }) as typeof sleepAsync);

  await expect(
    claimWarmSimulatorAsync({
      engine: 'serve-sim',
      env: { EAS_USE_WARM_SIMULATOR: '1' },
    })
  ).rejects.toThrow('Timed out waiting for the warm Simulator launcher to start.');
  expect(now).toBe(60_000);
  expect(spawn).not.toHaveBeenCalled();
});

it('cancels the missing-state wait without calling sysctl or mutating state', async () => {
  jest.mocked(os.uptime).mockReturnValue(10);
  jest.spyOn(fs, 'access').mockImplementation((async (file: unknown) => {
    if (file === '/usr/local/share/vm-tools/startup.sh') {
      return;
    }
    throw Object.assign(new Error('missing'), { code: 'ENOENT' });
  }) as typeof fs.access);
  const controller = new AbortController();
  jest.mocked(sleepAsync).mockImplementation((async () => {
    controller.abort(new Error('cancelled'));
  }) as typeof sleepAsync);

  await expect(
    claimWarmSimulatorAsync({
      engine: 'serve-sim',
      env: { EAS_USE_WARM_SIMULATOR: '1' },
      signal: controller.signal,
    })
  ).rejects.toThrow('cancelled');
  expect(spawn).not.toHaveBeenCalled();
});

it('logs throttled startup progress without leaking the server token', async () => {
  const logger = { info: jest.fn() } as unknown as bunyan;
  await writeStateAsync({
    bootUuid: boot,
    status: 'starting',
    controllerPid: info.controllerPid,
  });
  const claiming = claimWarmSimulatorAsync({
    engine: 'serve-sim',
    env: { EAS_USE_WARM_SIMULATOR: '1' },
    bootUuid: boot,
    logger,
  });
  for (let i = 0; i < 100 && jest.mocked(logger.info).mock.calls.length === 0; i++) {
    await realSleep(5);
  }
  await writeStateAsync({ bootUuid: boot, status: 'ready', ...info });
  for (let i = 0; i < 100; i++) {
    const current = await readStateAsync();
    if (current.status === 'claiming') {
      await writeStateAsync({ ...current, status: 'claimed' });
      break;
    }
    await realSleep(5);
  }
  await claiming;
  expect(logger.info).toHaveBeenCalledWith(
    expect.stringContaining('Warm Simulator is still starting; waiting')
  );
  expect(logger.info).toHaveBeenCalledWith(
    expect.stringContaining('Warm Simulator became ready after waiting')
  );
  expect(JSON.stringify(jest.mocked(logger.info).mock.calls)).not.toContain(info.server.token);
});
