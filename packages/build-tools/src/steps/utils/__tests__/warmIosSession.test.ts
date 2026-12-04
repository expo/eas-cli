import { type bunyan } from '@expo/logger';
import fs from 'node:fs/promises';
import path from 'node:path';

import {
  claimWarmSimulatorAsync,
  prepareWarmSimulatorToolsAsync,
  stopWarmSimulatorAsync,
} from '../../../utils/warmSimulator';
import { readLocalEgressHandoffAsync } from '../localEgress';
import { runOnWarmIosSimulatorAsync } from '../warmDeviceSessionHost';
import { tryClaimWarmIosSessionAsync } from '../warmIosSession';

jest.mock('../../../utils/warmSimulator');
jest.mock('../localEgress');

const logger = { info: jest.fn(), warn: jest.fn() } as unknown as bunyan;
const env = { EAS_USE_WARM_SIMULATOR: '1' };
const bootUuid = 'boot-uuid-1';
const claim = {
  bootUuid,
  status: 'claimed' as const,
  device: { udid: 'UDID', name: 'iPhone 17' },
  server: {
    startupDevice: 'UDID',
    pid: 10,
    nativeStartTime: 'native-start',
    port: 3200,
    token: 'serve-token',
    url: 'http://127.0.0.1:3200',
  },
  controllerPid: 9,
  controllerStartTime: 'controller-start',
  agentDeviceStateDir: '/agent',
  argentEventLogPath: '/argent/events',
  preinstalledExpoGo: {
    udid: 'UDID',
    bundleIdentifier: 'host.exp.Exponent',
    shortVersion: '2.0',
    version: '1',
  },
};

beforeEach(() => {
  jest.resetAllMocks();
  jest.mocked(stopWarmSimulatorAsync).mockResolvedValue();
  jest.mocked(claimWarmSimulatorAsync).mockResolvedValue({ state: claim, bootUuid });
  jest.mocked(prepareWarmSimulatorToolsAsync).mockResolvedValue({ ...claim, toolsReady: true });
});
afterEach(() => jest.restoreAllMocks());

it('does not claim when the job does not use the warm Simulator', async () => {
  await expect(
    tryClaimWarmIosSessionAsync({ engine: 'serve-sim', env: {}, logger })
  ).resolves.toBeUndefined();
  expect(claimWarmSimulatorAsync).not.toHaveBeenCalled();
  expect(stopWarmSimulatorAsync).not.toHaveBeenCalled();
});

it('logs the wait before claiming and reuses bootUuid for prepareToolsAsync and stopAsync', async () => {
  const now = jest.spyOn(Date, 'now').mockReturnValue(1234);
  jest.mocked(claimWarmSimulatorAsync).mockImplementationOnce(async () => {
    expect(logger.info).toHaveBeenCalledWith('Waiting for the warm Simulator launcher.');
    now.mockReturnValue(5678);
    return { state: claim, bootUuid };
  });
  const session = await tryClaimWarmIosSessionAsync({
    engine: 'serve-sim',
    requestedDevice: 'iPhone 17',
    env,
    logger,
  });
  expect(claimWarmSimulatorAsync).toHaveBeenCalledWith({
    engine: 'serve-sim',
    requestedDevice: 'iPhone 17',
    env,
    logger,
    signal: undefined,
  });
  expect(jest.mocked(logger.info).mock.calls).toEqual([
    ['Waiting for the warm Simulator launcher.'],
    ['Claimed the warm Simulator iPhone 17 (UDID).'],
  ]);
  expect(session).toMatchObject({
    claimedAtMs: 5678,
    bootUuid,
    device: claim.device,
    server: { pid: 10, port: 3200, token: 'serve-token' },
    preinstalledExpoGo: {
      bundleIdentifier: 'host.exp.Exponent',
      shortVersion: '2.0',
      version: '1',
    },
  });
  await session!.prepareToolsAsync();
  expect(prepareWarmSimulatorToolsAsync).toHaveBeenCalledWith({ bootUuid, signal: undefined });
  expect(session!.tools).toBeUndefined();
  await session!.process.stopAsync();
  expect(stopWarmSimulatorAsync).toHaveBeenCalledWith(env, { bootUuid });
});

it('takes the preinstalled Expo Go that prepare-tools reports', async () => {
  const expoGo = {
    udid: 'UDID',
    bundleIdentifier: 'host.exp.Exponent',
    shortVersion: '3.0',
    version: '2',
  };
  jest
    .mocked(claimWarmSimulatorAsync)
    .mockResolvedValueOnce({ state: { ...claim, preinstalledExpoGo: undefined }, bootUuid });
  jest
    .mocked(prepareWarmSimulatorToolsAsync)
    .mockResolvedValueOnce({ ...claim, preinstalledExpoGo: expoGo, toolsReady: true });
  const session = await tryClaimWarmIosSessionAsync({ engine: 'serve-sim', env, logger });
  expect(session!.preinstalledExpoGo).toBeUndefined();
  await session!.prepareToolsAsync();
  expect(session!.preinstalledExpoGo).toEqual({
    bundleIdentifier: 'host.exp.Exponent',
    shortVersion: '3.0',
    version: '2',
  });
});

it('keeps the exact serve-sim version from the launcher claim', async () => {
  jest
    .mocked(claimWarmSimulatorAsync)
    .mockResolvedValueOnce({ state: { ...claim, serveSimVersion: '0.13.3' }, bootUuid });
  const session = await tryClaimWarmIosSessionAsync({ engine: 'serve-sim', env, logger });
  expect(session?.serveSimVersion).toBe('0.13.3');
});

it('stops warmup when the claim contains an invalid serve-sim version', async () => {
  jest
    .mocked(claimWarmSimulatorAsync)
    .mockResolvedValueOnce({ state: { ...claim, serveSimVersion: 'latest' }, bootUuid });
  await expect(
    tryClaimWarmIosSessionAsync({ engine: 'serve-sim', env, logger })
  ).resolves.toBeUndefined();
  expect(stopWarmSimulatorAsync).toHaveBeenCalledTimes(1);
});

it('reads the agent-device server after tool preparation', async () => {
  jest
    .spyOn(fs, 'readFile')
    .mockResolvedValue(JSON.stringify({ pid: 20, httpPort: 4310, token: 'agent-token' }));
  const session = await tryClaimWarmIosSessionAsync({ engine: 'agent-device', env, logger });
  await session!.prepareToolsAsync();
  expect(fs.readFile).toHaveBeenCalledWith(path.join('/agent', 'daemon.json'), 'utf8');
  expect(session!.tools).toEqual({ pid: 20, port: 4310, token: 'agent-token' });
});

it('uses the Argent identity validated by the launcher without scanning state files again', async () => {
  const tools = { pid: 30, port: 3201, token: 'argent-token' };
  const readDirectory = jest.spyOn(fs, 'readdir');
  const readFile = jest.spyOn(fs, 'readFile');
  jest
    .mocked(prepareWarmSimulatorToolsAsync)
    .mockResolvedValueOnce({ ...claim, tools, toolsReady: true });
  const session = await tryClaimWarmIosSessionAsync({ engine: 'argent', env, logger });
  await session?.prepareToolsAsync();
  expect(session?.tools).toEqual(tools);
  expect(readDirectory).not.toHaveBeenCalled();
  expect(readFile).not.toHaveBeenCalled();
});

it('rejects Argent preparation when the launcher returns no validated identity', async () => {
  const session = await tryClaimWarmIosSessionAsync({ engine: 'argent', env, logger });
  await expect(session?.prepareToolsAsync()).rejects.toThrow();
});

it.each([
  [
    'a failed claim',
    {},
    () => jest.mocked(claimWarmSimulatorAsync).mockRejectedValue(new Error('no session')),
  ],
  ['a job Simulator setting', { env: { ...env, SIMCTL_CHILD_FOO: '1' } }, () => {}],
  [
    'a local egress session',
    {},
    () => jest.mocked(readLocalEgressHandoffAsync).mockResolvedValue({ port: 1 } as never),
  ],
])('stops warmup and returns nothing for %s', async (_name, options, setup) => {
  setup();
  await expect(
    tryClaimWarmIosSessionAsync({ engine: 'serve-sim', env, logger, ...options })
  ).resolves.toBeUndefined();
  expect(stopWarmSimulatorAsync).toHaveBeenCalledTimes(1);
});

it('rejects when warmup cleanup cannot be confirmed', async () => {
  jest.mocked(claimWarmSimulatorAsync).mockRejectedValue(new Error('no session'));
  jest.mocked(stopWarmSimulatorAsync).mockRejectedValue(new Error('cleanup failed'));
  await expect(tryClaimWarmIosSessionAsync({ engine: 'serve-sim', env, logger })).rejects.toThrow(
    'cleanup failed'
  );
});

it('stops the claimed session once', async () => {
  const session = await tryClaimWarmIosSessionAsync({ engine: 'serve-sim', env, logger });
  await Promise.all([session!.process.stopAsync(), session!.process.stopAsync()]);
  expect(stopWarmSimulatorAsync).toHaveBeenCalledTimes(1);
});

it.each([
  ['serve-sim', 'serveSimVersion'],
  ['agent-device', 'agentDeviceVersion'],
  ['argent', 'argentVersion'],
] as const)(
  'reuses %s only when its recorded version matches the resolved request',
  async (engine, field) => {
    jest
      .mocked(claimWarmSimulatorAsync)
      .mockResolvedValue({ state: { ...claim, [field]: '1.2.3' }, bootUuid });
    await expect(
      tryClaimWarmIosSessionAsync({ engine, packageVersion: '1.2.3', env, logger })
    ).resolves.toBeDefined();
    expect(stopWarmSimulatorAsync).not.toHaveBeenCalled();
    await expect(
      tryClaimWarmIosSessionAsync({ engine, packageVersion: '1.2.4', env, logger })
    ).resolves.toBeUndefined();
    expect(stopWarmSimulatorAsync).toHaveBeenCalledTimes(1);
  }
);

it.each(['serve-sim', 'agent-device', 'argent'] as const)(
  'uses normal setup for %s when older claims omit its version',
  async engine => {
    await expect(
      tryClaimWarmIosSessionAsync({ engine, packageVersion: '1.2.3', env, logger })
    ).resolves.toBeUndefined();
    expect(stopWarmSimulatorAsync).toHaveBeenCalledTimes(1);
  }
);

it('accepts a resolved prerelease pin for matching warm adoption', async () => {
  jest.mocked(claimWarmSimulatorAsync).mockResolvedValueOnce({
    state: { ...claim, serveSimVersion: '0.13.4-beta.1+build.2' },
    bootUuid,
  });
  await expect(
    tryClaimWarmIosSessionAsync({
      engine: 'serve-sim',
      packageVersion: '0.13.4-beta.1+build.2',
      env,
      logger,
    })
  ).resolves.toMatchObject({ serveSimVersion: '0.13.4-beta.1+build.2' });
  expect(stopWarmSimulatorAsync).not.toHaveBeenCalled();
});

it('preserves exact build metadata through job resolution and warm claim', async () => {
  const version = '0.13.4-beta.1+build.2';
  jest
    .mocked(claimWarmSimulatorAsync)
    .mockResolvedValueOnce({ state: { ...claim, serveSimVersion: version }, bootUuid });
  const run = jest.fn(async (session, resolvedVersion) => {
    expect(session?.serveSimVersion).toBe(version);
    expect(resolvedVersion).toBe(version);
    return 'warm';
  });
  await expect(
    runOnWarmIosSimulatorAsync(
      { engine: 'serve-sim', packageVersion: `v${version}`, env, logger },
      run
    )
  ).resolves.toBe('warm');
  expect(run).toHaveBeenCalledTimes(1);
  expect(stopWarmSimulatorAsync).not.toHaveBeenCalled();
});
