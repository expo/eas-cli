import spawn from '@expo/turtle-spawn';
import fs from 'node:fs/promises';

import { waitForWarmSimulatorCleanupAsync } from '../warmSimulatorCleanup';

const STATE_FILE = '/tmp/expo-simulator-startup.json';
const STARTUP_SCRIPT = '/usr/local/share/vm-tools/startup.sh';
const platform = Object.getOwnPropertyDescriptor(process, 'platform')!;
jest.mock('@expo/turtle-spawn');

async function writeStateAsync(state: object): Promise<void> {
  await fs.mkdir('/tmp', { recursive: true });
  await fs.writeFile(STATE_FILE, JSON.stringify({ bootUuid: 'current-boot', ...state }));
}

beforeEach(() => {
  Object.defineProperty(process, 'platform', { value: 'darwin' });
  jest
    .mocked(spawn)
    .mockReset()
    .mockResolvedValue({ stdout: 'current-boot\n' } as never);
});
afterEach(() => {
  Object.defineProperty(process, 'platform', platform);
});

it('continues at once on a VM without warmup', async () => {
  await expect(waitForWarmSimulatorCleanupAsync({})).resolves.toBeUndefined();
  expect(spawn).not.toHaveBeenCalled();
});

it('ignores a previous boot cleanup record and reads the current boot only once', async () => {
  await writeStateAsync({ status: 'disabled', bootUuid: 'old-boot' });
  let finished = false;
  const waiting = waitForWarmSimulatorCleanupAsync({}, { pollMs: 5 }).then(() => {
    finished = true;
  });
  await new Promise(resolve => setTimeout(resolve, 30));
  expect(finished).toBe(false);
  await writeStateAsync({ status: 'disabled' });
  await waiting;
  expect(spawn).toHaveBeenCalledTimes(1);
});

it('does not accept a cleanup record without a boot ID', async () => {
  await writeStateAsync({ status: 'disabled', bootUuid: undefined });
  await expect(waitForWarmSimulatorCleanupAsync({}, { timeoutMs: 20, pollMs: 5 })).rejects.toThrow(
    'Warm Simulator cleanup did not finish'
  );
});

it.each(['failed', 'empty'])('fails closed when the current boot ID is %s', async mode => {
  await writeStateAsync({ status: 'disabled' });
  if (mode === 'failed') {
    jest.mocked(spawn).mockRejectedValueOnce(new Error('sysctl failed'));
  } else {
    jest.mocked(spawn).mockResolvedValueOnce({ stdout: '' } as never);
  }
  await expect(waitForWarmSimulatorCleanupAsync({})).rejects.toThrow();
});

it('waits for cleanup when warmup is installed but has not written state yet', async () => {
  await fs.mkdir('/usr/local/share/vm-tools', { recursive: true });
  await fs.writeFile(STARTUP_SCRIPT, '');
  let finished = false;
  const waiting = waitForWarmSimulatorCleanupAsync({}, { pollMs: 5 }).then(() => {
    finished = true;
  });
  await new Promise(resolve => setTimeout(resolve, 30));
  expect(finished).toBe(false);
  await writeStateAsync({ status: 'starting' });
  await new Promise(resolve => setTimeout(resolve, 30));
  expect(finished).toBe(false);
  await writeStateAsync({ status: 'disabled' });
  await waiting;
});

it('times out when installed warmup never writes state', async () => {
  await fs.mkdir('/usr/local/share/vm-tools', { recursive: true });
  await fs.writeFile(STARTUP_SCRIPT, '');
  await expect(waitForWarmSimulatorCleanupAsync({}, { timeoutMs: 20, pollMs: 5 })).rejects.toThrow(
    'Warm Simulator cleanup did not finish; the Simulator cannot be used.'
  );
});

it('waits until the launcher records that cleanup finished', async () => {
  await writeStateAsync({ status: 'ready' });
  let finished = false;
  const waiting = waitForWarmSimulatorCleanupAsync({}, { pollMs: 5 }).then(() => {
    finished = true;
  });
  await new Promise(resolve => setTimeout(resolve, 30));
  expect(finished).toBe(false);
  await writeStateAsync({ status: 'stopping' });
  await new Promise(resolve => setTimeout(resolve, 30));
  expect(finished).toBe(false);
  await writeStateAsync({ status: 'disabled' });
  await waiting;
  expect(finished).toBe(true);
});

it('fails with the recorded error when cleanup does not finish in time', async () => {
  await writeStateAsync({ status: 'stopping', error: 'serve-sim did not exit' });
  await expect(waitForWarmSimulatorCleanupAsync({}, { timeoutMs: 20, pollMs: 5 })).rejects.toThrow(
    'Warm Simulator cleanup did not finish (serve-sim did not exit); the Simulator cannot be used.'
  );
});

it('stops waiting when the job is cancelled', async () => {
  await writeStateAsync({ status: 'stopping' });
  const controller = new AbortController();
  const waiting = waitForWarmSimulatorCleanupAsync({}, { pollMs: 5, signal: controller.signal });
  controller.abort(new Error('cancelled'));
  await expect(waiting).rejects.toThrow('cancelled');
});

it('rejects immediately when already aborted', async () => {
  await writeStateAsync({ status: 'disabled' });
  const controller = new AbortController();
  controller.abort(new Error('already cancelled'));
  await expect(
    waitForWarmSimulatorCleanupAsync({}, { pollMs: 5, signal: controller.signal })
  ).rejects.toThrow('already cancelled');
  expect(spawn).not.toHaveBeenCalled();
});

it('stops waiting mid-poll when cancelled', async () => {
  await writeStateAsync({ status: 'stopping' });
  const controller = new AbortController();
  const waiting = waitForWarmSimulatorCleanupAsync(
    {},
    { timeoutMs: 10_000, pollMs: 5_000, signal: controller.signal }
  );
  await new Promise(resolve => setTimeout(resolve, 20));
  controller.abort(new Error('cancelled mid-poll'));
  await expect(waiting).rejects.toThrow('cancelled mid-poll');
});

it('returns unconfirmed once an unclaimed forced stop is recorded for the current boot', async () => {
  await writeStateAsync({ status: 'stopping' });
  let settled = false;
  let result: unknown;
  const waiting = waitForWarmSimulatorCleanupAsync({}, { pollMs: 5 }).then(value => {
    settled = true;
    result = value;
  });
  await new Promise(resolve => setTimeout(resolve, 30));
  expect(settled).toBe(false);
  await writeStateAsync({
    status: 'stopping',
    forcedStopAttempted: true,
    error: 'Graceful warm Simulator cleanup timed out after 30 seconds.',
  });
  await waiting;
  expect(result).toBe('unconfirmed');
  expect(spawn).toHaveBeenCalledTimes(1);
});

it('ignores an unclaimed forced stop from an earlier boot', async () => {
  await writeStateAsync({
    status: 'stopping',
    forcedStopAttempted: true,
    bootUuid: 'old-boot',
  });
  let settled = false;
  const waiting = waitForWarmSimulatorCleanupAsync({}, { pollMs: 5 }).then(value => {
    settled = true;
    return value;
  });
  await new Promise(resolve => setTimeout(resolve, 30));
  expect(settled).toBe(false);
  await writeStateAsync({ status: 'stopping', forcedStopAttempted: true });
  await expect(waiting).resolves.toBe('unconfirmed');
  expect(spawn).toHaveBeenCalledTimes(1);
});

it.each([
  { status: 'stopping', forcedStopAttempted: true, engine: 'serve-sim' },
  { status: 'ready', forcedStopAttempted: true },
  { status: 'stopping', error: 'cleanup stalled' },
])('fails closed when state is %j instead of disabled or unclaimed forced stop', async state => {
  await writeStateAsync(state);
  await expect(waitForWarmSimulatorCleanupAsync({}, { timeoutMs: 20, pollMs: 5 })).rejects.toThrow(
    'Warm Simulator cleanup did not finish'
  );
});

it('does not wait for a job that uses the warm Simulator', async () => {
  await writeStateAsync({ status: 'claimed' });
  await expect(
    waitForWarmSimulatorCleanupAsync({ EAS_USE_WARM_SIMULATOR: '1' }, { timeoutMs: 0 })
  ).resolves.toBeUndefined();
});

it('does nothing outside macOS', async () => {
  Object.defineProperty(process, 'platform', { value: 'linux' });
  await writeStateAsync({ status: 'ready' });
  await expect(waitForWarmSimulatorCleanupAsync({}, { timeoutMs: 0 })).resolves.toBeUndefined();
});
