import { Platform, Workflow } from '@expo/eas-build-job';

import { createFingerprintAsync } from '../../fingerprint/cli';
import { resolveRuntimeVersionAsync } from '../../project/resolveRuntimeVersionAsync';
import { resolveRuntimeVersionAndFingerprintAsync } from '../runtimeAndFingerprint';

jest.mock('../../fingerprint/cli');
jest.mock('../../project/resolveRuntimeVersionAsync');

const mockResolveRuntimeVersionAsync = jest.mocked(resolveRuntimeVersionAsync);
const mockCreateFingerprintAsync = jest.mocked(createFingerprintAsync);

const params = {
  exp: { name: 'MyApp', slug: 'my-app' },
  platform: Platform.IOS,
  workflow: Workflow.MANAGED,
  projectDir: '/app',
  env: { APP_ENV: 'production' },
};

describe(resolveRuntimeVersionAndFingerprintAsync, () => {
  beforeEach(() => {
    jest.resetAllMocks();
  });

  it('uses the runtime version as the fingerprint with the fingerprint runtime version policy', async () => {
    const fingerprintSources = [{ type: 'file', filePath: 'app.json' }];
    mockResolveRuntimeVersionAsync.mockResolvedValue({
      runtimeVersion: 'fingerprint-hash',
      expoUpdatesRuntimeFingerprint: { fingerprintSources, isDebugFingerprintSource: false },
      expoUpdatesRuntimeFingerprintHash: 'fingerprint-hash',
    });

    await expect(resolveRuntimeVersionAndFingerprintAsync(params)).resolves.toEqual({
      runtimeVersion: 'fingerprint-hash',
      fingerprint: {
        hash: 'fingerprint-hash',
        sources: { fingerprintSources, isDebugFingerprintSource: false },
      },
    });
    expect(mockResolveRuntimeVersionAsync).toHaveBeenCalledWith({ ...params, cwd: '/app' });
    expect(mockCreateFingerprintAsync).not.toHaveBeenCalled();
  });

  it('computes the fingerprint with another runtime version policy', async () => {
    mockResolveRuntimeVersionAsync.mockResolvedValue({
      runtimeVersion: '1.0.0',
      expoUpdatesRuntimeFingerprint: null,
      expoUpdatesRuntimeFingerprintHash: null,
    });
    mockCreateFingerprintAsync.mockResolvedValue({
      hash: 'project-hash',
      sources: [],
      isDebugSource: false,
    });

    await expect(resolveRuntimeVersionAndFingerprintAsync(params)).resolves.toEqual({
      runtimeVersion: '1.0.0',
      fingerprint: {
        hash: 'project-hash',
        sources: { fingerprintSources: [], isDebugFingerprintSource: false },
      },
    });
    expect(mockCreateFingerprintAsync).toHaveBeenCalledWith('/app', {
      workflow: Workflow.MANAGED,
      platforms: [Platform.IOS],
      env: params.env,
    });
  });

  it('computes the fingerprint without expo-updates', async () => {
    mockResolveRuntimeVersionAsync.mockResolvedValue(null);
    mockCreateFingerprintAsync.mockResolvedValue({
      hash: 'project-hash',
      sources: [],
      isDebugSource: false,
    });

    await expect(resolveRuntimeVersionAndFingerprintAsync(params)).resolves.toEqual({
      runtimeVersion: undefined,
      fingerprint: {
        hash: 'project-hash',
        sources: { fingerprintSources: [], isDebugFingerprintSource: false },
      },
    });
  });

  it('returns no fingerprint when it cannot be computed', async () => {
    mockResolveRuntimeVersionAsync.mockResolvedValue(null);
    mockCreateFingerprintAsync.mockResolvedValue(null);

    await expect(resolveRuntimeVersionAndFingerprintAsync(params)).resolves.toEqual({
      runtimeVersion: undefined,
    });
  });
});
