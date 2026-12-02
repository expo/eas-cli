import { commands } from '../utils/processes';
import {
  selectWarmupSimulators,
  shutdownSimulatorAsync,
  waitForSimulatorBootAsync,
} from '../utils/simulator';

const devices = [
  { udid: 'DUO', name: 'iPhone Duo' },
  { udid: 'PHONE18', name: 'iPhone 18' },
  { udid: 'PRO18', name: 'iPhone 18 Pro' },
];

afterEach(() => jest.restoreAllMocks());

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
  const run = jest
    .spyOn(commands, 'runAsync')
    .mockImplementation(async (_file, args) =>
      args.includes('devices')
        ? JSON.stringify({ devices: { ios: [{ udid: 'DUO', state: 'Booted' }] } })
        : ''
    );
  await waitForSimulatorBootAsync('DUO', new AbortController().signal);
  expect(run).toHaveBeenCalledWith(
    'xcrun',
    ['simctl', 'bootstatus', 'DUO'],
    expect.any(AbortSignal)
  );
  expect(run.mock.calls.some(([, args]) => args.includes('-b') || args.includes('boot'))).toBe(
    false
  );
});

test('a claim can cancel boot observation without issuing a native command', async () => {
  const run = jest
    .spyOn(commands, 'runAsync')
    .mockRejectedValue(new Error('unexpected native command'));
  const cancel = new AbortController();
  cancel.abort(new Error('claimed'));
  await expect(waitForSimulatorBootAsync('DUO', cancel.signal)).rejects.toThrow('claimed');
  expect(run).not.toHaveBeenCalled();
});

test.each([
  { states: ['Shutdown'], done: true },
  { states: ['Booted', 'Shutdown'], done: true },
  { states: ['Booted', 'Booted'], done: false },
  { states: [undefined], done: false },
])('checks the owned device after a shutdown timeout: $states', async ({ states, done }) => {
  const timedOut = new DOMException('Shutdown client timed out', 'TimeoutError');
  const deadline = new AbortController();
  const attempt = new AbortController();
  const retry = new AbortController();
  jest
    .spyOn(AbortSignal, 'timeout')
    .mockReturnValueOnce(deadline.signal)
    .mockReturnValueOnce(attempt.signal)
    .mockReturnValueOnce(retry.signal);
  const stop = jest
    .spyOn(commands, 'runOwnedAsync')
    .mockImplementationOnce(async () => {
      attempt.abort(timedOut);
      throw timedOut;
    })
    .mockResolvedValue('');
  const list = jest.spyOn(commands, 'runAsync').mockRejectedValue(new Error('Unexpected command'));
  for (const state of states) {
    const ios = [{ udid: 'OTHER', state: 'Shutdown' }];
    if (state) {
      ios.push({ udid: 'DUO', state });
    }
    list.mockResolvedValueOnce(JSON.stringify({ devices: { ios } }));
  }

  const shutdown = shutdownSimulatorAsync('DUO');
  if (done) {
    await expect(shutdown).resolves.toBeUndefined();
  } else {
    await expect(shutdown).rejects.toBe(timedOut);
  }
  expect(stop).toHaveBeenCalledTimes(states.length);
  expect(stop).toHaveBeenNthCalledWith(
    1,
    'xcrun',
    ['simctl', 'shutdown', 'DUO'],
    expect.any(AbortSignal)
  );
  expect(list).toHaveBeenCalledTimes(states.length);
  expect(list).toHaveBeenCalledWith(
    'xcrun',
    ['simctl', 'list', 'devices', '--json'],
    deadline.signal
  );
  if (states.length === 2) {
    expect(stop).toHaveBeenLastCalledWith('xcrun', ['simctl', 'shutdown', 'DUO'], retry.signal);
  }
});

test('checks the Simulator after stopping a timed-out retry', async () => {
  const timedOut = new DOMException('Shutdown client timed out', 'TimeoutError');
  const deadline = new AbortController();
  const firstAttempt = new AbortController();
  const retry = new AbortController();
  jest
    .spyOn(AbortSignal, 'timeout')
    .mockReturnValueOnce(deadline.signal)
    .mockReturnValueOnce(firstAttempt.signal)
    .mockReturnValueOnce(retry.signal);
  jest
    .spyOn(commands, 'runOwnedAsync')
    .mockRejectedValue(new Error('Unexpected shutdown attempt'))
    .mockImplementationOnce(async () => {
      firstAttempt.abort(timedOut);
      throw timedOut;
    })
    .mockImplementationOnce(async (_file, _args, signal) => {
      (signal === deadline.signal ? deadline : retry).abort(timedOut);
      throw timedOut;
    });
  const list = jest
    .spyOn(commands, 'runAsync')
    .mockRejectedValue(new Error('Unexpected Simulator command'))
    .mockResolvedValueOnce(JSON.stringify({ devices: { ios: [{ udid: 'DUO', state: 'Booted' }] } }))
    .mockResolvedValueOnce(
      JSON.stringify({ devices: { ios: [{ udid: 'DUO', state: 'Shutdown' }] } })
    );

  await expect(shutdownSimulatorAsync('DUO')).resolves.toBeUndefined();
  expect(list).toHaveBeenCalledTimes(2);
  expect(list).toHaveBeenLastCalledWith(
    'xcrun',
    ['simctl', 'list', 'devices', '--json'],
    deadline.signal
  );
});

test('shutdown in progress still fails when the original shutdown deadline expires', async () => {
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
  await expect(shutdownSimulatorAsync('DUO')).rejects.toMatchObject({ name: 'AbortError' });
  expect(timeout).toHaveBeenCalledWith(120_000);
  expect(stop.mock.calls[0][2].aborted).toBe(true);
  expect(run.mock.calls.map(call => call[2])).toEqual([deadline.signal]);
});
