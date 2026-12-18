import spawn from '@expo/turtle-spawn';
import fs from 'node:fs/promises';

import * as processes from '../processes';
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
  jest.mocked(spawn).mockResolvedValue({ stdout: 'current-boot\n' } as never);
});
afterEach(() => {
  jest.restoreAllMocks();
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

it('fails fast when stopping state has a dead controller for the current boot', async () => {
  await writeStateAsync({
    status: 'stopping',
    controllerPid: 99991,
    controllerStartTime: 'Fri Dec 18 11:00:00 2026',
    error: 'cleanup could not be confirmed',
  });
  jest.spyOn(processes, 'isProcessRunning').mockReturnValue(false);
  await expect(
    waitForWarmSimulatorCleanupAsync({}, { timeoutMs: 150_000, pollMs: 5 })
  ).rejects.toThrow(
    'Warm Simulator cleanup did not finish (cleanup could not be confirmed); the Simulator cannot be used.'
  );
});

it('fails fast when the controller PID was reused with a different start time', async () => {
  await writeStateAsync({
    status: 'stopping',
    controllerPid: 99991,
    controllerStartTime: 'Fri Dec 18 11:00:00 2026',
    error: 'cleanup could not be confirmed',
  });
  jest.spyOn(processes, 'isProcessRunning').mockReturnValue(true);
  jest.mocked(spawn).mockImplementation((async (file: string) => {
    if (file === '/usr/sbin/sysctl') {
      return { stdout: 'current-boot\n' };
    }
    return { stdout: 'Ss+ Fri Dec 18 12:30:00 2026\n' };
  }) as never);
  await expect(
    waitForWarmSimulatorCleanupAsync({}, { timeoutMs: 150_000, pollMs: 5 })
  ).rejects.toThrow(
    'Warm Simulator cleanup did not finish (cleanup could not be confirmed); the Simulator cannot be used.'
  );
});

it('ignores a dead controller from a previous boot and waits for the current boot disabled record', async () => {
  await writeStateAsync({
    bootUuid: 'old-boot',
    status: 'stopping',
    controllerPid: 99991,
    error: 'old cleanup error',
  });
  jest.spyOn(processes, 'isProcessRunning').mockReturnValue(false);
  let finished = false;
  const waiting = waitForWarmSimulatorCleanupAsync({}, { pollMs: 5 }).then(() => {
    finished = true;
  });
  await new Promise(resolve => setTimeout(resolve, 30));
  expect(finished).toBe(false);
  await writeStateAsync({ status: 'disabled' });
  await waiting;
  expect(finished).toBe(true);
});

it('succeeds when the controller publishes disabled and exits right before the liveness check resolves', async () => {
  await writeStateAsync({
    status: 'stopping',
    controllerPid: 99991,
    controllerStartTime: 'Fri Dec 18 11:00:00 2026',
  });
  jest.spyOn(processes, 'isProcessRunning').mockReturnValue(true);
  jest.mocked(spawn).mockImplementation((async (file: string) => {
    if (file === '/usr/sbin/sysctl') {
      return { stdout: 'current-boot\n' };
    }
    await writeStateAsync({ status: 'disabled' });
    throw Object.assign(new Error('ps exited 1'), { status: 1 });
  }) as never);
  await expect(
    waitForWarmSimulatorCleanupAsync({}, { timeoutMs: 150_000, pollMs: 5 })
  ).resolves.toBeUndefined();
});
