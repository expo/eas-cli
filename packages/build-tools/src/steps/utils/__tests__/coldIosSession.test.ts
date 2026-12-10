import spawn from '@expo/turtle-spawn';
import fs from 'node:fs/promises';

import { IosSimulatorUtils } from '../../../utils/IosSimulatorUtils';
import { createColdIosSessionAsync } from '../coldIosSession';
import { spawnDetached } from '../remoteDeviceRunSession';
import { resolveServeSimVersionForLocalEgressAsync } from '../residentEgressSupport';

jest.mock('@expo/turtle-spawn');
jest.mock('../../../utils/IosSimulatorUtils');
jest.mock('../residentEgressSupport');
jest.mock('../remoteDeviceRunSession', () => ({
  fetchWebPreviewTurnArgsAsync: jest.fn(async () => []),
  findAvailablePortAsync: jest.fn(async () => 3200),
  spawnDetached: jest.fn(() => ({ stopAsync: jest.fn() })),
}));

const STATE_FILE = '/tmp/expo-simulator-startup.json';
const platform = Object.getOwnPropertyDescriptor(process, 'platform')!;
const logger = { info: jest.fn(), warn: jest.fn() } as any;

async function startServerAsync(signal?: AbortSignal) {
  const server = await createColdIosSessionAsync({} as any, { env: {}, logger });
  return await server.startAsync({
    command: 'serve-sim',
    args: [],
    env: {},
    logger,
    secrets: [],
    stopGracePeriodMs: 1000,
    signal,
  });
}

beforeEach(async () => {
  jest.mocked(spawn).mockResolvedValue({ stdout: 'current-boot\n' } as never);
  Object.defineProperty(process, 'platform', { value: 'darwin' });
  await fs.mkdir('/tmp', { recursive: true });
  await fs.writeFile(STATE_FILE, JSON.stringify({ status: 'stopping' }));
});
afterEach(() => {
  Object.defineProperty(process, 'platform', platform);
});

it('starts serve-sim only after warm Simulator cleanup finished', async () => {
  const starting = startServerAsync();
  await new Promise(resolve => setTimeout(resolve, 600));
  expect(spawnDetached).not.toHaveBeenCalled();
  await fs.writeFile(STATE_FILE, JSON.stringify({ status: 'disabled', bootUuid: 'current-boot' }));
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

it.each(['iosSimulatorUdid', 'attachedUdid'] as const)(
  'starts the known resident device in pass-through after warm cleanup (%s)',
  async target => {
    const udid = '01010101-0202-0303-0404-050505050505';
    await fs.writeFile(
      STATE_FILE,
      JSON.stringify({
        status: 'disabled',
        bootUuid: 'current-boot',
        residentEgress: true,
        server: { startupDevice: udid },
        serveSimVersion: '0.20.0',
      })
    );
    const env = { EAS_USE_WARM_SIMULATOR: '1' };
    const server = await createColdIosSessionAsync({} as any, {
      env,
      logger,
      [target]: udid,
    });
    expect(server.serveSimVersion).toBe('0.20.0');
    await server.startAsync({
      command: 'serve-sim',
      args: ['--single-device', udid],
      env,
      logger,
      secrets: [],
      stopGracePeriodMs: 1000,
    });
    expect(spawnDetached).toHaveBeenCalledWith(
      expect.objectContaining({ args: ['--single-device', udid, '--disable', 'egressGuard'] })
    );
  }
);

it.each(['Booted', 'Shutdown'] as const)(
  'checks the recorded release before attaching local egress to a %s device',
  async state => {
    const udid = '01010101-0202-0303-0404-050505050505';
    await fs.writeFile(
      STATE_FILE,
      JSON.stringify({
        status: 'disabled',
        bootUuid: 'current-boot',
        residentEgress: true,
        server: { startupDevice: udid },
        serveSimVersion: '0.15.0',
      })
    );
    const env = { EAS_USE_WARM_SIMULATOR: '1' };
    jest.mocked(resolveServeSimVersionForLocalEgressAsync).mockResolvedValueOnce('0.15.0');
    jest.mocked(IosSimulatorUtils.getDeviceAsync).mockResolvedValueOnce({ state } as never);
    const server = await createColdIosSessionAsync({} as any, {
      env,
      logger,
      attachedUdid: udid,
      localEgress: true,
    });
    expect(server.serveSimVersion).toBe('0.15.0');
    expect(resolveServeSimVersionForLocalEgressAsync).toHaveBeenCalledWith('0.15.0', {
      env,
      signal: undefined,
    });
    const args = ['--single-device', udid, '--enable', 'egressGuard'];
    const started = server.startAsync({
      command: 'serve-sim',
      args,
      env,
      logger,
      secrets: [],
      stopGracePeriodMs: 1000,
    });
    if (state === 'Booted') {
      await started;
      expect(spawnDetached).toHaveBeenCalledWith(expect.objectContaining({ args }));
    } else {
      await expect(started).rejects.toThrow(
        'Rerun the Simulator startup step, then retry the preview.'
      );
      expect(spawnDetached).not.toHaveBeenCalled();
    }
  }
);
