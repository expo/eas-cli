import { createMockLogger } from '../../../__tests__/utils/logger';
import type { IosSimulatorUuid } from '../../../utils/IosSimulatorUtils';
import { findAvailablePortAsync, spawnDetached } from '../remoteDeviceRunSession';
import { assertServeSimSupportsLocalEgressAsync } from '../residentEgressSupport';
import { bootResidentIosSimulatorAsync } from '../residentIosSimulator';
import { runServeSimActionWithResultAsync } from '../serveSimActions';
import { waitForServeSimControlAsync } from '../serveSimControl';

jest.mock('../remoteDeviceRunSession', () => ({
  findAvailablePortAsync: jest.fn(),
  spawnDetached: jest.fn(),
}));
jest.mock('../residentEgressSupport');
jest.mock('../serveSimActions');
jest.mock('../serveSimControl');

it('releases the temporary server when cancelled while waiting for control', async () => {
  const controller = new AbortController();
  const stopped = new Error('Step timed out');
  const stopAsync = jest.fn().mockResolvedValue(undefined);
  jest.mocked(assertServeSimSupportsLocalEgressAsync).mockResolvedValue(undefined);
  jest.mocked(findAvailablePortAsync).mockResolvedValue(4321);
  jest.mocked(spawnDetached).mockReturnValue({
    pid: 10,
    getOutput: () => '',
    getExitError: () => undefined,
    stopAsync,
  });
  let markWaiting!: () => void;
  const waiting = new Promise<void>(resolve => {
    markWaiting = resolve;
  });
  jest.mocked(waitForServeSimControlAsync).mockImplementation(({ signal }) => {
    expect(signal).toBe(controller.signal);
    markWaiting();
    return new Promise((_resolve, reject) => {
      signal!.addEventListener('abort', () => reject(signal!.reason), { once: true });
    });
  });

  const boot = bootResidentIosSimulatorAsync({
    udid: '00000000-0000-4000-8000-0000000000AB' as IosSimulatorUuid,
    env: {},
    logger: createMockLogger(),
    version: '0.15.0',
    handoff: null,
    signal: controller.signal,
  });
  const rejected = expect(boot).rejects.toBe(stopped);
  await waiting;
  controller.abort(stopped);

  await rejected;
  expect(stopAsync).toHaveBeenCalledTimes(1);
  expect(runServeSimActionWithResultAsync).not.toHaveBeenCalled();
});
