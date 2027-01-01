import { BuildRuntimePlatform } from '@expo/steps';

import { testAimArtifacts, testGuardedAimArtifacts } from '../../../__tests__/utils/aimArtifacts';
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
  ...jest.requireActual('../../utils/localEgress'),
  readLocalEgressHandoffAsync: jest.fn().mockResolvedValue(null),
}));

function createStep(
  runtimePlatform: BuildRuntimePlatform,
  callInputs: Record<string, string | number | boolean> = {},
  artifacts = testAimArtifacts
) {
  const logger = createMockLogger();
  const global = createGlobalContextMock({ logger, runtimePlatform });
  const fn = createStartAimBuildFunction(createCustomBuildContextMock());
  return fn.createBuildStepFromFunctionCall(global, {
    callInputs: {
      aim_artifacts: artifacts,
      ...callInputs,
      log_sources: ['device-logcat'],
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
  ['without display inputs', {}],
  [
    'with legacy display inputs',
    { device_identifier: 'medium_phone', lcd_width: 720, lcd_height: 1600, lcd_density: 300 },
  ],
] as const)('uses the fixed AIM display %s', async (_label, displayInputs) => {
  await createStep(BuildRuntimePlatform.DARWIN, displayInputs).executeAsync();
  expect(startAimAsync).toHaveBeenCalledTimes(1);
  const [, options] = jest.mocked(startAimAsync).mock.calls[0];
  expect(options.artifacts).toEqual(testAimArtifacts);
  expect(options).not.toHaveProperty('display');
  expect(options).not.toHaveProperty('deviceIdentifier');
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
    'without the local_egress boot input'
  );
  expect(startAimAsync).not.toHaveBeenCalled();
});

it('requires a matching relay handoff for a local egress boot', async () => {
  const handoff = {
    url: 'https://example.test',
    token: 'fixture',
    fingerprint: 'fixture',
    port: 8899,
    platform: 'android' as const,
  };
  await expect(
    createStep(BuildRuntimePlatform.DARWIN, { local_egress: true }).executeAsync()
  ).rejects.toThrow('requires the AIM relay handoff');
  jest.mocked(readLocalEgressHandoffAsync).mockResolvedValueOnce(handoff);
  await expect(
    createStep(BuildRuntimePlatform.DARWIN, { local_egress: true }).executeAsync()
  ).rejects.toThrow('requires the AIM relay handoff');
  expect(startAimAsync).not.toHaveBeenCalled();

  jest.mocked(readLocalEgressHandoffAsync).mockResolvedValueOnce({ ...handoff, runtime: 'aim' });
  await createStep(
    BuildRuntimePlatform.DARWIN,
    { local_egress: true },
    testGuardedAimArtifacts
  ).executeAsync();
  expect(startAimAsync).toHaveBeenCalledWith(
    expect.anything(),
    expect.objectContaining({ localEgress: true, artifacts: testGuardedAimArtifacts })
  );
});
