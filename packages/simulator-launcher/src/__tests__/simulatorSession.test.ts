import { type ChildProcess } from 'node:child_process';

import { createWarmSimulatorSession } from '../commands/start';
import { WarmupCleanupError, warmWebDriverAgentAsync } from '../utils/appiumWarmup';
import { createArgentTool } from '../utils/argent';
import { startExpoGoPreinstall } from '../utils/expoGo';
import { readPreparedExpoGoAsync } from '../utils/preparedExpoGo';
import { getConfiguredToolVersions } from '../utils/packageSpecs';
import {
  type ChildProcessHandle,
  commands,
  stopProcessAndDescendantsAsync,
} from '../utils/processes';
import { startServeSim, waitForServeSimReadyAsync } from '../utils/serveSim';
import {
  disableApsdAsync,
  shutdownSimulatorAsync,
  waitForSimulatorBootAsync,
} from '../utils/simulator';
import { deferred, until } from './helpers';

jest.mock('../utils/appiumWarmup', () => ({
  ...jest.requireActual('../utils/appiumWarmup'),
  warmWebDriverAgentAsync: jest.fn(),
}));
jest.mock('../utils/expoGo');
jest.mock('../utils/preparedExpoGo');
jest.mock('../utils/packageSpecs');
jest.mock('../utils/argent');
jest.mock('../utils/processes');
jest.mock('../utils/serveSim');
jest.mock('../utils/simulator', () => ({
  ...jest.requireActual('../utils/simulator'),
  shutdownSimulatorAsync: jest.fn(),
  disableApsdAsync: jest.fn(),
  waitForSimulatorBootAsync: jest.fn(),
}));

const defaultDevice = { udid: 'DUO', name: 'iPhone Duo' };
const secondary = { udid: 'PHONE18', name: 'iPhone 18' };
const otherDevice = { udid: 'OTHER', name: 'iPhone Pro' };
const serverInfo = {
  startupDevice: 'DUO',
  pid: 10,
  nativeStartTime: 'server-start',
  port: 3200,
  url: 'http://127.0.0.1:3200',
  token: 'fixture-token',
};
function handle(pid: number): ChildProcessHandle {
  return { child: { pid } as ChildProcess, resultPromise: Promise.resolve('') };
}
const server = handle(10);
const agent = handle(11);
const argent = handle(12);
let controller: AbortController;
let env: NodeJS.ProcessEnv;
let onPreparationFailure: jest.Mock;
const starts = (word: string) =>
  jest.mocked(commands.start).mock.calls.filter(([, args]) => args.includes(word));
function createSession() {
  return createWarmSimulatorSession({
    signal: controller.signal,
    throwIfStoppingAsync: async () => controller.signal.throwIfAborted(),
    onPreparationFailure,
  });
}

/** The default device's Expo Go preinstall finishes with `install`; later devices finish at once. */
function mockDefaultExpoGoInstall(install: Promise<void>) {
  const preinstall = {
    preinstallOnDeviceAsync: jest.fn().mockReturnValueOnce(install).mockResolvedValue(undefined),
    claimAsync: jest.fn(async () => undefined),
    stopAsync: jest.fn(async () => {}),
  };
  jest.mocked(startExpoGoPreinstall).mockReturnValue(preinstall);
  return preinstall;
}

beforeEach(() => {
  jest.resetAllMocks();
  jest.mocked(readPreparedExpoGoAsync).mockResolvedValue(undefined);
  jest.mocked(warmWebDriverAgentAsync).mockResolvedValue();
  jest.mocked(getConfiguredToolVersions).mockReturnValue({
    serveSimVersion: '0.13.3',
    agentDeviceVersion: '0.21.36',
    argentVersion: '0.32.0',
  });
  env = { ...process.env };
  process.env.EXPO_SIMULATOR_DEVICE = 'iPhone Duo,iPhone 18';
  process.env.AGENT_DEVICE_STATE_DIR = '/fixture/agent';
  process.env.ARGENT_EVENT_LOG = '/fixture/argent-events';
  controller = new AbortController();
  onPreparationFailure = jest.fn(error => controller.abort(error));
  jest.mocked(commands.runAsync).mockImplementation(async (_file, args) => {
    if (args.includes('devices')) {
      return JSON.stringify({ devices: { ios: [defaultDevice, secondary, otherDevice] } });
    }
    if (args.includes('launchctl') && args.includes('list')) {
      throw Object.assign(new Error('not loaded'), { code: 113 });
    }
    return 'controller-start';
  });
  jest
    .mocked(commands.start)
    .mockImplementation((_file, args) => (args.includes('prepare') ? agent : argent));
  jest.mocked(createArgentTool).mockImplementation(() => ({
    name: 'argent',
    startAsync: async () => {
      commands.start('bunx', ['argent', 'server']);
    },
    stopAsync: async () => {
      await stopProcessAndDescendantsAsync(argent);
    },
  }));
  jest.mocked(startServeSim).mockReturnValue(server);
  jest.mocked(waitForServeSimReadyAsync).mockResolvedValue(serverInfo);
  jest.mocked(waitForSimulatorBootAsync).mockResolvedValue();
  jest.mocked(stopProcessAndDescendantsAsync).mockResolvedValue();
  jest.mocked(shutdownSimulatorAsync).mockResolvedValue();
  jest
    .mocked(disableApsdAsync)
    .mockImplementation(jest.requireActual('../utils/simulator').disableApsdAsync);
  jest.mocked(startExpoGoPreinstall).mockReturnValue({
    preinstallOnDeviceAsync: jest.fn(async () => {}),
    claimAsync: jest.fn(async () => undefined),
    stopAsync: jest.fn(async () => {}),
  });
});
afterEach(() => {
  process.env = env;
  jest.restoreAllMocks();
});

it('warmup waits for both devices, both installs and tools after default readiness', async () => {
  const secondaryBoot = deferred();
  const install = deferred();
  const tool = deferred();
  jest.mocked(waitForSimulatorBootAsync).mockReturnValue(secondaryBoot.promise);
  const preinstall = mockDefaultExpoGoInstall(install.promise);
  preinstall.claimAsync.mockImplementation(async () => ({ udid: 'DUO' }) as never);
  jest.mocked(createArgentTool).mockReturnValue({
    name: 'argent',
    startAsync: () => tool.promise,
    stopAsync: async () => {},
  });
  const session = createSession();
  await session.prepareAsync();
  let done = false;
  const finishing = session.waitForWarmupAsync().then(() => {
    done = true;
  });
  try {
    install.resolve();
    tool.resolve();
    await new Promise(resolve => setImmediate(resolve));
    expect(done).toBe(false);
    secondaryBoot.resolve();
    await finishing;
    expect(preinstall.preinstallOnDeviceAsync.mock.calls.map(([udid]) => udid)).toEqual([
      'DUO',
      'PHONE18',
    ]);
    expect(preinstall.claimAsync).toHaveBeenCalledWith('DUO');
    expect(preinstall.claimAsync).toHaveBeenCalledWith('PHONE18');
  } finally {
    install.resolve();
    secondaryBoot.resolve();
    tool.resolve();
    await session.stopAsync();
  }
});

it('warmup completion rejects an Expo Go install that runtime preparation only warns about', async () => {
  const session = createSession();
  await session.prepareAsync();
  try {
    await expect(session.waitForWarmupAsync()).rejects.toThrow(
      'Expo Go preparation did not finish'
    );
  } finally {
    await session.stopAsync();
  }
});

it('warmup completion fails when the secondary Simulator cannot boot', async () => {
  jest.mocked(waitForSimulatorBootAsync).mockRejectedValue(new Error('secondary boot failed'));
  const session = createSession();
  await session.prepareAsync();
  try {
    await expect(session.waitForWarmupAsync()).rejects.toThrow('secondary boot failed');
  } finally {
    await session.stopAsync();
  }
  expect(shutdownSimulatorAsync).toHaveBeenCalledWith('DUO');
  expect(shutdownSimulatorAsync).toHaveBeenCalledWith('PHONE18');
});

it('creates a stoppable owner before any native work and does not start after stop', async () => {
  const session = createSession();
  expect(commands.runAsync).not.toHaveBeenCalled();
  await session.stopAsync();
  await expect(session.prepareAsync()).rejects.toThrow();
  expect(startServeSim).not.toHaveBeenCalled();
  expect(shutdownSimulatorAsync).not.toHaveBeenCalled();
});

it('stop joins pending device selection without starting a late server', async () => {
  const listing = deferred<string>();
  jest.mocked(commands.runAsync).mockReturnValueOnce(listing.promise);
  const session = createSession();
  const preparing = session.prepareAsync();
  void preparing.catch(() => {});
  await until(() =>
    jest.mocked(commands.runAsync).mock.calls.some(([, args]) => args.includes('devices'))
  );
  let stopped = false;
  const stopping = session.stopAsync().then(() => {
    stopped = true;
  });
  await new Promise(resolve => setImmediate(resolve));
  expect(stopped).toBe(false);
  listing.resolve(JSON.stringify({ devices: { ios: [defaultDevice] } }));
  await stopping;
  await expect(preparing).rejects.toThrow();
  expect(startServeSim).not.toHaveBeenCalled();
});

it('starts one orphan with all configured devices and keeps its identity separate from selection', async () => {
  const session = createSession();
  const info = await session.prepareAsync();
  expect(startServeSim).toHaveBeenCalledWith(['DUO', 'PHONE18'], expect.any(AbortSignal));
  expect(info).toMatchObject({
    device: defaultDevice,
    server: serverInfo,
    controllerPid: process.pid,
    controllerStartTime: 'controller-start',
  });
  const selected = await session.claimAsync({ engine: 'serve-sim', requestedDevice: 'OTHER' });
  expect(selected.device).toEqual(otherDevice);
  expect(startServeSim).toHaveBeenCalledTimes(1);
  expect(commands.runAsync).not.toHaveBeenCalledWith(
    'xcrun',
    expect.arrayContaining(['bootstatus']),
    expect.anything()
  );
  await session.stopAsync();
  expect(shutdownSimulatorAsync).toHaveBeenCalledWith('DUO');
  expect(shutdownSimulatorAsync).toHaveBeenCalledWith('PHONE18');
  expect(shutdownSimulatorAsync).toHaveBeenCalledWith('OTHER');
});

it('publishes default readiness without joining Expo Go or requested-tool startup', async () => {
  const install = deferred();
  const preparing = deferred<string>();
  mockDefaultExpoGoInstall(install.promise);
  jest
    .mocked(commands.start)
    .mockImplementation((_file, args) =>
      args.includes('prepare') ? { ...agent, resultPromise: preparing.promise } : argent
    );
  const session = createSession();
  try {
    await session.prepareAsync();
    await expect(session.claimAsync({ engine: 'agent-device' })).resolves.toMatchObject({
      device: defaultDevice,
    });
    expect(starts('prepare')).toHaveLength(1);
  } finally {
    preparing.resolve('');
    install.resolve();
    await session.stopAsync();
  }
});

it('primes the exact version once before readiness', async () => {
  const priming = deferred<string>();
  const run = jest.mocked(commands.runAsync).getMockImplementation()!;
  jest
    .mocked(commands.runAsync)
    .mockImplementation((file, args, signal) =>
      file === 'bun' ? priming.promise : run(file, args, signal)
    );
  const session = createSession();
  let ready = false;
  const preparing = session.prepareAsync().then(() => {
    ready = true;
  });
  await until(() => jest.mocked(commands.runAsync).mock.calls.some(([file]) => file === 'bun'));
  expect(ready).toBe(false);
  expect(jest.mocked(commands.runAsync).mock.calls.filter(([file]) => file === 'bun')).toHaveLength(
    1
  );
  priming.resolve('25.3.0');
  await preparing;
  await session.stopAsync();
});

it('consumed claim forbids the secondary preinstall of a device still booting', async () => {
  const preinstall = mockDefaultExpoGoInstall(Promise.resolve());
  jest.mocked(waitForSimulatorBootAsync).mockImplementation(async (udid, signal) => {
    if (udid === 'PHONE18') {
      await new Promise((_resolve, reject) =>
        signal.addEventListener('abort', () => reject(signal.reason), { once: true })
      );
    }
  });
  const session = createSession();
  await session.prepareAsync();
  await until(() => jest.mocked(waitForSimulatorBootAsync).mock.calls.length === 1);
  await session.claimAsync({ engine: 'serve-sim' });
  await session.stopAsync();
  expect(preinstall.preinstallOnDeviceAsync).not.toHaveBeenCalledWith(
    'PHONE18',
    expect.anything(),
    expect.anything()
  );
});

it('a secondary boot observation failure leaves the claimed default usable', async () => {
  jest
    .mocked(waitForSimulatorBootAsync)
    .mockImplementation(async udid =>
      udid === 'PHONE18' ? Promise.reject(new Error('optional boot failed')) : undefined
    );
  const session = createSession();
  await session.prepareAsync();
  // serve-sim's ready covers the default device's boot; only the second device is checked.
  await until(() => jest.mocked(waitForSimulatorBootAsync).mock.calls.length === 1);
  expect(waitForSimulatorBootAsync).toHaveBeenCalledWith('PHONE18', expect.any(AbortSignal));
  await expect(session.claimAsync({ engine: 'serve-sim' })).resolves.toMatchObject({
    device: defaultDevice,
  });
  expect(onPreparationFailure).not.toHaveBeenCalled();
  await session.stopAsync();
});

it('claim latches preinstalls before async selection; prepare-tools waits for the selected install', async () => {
  const installation = deferred<undefined>();
  const preinstall = startExpoGoPreinstall(controller.signal);
  jest
    .mocked(preinstall.claimAsync)
    .mockImplementation(udid =>
      udid === 'PHONE18' ? installation.promise : Promise.resolve(undefined)
    );
  const session = createSession();
  await session.prepareAsync();
  const claiming = session.claimAsync({ engine: 'serve-sim', requestedDevice: 'iPhone 18' });
  expect(preinstall.claimAsync).toHaveBeenCalledWith('DUO');
  expect(preinstall.claimAsync).toHaveBeenCalledWith('PHONE18');
  expect((await claiming).device).toEqual(secondary);
  let prepared = false;
  const preparing = session.prepareToolsAsync().then(() => {
    prepared = true;
  });
  await new Promise(resolve => setImmediate(resolve));
  expect(prepared).toBe(false);
  installation.resolve(undefined);
  await preparing;
  await session.stopAsync();
});

it('unused preinstall failure does not reject a default claim, but terminal stop retains uncertainty', async () => {
  const failure = new Error('unused install not drained');
  const preinstall = startExpoGoPreinstall(controller.signal);
  jest.mocked(preinstall.claimAsync).mockImplementation(async udid => {
    if (udid === 'PHONE18') {
      throw failure;
    }
    return undefined;
  });
  jest.mocked(preinstall.stopAsync).mockImplementation(async udid => {
    if (udid === 'PHONE18') {
      throw failure;
    }
  });
  const session = createSession();
  await session.prepareAsync();
  await expect(session.claimAsync({ engine: 'serve-sim' })).resolves.toMatchObject({
    device: defaultDevice,
  });
  await expect(session.stopAsync()).rejects.toMatchObject({ errors: [failure] });
  expect(shutdownSimulatorAsync).toHaveBeenCalledWith('DUO');
});

it('EXPO_SIMULATOR_PREINSTALL_EXPO_GO=0 skips the Expo Go preinstall', async () => {
  process.env.EXPO_SIMULATOR_PREINSTALL_EXPO_GO = '0';
  const session = createSession();
  await session.prepareAsync();
  await session.claimAsync({ engine: 'serve-sim' });
  await expect(session.prepareToolsAsync()).resolves.toEqual({});
  expect(startExpoGoPreinstall).not.toHaveBeenCalled();
  await session.stopAsync();
});

it('retains selected preinstall failure instead of handing over an uncertain install', async () => {
  const failure = new Error('selected install failed');
  const preinstall = startExpoGoPreinstall(controller.signal);
  jest.mocked(preinstall.claimAsync).mockRejectedValue(failure);
  const session = createSession();
  await session.prepareAsync();
  await session.claimAsync({ engine: 'serve-sim' });
  await expect(session.prepareToolsAsync()).rejects.toBe(failure);
  await session.stopAsync();
});

it('reuses the default runner after adoption without preparing it twice', async () => {
  const preparation = deferred<string>();
  jest
    .mocked(commands.start)
    .mockImplementation((_file, args) =>
      args.includes('prepare') ? { ...agent, resultPromise: preparation.promise } : argent
    );
  const session = createSession();
  await session.prepareAsync();
  await session.claimAsync({ engine: 'agent-device' });
  let ready = false;
  const tools = session.prepareToolsAsync().then(() => {
    ready = true;
  });
  await new Promise(resolve => setImmediate(resolve));
  expect(ready).toBe(false);
  preparation.resolve('');
  await tools;
  expect(starts('prepare')).toHaveLength(1);
  await session.stopAsync();
});

it('starts the selected runner only in the post-adopt phase, after old runner retirement', async () => {
  const retirement = deferred();
  jest.mocked(stopProcessAndDescendantsAsync).mockImplementation(async handle => {
    if (handle === agent) {
      await retirement.promise;
    }
  });
  const session = createSession();
  await session.prepareAsync();
  await session.claimAsync({ engine: 'agent-device', requestedDevice: 'PHONE18' });
  expect(starts('prepare')).toHaveLength(1);
  let finished = false;
  const tools = session.prepareToolsAsync().then(() => {
    finished = true;
  });
  await new Promise(resolve => setImmediate(resolve));
  expect(finished).toBe(false);
  expect(starts('prepare')).toHaveLength(1);
  retirement.resolve();
  await tools;
  expect(starts('prepare')[1][1]).toEqual(expect.arrayContaining(['--udid', 'PHONE18']));
  await session.stopAsync();
});

it('keeps global Argent when selecting another device', async () => {
  const session = createSession();
  await session.prepareAsync();
  await session.claimAsync({ engine: 'argent', requestedDevice: 'PHONE18' });
  await session.prepareToolsAsync();
  expect(starts('server')).toHaveLength(1);
  expect(stopProcessAndDescendantsAsync).not.toHaveBeenCalledWith(argent);
  await session.stopAsync();
});

it.each(['appium'] as const)(
  'does not finish %s preparation before unused tool cleanup settles',
  async engine => {
    const retirement = deferred();
    jest.mocked(stopProcessAndDescendantsAsync).mockImplementation(async handle => {
      if (handle === agent) {
        await retirement.promise;
      }
    });
    const session = createSession();
    await session.prepareAsync();
    await session.claimAsync({ engine });
    let ready = false;
    const preparing = session.prepareToolsAsync().then(() => {
      ready = true;
    });
    await new Promise(resolve => setImmediate(resolve));
    expect(ready).toBe(false);
    retirement.resolve();
    await preparing;
    await session.stopAsync();
  }
);

it('Appium preparation rejects failed XCTest retirement and terminal stop retries the owned resources', async () => {
  const failure = new Error('XCTest stop failed');
  jest.mocked(stopProcessAndDescendantsAsync).mockRejectedValueOnce(failure);
  const session = createSession();
  await session.prepareAsync();
  await session.claimAsync({ engine: 'appium' });
  await expect(session.prepareToolsAsync()).rejects.toThrow();
  // The terminal stop retries XCTest; that retry succeeds here, so the stop does too.
  await session.stopAsync();
  expect(shutdownSimulatorAsync).toHaveBeenCalledWith('DUO');
});

it('rejects a changed server identity before starting the selected runner', async () => {
  const session = createSession();
  await session.prepareAsync();
  await session.claimAsync({ engine: 'agent-device', requestedDevice: 'PHONE18' });
  jest.mocked(waitForServeSimReadyAsync).mockResolvedValueOnce({ ...serverInfo, pid: 99 });
  await expect(session.prepareToolsAsync()).rejects.toThrow('does not match');
  expect(starts('prepare')).toHaveLength(1);
  await session.stopAsync();
});

it('drains partial preparation, all shutdowns and sibling failures before rejecting cleanup', async () => {
  const readyFailure = new Error('server not ready');
  jest.mocked(waitForServeSimReadyAsync).mockRejectedValue(readyFailure);
  const failure = new Error('server stop failed');
  jest.mocked(stopProcessAndDescendantsAsync).mockImplementation(async handle => {
    if (handle === server) {
      throw failure;
    }
  });
  const delayed = deferred();
  jest.mocked(shutdownSimulatorAsync).mockImplementation(async udid => {
    if (udid === 'PHONE18') {
      await delayed.promise;
    }
  });
  const session = createSession();
  await expect(session.prepareAsync()).rejects.toBe(readyFailure);
  let finished = false;
  const stopping = session.stopAsync().finally(() => {
    finished = true;
  });
  void stopping.catch(() => {});
  await until(() => jest.mocked(shutdownSimulatorAsync).mock.calls.length === 2);
  expect(finished).toBe(false);
  delayed.resolve();
  await expect(stopping).rejects.toMatchObject({ errors: [failure] });
});

it('serve-sim tool preparation does not gate on unused tool stops, but terminal cleanup drains them', async () => {
  const retirement = deferred();
  jest.mocked(stopProcessAndDescendantsAsync).mockImplementation(async handle => {
    if (handle === agent) {
      await retirement.promise;
    }
  });
  const session = createSession();
  await session.prepareAsync();
  await session.claimAsync({ engine: 'serve-sim' });
  await session.prepareToolsAsync();
  let stopped = false;
  const stopping = session.stopAsync().then(() => {
    stopped = true;
  });
  await new Promise(resolve => setImmediate(resolve));
  expect(stopped).toBe(false);
  retirement.resolve();
  await stopping;
});

it('a failed unused-tool stop after the claim keeps the session and the stop retries it', async () => {
  const failure = new Error('Argent is still running');
  const stop = jest.mocked(stopProcessAndDescendantsAsync).mockImplementation(async handle => {
    if (handle === argent) {
      throw failure;
    }
  });
  const warning = jest.spyOn(process.stderr, 'write').mockReturnValue(true);
  const session = createSession();
  await session.prepareAsync();
  await session.claimAsync({ engine: 'serve-sim' });
  await until(() => warning.mock.calls.some(([text]) => String(text).includes('retrying at stop')));
  await session.prepareToolsAsync();
  expect(controller.signal.aborted).toBe(false);
  // The retry fails too, so the stop reports it.
  await expect(session.stopAsync()).rejects.toMatchObject({ errors: [failure] });
  expect(stop.mock.calls.filter(([handle]) => handle === argent)).toHaveLength(2);
  expect(shutdownSimulatorAsync).toHaveBeenCalledWith('DUO');
});

it('starts an owned nonblocking apsd attempt after selected adoption and drains it before shutdown', async () => {
  const session = createSession();
  await session.prepareAsync();
  await session.claimAsync({ engine: 'serve-sim', requestedDevice: 'OTHER' });
  const setup = deferred();
  const disable = jest.mocked(disableApsdAsync).mockImplementation(() => setup.promise);
  try {
    await session.prepareToolsAsync();
    // The setup runs in the background.
    await until(() => disable.mock.calls.some(([udid]) => udid === 'OTHER'));
    expect(disable).toHaveBeenCalledWith('OTHER', expect.any(AbortSignal));
    let stopped = false;
    const stopping = session.stopAsync().then(() => {
      stopped = true;
    });
    await new Promise(resolve => setImmediate(resolve));
    expect(stopped).toBe(false);
    expect(shutdownSimulatorAsync).not.toHaveBeenCalled();
    setup.resolve();
    await stopping;
    expect(shutdownSimulatorAsync).toHaveBeenCalledWith('OTHER');
  } finally {
    setup.resolve();
    await session.stopAsync();
  }
});

it('does not repeat completed default-device setup after adoption', async () => {
  const session = createSession();
  await session.prepareAsync();
  jest.mocked(disableApsdAsync).mockClear();
  await session.claimAsync({ engine: 'serve-sim' });
  await session.prepareToolsAsync();
  expect(disableApsdAsync).not.toHaveBeenCalled();
  await session.stopAsync();
});

it('reports ready before apsd finishes; the claim does not wait for it and stop joins it', async () => {
  const disabled = deferred();
  const signals = new Map<string, AbortSignal>();
  const disable = jest.mocked(disableApsdAsync).mockImplementation(
    (udid, signal) =>
      new Promise((resolve, reject) => {
        signals.set(udid, signal);
        if (udid === 'DUO') {
          void disabled.promise.then(resolve);
        }
        signal.addEventListener('abort', () => reject(signal.reason), { once: true });
      })
  );
  const session = createSession();
  await session.prepareAsync();
  await until(() => signals.has('DUO') && signals.has('PHONE18'));
  // The claim returns while both apsd steps still run; stop cancels and joins them.
  await session.claimAsync({ engine: 'serve-sim' });
  expect(signals.get('DUO')!.aborted).toBe(false);
  expect(signals.get('PHONE18')!.aborted).toBe(false);
  await session.stopAsync();
  expect(disable.mock.calls.filter(([udid]) => udid === 'DUO')).toHaveLength(1);
  expect(signals.get('DUO')!.aborted).toBe(true);
  expect(signals.get('PHONE18')!.aborted).toBe(true);
  disabled.resolve();
});

it('does not report a background failure when a stop aborts the default setup', async () => {
  const disable = jest
    .mocked(disableApsdAsync)
    .mockImplementation(
      (_udid, signal) =>
        new Promise((_resolve, reject) =>
          signal.addEventListener('abort', () => reject(signal.reason), { once: true })
        )
    );
  const session = createSession();
  const preparing = session.prepareAsync().catch(() => {});
  await until(() => disable.mock.calls.length > 0);
  await session.stopAsync();
  await preparing;
  await new Promise(resolve => setImmediate(resolve));
});

it('warns on ordinary adopted-device apsd failure without failing the claimed session', async () => {
  const session = createSession();
  await session.prepareAsync();
  await session.claimAsync({ engine: 'serve-sim', requestedDevice: 'OTHER' });
  jest.mocked(disableApsdAsync).mockRejectedValue(new Error('apsd remains loaded'));
  const warning = jest.spyOn(process.stderr, 'write').mockReturnValue(true);
  await session.prepareToolsAsync();
  // The setup runs in the background; wait for its warning before stopping.
  await until(() =>
    warning.mock.calls.some(([text]) => String(text).includes('Could not disable apsd on OTHER'))
  );
  await session.stopAsync();
  expect(onPreparationFailure).not.toHaveBeenCalled();
  expect(warning.mock.calls.map(([text]) => text).join('')).toContain(
    'Could not disable apsd on OTHER; continuing'
  );
});

it('stop joins a pending manifest read and never starts a late native process', async () => {
  const metadata = deferred<undefined>();
  jest.mocked(readPreparedExpoGoAsync).mockReturnValue(metadata.promise);
  const session = createSession();
  const preparing = session.prepareAsync();
  void preparing.catch(() => {});
  await until(() => jest.mocked(readPreparedExpoGoAsync).mock.calls.length > 0);
  let stopped = false;
  const stopping = session.stopAsync().then(() => {
    stopped = true;
  });
  await new Promise(resolve => setImmediate(resolve));
  expect(stopped).toBe(false);
  metadata.resolve(undefined);
  await stopping;
  await expect(preparing).rejects.toThrow();
  expect(commands.runAsync).not.toHaveBeenCalled();
  expect(startServeSim).not.toHaveBeenCalled();
});

/**
 * Holds the WDA warm-up until `finish` resolves or its signal aborts. After an abort, its cleanup
 * runs until `cleanup` settles.
 */
function mockPendingWdaWarmup(cleanup: Promise<void> = Promise.resolve()) {
  const finish = deferred();
  let warmSignal: AbortSignal | undefined;
  jest.mocked(warmWebDriverAgentAsync).mockImplementation(async (_udid, signal) => {
    warmSignal = signal;
    try {
      await new Promise<void>((resolve, reject) => {
        void finish.promise.then(resolve);
        signal.addEventListener('abort', () => reject(signal.reason), { once: true });
      });
    } catch (error) {
      await cleanup;
      throw error;
    }
  });
  return { finish, signal: () => warmSignal };
}

it('starts the default agent-device runner only after the WDA warm-up settles', async () => {
  const warm = mockPendingWdaWarmup();
  const session = createSession();
  try {
    await session.prepareAsync();
    await until(() => jest.mocked(warmWebDriverAgentAsync).mock.calls.length === 1);
    expect(warmWebDriverAgentAsync).toHaveBeenCalledWith('DUO', expect.any(AbortSignal));
    await new Promise(resolve => setImmediate(resolve));
    expect(starts('prepare')).toHaveLength(0);
    warm.finish.resolve();
    await until(() => starts('prepare').length === 1);
  } finally {
    warm.finish.resolve();
    await session.stopAsync();
  }
});

it('a failed WDA warm-up only warns and still starts the default agent-device runner', async () => {
  jest.mocked(warmWebDriverAgentAsync).mockRejectedValue(new Error('WDA did not start'));
  const stderr = jest.spyOn(process.stderr, 'write').mockReturnValue(true);
  const session = createSession();
  try {
    await session.prepareAsync();
    await until(() => starts('prepare').length === 1);
    expect(stderr).toHaveBeenCalledWith(expect.stringContaining('WDA did not start'));
    expect(onPreparationFailure).not.toHaveBeenCalled();
  } finally {
    await session.stopAsync();
  }
});

it('an unconfirmed warm-up cleanup fails the session and its stop, and starts no runner', async () => {
  const failure = new WarmupCleanupError('Appium may still be running.');
  jest.mocked(warmWebDriverAgentAsync).mockRejectedValue(failure);
  const session = createSession();
  await session.prepareAsync();
  await until(() => onPreparationFailure.mock.calls.length > 0);
  expect(onPreparationFailure).toHaveBeenCalledWith(failure);
  await expect(session.stopAsync()).rejects.toMatchObject({
    errors: expect.arrayContaining([failure]),
  });
  expect(starts('prepare')).toHaveLength(0);
});

it('a confirmed shutdown of the default Simulator resolves a WDA-only cleanup failure', async () => {
  const failure = new WarmupCleanupError('WDA may still be running.', {
    webDriverAgentOnlyUdid: 'DUO',
  });
  jest.mocked(warmWebDriverAgentAsync).mockRejectedValue(failure);
  const session = createSession();
  await session.prepareAsync();
  await until(() => onPreparationFailure.mock.calls.length > 0);
  expect(onPreparationFailure).toHaveBeenCalledWith(failure);
  // The session still fails, but its stop is confirmed, so a job can start cold.
  await session.stopAsync();
  expect(shutdownSimulatorAsync).toHaveBeenCalledWith('DUO');
  expect(starts('prepare')).toHaveLength(0);
});

it('keeps a WDA-only cleanup failure when the default Simulator shutdown fails', async () => {
  const failure = new WarmupCleanupError('WDA may still be running.', {
    webDriverAgentOnlyUdid: 'DUO',
  });
  jest.mocked(warmWebDriverAgentAsync).mockRejectedValue(failure);
  const shutdownFailure = new Error('DUO did not shut down');
  jest
    .mocked(shutdownSimulatorAsync)
    .mockImplementation(async udid =>
      udid === 'DUO' ? Promise.reject(shutdownFailure) : undefined
    );
  const session = createSession();
  await session.prepareAsync();
  await until(() => onPreparationFailure.mock.calls.length > 0);
  await expect(session.stopAsync()).rejects.toMatchObject({
    errors: expect.arrayContaining([failure, shutdownFailure]),
  });
});

it.each([{ engine: 'appium' as const }, { engine: 'agent-device' as const }])(
  'a $engine claim on the default device keeps and waits for the WDA warm-up',
  async claim => {
    const warm = mockPendingWdaWarmup();
    const session = createSession();
    try {
      await session.prepareAsync();
      await until(() => warm.signal() !== undefined);
      await session.claimAsync(claim);
      let finished = false;
      const tools = session.prepareToolsAsync().then(() => {
        finished = true;
      });
      await new Promise(resolve => setImmediate(resolve));
      expect(finished).toBe(false);
      expect(warm.signal()?.aborted).toBe(false);
      warm.finish.resolve();
      await tools;
    } finally {
      warm.finish.resolve();
      await session.stopAsync();
    }
  }
);

it.each([
  { engine: 'serve-sim' as const },
  { engine: 'argent' as const },
  { engine: 'appium' as const, requestedDevice: 'PHONE18' },
  { engine: 'agent-device' as const, requestedDevice: 'PHONE18' },
])(
  'a claim that does not use WDA on the default device cancels the warm-up and waits for its cleanup: %o',
  async claim => {
    const cleanup = deferred();
    const warm = mockPendingWdaWarmup(cleanup.promise);
    const session = createSession();
    try {
      await session.prepareAsync();
      await until(() => warm.signal() !== undefined);
      await session.claimAsync(claim);
      expect(warm.signal()?.aborted).toBe(true);
      let finished = false;
      const tools = session.prepareToolsAsync().then(() => {
        finished = true;
      });
      await new Promise(resolve => setImmediate(resolve));
      expect(finished).toBe(false);
      cleanup.resolve();
      await tools;
      expect(onPreparationFailure).not.toHaveBeenCalled();
    } finally {
      cleanup.resolve();
      await session.stopAsync();
    }
  }
);

it('stop cancels the WDA warm-up and waits for its cleanup before shutting devices down', async () => {
  const cleanup = deferred();
  const warm = mockPendingWdaWarmup(cleanup.promise);
  const session = createSession();
  await session.prepareAsync();
  await until(() => warm.signal() !== undefined);
  let stopped = false;
  const stopping = session.stopAsync().then(() => {
    stopped = true;
  });
  await until(() => warm.signal()?.aborted === true);
  await new Promise(resolve => setImmediate(resolve));
  expect(stopped).toBe(false);
  expect(shutdownSimulatorAsync).not.toHaveBeenCalled();
  cleanup.resolve();
  await stopping;
  expect(shutdownSimulatorAsync).toHaveBeenCalledWith('DUO');
});

it.each([
  ['image warmup', { warmup: true }, undefined],
  ['EXPO_SIMULATOR_WARM_WDA=0', {}, '0'],
])('does not warm WDA during %s', async (_name, options, setting) => {
  if (setting !== undefined) {
    process.env.EXPO_SIMULATOR_WARM_WDA = setting;
  }
  const session = createWarmSimulatorSession({
    signal: controller.signal,
    throwIfStoppingAsync: async () => controller.signal.throwIfAborted(),
    onPreparationFailure,
    ...options,
  });
  try {
    await session.prepareAsync();
    await until(() => starts('prepare').length === 1);
    expect(warmWebDriverAgentAsync).not.toHaveBeenCalled();
  } finally {
    await session.stopAsync();
  }
});
