import { BuildRuntimePlatform } from '@expo/steps';

import {
  createCustomBuildContextMock,
  createGlobalContextMock,
} from '../../../__tests__/utils/context';
import { createMockLogger } from '../../../__tests__/utils/logger';
import { startAimAndroidAsync } from '../../utils/aimAndroid';
import { watchDeviceRunSessionStartup } from '../../utils/deviceRunSessionStartup';
import { createStartAimAndroidBuildFunction } from '../startAimAndroid';

jest.mock('../../utils/aimAndroid');
jest.mock('../../utils/deviceRunSessionStartup');

const pin = 'a'.repeat(64);

function createStep(runtimePlatform: BuildRuntimePlatform, inputs: Record<string, unknown> = {}) {
  const logger = createMockLogger();
  const global = createGlobalContextMock({ logger, runtimePlatform });
  const fn = createStartAimAndroidBuildFunction(createCustomBuildContextMock());
  return fn.createBuildStepFromFunctionCall(global, {
    callInputs: {
      runtime_sha256: pin,
      device_identifier: 'pixel_9',
      log_sources: ['device-logcat'],
      ...inputs,
    },
    env: { DEVICE_RUN_SESSION_ID: 'session' },
  });
}

beforeEach(() => {
  jest.clearAllMocks();
  jest.mocked(watchDeviceRunSessionStartup).mockReturnValue({
    stopped: new Error('stopped'),
    isStopped: () => false,
    completeAsync: jest.fn().mockResolvedValue(undefined),
    finishAsync: jest.fn().mockResolvedValue(undefined),
  });
});

it.each([
  [{}, undefined],
  [
    { lcd_width: 720, lcd_height: 1600, lcd_density: 300 },
    { width: 720, height: 1600, density: 300 },
  ],
])('reads the versioned session workflow inputs', async (inputs, expectedDisplay) => {
  await createStep(BuildRuntimePlatform.DARWIN, inputs ?? {}).executeAsync();
  expect(startAimAndroidAsync).toHaveBeenCalledWith(
    expect.anything(),
    expect.objectContaining({
      runtimeSha256: pin,
      deviceIdentifier: 'pixel_9',
      display: expectedDisplay,
    })
  );
});

it('fails a job scheduled on Linux before starting a device', async () => {
  await expect(createStep(BuildRuntimePlatform.LINUX).executeAsync()).rejects.toThrow(
    'Apple Silicon macOS worker'
  );
  expect(startAimAndroidAsync).not.toHaveBeenCalled();
});

it('rejects partial display overrides before starting a device', async () => {
  await expect(
    createStep(BuildRuntimePlatform.DARWIN, { lcd_width: 500 }).executeAsync()
  ).rejects.toThrow();
  expect(startAimAndroidAsync).not.toHaveBeenCalled();
});
