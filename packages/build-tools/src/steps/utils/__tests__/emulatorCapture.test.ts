import { UserError } from '@expo/eas-build-job';
import spawn from '@expo/turtle-spawn';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

import { createMockLogger } from '../../../__tests__/utils/logger';
import { installIsolatedNpmPackageAsync } from '../../../utils/installIsolatedNpmPackageAsync';
import {
  assertNvidiaGpuAvailableAsync,
  enableEmulatorCaptureInHubEnv,
  installEmulatorCaptureAsync,
  parseEmulatorCaptureInputs,
  parseExperimentalEmulatorCaptureBackendInput,
  parseExperimentalEmulatorCaptureVersionInput,
  prepareEmulatorCaptureAsync,
  skipEmulatorCapture,
} from '../emulatorCapture';

jest.mock('@expo/turtle-spawn', () => ({
  __esModule: true,
  default: jest.fn(),
}));

jest.mock('../../../utils/installIsolatedNpmPackageAsync', () => ({
  installIsolatedNpmPackageAsync: jest.fn(),
}));

const TEMPORARY_DIRECTORY = '/tmp/eas-test';
const AGENT = 'node_modules/expo-emulator-capture/dist/linux-x64/libexpo_emulator_capture.so';
const NVIDIA_AGENT =
  'node_modules/expo-emulator-capture/dist/linux-x64/libexpo_emulator_capture_nvidia.so';
const LIBRARY = '/tmp/package/libexpo_emulator_capture.so';
const NVIDIA_LIBRARY = '/tmp/package/libexpo_emulator_capture_nvidia.so';
const mockedInstall = jest.mocked(installIsolatedNpmPackageAsync);
const mockedSpawn = jest.mocked(spawn);
const { platform, arch } = process;

function setHost(hostPlatform: NodeJS.Platform, hostArch: string): void {
  Object.defineProperty(process, 'platform', { value: hostPlatform });
  Object.defineProperty(process, 'arch', { value: hostArch });
}

/** Makes the mocked install write these package files. */
function installFiles(...files: string[]): void {
  mockedInstall.mockImplementation(async ({ directory }) => {
    for (const file of files) {
      fs.mkdirSync(path.dirname(path.join(directory, file)), { recursive: true });
      fs.writeFileSync(path.join(directory, file), '');
    }
  });
}

beforeEach(() => {
  jest.spyOn(os, 'tmpdir').mockReturnValue(TEMPORARY_DIRECTORY);
  fs.mkdirSync(TEMPORARY_DIRECTORY, { recursive: true });
  mockedInstall.mockReset();
  mockedSpawn.mockReset();
});

afterEach(() => {
  jest.restoreAllMocks();
  setHost(platform, arch);
});

describe(parseExperimentalEmulatorCaptureVersionInput, () => {
  it.each([undefined, null, ''])('turns the capture off for %p', value => {
    expect(parseExperimentalEmulatorCaptureVersionInput(value)).toBeUndefined();
  });

  it.each(['0.1.0', '0.1.0-canary-20261106-2b670aa', 'canary', 'latest'])('accepts %s', value => {
    expect(parseExperimentalEmulatorCaptureVersionInput(value)).toBe(value);
  });

  it.each([
    '^0.1.0',
    '../0.1.0',
    'npm:other-package@1.0.0',
    'file:/tmp/agent',
    '0.1.0 ',
    '-0.1.0',
    'x'.repeat(129),
    1,
  ])('rejects %p', value => {
    expect(() => parseExperimentalEmulatorCaptureVersionInput(value)).toThrow(UserError);
  });
});

describe(parseExperimentalEmulatorCaptureBackendInput, () => {
  it.each([undefined, null, ''])('uses the default backend for %p', value => {
    expect(parseExperimentalEmulatorCaptureBackendInput(value)).toBeUndefined();
  });

  it('accepts nvidia', () => {
    expect(parseExperimentalEmulatorCaptureBackendInput('nvidia')).toBe('nvidia');
  });

  it.each(['NVIDIA', 'nvidia ', 'default', 'x264', 1])('rejects %p', value => {
    expect(() => parseExperimentalEmulatorCaptureBackendInput(value)).toThrow(
      expect.objectContaining({ errorCode: 'EAS_EMULATOR_CAPTURE_INVALID_BACKEND' })
    );
  });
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

describe(assertNvidiaGpuAvailableAsync, () => {
  it('resolves when nvidia-smi exits 0', async () => {
    mockedSpawn.mockResolvedValue({ stdout: '', stderr: '' } as any);
    const env = { PATH: '/usr/bin' };

    await expect(assertNvidiaGpuAvailableAsync(env)).resolves.toBeUndefined();
    expect(mockedSpawn).toHaveBeenCalledWith('nvidia-smi', [], {
      env,
      signal: expect.any(AbortSignal),
    });
  });

  it('throws with the nvidia-smi error as the cause when nvidia-smi fails', async () => {
    const cause = new Error('spawn nvidia-smi ENOENT');
    mockedSpawn.mockRejectedValue(cause);

    const error = await assertNvidiaGpuAvailableAsync({}).catch(err => err);

    expect(error).toBeInstanceOf(UserError);
    expect(error).toMatchObject({
      errorCode: 'EAS_EMULATOR_CAPTURE_NVIDIA_UNAVAILABLE',
      cause,
    });
    expect(error.message).toMatch(
      /^nvidia-smi did not find a working NVIDIA GPU \(spawn nvidia-smi ENOENT\)\. .*Run the job on a Linux runner with an NVIDIA GPU/
    );
  });
});

describe(installEmulatorCaptureAsync, () => {
  const env = { PATH: '/usr/bin', EAS_BUILD_NPM_CACHE_URL: 'https://npm-cache.example' };
  const nvidiaUnavailable = expect.objectContaining({
    errorCode: 'EAS_EMULATOR_CAPTURE_NVIDIA_UNAVAILABLE',
  });

  it('installs the package in its own directory and returns its agent library', async () => {
    setHost('linux', 'x64');
    installFiles(AGENT, NVIDIA_AGENT);
    const logger = createMockLogger();

    const library = await installEmulatorCaptureAsync({ version: '0.1.0', env, logger });

    expect(mockedInstall).toHaveBeenCalledWith({
      packageSpec: 'expo-emulator-capture@0.1.0',
      directory: expect.stringMatching(/^\/tmp\/eas-test\/eas-emulator-capture-package-/),
      npmCacheUrl: 'https://npm-cache.example',
      pathEnv: '/usr/bin',
      logger,
      signal: expect.any(AbortSignal),
    });
    expect(library).toBe(path.join(mockedInstall.mock.calls[0][0].directory, AGENT));
  });

  it('returns the NVIDIA agent library for the nvidia backend', async () => {
    setHost('linux', 'x64');
    installFiles(AGENT, NVIDIA_AGENT);
    const logger = createMockLogger();

    const library = await installEmulatorCaptureAsync({
      version: '0.2.0',
      backend: 'nvidia',
      env,
      logger,
    });

    expect(library).toBe(path.join(mockedInstall.mock.calls[0][0].directory, NVIDIA_AGENT));
    expect(logger.warn).not.toHaveBeenCalled();
  });

  it('throws for the nvidia backend when the package has no NVIDIA agent', async () => {
    setHost('linux', 'x64');
    installFiles(AGENT);

    await expect(
      installEmulatorCaptureAsync({
        version: '0.1.0',
        backend: 'nvidia',
        env,
        logger: createMockLogger(),
      })
    ).rejects.toThrow(
      expect.objectContaining({
        errorCode: 'EAS_EMULATOR_CAPTURE_NVIDIA_UNAVAILABLE',
        message: expect.stringMatching(
          /^expo-emulator-capture@0\.1\.0 has no NVIDIA agent at .*libexpo_emulator_capture_nvidia\.so\. .*expo-emulator-capture 0\.2\.0 or later/
        ),
      })
    );
  });

  it('throws for the nvidia backend when the install fails', async () => {
    setHost('linux', 'x64');
    const cause = new Error('npm error 404');
    mockedInstall.mockRejectedValue(cause);

    await expect(
      installEmulatorCaptureAsync({
        version: '0.2.0',
        backend: 'nvidia',
        env,
        logger: createMockLogger(),
      })
    ).rejects.toThrow(
      expect.objectContaining({
        errorCode: 'EAS_EMULATOR_CAPTURE_NVIDIA_UNAVAILABLE',
        message: expect.stringMatching(/^Could not install expo-emulator-capture@0\.2\.0\. /),
        cause,
      })
    );
  });

  it('throws for the nvidia backend on a host that is not Linux x86-64', async () => {
    setHost('darwin', 'arm64');

    await expect(
      installEmulatorCaptureAsync({
        version: '0.2.0',
        backend: 'nvidia',
        env,
        logger: createMockLogger(),
      })
    ).rejects.toThrow(nvidiaUnavailable);
    expect(mockedInstall).not.toHaveBeenCalled();
  });

  it('returns undefined when the install fails', async () => {
    setHost('linux', 'x64');
    mockedInstall.mockRejectedValue(new Error('npm error 404'));
    const logger = createMockLogger();

    await expect(
      installEmulatorCaptureAsync({ version: '0.1.0', env, logger })
    ).resolves.toBeUndefined();
    expect(logger.warn).toHaveBeenCalledWith(
      expect.objectContaining({ err: expect.any(Error) }),
      expect.stringContaining('Could not install expo-emulator-capture@0.1.0')
    );
  });

  it('returns undefined when the package has no Linux agent library', async () => {
    setHost('linux', 'x64');
    mockedInstall.mockResolvedValue(undefined);
    const logger = createMockLogger();

    await expect(
      installEmulatorCaptureAsync({ version: 'latest', env, logger })
    ).resolves.toBeUndefined();
    expect(logger.warn).toHaveBeenCalledWith(
      expect.stringContaining('expo-emulator-capture@latest has no Linux x86-64 agent at')
    );
  });

  it('returns undefined on a host that is not Linux x86-64', async () => {
    setHost('darwin', 'arm64');
    const logger = createMockLogger();

    await expect(
      installEmulatorCaptureAsync({ version: '0.1.0', env, logger })
    ).resolves.toBeUndefined();
    expect(mockedInstall).not.toHaveBeenCalled();
    expect(logger.warn).toHaveBeenCalledWith(expect.stringContaining('Linux x86-64'));
  });
});

describe(prepareEmulatorCaptureAsync, () => {
  const env = { PATH: '/usr/bin' };
  const nvidiaUnavailable = expect.objectContaining({
    errorCode: 'EAS_EMULATOR_CAPTURE_NVIDIA_UNAVAILABLE',
  });

  beforeEach(() => {
    setHost('linux', 'x64');
  });

  it('does nothing without a request', async () => {
    await expect(
      prepareEmulatorCaptureAsync(undefined, { env, logger: createMockLogger() })
    ).resolves.toBeUndefined();
    expect(mockedSpawn).not.toHaveBeenCalled();
    expect(mockedInstall).not.toHaveBeenCalled();
  });

  it('installs the default agent without checking for a GPU', async () => {
    installFiles(AGENT, NVIDIA_AGENT);

    const agent = await prepareEmulatorCaptureAsync(
      { version: '0.1.0' },
      { env, logger: createMockLogger() }
    );

    expect(agent).toEqual({
      version: '0.1.0',
      library: path.join(mockedInstall.mock.calls[0][0].directory, AGENT),
    });
    expect(mockedSpawn).not.toHaveBeenCalled();
  });

  it('checks for an NVIDIA GPU before it installs the NVIDIA agent', async () => {
    mockedSpawn.mockResolvedValue({ stdout: '', stderr: '' } as any);
    installFiles(AGENT, NVIDIA_AGENT);

    const agent = await prepareEmulatorCaptureAsync(
      { version: '0.2.0', backend: 'nvidia' },
      { env, logger: createMockLogger() }
    );

    expect(agent).toEqual({
      version: '0.2.0',
      backend: 'nvidia',
      library: path.join(mockedInstall.mock.calls[0][0].directory, NVIDIA_AGENT),
    });
    expect(mockedSpawn).toHaveBeenCalledWith('nvidia-smi', [], expect.objectContaining({ env }));
    expect(mockedSpawn.mock.invocationCallOrder[0]).toBeLessThan(
      mockedInstall.mock.invocationCallOrder[0]
    );
    expect(mockedInstall).toHaveBeenCalledWith(
      expect.objectContaining({ packageSpec: 'expo-emulator-capture@0.2.0' })
    );
  });

  it('fails without installing when nvidia-smi fails', async () => {
    mockedSpawn.mockRejectedValue(new Error('nvidia-smi exited with non-zero code: 9'));

    await expect(
      prepareEmulatorCaptureAsync(
        { version: '0.2.0', backend: 'nvidia' },
        { env, logger: createMockLogger() }
      )
    ).rejects.toThrow(nvidiaUnavailable);
    expect(mockedInstall).not.toHaveBeenCalled();
  });

  it('fails when the NVIDIA agent does not install', async () => {
    mockedSpawn.mockResolvedValue({ stdout: '', stderr: '' } as any);
    mockedInstall.mockRejectedValue(new Error('npm error 404'));

    await expect(
      prepareEmulatorCaptureAsync(
        { version: '0.2.0', backend: 'nvidia' },
        { env, logger: createMockLogger() }
      )
    ).rejects.toThrow(nvidiaUnavailable);
  });

  it('returns undefined when the default agent does not install', async () => {
    mockedInstall.mockRejectedValue(new Error('npm error 404'));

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
