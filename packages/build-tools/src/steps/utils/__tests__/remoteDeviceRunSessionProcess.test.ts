import type { BuildStepEnv } from '@expo/steps';

import { createDeviceRunSessionHealthEventChannel } from '../deviceRunSessionEvents';
import {
  isProcessRunning,
  observeAdoptedToolPid,
  observeToolChildExit,
  spawnDetached,
} from '../remoteDeviceRunSession';

jest.mock('@ngrok/ngrok');

it('resolves stopAsync only after a process that ignores SIGTERM is gone', async () => {
  const handle = spawnDetached({
    command: 'sh',
    args: ['-c', 'trap "" TERM; echo ready; sleep 30 & wait'],
    env: process.env as BuildStepEnv,
    stopGracePeriodMs: 300,
  });
  const pid = handle.pid;
  if (pid === undefined) {
    throw new Error('spawn failed');
  }
  while (!handle.getOutput().includes('ready')) {
    await new Promise(resolve => setTimeout(resolve, 20));
  }
  const startedAt = Date.now();
  await handle.stopAsync();
  expect(Date.now() - startedAt).toBeGreaterThanOrEqual(300);
  expect(isProcessRunning(pid)).toBe(false);
});

it('replays a successful launcher exit from before registration once through the health channel', async () => {
  const child = spawnDetached({ command: 'sh', args: ['-c', 'exit 0'], env: {} });
  await child.waitForOutputDrainAsync?.();
  expect(child.getExitError()).toBeDefined();

  const channel = createDeviceRunSessionHealthEventChannel();
  const writeHealthEvent = jest.fn();
  observeToolChildExit(channel, child, 'argent', 'launcher');
  channel.attach({ writeHealthEvent });
  channel.stopObserving();

  expect(writeHealthEvent.mock.calls).toEqual([
    [
      {
        type: 'tool.exited',
        summary: 'The argent launcher exited.',
        data: { tool: 'argent', processRole: 'launcher', state: 'exited', code: 0, signal: null },
        observedAt: expect.any(Date),
      },
    ],
  ]);
});

it('records the signal from a running daemon once', async () => {
  const child = spawnDetached({ command: 'sleep', args: ['30'], env: {} });
  try {
    const channel = createDeviceRunSessionHealthEventChannel();
    const writeHealthEvent = jest.fn();
    channel.attach({ writeHealthEvent });
    observeToolChildExit(channel, child, 'appium', 'daemon');
    const stoppedChannel = createDeviceRunSessionHealthEventChannel();
    const stoppedWrite = jest.spyOn(stoppedChannel, 'writeHealthEvent');
    observeToolChildExit(stoppedChannel, child, 'appium', 'daemon');
    stoppedChannel.stopObserving();

    process.kill(child.pid!, 'SIGTERM');
    await child.waitForOutputDrainAsync?.();
    channel.stopObserving();
    expect(stoppedWrite).not.toHaveBeenCalled();
    expect(writeHealthEvent).toHaveBeenCalledTimes(1);
    expect(writeHealthEvent).toHaveBeenCalledWith(
      expect.objectContaining({
        data: {
          tool: 'appium',
          processRole: 'daemon',
          state: 'exited',
          code: null,
          signal: 'SIGTERM',
        },
      })
    );
  } finally {
    await child.stopAsync();
  }
});

it('suppresses and does not replay an intentional stop', async () => {
  const child = spawnDetached({ command: 'sleep', args: ['30'], env: {} });
  const observe = jest.fn();
  child.onExit?.(observe);
  await child.stopAsync();
  child.onExit?.(observe);
  expect(observe).not.toHaveBeenCalled();
});

describe('adopted tool observation', () => {
  afterEach(() => {
    jest.restoreAllMocks();
    jest.useRealTimers();
  });

  it('records only a missing tool PID, once, including absence between polls at teardown', () => {
    jest.useFakeTimers();
    const probe = jest.spyOn(process, 'kill').mockReturnValue(true);
    const channel = createDeviceRunSessionHealthEventChannel();
    const writeHealthEvent = jest.fn();
    channel.attach({ writeHealthEvent });
    observeAdoptedToolPid(channel, 12345, 'agent-device');
    probe.mockImplementationOnce(() => {
      throw Object.assign(new Error(), { code: 'EPERM' });
    });
    jest.advanceTimersByTime(5000);
    expect(writeHealthEvent).not.toHaveBeenCalled();

    probe.mockImplementation(() => {
      throw Object.assign(new Error(), { code: 'ESRCH' });
    });
    channel.stopObserving();
    jest.advanceTimersByTime(15000);
    expect(probe.mock.calls).toEqual(Array(3).fill([12345, 0]));
    expect(writeHealthEvent.mock.calls).toEqual([
      [
        {
          type: 'tool.found_absent',
          summary: 'The adopted agent-device daemon was found absent.',
          data: { tool: 'agent-device', processRole: 'daemon', state: 'found_absent' },
        },
      ],
    ]);
  });

  it('stops polling as soon as the adopted tool disappears during the session', () => {
    jest.useFakeTimers();
    const probe = jest
      .spyOn(process, 'kill')
      .mockReturnValueOnce(true)
      .mockImplementation(() => {
        throw Object.assign(new Error(), { code: 'ESRCH' });
      });
    const channel = createDeviceRunSessionHealthEventChannel();
    const writeHealthEvent = jest.fn();
    channel.attach({ writeHealthEvent });
    observeAdoptedToolPid(channel, 12345, 'argent');
    jest.advanceTimersByTime(15000);
    expect(writeHealthEvent).toHaveBeenCalledTimes(1);
    channel.stopObserving();
    expect(probe).toHaveBeenCalledTimes(2);
    expect(writeHealthEvent).toHaveBeenCalledTimes(1);
  });
});
