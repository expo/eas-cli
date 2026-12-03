import spawn from '@expo/turtle-spawn';
import fs from 'node:fs/promises';

import { createColdIosSessionAsync } from '../coldIosSession';
import { spawnDetached } from '../remoteDeviceRunSession';
import { IosSimulatorUtils } from '../../../utils/IosSimulatorUtils';
import { readLocalEgressHandoffAsync } from '../localEgress';
import {
  resolveLocalEgressServeSimBootEnvironmentAsync,
  startLocalEgressGuardRelayAsync,
} from '../localEgressGuard';
import { runSimulatorLauncherAsync, stopWarmSimulatorAsync } from '../../../utils/warmSimulator';
import { WarmSessionAdoptionError, runOnWarmIosSimulatorAsync } from '../warmDeviceSessionHost';

jest.mock('@expo/turtle-spawn');
jest.mock('node:fs/promises', () => ({ readFile: jest.fn() }));
jest.mock('../../../utils/IosSimulatorUtils');
jest.mock('../../../utils/warmSimulator');
jest.mock('../localEgressGuard');
jest.mock('../localEgress', () => ({
  ...jest.requireActual('../localEgress'),
  readLocalEgressHandoffAsync: jest.fn(),
}));
jest.mock('../remoteDeviceRunSession', () => ({
  fetchWebPreviewTurnArgsAsync: jest.fn(async () => []),
  findAvailablePortAsync: jest.fn(async () => 3200),
  spawnDetached: jest.fn(() => ({ stopAsync: jest.fn() })),
}));

function setWarmupState(state: Record<string, unknown>) {
  jest.mocked(fs.readFile).mockResolvedValue(JSON.stringify(state));
}
const platform = Object.getOwnPropertyDescriptor(process, 'platform')!;
const logger = { info: jest.fn(), warn: jest.fn() } as any;

const UDID = '00000000-0000-4000-8000-000000000001';
const residentEnv = { EAS_USE_WARM_SIMULATOR: '1', SERVE_SIM_RESIDENT_EGRESS_VERSION: '0.20.0' };
const handoff = {
  port: 8899,
  url: 'https://tunnel.example',
  token: 'secret',
  fingerprint: 'fingerprint',
};

async function startServerAsync(
  signal?: AbortSignal,
  env: NodeJS.ProcessEnv = {},
  options: Partial<Parameters<typeof createColdIosSessionAsync>[1]> = {}
) {
  const server = await createColdIosSessionAsync({} as any, {
    env,
    logger,
    iosSimulatorUdid: UDID,
    signal,
    ...options,
  });
  return await server.startAsync({
    command: 'serve-sim',
    args: [UDID, '--require-token'],
    env,
    logger,
    secrets: [],
    stopGracePeriodMs: 1000,
    signal,
  });
}

beforeEach(() => {
  jest.mocked(stopWarmSimulatorAsync).mockResolvedValue(undefined);
  jest.mocked(runSimulatorLauncherAsync).mockResolvedValue(
    JSON.stringify({
      serveSimVersion: '0.20.0',
      residentEgress: true,
      agentDeviceVersion: '1.0.0',
      device: { udid: UDID, name: 'iPhone 17' },
      server: { pid: 10, port: 3200, token: 'test-token' },
      agentDeviceStateDir: '/agent',
      argentEventLogPath: '/argent/events',
    })
  );
  jest.mocked(readLocalEgressHandoffAsync).mockResolvedValue(null);
  jest.mocked(IosSimulatorUtils.getDeviceAsync).mockResolvedValue({ state: 'Shutdown' } as never);
  jest.mocked(spawn).mockImplementation(
    (_command, args) =>
      Promise.resolve({
        stdout: args?.includes('--egress-guard-support') ? 'resident-egress-v1' : 'current-boot\n',
      }) as ReturnType<typeof spawn>
  );
  Object.defineProperty(process, 'platform', { value: 'darwin' });
  setWarmupState({ status: 'stopping' });
});
afterEach(() => {
  Object.defineProperty(process, 'platform', platform);
});

it('starts serve-sim only after warm Simulator cleanup finished', async () => {
  const starting = startServerAsync();
  await new Promise(resolve => setTimeout(resolve, 600));
  expect(spawnDetached).not.toHaveBeenCalled();
  expect(IosSimulatorUtils.getDeviceAsync).not.toHaveBeenCalled();
  setWarmupState({ status: 'disabled', bootUuid: 'current-boot' });
  await starting;
  expect(spawnDetached).toHaveBeenCalledTimes(1);
});

it('does not start serve-sim when the job is cancelled while cleanup runs', async () => {
  const controller = new AbortController();
  const starting = startServerAsync(controller.signal);
  // Cleanup is still running; the cancellation alone must end the wait.
  controller.abort(new Error('cancelled'));
  await expect(starting).rejects.toThrow('cancelled');
  expect(spawnDetached).not.toHaveBeenCalled();
});

it.each([undefined, UDID])('preserves ordinary attach with device selection %s', async target => {
  await startServerAsync(undefined, residentEnv, {
    iosSimulatorUdid: target,
    packageVersion: '0.14.0',
  });
  expect(spawnDetached).toHaveBeenCalledWith(
    expect.objectContaining({ args: [UDID, '--require-token'] })
  );
  expect(spawn).not.toHaveBeenCalled();
  expect(IosSimulatorUtils.getDeviceAsync).not.toHaveBeenCalled();
});

it.each([{}, { recoverResidentEgress: true }, { packageVersion: '0.20.0' }])(
  'uses the configured CLI and boot proxy for cold egress with options %j',
  async options => {
    await startServerAsync(undefined, residentEnv, {
      ...options,
      localEgress: handoff,
    });
    expect(spawn).toHaveBeenCalledWith(
      'npx',
      ['--yes', '@expo/serve-sim@0.20.0', '--egress-guard-support'],
      expect.anything()
    );
    expect(spawnDetached).toHaveBeenCalledWith(
      expect.objectContaining({
        args: [UDID, '--require-token', '--enable', 'egressGuard'],
        env: expect.objectContaining({ SIMCTL_CHILD_HTTP_PROXY: expect.stringContaining(':8899') }),
      })
    );
    expect(IosSimulatorUtils.getDeviceAsync).not.toHaveBeenCalled();
  }
);

it('preserves attaching to a Simulator prepared by the legacy boot step', async () => {
  await startServerAsync(undefined, residentEnv, {
    iosSimulatorUdid: undefined,
    localEgress: handoff,
  });
  expect(spawnDetached).toHaveBeenCalled();
  expect(spawn).not.toHaveBeenCalled();
  expect(resolveLocalEgressServeSimBootEnvironmentAsync).not.toHaveBeenCalled();
});

it.each([
  [{}, { recoverResidentEgress: true, localEgress: handoff }, 'SERVE_SIM_RESIDENT_EGRESS_VERSION'],
  [
    residentEnv,
    { recoverResidentEgress: true, localEgress: handoff, iosSimulatorUdid: undefined },
    'explicit Simulator',
  ],
  [
    residentEnv,
    { recoverResidentEgress: true, localEgress: handoff, packageVersion: '0.14.0' },
    'version differs',
  ],
] as const)('refuses incompatible local egress before startup: %s', async (env, opts, message) => {
  await expect(startServerAsync(undefined, env, opts)).rejects.toThrow(message);
  expect(spawnDetached).not.toHaveBeenCalled();
  expect(spawn).not.toHaveBeenCalled();
});

it('does not boot after an incompatible CLI probe', async () => {
  jest.mocked(spawn).mockResolvedValueOnce({ stdout: 'old-cli' } as never);
  await expect(
    startServerAsync(undefined, residentEnv, { recoverResidentEgress: true, localEgress: handoff })
  ).rejects.toThrow('does not support resident egress');
  expect(spawnDetached).not.toHaveBeenCalled();
});

it.each([undefined, '1'])(
  'uses explicit pass-through for a retired device (warm flag: %s)',
  async warm => {
    setWarmupState({
      status: 'disabled',
      bootUuid: 'current-boot',
      residentEgress: true,
      serveSimVersion: '0.20.0',
      device: { udid: UDID },
    });
    await startServerAsync(undefined, {
      SERVE_SIM_RESIDENT_EGRESS_VERSION: '0.20.0',
      EAS_USE_WARM_SIMULATOR: warm,
    });
    expect(spawnDetached).toHaveBeenCalledWith(
      expect.objectContaining({ args: [UDID, '--require-token', '--disable', 'egressGuard'] })
    );
  }
);

it('refuses another serve-sim selector for a verified retired resident device', async () => {
  await fs.writeFile(
    STATE_FILE,
    JSON.stringify({
      status: 'disabled',
      bootUuid: 'current-boot',
      residentEgress: true,
      serveSimVersion: '0.20.0',
      device: { udid: UDID },
    })
  );
  await expect(
    startServerAsync(undefined, residentEnv, { localEgress: handoff, packageVersion: 'latest' })
  ).rejects.toThrow('version differs');
  expect(resolveLocalEgressServeSimBootEnvironmentAsync).not.toHaveBeenCalled();
  expect(spawnDetached).not.toHaveBeenCalled();
});

it('preserves cancellation during CLI probing', async () => {
  const controller = new AbortController();
  const stopped = new Error('Job stopped');
  jest.mocked(spawn).mockImplementationOnce(() => {
    controller.abort(stopped);
    return Promise.reject(new Error('Spawn aborted')) as ReturnType<typeof spawn>;
  });
  await expect(
    startServerAsync(controller.signal, residentEnv, {
      recoverResidentEgress: true,
      localEgress: handoff,
    })
  ).rejects.toBe(stopped);
  expect(spawnDetached).not.toHaveBeenCalled();
});

it('retries the same warmed device with explicit pass-through after stopping it', async () => {
  await runOnWarmIosSimulatorAsync(
    { engine: 'agent-device', env: residentEnv, logger },
    async (warm, _packageVersion, residentFallbackDevice) => {
      if (warm) {
        throw new WarmSessionAdoptionError();
      }
      expect(stopWarmSimulatorAsync).toHaveBeenCalledTimes(1);
      expect(residentFallbackDevice).toBe(UDID);
      return startServerAsync(undefined, residentEnv, {
        iosSimulatorUdid: residentFallbackDevice,
        recoverResidentEgress: true,
      });
    }
  );
  expect(spawnDetached).toHaveBeenCalledWith(
    expect.objectContaining({ args: [UDID, '--require-token', '--disable', 'egressGuard'] })
  );
});

it('does not start an attached legacy preview if its Simulator stopped', async () => {
  await expect(
    startServerAsync(
      undefined,
      { EAS_USE_WARM_SIMULATOR: '1' },
      {
        iosSimulatorUdid: undefined,
        attachedEgressUdid: UDID,
        localEgress: handoff,
      }
    )
  ).rejects.toThrow('stopped before the preview could attach');
  expect(spawnDetached).not.toHaveBeenCalled();
  expect(spawn).not.toHaveBeenCalled();
});

it.each([{ state: 'Booted' }, null])(
  'does not start the legacy guard with a different version when shutdown is unconfirmed (%j)',
  async device => {
    jest.mocked(IosSimulatorUtils.getDeviceAsync).mockResolvedValueOnce(device as never);
    jest
      .mocked(resolveLocalEgressServeSimBootEnvironmentAsync)
      .mockResolvedValueOnce({ SERVE_SIM_ADDITIONAL_DYLIBS: '/test/legacy-guard.dylib' });
    await expect(
      startServerAsync(undefined, residentEnv, { localEgress: handoff, packageVersion: 'latest' })
    ).rejects.toThrow('Use package_version 0.20.0');
    expect(spawn).not.toHaveBeenCalled();
    expect(spawnDetached).not.toHaveBeenCalled();
    expect(startLocalEgressGuardRelayAsync).not.toHaveBeenCalled();
  }
);

it.each(['Shutdown', 'Booted'])(
  'preserves legacy guard setup on a %s Simulator without a resident pin',
  async state => {
    jest.mocked(IosSimulatorUtils.getDeviceAsync).mockResolvedValueOnce({ state } as never);
    const legacyBootEnv = { SERVE_SIM_ADDITIONAL_DYLIBS: '/test/legacy-guard.dylib' };
    jest.mocked(resolveLocalEgressServeSimBootEnvironmentAsync).mockResolvedValue(legacyBootEnv);
    await startServerAsync(undefined, { EAS_USE_WARM_SIMULATOR: '1' }, { localEgress: handoff });
    if (state === 'Booted') {
      expect(spawn).toHaveBeenCalledWith('xcrun', ['simctl', 'shutdown', UDID], expect.anything());
    } else {
      expect(spawn).not.toHaveBeenCalled();
    }
    expect(startLocalEgressGuardRelayAsync).toHaveBeenCalledTimes(1);
    expect(spawnDetached).toHaveBeenCalledWith(
      expect.objectContaining({
        args: [UDID, '--require-token'],
        env: expect.objectContaining(legacyBootEnv),
      })
    );
  }
);

it('appends the Argent bootstrap to the legacy guard for an owned cold boot', async () => {
  jest.mocked(resolveLocalEgressServeSimBootEnvironmentAsync).mockResolvedValue({
    SERVE_SIM_ADDITIONAL_DYLIBS: '/guard.dylib',
    SIMCTL_CHILD_HTTP_PROXY: 'http://localhost:8899',
  });
  await startServerAsync(
    undefined,
    { EAS_USE_WARM_SIMULATOR: '1' },
    {
      localEgress: handoff,
      bootLibraries: ['/argent/bootstrap.dylib'],
    }
  );
  expect(spawnDetached).toHaveBeenCalledWith(
    expect.objectContaining({
      env: expect.objectContaining({
        SERVE_SIM_ADDITIONAL_DYLIBS: '/guard.dylib:/argent/bootstrap.dylib',
        SIMCTL_CHILD_HTTP_PROXY: 'http://localhost:8899',
      }),
    })
  );
});

it('recovers resident Argent on the same device and includes its bootstrap in a pass-through boot', async () => {
  const run = jest.fn(async (warm, _version, udid) => {
    expect(warm).toBeUndefined();
    expect(udid).toBe(UDID);
    expect(stopWarmSimulatorAsync).toHaveBeenCalledTimes(1);
    return await startServerAsync(undefined, residentEnv, {
      iosSimulatorUdid: udid,
      recoverResidentEgress: true,
      bootLibraries: ['/argent/bootstrap.dylib'],
    });
  });
  await runOnWarmIosSimulatorAsync({ engine: 'argent', env: residentEnv, logger }, run);
  expect(run).toHaveBeenCalledTimes(1);
  expect(spawnDetached).toHaveBeenCalledWith(
    expect.objectContaining({
      args: [UDID, '--require-token', '--disable', 'egressGuard'],
      env: expect.objectContaining({ SERVE_SIM_ADDITIONAL_DYLIBS: '/argent/bootstrap.dylib' }),
    })
  );
});

it('stops a compatible resident boot before falling back for only a tool version mismatch', async () => {
  const retry = jest.fn(async (_warm, _version, udid) => {
    expect(stopWarmSimulatorAsync).toHaveBeenCalledTimes(1);
    return udid;
  });
  await expect(
    runOnWarmIosSimulatorAsync(
      { engine: 'agent-device', packageVersion: '2.0.0', env: residentEnv, logger },
      retry
    )
  ).resolves.toBe(UDID);
  expect(retry).toHaveBeenCalledTimes(1);
  expect(retry).toHaveBeenCalledWith(undefined, '2.0.0', UDID);
});

it.each([
  { bootUuid: 'current-boot', requestedDevice: undefined, expected: [undefined, undefined, UDID] },
  { bootUuid: 'previous-boot', requestedDevice: undefined, expected: [undefined, undefined] },
  { bootUuid: 'current-boot', requestedDevice: 'iPhone 18', expected: [undefined, undefined] },
])(
  'only retries the verified retired device for an implicit target (%j)',
  async ({ bootUuid, requestedDevice, expected }) => {
    jest.mocked(stopWarmSimulatorAsync).mockImplementationOnce(async () => {
      setWarmupState({
        status: 'disabled',
        bootUuid,
        residentEgress: true,
        serveSimVersion: '0.20.0',
        device: { udid: UDID },
      });
    });
    const run = jest.fn().mockResolvedValue(undefined);
    await runOnWarmIosSimulatorAsync(
      {
        engine: 'serve-sim',
        env: { ...residentEnv, SIMCTL_CHILD_HTTP_PROXY: 'http://localhost:8080' },
        logger,
        requestedDevice,
      },
      run
    );
    expect(runSimulatorLauncherAsync).not.toHaveBeenCalled();
    expect(stopWarmSimulatorAsync).toHaveBeenCalledTimes(1);
    expect(run).toHaveBeenCalledTimes(1);
    expect(run).toHaveBeenCalledWith(...expected);
  }
);
