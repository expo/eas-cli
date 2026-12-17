import { UserError } from '@expo/eas-build-job';
import spawn from '@expo/turtle-spawn';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

import { createMockLogger } from '../../../__tests__/utils/logger';
import { installIsolatedNpmPackageAsync } from '../../../utils/installIsolatedNpmPackageAsync';
import {
  findNvidiaDriverProblemAsync,
  installEmulatorCaptureAsync,
  parseExperimentalEmulatorCaptureBackendInput,
  parseExperimentalEmulatorCaptureVersionInput,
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

describe(findNvidiaDriverProblemAsync, () => {
  it('finds no problem when nvidia-smi exits 0', async () => {
    mockedSpawn.mockResolvedValue({ stdout: '', stderr: '' } as any);
    const env = { PATH: '/usr/bin' };

    await expect(findNvidiaDriverProblemAsync(env)).resolves.toBeUndefined();
    expect(mockedSpawn).toHaveBeenCalledWith('nvidia-smi', [], {
      env,
      signal: expect.any(AbortSignal),
    });
  });

  it('returns the reason when nvidia-smi fails', async () => {
    mockedSpawn.mockRejectedValue(new Error('spawn nvidia-smi ENOENT'));

    await expect(findNvidiaDriverProblemAsync({})).resolves.toBe(
      'nvidia-smi did not find a working NVIDIA driver (spawn nvidia-smi ENOENT)'
    );
  });
});

describe(installEmulatorCaptureAsync, () => {
  const env = { PATH: '/usr/bin', EAS_BUILD_NPM_CACHE_URL: 'https://npm-cache.example' };

  it('installs the package in its own directory and returns its agent library', async () => {
    setHost('linux', 'x64');
    installFiles(AGENT);
    const logger = createMockLogger();

    const capture = await installEmulatorCaptureAsync({
      version: '0.1.0',
      backend: 'default',
      env,
      logger,
    });

    expect(mockedInstall).toHaveBeenCalledWith({
      packageSpec: 'expo-emulator-capture@0.1.0',
      directory: expect.stringMatching(/^\/tmp\/eas-test\/eas-emulator-capture-package-/),
      npmCacheUrl: 'https://npm-cache.example',
      pathEnv: '/usr/bin',
      logger,
      signal: expect.any(AbortSignal),
    });
    expect(capture).toEqual({
      library: path.join(mockedInstall.mock.calls[0][0].directory, AGENT),
      backend: 'default',
    });
  });

  it('returns the NVIDIA agent library when the host has a working NVIDIA driver', async () => {
    setHost('linux', 'x64');
    installFiles(AGENT, NVIDIA_AGENT);
    const findNvidiaDriverProblem = jest.fn().mockResolvedValue(undefined);
    const logger = createMockLogger();

    const capture = await installEmulatorCaptureAsync({
      version: '0.2.0',
      backend: 'nvidia',
      env,
      logger,
      findNvidiaDriverProblem,
    });

    expect(capture).toEqual({
      library: path.join(mockedInstall.mock.calls[0][0].directory, NVIDIA_AGENT),
      backend: 'nvidia',
    });
    expect(findNvidiaDriverProblem).toHaveBeenCalledWith(env);
    expect(logger.warn).not.toHaveBeenCalled();
  });

  it('uses the default agent library when the package has no NVIDIA agent', async () => {
    setHost('linux', 'x64');
    installFiles(AGENT);
    const findNvidiaDriverProblem = jest.fn().mockResolvedValue(undefined);
    const logger = createMockLogger();

    const capture = await installEmulatorCaptureAsync({
      version: '0.1.0',
      backend: 'nvidia',
      env,
      logger,
      findNvidiaDriverProblem,
    });

    expect(capture).toEqual({
      library: path.join(mockedInstall.mock.calls[0][0].directory, AGENT),
      backend: 'default',
    });
    expect(findNvidiaDriverProblem).not.toHaveBeenCalled();
    expect(logger.warn).toHaveBeenCalledTimes(1);
    expect(logger.warn).toHaveBeenCalledWith(
      expect.stringMatching(
        /^expo-emulator-capture@0\.1\.0 has no NVIDIA agent at .*libexpo_emulator_capture_nvidia\.so\. The emulator capture uses the default backend\.$/
      )
    );
  });

  it('uses the default agent library when the host has no working NVIDIA driver', async () => {
    setHost('linux', 'x64');
    installFiles(AGENT, NVIDIA_AGENT);
    const findNvidiaDriverProblem = jest
      .fn()
      .mockResolvedValue('nvidia-smi did not find a working NVIDIA driver (exit code 9)');
    const logger = createMockLogger();

    const capture = await installEmulatorCaptureAsync({
      version: '0.2.0',
      backend: 'nvidia',
      env,
      logger,
      findNvidiaDriverProblem,
    });

    expect(capture).toEqual({
      library: path.join(mockedInstall.mock.calls[0][0].directory, AGENT),
      backend: 'default',
    });
    expect(logger.warn).toHaveBeenCalledTimes(1);
    expect(logger.warn).toHaveBeenCalledWith(
      'nvidia-smi did not find a working NVIDIA driver (exit code 9). The emulator capture uses the default backend.'
    );
  });

  it('does not probe the NVIDIA driver for the default backend', async () => {
    setHost('linux', 'x64');
    installFiles(AGENT, NVIDIA_AGENT);
    const findNvidiaDriverProblem = jest.fn();

    await installEmulatorCaptureAsync({
      version: '0.2.0',
      backend: 'default',
      env,
      logger: createMockLogger(),
      findNvidiaDriverProblem,
    });

    expect(findNvidiaDriverProblem).not.toHaveBeenCalled();
  });

  it('returns undefined when the install fails', async () => {
    setHost('linux', 'x64');
    mockedInstall.mockRejectedValue(new Error('npm error 404'));
    const logger = createMockLogger();

    await expect(
      installEmulatorCaptureAsync({ version: '0.1.0', backend: 'default', env, logger })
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
      installEmulatorCaptureAsync({ version: 'latest', backend: 'default', env, logger })
    ).resolves.toBeUndefined();
    expect(logger.warn).toHaveBeenCalledWith(
      expect.stringContaining('expo-emulator-capture@latest has no Linux x86-64 agent at')
    );
  });

  it('returns undefined on a host that is not Linux x86-64', async () => {
    setHost('darwin', 'arm64');
    const logger = createMockLogger();

    await expect(
      installEmulatorCaptureAsync({ version: '0.1.0', backend: 'default', env, logger })
    ).resolves.toBeUndefined();
    expect(mockedInstall).not.toHaveBeenCalled();
    expect(logger.warn).toHaveBeenCalledWith(expect.stringContaining('Linux x86-64'));
  });
});
