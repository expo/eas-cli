import { BuildRuntimePlatform } from '@expo/steps';

import {
  createCustomBuildContextMock,
  createGlobalContextMock,
} from '../../../__tests__/utils/context';
import { createMockLogger } from '../../../__tests__/utils/logger';
import { startAimAsync } from '../../utils/aim/session';
import { readLocalEgressHandoffAsync } from '../../utils/localEgress';
import { watchDeviceRunSessionStartup } from '../../utils/deviceRunSessionStartup';
import { createStartAimBuildFunction } from '../startAim';

jest.mock('../../utils/aim/session');
jest.mock('../../utils/deviceRunSessionStartup');
jest.mock('../../utils/localEgress', () => ({
  readLocalEgressHandoffAsync: jest.fn().mockResolvedValue(null),
}));

function createStep(runtimePlatform: BuildRuntimePlatform, inputs: Record<string, unknown> = {}) {
  const logger = createMockLogger();
  const global = createGlobalContextMock({ logger, runtimePlatform });
  const fn = createStartAimBuildFunction(createCustomBuildContextMock());
  return fn.createBuildStepFromFunctionCall(global, {
    callInputs: {
      device_identifier: 'medium_phone',
      lcd_width: 720,
      lcd_height: 1600,
      lcd_density: 300,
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

it('passes the session display to the native controller', async () => {
  await createStep(BuildRuntimePlatform.DARWIN).executeAsync();
  expect(startAimAsync).toHaveBeenCalledWith(
    expect.anything(),
    expect.objectContaining({
      deviceIdentifier: 'medium_phone',
      display: { width: 720, height: 1600, density: 300 },
    })
  );
});

it('fails a job scheduled on Linux before requesting the release', async () => {
  await expect(createStep(BuildRuntimePlatform.LINUX).executeAsync()).rejects.toThrow(
    'Apple Silicon macOS worker'
  );
  expect(startAimAsync).not.toHaveBeenCalled();
});

it('refuses a local-egress handoff before requesting release bytes or starting the guest', async () => {
  jest.mocked(readLocalEgressHandoffAsync).mockResolvedValueOnce({
    url: 'https://example.test',
    token: 'fixture',
    fingerprint: 'fixture',
    port: 1234,
  });
  await expect(createStep(BuildRuntimePlatform.DARWIN).executeAsync()).rejects.toThrow(
    'Local egress requires'
  );
  expect(startAimAsync).not.toHaveBeenCalled();
});

it('rejects invalid display values before requesting the release', async () => {
  await expect(
    createStep(BuildRuntimePlatform.DARWIN, { lcd_width: 0 }).executeAsync()
  ).rejects.toThrow();
  expect(startAimAsync).not.toHaveBeenCalled();
});
