import { WarmSimulatorAlreadyClaimedError, stopForColdStartAsync } from '@expo/simulator-launcher';
import spawn from '@expo/turtle-spawn';
import fs from 'node:fs/promises';

import { createWarmSimulatorCleanup } from '../warmSimulatorCleanup';

jest.mock('@expo/turtle-spawn');
jest.mock('@expo/simulator-launcher', () => ({
  stopForColdStartAsync: jest.fn(),
  WarmSimulatorAlreadyClaimedError: class extends Error {
    constructor() {
      super('Warm Simulator already claimed.');
    }
  },
}));

const STATE_FILE = '/tmp/expo-simulator-startup.json';
const STARTUP_SCRIPT = '/usr/local/share/vm-tools/startup.sh';
const platform = Object.getOwnPropertyDescriptor(process, 'platform')!;
const stop = jest.mocked(stopForColdStartAsync);
let waitForWarmSimulatorCleanupAsync: ReturnType<typeof createWarmSimulatorCleanup>;

async function installWarmupAsync(file = STARTUP_SCRIPT): Promise<void> {
  await fs.mkdir(file.substring(0, file.lastIndexOf('/')), { recursive: true });
  await fs.writeFile(file, '');
}

beforeEach(() => {
  waitForWarmSimulatorCleanupAsync = createWarmSimulatorCleanup();
  Object.defineProperty(process, 'platform', { value: 'darwin' });
  jest
    .mocked(spawn)
    .mockReset()
    .mockResolvedValue({ stdout: 'current-boot\n' } as never);
  stop.mockReset().mockResolvedValue(undefined);
  jest.spyOn(process.stderr, 'write').mockReturnValue(true);
});
afterEach(() => {
  Object.defineProperty(process, 'platform', platform);
  jest.restoreAllMocks();
});

it('skips cleanup when the VM has no warmup', async () => {
  await waitForWarmSimulatorCleanupAsync({});
  expect(spawn).not.toHaveBeenCalled();
  expect(stop).not.toHaveBeenCalled();
});

it.each([STARTUP_SCRIPT, STATE_FILE])(
  'requests cleanup for the current boot when %s exists',
  async file => {
    await installWarmupAsync(file);
    await waitForWarmSimulatorCleanupAsync({});
    expect(stop).toHaveBeenCalledWith('current-boot');
    expect(spawn).toHaveBeenCalledTimes(1);
  }
);

it('joins the in-flight force attempt before allowing cold startup', async () => {
  await installWarmupAsync();
  let finish!: (warning: string) => void;
  stop.mockReturnValueOnce(
    new Promise(resolve => {
      finish = resolve;
    })
  );

  const backgroundStop = waitForWarmSimulatorCleanupAsync({});
  let ready = false;
  const coldStart = waitForWarmSimulatorCleanupAsync({}).then(() => {
    ready = true;
  });
  try {
    await new Promise(resolve => setImmediate(resolve));
    expect(ready).toBe(false);
    expect(stop).toHaveBeenCalledTimes(1);
    finish('Sent SIGKILL to 2 of the recorded processes.');
    await Promise.all([backgroundStop, coldStart]);
    await waitForWarmSimulatorCleanupAsync({});
    expect(ready).toBe(true);
    expect(stop).toHaveBeenCalledTimes(1);
    expect(process.stderr.write).toHaveBeenCalledTimes(1);
    expect(process.stderr.write).toHaveBeenCalledWith(
      expect.stringContaining(
        'Sent SIGKILL to 2 of the recorded processes. Attempting cold Simulator startup.'
      )
    );
  } finally {
    finish('Cleanup finished');
    await Promise.allSettled([backgroundStop, coldStart]);
  }
});

it('warns and continues cold if the force attempt cannot be verified', async () => {
  await installWarmupAsync();
  stop.mockRejectedValueOnce(new Error('Fixture native error details'));
  await expect(waitForWarmSimulatorCleanupAsync({})).resolves.toBeUndefined();
  expect(process.stderr.write).toHaveBeenCalledWith(
    expect.stringContaining(
      '[WARM_SIMULATOR_CLEANUP_UNCONFIRMED] Could not verify or stop the warm Simulator processes.'
    )
  );
  expect(process.stderr.write).not.toHaveBeenCalledWith(
    expect.stringContaining('Fixture native error details')
  );
});

it('leaves a claimed session alone', async () => {
  await installWarmupAsync();
  stop.mockRejectedValueOnce(new WarmSimulatorAlreadyClaimedError());
  await expect(waitForWarmSimulatorCleanupAsync({})).rejects.toThrow(
    'Warm Simulator already claimed.'
  );
  expect(process.stderr.write).not.toHaveBeenCalled();
});

it('lets a cancelled caller stop waiting without interrupting background cleanup', async () => {
  await installWarmupAsync();
  let finish!: () => void;
  stop.mockReturnValueOnce(
    new Promise(resolve => {
      finish = () => resolve(undefined);
    })
  );
  const controller = new AbortController();
  const backgroundStop = waitForWarmSimulatorCleanupAsync({});
  const cancelled = waitForWarmSimulatorCleanupAsync({}, { signal: controller.signal });
  try {
    controller.abort(new Error('cancelled'));
    await expect(cancelled).rejects.toThrow('cancelled');
    expect(stop).toHaveBeenCalledTimes(1);
  } finally {
    finish();
    await backgroundStop;
  }
});

it('skips cleanup for jobs that use the warm Simulator', async () => {
  await installWarmupAsync();
  await waitForWarmSimulatorCleanupAsync({ EAS_USE_WARM_SIMULATOR: '1' });
  expect(stop).not.toHaveBeenCalled();
});

it('skips cleanup outside macOS', async () => {
  await installWarmupAsync();
  Object.defineProperty(process, 'platform', { value: 'linux' });
  await waitForWarmSimulatorCleanupAsync({});
  expect(stop).not.toHaveBeenCalled();
});
