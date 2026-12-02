import { selectWarmupSimulators } from '../utils/simulator';

const devices = [
  { udid: 'DUO', name: 'iPhone Duo' },
  { udid: 'PHONE18', name: 'iPhone 18' },
  { udid: 'PRO18', name: 'iPhone 18 Pro' },
];

test('keeps the shortest available iPhone as the default when unset', () => {
  expect(selectWarmupSimulators(devices)).toEqual([devices[1]]);
});
test('splits and trims a list, preserving its default and accepting case-insensitive UDIDs', () => {
  expect(selectWarmupSimulators(devices, ' iPhone 18 , duo ')).toEqual([devices[1], devices[0]]);
});
test.each(['iPhone Duo,', ',iPhone 18', 'iPhone Duo, ,iPhone 18'])(
  'rejects an empty entry in %j',
  selectors => {
    expect(() => selectWarmupSimulators(devices, selectors)).toThrow('nonempty');
  }
);
test('rejects a missing or ambiguous device instead of choosing arbitrarily', () => {
  expect(() => selectWarmupSimulators(devices, 'missing')).toThrow('found 0');
  expect(() =>
    selectWarmupSimulators([...devices, { udid: 'OTHER', name: 'iPhone Duo' }], 'iPhone Duo')
  ).toThrow('found 2');
});
test('rejects two selectors for the same device', () => {
  expect(() => selectWarmupSimulators(devices, 'iPhone Duo,duo')).toThrow('more than once');
});
test.each(['', '  ', '\n'])('keeps the default iPhone for blank configuration %j', selectors => {
  expect(selectWarmupSimulators(devices, selectors)).toEqual([devices[1]]);
});

test('observes an orphan-owned boot without requesting a new boot', async () => {
  const { commands } = await import('../utils/processes');
  const { waitForSimulatorBootAsync } = await import('../utils/simulator');
  const run = jest
    .spyOn(commands, 'runAsync')
    .mockImplementation(async (_file, args) =>
      args.includes('devices')
        ? JSON.stringify({ devices: { ios: [{ udid: 'DUO', state: 'Booted' }] } })
        : ''
    );
  try {
    await waitForSimulatorBootAsync('DUO', new AbortController().signal);
    expect(run).toHaveBeenCalledWith(
      'xcrun',
      ['simctl', 'bootstatus', 'DUO'],
      expect.any(AbortSignal)
    );
    expect(run.mock.calls.some(([, args]) => args.includes('-b') || args.includes('boot'))).toBe(
      false
    );
  } finally {
    run.mockRestore();
  }
});

test('a claim can cancel boot observation without issuing a native command', async () => {
  const { commands } = await import('../utils/processes');
  const { waitForSimulatorBootAsync } = await import('../utils/simulator');
  const run = jest
    .spyOn(commands, 'runAsync')
    .mockRejectedValue(new Error('unexpected native command'));
  const cancel = new AbortController();
  cancel.abort(new Error('claimed'));
  try {
    await expect(waitForSimulatorBootAsync('DUO', cancel.signal)).rejects.toThrow('claimed');
    expect(run).not.toHaveBeenCalled();
  } finally {
    run.mockRestore();
  }
});

test.each([
  ['Shutdown', 'Shutdown'],
  ['Booted', 'Shutdown'],
  ['Booted', 'Booted'],
  ['missing', 'missing'],
])(
  'after a shutdown client times out, recovery requires the owned Simulator state: %s then %s',
  async (state, afterRetry) => {
    const { commands } = await import('../utils/processes');
    const { shutdownSimulatorAsync } = await import('../utils/simulator');
    const timedOut = new DOMException('Shutdown client timed out', 'TimeoutError');
    const attempt = new AbortController();
    const stop = jest
      .spyOn(commands, 'runOwnedAsync')
      .mockImplementationOnce(async () => {
        attempt.abort(timedOut);
        throw timedOut;
      })
      .mockResolvedValue('');
    const nativeTimeout = AbortSignal.timeout;
    jest
      .spyOn(AbortSignal, 'timeout')
      .mockImplementation(ms =>
        ms === 60_000 && stop.mock.calls.length === 0 ? attempt.signal : nativeTimeout(ms)
      );
    const list = jest.spyOn(commands, 'runAsync').mockImplementation(async (_file, args) => {
      if (args[1] === 'shutdown') {
        throw timedOut;
      }
      return JSON.stringify({
        devices: {
          ios: [
            { udid: 'OTHER', state: 'Shutdown' },
            ...(state === 'missing'
              ? []
              : [{ udid: 'DUO', state: stop.mock.calls.length === 2 ? afterRetry : state }]),
          ],
        },
      });
    });
    try {
      const shuttingDown = shutdownSimulatorAsync('DUO');
      if (afterRetry === 'Shutdown') {
        await expect(shuttingDown).resolves.toBeUndefined();
      } else {
        await expect(shuttingDown).rejects.toBe(timedOut);
      }
      expect(stop).toHaveBeenCalledTimes(state === 'Booted' ? 2 : 1);
      expect(stop.mock.calls.every(([, args]) => args.join(' ') === 'simctl shutdown DUO')).toBe(
        true
      );
      expect(
        list.mock.calls.every(([, args]) => args.join(' ') === 'simctl list devices --json')
      ).toBe(true);
    } finally {
      jest.restoreAllMocks();
    }
  }
);

test('shutdown in progress still fails when the original shutdown deadline expires', async () => {
  const { commands } = await import('../utils/processes');
  const { shutdownSimulatorAsync } = await import('../utils/simulator');
  const deadline = new AbortController();
  const timeout = jest.spyOn(AbortSignal, 'timeout').mockReturnValueOnce(deadline.signal);
  const stop = jest
    .spyOn(commands, 'runOwnedAsync')
    .mockRejectedValue(new Error('Simulator is already shutting down'));
  const run = jest.spyOn(commands, 'runAsync').mockImplementation(async (_file, args) => {
    expect(args).toEqual(['simctl', 'list', 'devices', '--json']);
    deadline.abort(new DOMException('Shutdown deadline expired', 'TimeoutError'));
    return JSON.stringify({ devices: { ios: [{ udid: 'DUO', state: 'Shutting Down' }] } });
  });
  try {
    await expect(shutdownSimulatorAsync('DUO')).rejects.toMatchObject({ name: 'AbortError' });
    expect(timeout).toHaveBeenCalledWith(120_000);
    expect(stop.mock.calls[0][2].aborted).toBe(true);
    expect(run.mock.calls.map(call => call[2])).toEqual([deadline.signal]);
  } finally {
    run.mockRestore();
    stop.mockRestore();
    timeout.mockRestore();
  }
});
