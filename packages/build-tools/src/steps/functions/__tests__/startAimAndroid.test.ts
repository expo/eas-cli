import { BuildRuntimePlatform } from '@expo/steps';

import {
  createCustomBuildContextMock,
  createGlobalContextMock,
} from '../../../__tests__/utils/context';
import { createMockLogger } from '../../../__tests__/utils/logger';
import { startAimAndroidAsync } from '../../utils/aimAndroid';
import {
  AIM_ANDROID_ARTIFACTS,
  prepareAimAndroidReleaseAsync,
} from '../../utils/aimAndroidArtifacts';
import { readLocalEgressHandoffAsync } from '../../utils/localEgress';
import { watchDeviceRunSessionStartup } from '../../utils/deviceRunSessionStartup';
import { createStartAimAndroidBuildFunction } from '../startAimAndroid';
import { createStartAndroidEmulatorBuildFunction } from '../startAndroidEmulator';

jest.mock('../../utils/aimAndroid');
jest.mock('../../utils/aimAndroidArtifacts', () => ({
  ...jest.requireActual('../../utils/aimAndroidArtifacts'),
  prepareAimAndroidReleaseAsync: jest.fn(),
}));
jest.mock('../../utils/deviceRunSessionStartup');
jest.mock('../../utils/localEgress', () => ({
  readLocalEgressHandoffAsync: jest.fn().mockResolvedValue(null),
}));

const pin = 'a'.repeat(64);

function createStep(
  runtimePlatform: BuildRuntimePlatform,
  inputs: Record<string, unknown> = {},
  version: 1 | 2 = 1
) {
  const logger = createMockLogger();
  const global = createGlobalContextMock({ logger, runtimePlatform });
  const fn = createStartAimAndroidBuildFunction(createCustomBuildContextMock(), version);
  return fn.createBuildStepFromFunctionCall(global, {
    callInputs: {
      ...(version === 1 ? { runtime_sha256: pin } : {}),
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
      release: { runtimeSha256: pin },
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

it('passes both verified workflow artifacts to native boot on the ordinary v2 step', async () => {
  const artifacts = {
    runtime: { sha256: pin, bytes: 15 },
    image: { sha256: 'b'.repeat(64), bytes: 50 },
  };
  const release = { runtimeArchive: '/cache/runtime', image: '/cache/sealed.dmg' };
  jest.mocked(prepareAimAndroidReleaseAsync).mockResolvedValueOnce(release);
  await createStep(BuildRuntimePlatform.DARWIN, { artifacts }, 2).executeAsync();
  expect(prepareAimAndroidReleaseAsync).toHaveBeenCalledWith(
    expect.anything(),
    artifacts,
    expect.anything(),
    expect.anything()
  );
  expect(startAimAndroidAsync).toHaveBeenCalledWith(
    expect.anything(),
    expect.objectContaining({ release })
  );
});

it('boots the worker release through the ordinary versioned Android step with only the flag and profile', async () => {
  const global = createGlobalContextMock({ runtimePlatform: BuildRuntimePlatform.DARWIN });
  const ctx = createCustomBuildContextMock();
  const release = { runtimeArchive: '/cache/runtime', image: '/cache/image' };
  jest.mocked(prepareAimAndroidReleaseAsync).mockResolvedValueOnce(release);
  jest
    .mocked(startAimAndroidAsync)
    .mockResolvedValueOnce({ logDirectory: '/tmp/fixture', deviceEnv: {} });
  const step = createStartAndroidEmulatorBuildFunction(ctx, 2).createBuildStepFromFunctionCall(
    global,
    {
      callInputs: {
        use_aim: true,
        device_identifier: 'medium_phone',
        lcd_width: 720,
        lcd_height: 1600,
        lcd_density: 300,
      },
      env: { DEVICE_RUN_SESSION_ID: 'session' },
    }
  );
  await step.executeAsync();
  expect(prepareAimAndroidReleaseAsync).toHaveBeenCalledWith(
    ctx,
    AIM_ANDROID_ARTIFACTS,
    expect.anything(),
    expect.anything()
  );
  expect(startAimAndroidAsync).toHaveBeenCalledWith(
    global,
    expect.objectContaining({
      release,
      deviceIdentifier: 'medium_phone',
      display: { width: 720, height: 1600, density: 300 },
    })
  );
});

it.each([
  [BuildRuntimePlatform.LINUX, {}, 'Apple Silicon macOS worker'],
  [
    BuildRuntimePlatform.DARWIN,
    { system_image_package: 'system-images;android-35;google_apis;x86_64' },
    'Omit system_image_package',
  ],
] as const)(
  'rejects a flagged step with an incompatible host or image before download',
  async (runtimePlatform, extra, message) => {
    const step = createStartAndroidEmulatorBuildFunction(
      createCustomBuildContextMock(),
      2
    ).createBuildStepFromFunctionCall(createGlobalContextMock({ runtimePlatform }), {
      callInputs: { use_aim: true, device_identifier: 'pixel_9', ...extra },
      env: { DEVICE_RUN_SESSION_ID: 'session' },
    });
    await expect(step.executeAsync()).rejects.toThrow(message);
    expect(prepareAimAndroidReleaseAsync).not.toHaveBeenCalled();
    expect(startAimAndroidAsync).not.toHaveBeenCalled();
  }
);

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
  expect(prepareAimAndroidReleaseAsync).not.toHaveBeenCalled();
  expect(startAimAndroidAsync).not.toHaveBeenCalled();
});

it('fails the session if its pinned image has expired', async () => {
  const artifacts = {
    runtime: { sha256: pin, bytes: 15 },
    image: { sha256: 'b'.repeat(64), bytes: 50 },
  };
  jest.mocked(prepareAimAndroidReleaseAsync).mockRejectedValueOnce(new Error('expired image'));
  await expect(
    createStep(BuildRuntimePlatform.DARWIN, { artifacts }, 2).executeAsync()
  ).rejects.toThrow('expired image');
  expect(startAimAndroidAsync).not.toHaveBeenCalled();
});

it('rejects partial display overrides before starting a device', async () => {
  await expect(
    createStep(BuildRuntimePlatform.DARWIN, { lcd_width: 500 }).executeAsync()
  ).rejects.toThrow();
  expect(startAimAndroidAsync).not.toHaveBeenCalled();
});

it('allows a 326-second cold start to finish', async () => {
  jest.useFakeTimers({ doNotFake: ['nextTick', 'setImmediate'] });
  try {
    const booting = new Promise<void>(started => {
      jest.mocked(startAimAndroidAsync).mockImplementationOnce(async () => {
        started();
        await new Promise<void>(resolve => setTimeout(resolve, 326_000));
        return { logDirectory: '/fixture/logs', deviceEnv: {} };
      });
    });
    const result = createStep(BuildRuntimePlatform.DARWIN).executeAsync();
    await booting;
    await jest.advanceTimersByTimeAsync(326_000);
    await expect(result).resolves.toBeUndefined();
  } finally {
    jest.useRealTimers();
  }
});

it('cancels the AIM step after its mount, launcher and unlock budget expires', async () => {
  jest.useFakeTimers({ doNotFake: ['nextTick', 'setImmediate'] });
  try {
    const booting = new Promise<AbortSignal>(started => {
      jest.mocked(startAimAndroidAsync).mockImplementationOnce(async (_global, { signal }) => {
        started(signal);
        await new Promise<void>(resolve =>
          signal.addEventListener('abort', () => resolve(), { once: true })
        );
        return { logDirectory: '/fixture/logs', deviceEnv: {} };
      });
    });
    const result = expect(createStep(BuildRuntimePlatform.DARWIN).executeAsync()).rejects.toThrow(
      'Native AIM Android startup timed out after 840000ms'
    );
    const signal = await booting;
    await jest.advanceTimersByTimeAsync(14 * 60_000 - 1);
    expect(signal.aborted).toBe(false);
    await jest.advanceTimersByTimeAsync(1);
    await result;
    expect(signal.aborted).toBe(true);
  } finally {
    jest.useRealTimers();
  }
});
