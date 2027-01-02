import fs from 'fs-extra';

import { ExpoGraphqlClient } from '../../commandUtils/context/contextUtils/createGraphqlClient';
import {
  AppDebugSymbolsUploadFragment,
  AppDebugSymbolsUploadSource,
  AppDebugSymbolsUploadStatus,
  AppUploadSessionType,
} from '../../graphql/generated';
import { ObserveDebugSymbolsMutation } from '../../graphql/mutations/ObserveDebugSymbolsMutation';
import { ObserveQuery } from '../../graphql/queries/ObserveQuery';
import Log from '../../log';
import { uploadAppScopedFileAtPathToGCSAsync } from '../../uploads';
import { sleepAsync } from '../../utils/promise';
import { uploadObserveDebugSymbolsAsync } from '../debugSymbolsUpload';
import { prepareDebugSymbolsSourceAsync } from '../debugSymbolsSource';

jest.mock('../../graphql/mutations/ObserveDebugSymbolsMutation');
jest.mock('../../graphql/queries/ObserveQuery');
jest.mock('../../uploads');
jest.mock('../../utils/promise');
jest.mock('../../log');
jest.mock('../../ora', () => {
  const spinner: any = {};
  for (const method of ['start', 'warn', 'fail', 'succeed']) {
    spinner[method] = () => spinner;
  }
  return { ora: () => spinner };
});
jest.mock('../../utils/progress', () => ({ createProgressTracker: jest.fn(() => jest.fn()) }));
jest.mock('../debugSymbolsSource', () => ({
  ...jest.requireActual('../debugSymbolsSource'),
  prepareDebugSymbolsSourceAsync: jest.fn(),
}));

const mockPrepare = jest.mocked(prepareDebugSymbolsSourceAsync);
const mockUpload = jest.mocked(uploadAppScopedFileAtPathToGCSAsync);
const mockRegister = jest.mocked(ObserveDebugSymbolsMutation.registerUploadAsync);
const mockPoll = jest.mocked(ObserveQuery.debugSymbolsUploadAsync);
const mockSleep = jest.mocked(sleepAsync);
const mockStatSpy = jest.spyOn(fs, 'stat');
const mockStat = mockStatSpy as unknown as jest.Mock;

function makeUpload(
  status: AppDebugSymbolsUploadStatus,
  overrides: Partial<AppDebugSymbolsUploadFragment> = {}
): AppDebugSymbolsUploadFragment {
  return {
    id: 'upload-1',
    filename: 'MyApp.app.dSYM.zip',
    sizeBytes: 10,
    source: AppDebugSymbolsUploadSource.Dashboard,
    status,
    createdAt: '2026-01-01T00:00:00.000Z',
    updatedAt: '2026-01-01T00:00:00.000Z',
    ...overrides,
  } as AppDebugSymbolsUploadFragment;
}

const PENDING = AppDebugSymbolsUploadStatus.Pending;
const PROCESSING = AppDebugSymbolsUploadStatus.Processing;
const PROCESSED = AppDebugSymbolsUploadStatus.Processed;
const FAILED = AppDebugSymbolsUploadStatus.Failed;

describe(uploadObserveDebugSymbolsAsync, () => {
  const graphqlClient = {} as ExpoGraphqlClient;
  const cleanupAsync = jest.fn();
  let clock = 0;
  const baseOptions = {
    appId: 'app-id',
    path: 'build/MyApp.app.dSYM',
    pollIntervalMs: 3000,
    timeoutMs: 9000,
    now: () => clock,
  };

  beforeEach(() => {
    jest.resetAllMocks();
    mockPrepare.mockResolvedValue({
      kind: 'zip',
      filePath: '/tmp/MyApp.app.dSYM.zip',
      filename: 'MyApp.app.dSYM.zip',
      cleanupAsync,
    });
    mockStat.mockResolvedValue({ size: 1234 } as any);
    mockUpload.mockResolvedValue('bucket-key');
    mockRegister.mockResolvedValue(makeUpload(PENDING));
    clock = 0;
    mockSleep.mockImplementation(async ms => {
      clock += ms;
    });
  });

  afterAll(() => {
    mockStatSpy.mockRestore();
  });

  it('uploads the file, registers it with the bucket key and file name, and cleans up', async () => {
    mockPoll.mockResolvedValue(makeUpload(PROCESSED, { symbolCount: 3 }));

    await uploadObserveDebugSymbolsAsync(graphqlClient, { ...baseOptions, wait: true });

    expect(mockUpload).toHaveBeenCalledWith(
      graphqlClient,
      expect.objectContaining({
        type: AppUploadSessionType.ObserveDebugSymbols,
        appId: 'app-id',
        path: '/tmp/MyApp.app.dSYM.zip',
      })
    );
    expect(mockRegister).toHaveBeenCalledWith(graphqlClient, {
      appId: 'app-id',
      input: { bucketKey: 'bucket-key', filename: 'MyApp.app.dSYM.zip' },
    });
    expect(cleanupAsync).toHaveBeenCalledTimes(1);
  });

  it('waits until the status is PROCESSED', async () => {
    mockPoll
      .mockResolvedValueOnce(makeUpload(PROCESSING))
      .mockResolvedValueOnce(makeUpload(PROCESSED, { symbolCount: 7 }));

    const result = await uploadObserveDebugSymbolsAsync(graphqlClient, {
      ...baseOptions,
      wait: true,
    });

    expect(result.upload).toMatchObject({ status: PROCESSED, symbolCount: 7 });
    expect(mockPoll).toHaveBeenCalledTimes(2);
    expect(mockPoll).toHaveBeenCalledWith(graphqlClient, { appId: 'app-id', id: 'upload-1' });
    expect(mockSleep).toHaveBeenCalledWith(3000);
  });

  it('throws the server error message and the upload ID when the status is FAILED', async () => {
    mockPoll.mockResolvedValue(makeUpload(FAILED, { errorMessage: 'No dSYM binaries found' }));

    const promise = uploadObserveDebugSymbolsAsync(graphqlClient, { ...baseOptions, wait: true });

    await expect(promise).rejects.toThrow(
      'Processing the debug symbols failed: No dSYM binaries found'
    );
    await expect(promise).rejects.toThrow('The upload is registered (ID upload-1)');
  });

  it('fails when processing is still running at the timeout', async () => {
    mockPoll.mockResolvedValue(makeUpload(PROCESSING));

    const promise = uploadObserveDebugSymbolsAsync(graphqlClient, { ...baseOptions, wait: true });

    await expect(promise).rejects.toThrow(
      'Processing did not finish within 0.2 minutes. The upload is registered (ID upload-1) and processing continues on the server. Check it later with eas observe:debug-symbols, or pass --no-wait to skip waiting.'
    );
    expect(mockPoll).toHaveBeenCalledTimes(3);
  });

  it('counts the time of slow status requests toward the timeout', async () => {
    mockPoll.mockImplementation(async () => {
      clock += 5000;
      return makeUpload(PROCESSING);
    });

    await expect(
      uploadObserveDebugSymbolsAsync(graphqlClient, { ...baseOptions, wait: true })
    ).rejects.toThrow('Processing did not finish');

    expect(mockPoll).toHaveBeenCalledTimes(2);
    expect(mockSleep.mock.calls.map(([ms]) => ms)).toEqual([3000, 1000]);
  });

  it('keeps polling after one failed status request', async () => {
    mockPoll
      .mockRejectedValueOnce(new Error('network down'))
      .mockResolvedValueOnce(makeUpload(PROCESSED, { symbolCount: 2 }));

    const result = await uploadObserveDebugSymbolsAsync(graphqlClient, {
      ...baseOptions,
      wait: true,
    });

    expect(result.upload.status).toBe(PROCESSED);
    expect(mockPoll).toHaveBeenCalledTimes(2);
  });

  it('resets the failure count after a successful status request', async () => {
    mockPoll
      .mockRejectedValueOnce(new Error('network down'))
      .mockRejectedValueOnce(new Error('network down'))
      .mockResolvedValueOnce(makeUpload(PROCESSING))
      .mockRejectedValueOnce(new Error('network down'))
      .mockResolvedValueOnce(makeUpload(PROCESSED, { symbolCount: 2 }));

    const result = await uploadObserveDebugSymbolsAsync(graphqlClient, {
      ...baseOptions,
      timeoutMs: 60000,
      wait: true,
    });

    expect(result.upload.status).toBe(PROCESSED);
  });

  it('fails with the upload ID and the last error after 3 failed status requests in a row', async () => {
    mockPoll
      .mockRejectedValueOnce(new Error('first'))
      .mockRejectedValueOnce(new Error('second'))
      .mockRejectedValueOnce(new Error('network down'));

    const promise = uploadObserveDebugSymbolsAsync(graphqlClient, { ...baseOptions, wait: true });

    await expect(promise).rejects.toThrow('The upload is registered (ID upload-1)');
    await expect(promise).rejects.toThrow('Last error: network down');
    expect(mockPoll).toHaveBeenCalledTimes(3);
  });

  it('does not poll with --no-wait', async () => {
    const result = await uploadObserveDebugSymbolsAsync(graphqlClient, {
      ...baseOptions,
      wait: false,
    });

    expect(result).toEqual({ upload: makeUpload(PENDING) });
    expect(mockPoll).not.toHaveBeenCalled();
    expect(mockSleep).not.toHaveBeenCalled();
  });

  it('throws when the upload is not found', async () => {
    mockPoll.mockResolvedValue(null);

    await expect(
      uploadObserveDebugSymbolsAsync(graphqlClient, { ...baseOptions, wait: true })
    ).rejects.toThrow(
      'Debug symbols upload upload-1 was not found when the CLI checked its status, although the upload was registered.'
    );
  });

  it.each([
    ['zip', 1073741825],
    ['mapping', 268435457],
  ] as const)('rejects a %s over the size limit before uploading', async (kind, size) => {
    mockPrepare.mockResolvedValue({
      kind,
      filePath: '/tmp/file',
      filename: 'file',
      cleanupAsync,
    });
    mockStat.mockResolvedValue({ size } as any);

    await expect(
      uploadObserveDebugSymbolsAsync(graphqlClient, { ...baseOptions, wait: true })
    ).rejects.toThrow(`${size} bytes`);

    expect(mockUpload).not.toHaveBeenCalled();
    expect(mockRegister).not.toHaveBeenCalled();
    expect(cleanupAsync).toHaveBeenCalledTimes(1);
  });

  it('prints a zipping line through the onZipping callback', async () => {
    mockPrepare.mockImplementation(async (_path, options) => {
      options?.onZipping?.('MyApp.app.dSYM');
      return {
        kind: 'zip',
        filePath: '/tmp/MyApp.app.dSYM.zip',
        filename: 'MyApp.app.dSYM.zip',
        cleanupAsync,
      };
    });

    await uploadObserveDebugSymbolsAsync(graphqlClient, { ...baseOptions, wait: false });

    expect(Log.log).toHaveBeenCalledWith('Zipping MyApp.app.dSYM...');
  });
});
