import { type ChildProcess } from 'node:child_process';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';

import { createAgentDeviceTool } from '../utils/agentDevice';
import { commands, stopProcessAndDescendantsAsync } from '../utils/processes';
import { startTool } from '../utils/tools';
import { deferred, until } from './helpers';

jest.mock('../utils/processes');

const version = '0.22.5';
const spec = `agent-device@${version}`;
const ad = { name: '@agent-device/replay', version, backend: 'ad', compatible: true };
const maestro = { ...ad, name: '@agent-device/maestro', backend: 'maestro' };
const inventory = (...plugins: unknown[]) => JSON.stringify({ data: { plugins } });
const run = jest.mocked(commands.runOwnedAsync);
const signal = new AbortController().signal;
let environment: NodeJS.ProcessEnv;

beforeEach(() => {
  environment = { ...process.env };
  process.env.AGENT_DEVICE_VERSION = version;
  process.env.AGENT_DEVICE_STATE_DIR = '/fixture/state';
  process.env.AGENT_DEVICE_HOME = '/unrelated';
  delete process.env.AGENT_DEVICE_CONFIG;
  delete process.env.AGENT_DEVICE_IOS_XCTESTRUN_FILE;
  delete process.env.AGENT_DEVICE_IOS_XCTEST_DERIVED_DATA_PATH;
  delete process.env.AGENT_DEVICE_IOS_XCTEST_ENV_DIR;
  jest.resetAllMocks();
  run.mockResolvedValue(inventory());
  jest
    .mocked(commands.start)
    .mockReturnValue({ child: {} as ChildProcess, resultPromise: Promise.resolve('') });
  jest.mocked(commands.runAsync).mockResolvedValue('');
  jest.mocked(stopProcessAndDescendantsAsync).mockResolvedValue();
});

afterEach(() => {
  process.env = environment;
  jest.restoreAllMocks();
});

it('prepares both plugins during boot and shares a versioned home with the runner and stop', async () => {
  const boot = deferred();
  const adding = deferred<string>();
  run.mockResolvedValueOnce(inventory()).mockReturnValueOnce(adding.promise);
  const started = startTool(createAgentDeviceTool(), 'PHONE', boot.promise, signal, jest.fn());
  await until(() => run.mock.calls.length === 2);
  boot.resolve();
  await new Promise(resolve => setImmediate(resolve));
  expect(commands.start).not.toHaveBeenCalled();
  expect(run).toHaveBeenCalledTimes(2);
  adding.resolve('');
  await started.ready;
  expect(run.mock.calls.map(([, args]) => args)).toEqual([
    [spec, 'plugins', 'list', '--json'],
    [spec, 'plugins', 'add', `@agent-device/replay@${version}`, '--json'],
    [spec, 'plugins', 'add', `@agent-device/maestro@${version}`, '--json'],
  ]);
  const env = run.mock.calls[0][3];
  expect(env).toMatchObject({
    AGENT_DEVICE_HOME: path.join(
      os.homedir(),
      'Library/Caches/expo-simulator-startup/agent-device-plugins',
      version
    ),
    AGENT_DEVICE_STATE_DIR: '/fixture/state',
  });
  expect(run.mock.calls.every(([, , , options]) => options === env)).toBe(true);
  expect(process.env.AGENT_DEVICE_HOME).toBe('/unrelated');
  expect(commands.start).toHaveBeenCalledWith(
    'bunx',
    expect.arrayContaining([spec, 'prepare', 'ios-runner']),
    { detached: true, env }
  );
  await started.stopAsync();
  expect(commands.runAsync).toHaveBeenCalledWith(
    'bunx',
    [spec, 'daemon', 'stop', '--clean', '--state-dir', '/fixture/state'],
    expect.any(AbortSignal),
    env
  );
});

describe('host runner configuration', () => {
  let home: string;
  const settings = { iosXctestrunFile: '/fixture/Runner.xctestrun' };

  beforeEach(async () => {
    home = await fs.mkdtemp(path.join(os.tmpdir(), 'launcher-home-'));
    jest.spyOn(os, 'homedir').mockReturnValue(home);
    delete process.env.AGENT_DEVICE_HOME;
    run.mockResolvedValue(inventory(ad, maestro));
  });

  afterEach(async () => {
    await fs.rm(home, { recursive: true, force: true });
  });

  it.each([undefined, '~/custom', 'absolute'])('respects the original %s home', async value => {
    const directory = path.join(home, value ? 'custom' : '.agent-device');
    if (value) {
      process.env.AGENT_DEVICE_HOME = value === 'absolute' ? directory : value;
    }
    await fs.mkdir(directory);
    const file = path.join(directory, 'config.json');
    await fs.writeFile(file, JSON.stringify(settings));
    const tool = createAgentDeviceTool();
    await tool.prepareAsync!(signal);
    await tool.startAsync('PHONE', signal);
    const env = jest.mocked(commands.start).mock.calls[0][2]?.env;
    expect(env?.AGENT_DEVICE_IOS_XCTESTRUN_FILE).toBe(settings.iosXctestrunFile);
    expect(env?.AGENT_DEVICE_CONFIG).toBeUndefined();
    expect(env?.AGENT_DEVICE_HOME).toBe(run.mock.calls[0][3]?.AGENT_DEVICE_HOME);
    expect(process.env.AGENT_DEVICE_CONFIG).toBeUndefined();
  });

  it('expands the home directory before resolving a shared config outside it', async () => {
    jest.mocked(os.homedir).mockReturnValue(path.join(home, 'user'));
    process.env.AGENT_DEVICE_HOME = '~/../Shared/agent-device';
    const directory = path.join(home, 'Shared', 'agent-device');
    await fs.mkdir(directory, { recursive: true });
    await fs.writeFile(path.join(directory, 'config.json'), JSON.stringify(settings));
    const tool = createAgentDeviceTool();
    await tool.prepareAsync!(signal);
    await tool.startAsync('PHONE', signal);
    expect(jest.mocked(commands.start).mock.calls[0][2]?.env?.AGENT_DEVICE_IOS_XCTESTRUN_FILE).toBe(
      settings.iosXctestrunFile
    );
  });

  it('lets the filesystem follow symlinks in an absolute config path', async () => {
    const shared = path.join(home, 'shared');
    await fs.mkdir(path.join(shared, 'child'), { recursive: true });
    await fs.symlink(path.join(shared, 'child'), path.join(home, 'link'), 'dir');
    await fs.writeFile(path.join(shared, 'config.json'), JSON.stringify(settings));
    process.env.AGENT_DEVICE_CONFIG = `${home}/link/../config.json`;
    const tool = createAgentDeviceTool();
    await tool.prepareAsync!(signal);
    await tool.startAsync('PHONE', signal);
    expect(jest.mocked(commands.start).mock.calls[0][2]?.env?.AGENT_DEVICE_IOS_XCTESTRUN_FILE).toBe(
      settings.iosXctestrunFile
    );
  });

  it.each([undefined, {}, { plugins: {} }])('needs no explicit config for %j', async config => {
    process.env.AGENT_DEVICE_HOME = home;
    if (config) {
      await fs.writeFile(path.join(home, 'config.json'), JSON.stringify(config));
    }
    const tool = createAgentDeviceTool();
    await tool.prepareAsync!(signal);
    await tool.startAsync('PHONE', signal);
    expect(jest.mocked(commands.start).mock.calls[0][2]?.env?.AGENT_DEVICE_CONFIG).toBeUndefined();
  });

  it.each(['user', 'explicit'])(
    'keeps %s XCTest settings local and preserves project config discovery',
    async source => {
      process.env.AGENT_DEVICE_HOME = home;
      process.env.AGENT_DEVICE_DAEMON_BASE_URL = 'https://daemon.example.test';
      process.env.AGENT_DEVICE_DAEMON_AUTH_TOKEN = 'fixture';
      process.env.AGENT_DEVICE_IOS_XCTEST_ENV_DIR = '/env/overlays';
      const file = path.join(home, 'config.json');
      if (source === 'explicit') {
        await fs.writeFile(file, 'invalid');
        process.env.AGENT_DEVICE_CONFIG = path.join(home, 'explicit.json');
      }
      const config = JSON.stringify({
        ...settings,
        iosXctestDerivedDataPath: '/fixture/derived',
        iosXctestEnvDir: '/fixture/overlays',
        daemonBaseUrl: 'https://remote.example.test',
        stateDir: '/unrelated',
        plugins: { unrelated: {} },
      });
      const selected = process.env.AGENT_DEVICE_CONFIG || file;
      await fs.writeFile(selected, config);
      const tool = createAgentDeviceTool();
      await tool.prepareAsync!(signal);
      await tool.startAsync('PHONE', signal);
      await tool.stopAsync();
      const env = jest.mocked(commands.start).mock.calls[0][2]?.env;
      expect(env).toMatchObject({
        AGENT_DEVICE_IOS_XCTESTRUN_FILE: settings.iosXctestrunFile,
        AGENT_DEVICE_IOS_XCTEST_DERIVED_DATA_PATH: '/fixture/derived',
        AGENT_DEVICE_IOS_XCTEST_ENV_DIR: '/env/overlays',
        AGENT_DEVICE_STATE_DIR: '/fixture/state',
      });
      expect(env).not.toHaveProperty('AGENT_DEVICE_CONFIG');
      expect(env).not.toHaveProperty('AGENT_DEVICE_DAEMON_BASE_URL');
      expect(env).not.toHaveProperty('AGENT_DEVICE_DAEMON_AUTH_TOKEN');
      expect(run.mock.calls[0][3]).toBe(env);
      expect(jest.mocked(commands.runAsync).mock.calls[0][3]).toBe(env);
      expect(await fs.readFile(selected, 'utf8')).toBe(config);
      expect(process.env.AGENT_DEVICE_DAEMON_BASE_URL).toBe('https://daemon.example.test');
    }
  );

  it.each(['invalid JSON', '{"iosXctestrunFile":false}'])(
    'reports the config path without exposing invalid contents (case %#)',
    async contents => {
      process.env.AGENT_DEVICE_HOME = home;
      const file = path.join(home, 'config.json');
      await fs.writeFile(file, contents);
      await expect(createAgentDeviceTool().prepareAsync!(signal)).rejects.toMatchObject({
        message: `Invalid agent-device configuration in ${file}.`,
      });
      expect(run).not.toHaveBeenCalled();
    }
  );

  it('requires an explicitly selected file', async () => {
    process.env.AGENT_DEVICE_CONFIG = path.relative(process.cwd(), path.join(home, 'missing.json'));
    await expect(createAgentDeviceTool().prepareAsync!(signal)).rejects.toMatchObject({
      code: 'ENOENT',
    });
    expect(commands.start).not.toHaveBeenCalled();
  });

  it('rejects relative plugin homes before reading a config from the working directory', async () => {
    process.env.AGENT_DEVICE_HOME = 'relative';
    await expect(createAgentDeviceTool().prepareAsync!(signal)).rejects.toThrow(
      'AGENT_DEVICE_HOME'
    );
    expect(commands.start).not.toHaveBeenCalled();
  });
});

it.each([undefined, 'next', '^0.22.0'])(
  'resolves %s once and reuses matching plugins across runners',
  async selection => {
    if (selection) {
      process.env.AGENT_DEVICE_VERSION = selection;
    } else {
      delete process.env.AGENT_DEVICE_VERSION;
    }
    run.mockResolvedValueOnce(version + '\n').mockResolvedValue(inventory(maestro, ad));
    const tool = createAgentDeviceTool();
    for (const udid of ['FIRST', 'SECOND']) {
      const started = startTool(tool, udid, Promise.resolve(), signal, jest.fn());
      await started.ready;
      await started.stopAsync();
    }
    expect(run.mock.calls.map(([, args]) => args)).toEqual([
      [`agent-device@${selection ?? 'latest'}`, '--version'],
      [spec, 'plugins', 'list', '--json'],
      [spec, 'plugins', 'list', '--json'],
    ]);
    expect(jest.mocked(commands.start).mock.calls.map(([, args]) => args[0])).toEqual([spec, spec]);
  }
);

it.each([
  { ...ad, version: '0.22.4' },
  { ...ad, compatible: false },
  { ...ad, backend: 'other' },
])('repairs only the unusable cache entry %j', async stale => {
  run.mockResolvedValueOnce(inventory(stale, maestro));
  await createAgentDeviceTool().prepareAsync!(signal);
  expect(run.mock.calls.map(([, args]) => args)).toEqual([
    [spec, 'plugins', 'list', '--json'],
    [spec, 'plugins', 'add', `@agent-device/replay@${version}`, '--json'],
  ]);
});

it('warns on install failure without interrupting other warm tools', async () => {
  const warn = jest.spyOn(process.stderr, 'write').mockReturnValue(true);
  run.mockResolvedValueOnce('invalid').mockRejectedValueOnce(new Error('private output'));
  await createAgentDeviceTool().prepareAsync!(signal);
  expect(warn).toHaveBeenCalledWith(
    `Could not install @agent-device/replay@${version} for warm replay.\n`
  );
  expect(run.mock.calls.at(-1)?.[1]).toContain(`@agent-device/maestro@${version}`);
});

it('does not install plugins or start a runner with an unresolved version', async () => {
  process.env.AGENT_DEVICE_VERSION = 'latest';
  run.mockResolvedValueOnce('unknown');
  const started = startTool(createAgentDeviceTool(), 'PHONE', Promise.resolve(), signal, jest.fn());
  await expect(started.ready).rejects.toThrow();
  expect(run).toHaveBeenCalledTimes(1);
  expect(commands.start).not.toHaveBeenCalled();
});

it('cancels plugin preparation before starting the runner or installing another plugin', async () => {
  const onFailure = jest.fn();
  run
    .mockResolvedValueOnce(inventory())
    .mockImplementationOnce(
      async (_file, _args, stop) =>
        await new Promise((_, reject) => stop.addEventListener('abort', () => reject(stop.reason)))
    );
  const started = startTool(createAgentDeviceTool(), 'PHONE', Promise.resolve(), signal, onFailure);
  await until(() => run.mock.calls.length === 2);
  await started.stopAsync();
  expect(run).toHaveBeenCalledTimes(2);
  expect(commands.start).not.toHaveBeenCalled();
  expect(onFailure).not.toHaveBeenCalled();
});
