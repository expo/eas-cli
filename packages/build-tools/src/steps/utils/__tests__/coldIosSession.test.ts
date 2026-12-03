import { stopForColdStartAsync } from '@expo/simulator-launcher';
import spawn from '@expo/turtle-spawn';
import fs from 'node:fs/promises';

import { createColdIosSessionAsync } from '../coldIosSession';
import { spawnDetached } from '../remoteDeviceRunSession';

jest.mock('@expo/turtle-spawn');
jest.mock('@expo/simulator-launcher', () => ({ stopForColdStartAsync: jest.fn() }));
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

it('starts cold serve-sim after the force attempt and never starts a cancelled caller', async () => {
  let finish!: (warning: string) => void;
  jest.mocked(stopForColdStartAsync).mockReturnValueOnce(
    new Promise(resolve => {
      finish = resolve;
    })
  );
  const stderr = jest.spyOn(process.stderr, 'write').mockReturnValue(true);
  const controller = new AbortController();
  const starting = startServerAsync();
  const cancelled = startServerAsync(controller.signal);
  try {
    await new Promise(resolve => setImmediate(resolve));
    expect(stopForColdStartAsync).toHaveBeenCalledTimes(1);
    expect(spawnDetached).not.toHaveBeenCalled();
    controller.abort(new Error('cancelled'));
    await expect(cancelled).rejects.toThrow('cancelled');
    expect(spawnDetached).not.toHaveBeenCalled();

    finish('Sent SIGKILL to 1 of the recorded processes.');
    await starting;
    expect(spawnDetached).toHaveBeenCalledTimes(1);
    expect(stderr).toHaveBeenCalledWith(
      expect.stringContaining('Attempting cold Simulator startup.')
    );
  } finally {
    controller.abort(new Error('cancelled'));
    finish('Cleanup finished');
    await Promise.allSettled([starting, cancelled]);
    stderr.mockRestore();
  }
});
