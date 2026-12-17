import spawn from '@expo/turtle-spawn';

import { createMockLogger } from '../../../__tests__/utils/logger';
import { installEmulatorCaptureAsync } from '../emulatorCapture';
import {
  enableEmulatorCaptureInHubEnv,
  parseEmulatorCaptureInputs,
  prepareEmulatorCaptureAsync,
  skipEmulatorCapture,
} from '../emulatorCaptureSetup';

jest.mock('@expo/turtle-spawn', () => ({
  __esModule: true,
  default: jest.fn(),
}));

jest.mock('../emulatorCapture', () => ({
  ...jest.requireActual('../emulatorCapture'),
  installEmulatorCaptureAsync: jest.fn(),
}));

const LIBRARY = '/tmp/package/libexpo_emulator_capture.so';
const NVIDIA_LIBRARY = '/tmp/package/libexpo_emulator_capture_nvidia.so';
const mockedSpawn = jest.mocked(spawn);
const mockedInstall = jest.mocked(installEmulatorCaptureAsync);

beforeEach(() => {
  mockedSpawn.mockReset().mockResolvedValue({ stdout: '', stderr: '' } as never);
  mockedInstall.mockReset().mockResolvedValue(LIBRARY);
});

describe(parseEmulatorCaptureInputs, () => {
  it('returns undefined without inputs', () => {
    expect(parseEmulatorCaptureInputs({ version: undefined, backend: undefined })).toBeUndefined();
  });

  it('returns the version and the backend', () => {
    expect(parseEmulatorCaptureInputs({ version: '0.2.0', backend: 'nvidia' })).toEqual({
      version: '0.2.0',
      backend: 'nvidia',
    });
    expect(parseEmulatorCaptureInputs({ version: '0.1.0', backend: '' })).toEqual({
      version: '0.1.0',
      backend: undefined,
    });
  });

  it('rejects a backend without a version', () => {
    expect(() => parseEmulatorCaptureInputs({ version: undefined, backend: 'nvidia' })).toThrow(
      expect.objectContaining({ errorCode: 'EAS_EMULATOR_CAPTURE_INVALID_INPUT' })
    );
  });
});

describe(prepareEmulatorCaptureAsync, () => {
  const env = { PATH: '/usr/bin' };

  it('does nothing without a request', async () => {
    await expect(
      prepareEmulatorCaptureAsync(undefined, { env, logger: createMockLogger() })
    ).resolves.toBeUndefined();
    expect(mockedSpawn).not.toHaveBeenCalled();
    expect(mockedInstall).not.toHaveBeenCalled();
  });

  it('installs the default agent without checking for a GPU', async () => {
    await expect(
      prepareEmulatorCaptureAsync({ version: '0.1.0' }, { env, logger: createMockLogger() })
    ).resolves.toEqual({ version: '0.1.0', library: LIBRARY });
    expect(mockedSpawn).not.toHaveBeenCalled();
  });

  it('checks for an NVIDIA GPU before it installs the NVIDIA agent', async () => {
    mockedInstall.mockResolvedValue(NVIDIA_LIBRARY);

    await expect(
      prepareEmulatorCaptureAsync(
        { version: '0.2.0', backend: 'nvidia' },
        { env, logger: createMockLogger() }
      )
    ).resolves.toEqual({ version: '0.2.0', backend: 'nvidia', library: NVIDIA_LIBRARY });

    expect(mockedSpawn).toHaveBeenCalledWith('nvidia-smi', [], expect.objectContaining({ env }));
    expect(mockedSpawn.mock.invocationCallOrder[0]).toBeLessThan(
      mockedInstall.mock.invocationCallOrder[0]
    );
    expect(mockedInstall).toHaveBeenCalledWith(
      expect.objectContaining({ version: '0.2.0', backend: 'nvidia' })
    );
  });

  it('fails without installing when nvidia-smi fails', async () => {
    mockedSpawn.mockRejectedValue(new Error('nvidia-smi exited with non-zero code: 9'));

    await expect(
      prepareEmulatorCaptureAsync(
        { version: '0.2.0', backend: 'nvidia' },
        { env, logger: createMockLogger() }
      )
    ).rejects.toThrow(
      expect.objectContaining({ errorCode: 'EAS_EMULATOR_CAPTURE_NVIDIA_UNAVAILABLE' })
    );
    expect(mockedInstall).not.toHaveBeenCalled();
  });

  it('returns undefined when the default agent does not install', async () => {
    mockedInstall.mockResolvedValue(undefined);

    await expect(
      prepareEmulatorCaptureAsync({ version: '0.1.0' }, { env, logger: createMockLogger() })
    ).resolves.toBeUndefined();
  });
});

describe(enableEmulatorCaptureInHubEnv, () => {
  const socketPath = '/tmp/expo-emulator-capture/emulator-5554.sock';

  it('turns the capture on and selects the NVIDIA backend', () => {
    const env = { PATH: '/usr/bin' };
    const logger = createMockLogger();

    expect(
      enableEmulatorCaptureInHubEnv(env, {
        agent: { version: '0.2.0', backend: 'nvidia', library: NVIDIA_LIBRARY },
        serialId: 'emulator-5554',
        socketPath,
        logger,
      })
    ).toBe(true);

    expect(env).toEqual({
      PATH: '/usr/bin',
      EXPO_DEVICE_HUB_EXPERIMENTAL_EMULATOR_CAPTURE: '1',
      EXPO_DEVICE_HUB_EMULATOR_CAPTURE_LIBRARY: NVIDIA_LIBRARY,
      EXPO_EMULATOR_CAPTURE_BACKEND: 'nvidia',
    });
    expect(logger.info).toHaveBeenCalledWith(
      `emulator-5554 preloads expo-emulator-capture@0.2.0 with the nvidia backend, and its agent socket is ${socketPath}. The session starts expo-device-hub with the emulator capture on.`
    );
  });

  it('removes a stray backend variable for the default backend', () => {
    const env: Record<string, string | undefined> = { EXPO_EMULATOR_CAPTURE_BACKEND: 'nvidia' };

    enableEmulatorCaptureInHubEnv(env, {
      agent: { version: '0.1.0', library: LIBRARY },
      serialId: 'emulator-5554',
      socketPath,
      logger: createMockLogger(),
    });

    expect(env).toEqual({
      EXPO_DEVICE_HUB_EXPERIMENTAL_EMULATOR_CAPTURE: '1',
      EXPO_DEVICE_HUB_EMULATOR_CAPTURE_LIBRARY: LIBRARY,
    });
  });

  it.each([
    ['without an agent', undefined, socketPath],
    ['without an agent socket', { version: '0.1.0', library: LIBRARY }, undefined],
  ])('changes nothing %s', (_description, agent, agentSocketPath) => {
    const env = { EXPO_EMULATOR_CAPTURE_BACKEND: 'nvidia' };

    expect(
      enableEmulatorCaptureInHubEnv(env, {
        agent,
        serialId: 'emulator-5560',
        socketPath: agentSocketPath,
        logger: createMockLogger(),
      })
    ).toBe(false);

    expect(env).toEqual({ EXPO_EMULATOR_CAPTURE_BACKEND: 'nvidia' });
  });
});

describe(skipEmulatorCapture, () => {
  it('does nothing without a request', () => {
    const logger = createMockLogger();
    skipEmulatorCapture(undefined, { device: 'an iOS Simulator', logger });
    expect(logger.warn).not.toHaveBeenCalled();
  });

  it('warns for the default backend', () => {
    const logger = createMockLogger();
    skipEmulatorCapture({ version: '0.1.0' }, { device: 'an AIM device', logger });
    expect(logger.warn).toHaveBeenCalledTimes(1);
    expect(logger.warn).toHaveBeenCalledWith(
      'This session runs on an AIM device and starts no Android Emulator, so it runs without the experimental emulator capture.'
    );
  });

  it('fails for the NVIDIA backend', () => {
    expect(() =>
      skipEmulatorCapture(
        { version: '0.2.0', backend: 'nvidia' },
        { device: 'an iOS Simulator', logger: createMockLogger() }
      )
    ).toThrow(expect.objectContaining({ errorCode: 'EAS_EMULATOR_CAPTURE_NVIDIA_UNAVAILABLE' }));
  });
});
