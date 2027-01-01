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
  const pollDeadline = Date.now() + 2_000;
  while (jest.mocked(spawn).mock.calls.length === 0) {
    if (Date.now() >= pollDeadline) {
      throw new Error('Expected sysctl boot ID check to run while polling old-boot state.');
    }
    await new Promise(resolve => setTimeout(resolve, 5));
  }
  await new Promise(resolve => setTimeout(resolve, 15));
  expect(finished).toBe(false);
  expect(processes.isProcessRunning).not.toHaveBeenCalled();
  await writeStateAsync({ status: 'disabled' });
  await waiting;
  expect(finished).toBe(true);
});

it.each(['ready', 'starting'] as const)(
  'fails fast when a current-boot %s record has a dead controller',
  async status => {
    await writeStateAsync({
      status,
      controllerPid: 99991,
      controllerStartTime: 'Fri Dec 18 11:00:00 2026',
    });
    jest.spyOn(processes, 'isProcessRunning').mockReturnValue(false);
    await expect(
      waitForWarmSimulatorCleanupAsync({}, { timeoutMs: 150_000, pollMs: 5 })
    ).rejects.toThrow('Warm Simulator cleanup did not finish; the Simulator cannot be used.');
  }
);

it('normalizes ps env, uses SIGKILL on timeout, and detects zombie controllers', async () => {
  const prevTz = process.env.TZ;
  const prevLcAll = process.env.LC_ALL;
  process.env.TZ = 'Asia/Tokyo';
  process.env.LC_ALL = 'fr_FR.UTF-8';
  try {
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
      return { stdout: 'Z+ Fri Dec 18 11:00:00 2026\n' };
    }) as never);
    await expect(
      waitForWarmSimulatorCleanupAsync({}, { timeoutMs: 150_000, pollMs: 5 })
    ).rejects.toThrow('Warm Simulator cleanup did not finish; the Simulator cannot be used.');
    const psCall = jest.mocked(spawn).mock.calls.find(([file]) => file === '/bin/ps');
    expect(psCall).toBeDefined();
    expect(psCall?.[2]).toMatchObject({ killSignal: 'SIGKILL' });
    expect(psCall?.[2]?.env?.LC_ALL).toBe('C');
    expect(psCall?.[2]?.env?.TZ).toBeUndefined();
    expect(psCall?.[2]?.env?.LC_TIME).toBeUndefined();
    expect(psCall?.[2]?.env?.LANG).toBeUndefined();
  } finally {
    if (prevTz === undefined) {
      delete process.env.TZ;
    } else {
      process.env.TZ = prevTz;
    }
    if (prevLcAll === undefined) {
      delete process.env.LC_ALL;
    } else {
      process.env.LC_ALL = prevLcAll;
    }
  }
});

it('treats unexpected ps errors as inconclusive and throttles live identity checks', async () => {
  let now = 1_000;
  jest.spyOn(Date, 'now').mockImplementation(() => now);
  await writeStateAsync({
    status: 'stopping',
    controllerPid: 99991,
    controllerStartTime: 'Fri Dec 18 11:00:00 2026',
  });
  jest.spyOn(processes, 'isProcessRunning').mockReturnValue(true);
  let psCalls = 0;
  jest.mocked(spawn).mockImplementation((async (file: string) => {
    if (file === '/usr/sbin/sysctl') {
      return { stdout: 'current-boot\n' };
    }
    psCalls++;
    if (psCalls === 1) {
      throw new Error('ps EAGAIN');
    }
    return { stdout: 'Ss+ Fri Dec 18 11:00:00 2026\n' };
  }) as never);
  const waiting = waitForWarmSimulatorCleanupAsync({}, { timeoutMs: 5_000, pollMs: 5 });
  await new Promise(resolve => setTimeout(resolve, 30));
  // Throttled under deterministic clock: only the initial ps identity check ran within < 1s.
  expect(psCalls).toBe(1);
  expect(processes.isProcessRunning).toHaveBeenCalled();
  now += 1_100;
  await new Promise(resolve => setTimeout(resolve, 20));
  expect(psCalls).toBeGreaterThanOrEqual(2);
  await writeStateAsync({ status: 'disabled' });
  await expect(waiting).resolves.toBeUndefined();
});

it('succeeds when disabled is published while a slow ps probe consumes the remaining deadline', async () => {
  let now = 0;
  jest.spyOn(Date, 'now').mockImplementation(() => now);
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
    now = 160_000;
    await writeStateAsync({ status: 'disabled' });
    return { stdout: 'Ss+ Fri Dec 18 11:00:00 2026\n' };
  }) as never);
  await expect(
    waitForWarmSimulatorCleanupAsync({}, { timeoutMs: 150_000, pollMs: 5 })
  ).resolves.toBeUndefined();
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
