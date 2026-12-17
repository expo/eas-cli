import { type bunyan } from '@expo/logger';
import spawn from '@expo/turtle-spawn';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';

import { runSimulatorLauncherAsync, stopWarmSimulatorAsync } from '../../../utils/warmSimulator';
import { readLocalEgressHandoffAsync } from '../localEgress';
import { runOnWarmIosSimulatorAsync } from '../warmDeviceSessionHost';
import { followWarmLog } from '../warmLogReader';
import { tryClaimWarmIosSessionAsync } from '../warmIosSession';

jest.mock('@expo/turtle-spawn');
jest.mock('../../../utils/warmSimulator');
jest.mock('../localEgress');
jest.mock('../warmLogReader');

const logger = { info: jest.fn(), warn: jest.fn() } as unknown as bunyan;
const previewLogger = { info: jest.fn(), warn: jest.fn() } as unknown as bunyan;
const env = { EAS_USE_WARM_SIMULATOR: '1' };
const claim = {
  status: 'claimed',
  device: { udid: 'UDID', name: 'iPhone 17' },
  server: { pid: 10, port: 3200, token: 'serve-token', url: 'http://127.0.0.1:3200' },
  agentDeviceStateDir: '/agent',
  argentEventLogPath: '/argent/events',
  serveSimLogPath: '/logs/serve-sim.log',
  preinstalledExpoGo: { bundleIdentifier: 'host.exp.Exponent', shortVersion: '2.0', version: '1' },
};

beforeEach(() => {
  jest.resetAllMocks();
  jest.mocked(stopWarmSimulatorAsync).mockResolvedValue();
  jest
    .mocked(runSimulatorLauncherAsync)
    .mockImplementation(async ([command]) => (command === 'claim' ? JSON.stringify(claim) : '{}'));
});
afterEach(() => jest.restoreAllMocks());

it('does not claim when the job does not use the warm Simulator', async () => {
  await expect(
    tryClaimWarmIosSessionAsync({ engine: 'serve-sim', env: {}, logger })
  ).resolves.toBeUndefined();
  expect(runSimulatorLauncherAsync).not.toHaveBeenCalled();
  expect(stopWarmSimulatorAsync).not.toHaveBeenCalled();
});

it('logs the wait before claiming, without logging the private launcher record', async () => {
  const now = jest.spyOn(Date, 'now').mockReturnValue(1234);
  jest.mocked(runSimulatorLauncherAsync).mockImplementationOnce(async () => {
    expect(logger.info).toHaveBeenCalledWith('Waiting for the warm Simulator launcher.');
    now.mockReturnValue(5678);
    return JSON.stringify(claim);
  });
  const session = await tryClaimWarmIosSessionAsync({
    engine: 'serve-sim',
    requestedDevice: 'iPhone 17',
    env,
    logger,
  });
  expect(runSimulatorLauncherAsync).toHaveBeenCalledWith(['claim', 'serve-sim', 'iPhone 17'], {
    env,
    signal: undefined,
  });
  expect(jest.mocked(logger.info).mock.calls).toEqual([
    ['Waiting for the warm Simulator launcher.'],
    ['Claimed the warm Simulator iPhone 17 (UDID).'],
  ]);
  expect(session).toMatchObject({
    claimedAtMs: 5678,
    device: claim.device,
    server: { pid: 10, port: 3200, token: 'serve-token' },
    preinstalledExpoGo: claim.preinstalledExpoGo,
  });
  await session!.prepareToolsAsync();
  expect(runSimulatorLauncherAsync).toHaveBeenLastCalledWith(['prepare-tools'], {
    env,
    signal: undefined,
  });
  expect(session!.tools).toBeUndefined();
});

it('takes the preinstalled Expo Go that prepare-tools reports', async () => {
  const expoGo = { bundleIdentifier: 'host.exp.Exponent', shortVersion: '3.0', version: '2' };
  jest
    .mocked(runSimulatorLauncherAsync)
    .mockImplementation(async ([command]) =>
      command === 'claim'
        ? JSON.stringify({ ...claim, preinstalledExpoGo: undefined })
        : JSON.stringify({ preinstalledExpoGo: expoGo })
    );
  const session = await tryClaimWarmIosSessionAsync({ engine: 'serve-sim', env, logger });
  expect(session!.preinstalledExpoGo).toBeUndefined();
  await session!.prepareToolsAsync();
  expect(session!.preinstalledExpoGo).toEqual(expoGo);
});

it('keeps the exact serve-sim version from the launcher claim', async () => {
  jest
    .mocked(runSimulatorLauncherAsync)
    .mockResolvedValueOnce(JSON.stringify({ ...claim, serveSimVersion: '0.13.3' }));
  const session = await tryClaimWarmIosSessionAsync({ engine: 'serve-sim', env, logger });
  expect(session?.serveSimVersion).toBe('0.13.3');
});

it('stops warmup when the claim contains an invalid serve-sim version', async () => {
  jest
    .mocked(runSimulatorLauncherAsync)
    .mockResolvedValueOnce(JSON.stringify({ ...claim, serveSimVersion: 'latest' }));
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

it.each([undefined, '1.2.3'])(
  'lets the launcher refresh agent-device from %s and verifies the daemon after adoption',
  async agentDeviceVersion => {
    const packageVersion = '1.2.4';
    jest.mocked(runSimulatorLauncherAsync).mockResolvedValueOnce(
      JSON.stringify({
        ...claim,
        agentDeviceVersion,
        requestedAgentDeviceVersion: packageVersion,
      })
    );
    jest.spyOn(fs, 'readFile').mockResolvedValue(
      JSON.stringify({
        pid: 20,
        httpPort: 4310,
        token: 'agent-token',
        version: packageVersion,
      })
    );
    const session = await tryClaimWarmIosSessionAsync({
      engine: 'agent-device',
      packageVersion,
      env,
      logger,
    });
    expect(runSimulatorLauncherAsync).toHaveBeenCalledWith(['claim', 'agent-device'], {
      env: { ...env, EXPO_SIMULATOR_REQUESTED_AGENT_DEVICE_VERSION: packageVersion },
      signal: undefined,
    });
    await session!.prepareToolsAsync();
    expect(session?.agentDeviceVersion).toBe(packageVersion);
    expect(session?.tools?.port).toBe(4310);
    expect(stopWarmSimulatorAsync).not.toHaveBeenCalled();
  }
);

it.each([undefined, '1.2.3'])(
  'rejects a prepared daemon with version %s despite a matching claim',
  async version => {
    const packageVersion = '1.2.4';
    jest
      .mocked(runSimulatorLauncherAsync)
      .mockResolvedValueOnce(JSON.stringify({ ...claim, agentDeviceVersion: packageVersion }));
    jest.spyOn(fs, 'readFile').mockResolvedValue(
      JSON.stringify({
        pid: 20,
        httpPort: 4310,
        token: 'agent-token',
        version,
      })
    );
    const session = await tryClaimWarmIosSessionAsync({
      engine: 'agent-device',
      packageVersion,
      env,
      logger,
    });
    await expect(session!.prepareToolsAsync()).rejects.toThrow('does not match');
    expect(session?.tools).toBeUndefined();
  }
);

it('uses the Argent identity validated by the launcher without scanning state files again', async () => {
  const tools = { pid: 30, port: 3201, token: 'argent-token' };
  const readDirectory = jest.spyOn(fs, 'readdir');
  const readFile = jest.spyOn(fs, 'readFile');
  jest
    .mocked(runSimulatorLauncherAsync)
    .mockImplementation(async ([command]) =>
      JSON.stringify(command === 'claim' ? claim : { tools })
    );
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
    () => jest.mocked(runSimulatorLauncherAsync).mockRejectedValue(new Error('no session')),
  ],
  ['a job Simulator setting', { env: { ...env, SIMCTL_CHILD_FOO: '1' } }, () => {}],
  [
    'a local egress session',
    {},
    () => jest.mocked(readLocalEgressHandoffAsync).mockResolvedValue({ port: 1 } as never),
  ],
])('stops warmup and runs cold for %s', async (_name, options, setup) => {
  setup();
  const run = jest.fn();
  await runOnWarmIosSimulatorAsync({ engine: 'serve-sim', env, logger, ...options }, run);
  expect(run).toHaveBeenCalledWith(undefined, undefined);
  expect(stopWarmSimulatorAsync).toHaveBeenCalledTimes(1);
});

it('rejects when warmup cleanup cannot be confirmed', async () => {
  jest.mocked(runSimulatorLauncherAsync).mockRejectedValue(new Error('no session'));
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
      .mocked(runSimulatorLauncherAsync)
      .mockResolvedValue(JSON.stringify({ ...claim, [field]: '1.2.3' }));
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
  jest
    .mocked(runSimulatorLauncherAsync)
    .mockResolvedValue(JSON.stringify({ ...claim, serveSimVersion: '0.13.4-beta.1+build.2' }));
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

describe('agent-device with an older launcher pinned below npm latest', () => {
  const request = { engine: 'agent-device' as const, env, logger };
  const pin = '0.21.48';
  const latest = '0.22.5';

  beforeEach(() => {
    jest.mocked(spawn).mockResolvedValue({ stdout: JSON.stringify(latest) } as never);
    jest
      .mocked(runSimulatorLauncherAsync)
      .mockResolvedValueOnce(JSON.stringify({ ...claim, agentDeviceVersion: pin }));
  });

  it('keeps the managed pin without an npm lookup when the job omits the version', async () => {
    const run = jest.fn();
    await runOnWarmIosSimulatorAsync(
      {
        ...request,
        env: { ...env, EXPO_SIMULATOR_REQUESTED_AGENT_DEVICE_VERSION: latest },
      },
      run
    );
    expect(spawn).not.toHaveBeenCalled();
    expect(runSimulatorLauncherAsync).toHaveBeenCalledWith(['claim', 'agent-device'], {
      env,
      signal: undefined,
    });
    expect(stopWarmSimulatorAsync).not.toHaveBeenCalled();
    expect(run).toHaveBeenCalledWith(
      expect.objectContaining({ agentDeviceVersion: pin }),
      undefined
    );
  });

  it.each(['latest', '^0.22.0'])(
    'uses the exact version resolved from %s for the cold retry',
    async packageVersion => {
      const run = jest.fn();
      await runOnWarmIosSimulatorAsync({ ...request, packageVersion }, run);
      expect(spawn).toHaveBeenCalledTimes(1);
      expect(spawn).toHaveBeenCalledWith(
        'npm',
        expect.arrayContaining(['view', `agent-device@${packageVersion}`]),
        expect.anything()
      );
      expect(runSimulatorLauncherAsync).toHaveBeenCalledWith(['claim', 'agent-device'], {
        env: { ...env, EXPO_SIMULATOR_REQUESTED_AGENT_DEVICE_VERSION: latest },
        signal: undefined,
      });
      expect(stopWarmSimulatorAsync).toHaveBeenCalledTimes(1);
      expect(run).toHaveBeenCalledTimes(1);
      expect(run).toHaveBeenCalledWith(undefined, latest);
    }
  );
});

it('preserves exact build metadata through job resolution and warm claim', async () => {
  const version = '0.13.4-beta.1+build.2';
  jest
    .mocked(runSimulatorLauncherAsync)
    .mockResolvedValueOnce(JSON.stringify({ ...claim, serveSimVersion: version }));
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

it('stops warmup without claiming and runs cold with the raw spec for a tarball URL', async () => {
  const tarballUrl = 'https://artifacts.example.com/serve-sim.tgz?X-Amz-Signature=abc';
  const run = jest.fn(async () => 'cold');
  await expect(
    runOnWarmIosSimulatorAsync(
      { engine: 'serve-sim', packageVersion: tarballUrl, env, logger },
      run
    )
  ).resolves.toBe('cold');
  expect(runSimulatorLauncherAsync).not.toHaveBeenCalled();
  expect(stopWarmSimulatorAsync).toHaveBeenCalledTimes(1);
  expect(run).toHaveBeenCalledTimes(1);
  expect(run).toHaveBeenCalledWith(undefined, tarballUrl);
});

it('forwards only new warm server output and stops the reader when warm cleanup fails', async () => {
  const stopReader = jest.fn().mockResolvedValue(undefined);
  jest.mocked(followWarmLog).mockReturnValue({
    getOutput: () => 'server output',
    stopAsync: stopReader,
  });
  const session = await tryClaimWarmIosSessionAsync({
    engine: 'serve-sim',
    env: { ...env, HOME: '/Users/expo' },
    logger,
  });
  expect(followWarmLog).not.toHaveBeenCalled();
  session?.forwardServerLogs?.(previewLogger);
  expect(followWarmLog).toHaveBeenCalledWith(
    expect.objectContaining({
      logger: previewLogger,
      file: '/logs/serve-sim.log',
      secrets: ['serve-token'],
    })
  );
  expect(session?.process.getOutput()).toBe('server output');
  session?.redactLogs?.(['adoption-secret']);
  expect(jest.mocked(followWarmLog).mock.calls[0][0].secrets).toEqual([
    'serve-token',
    'adoption-secret',
  ]);
  jest.mocked(stopWarmSimulatorAsync).mockRejectedValue(new Error('cleanup failed'));
  await expect(session?.process.stopAsync()).rejects.toThrow('cleanup failed');
  expect(stopReader).toHaveBeenCalledTimes(1);
});

it('keeps the claimed Simulator when its server log reader cannot start', async () => {
  jest.mocked(followWarmLog).mockImplementation(() => {
    throw new Error('log unavailable');
  });
  const session = await tryClaimWarmIosSessionAsync({ engine: 'serve-sim', env, logger });
  session?.forwardServerLogs?.(previewLogger);
  expect(session?.server).toEqual({ pid: 10, port: 3200, token: 'serve-token' });
  expect(previewLogger.warn).toHaveBeenCalledWith(
    { err: new Error('log unavailable') },
    'Warm serve-sim logs are unavailable. The log file could not be opened.'
  );
  expect(stopWarmSimulatorAsync).not.toHaveBeenCalled();
});

it('does not open a server log reader once warm teardown has started', async () => {
  const session = await tryClaimWarmIosSessionAsync({ engine: 'serve-sim', env, logger });
  const stopping = session!.process.stopAsync();
  session!.forwardServerLogs!(previewLogger);
  await stopping;
  expect(followWarmLog).not.toHaveBeenCalled();
});

it.each([false, true])(
  'does not replace Simulator cleanup with a reader error (cleanup fails: %s)',
  async cleanupFails => {
    const stopReader = jest.fn().mockRejectedValue(new Error('reader drain failed'));
    jest.mocked(followWarmLog).mockReturnValue({
      getOutput: () => '',
      stopAsync: stopReader,
    });
    if (cleanupFails) {
      jest.mocked(stopWarmSimulatorAsync).mockRejectedValue(new Error('Simulator cleanup failed'));
    }
    const session = await tryClaimWarmIosSessionAsync({ engine: 'serve-sim', env, logger });
    session?.forwardServerLogs?.(previewLogger);
    if (cleanupFails) {
      await expect(session!.process.stopAsync()).rejects.toThrow('Simulator cleanup failed');
    } else {
      await expect(session!.process.stopAsync()).resolves.toBeUndefined();
    }
    expect(previewLogger.warn).toHaveBeenCalledWith(
      { err: new Error('reader drain failed') },
      'Could not stop forwarding warm Simulator server logs.'
    );
    expect(stopReader).toHaveBeenCalledTimes(1);
  }
);

it('forwards the shared VM startup log when an older launcher omits the log path', async () => {
  jest
    .mocked(runSimulatorLauncherAsync)
    .mockResolvedValue(JSON.stringify({ ...claim, serveSimLogPath: undefined }));
  const stopReader = jest.fn().mockResolvedValue(undefined);
  jest.mocked(followWarmLog).mockReturnValue({ getOutput: () => '', stopAsync: stopReader });
  const session = await tryClaimWarmIosSessionAsync({ engine: 'serve-sim', env, logger });
  session!.redactLogs?.(['adoption-secret']);
  session!.forwardServerLogs!(previewLogger);
  session!.forwardServerLogs!(previewLogger);
  expect(followWarmLog).toHaveBeenCalledTimes(1);
  expect(followWarmLog).toHaveBeenCalledWith({
    file: path.join(os.homedir(), 'Library', 'Logs', 'vm-tools.log'),
    logger: previewLogger,
    secrets: ['serve-token', 'adoption-secret'],
    sharedVmLog: true,
  });
  expect(previewLogger.info).toHaveBeenCalledWith(
    'Forwarding serve-sim diagnostics from the shared VM startup log (vm-tools.log).'
  );
  expect(stopWarmSimulatorAsync).not.toHaveBeenCalled();
  await session!.process.stopAsync();
  expect(stopReader).toHaveBeenCalledTimes(1);
});

it.each([
  {
    source: 'dedicated',
    serveSimLogPath: '/logs/serve-sim.log',
    file: '/logs/serve-sim.log',
    warning: 'Warm serve-sim logs are unavailable. The log file could not be opened.',
  },
  {
    source: 'shared',
    serveSimLogPath: undefined,
    file: path.join(os.homedir(), 'Library', 'Logs', 'vm-tools.log'),
    warning: 'Warm serve-sim logs are unavailable. The shared VM startup log could not be opened.',
  },
])('warns when the selected $source log is missing', async ({ serveSimLogPath, file, warning }) => {
  jest
    .mocked(runSimulatorLauncherAsync)
    .mockResolvedValue(JSON.stringify({ ...claim, serveSimLogPath }));
  const missingLog = Object.assign(new Error('file missing'), { code: 'ENOENT' });
  jest.mocked(followWarmLog).mockImplementation(() => {
    throw missingLog;
  });
  const session = await tryClaimWarmIosSessionAsync({ engine: 'serve-sim', env, logger });
  session!.forwardServerLogs!(previewLogger);
  expect(jest.mocked(followWarmLog).mock.calls.map(([{ file }]) => file)).toEqual([file]);
  expect(previewLogger.warn).toHaveBeenCalledWith({ err: missingLog }, warning);
  expect(stopWarmSimulatorAsync).not.toHaveBeenCalled();
});
