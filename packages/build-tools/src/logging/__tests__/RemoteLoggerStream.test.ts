import { text } from 'node:stream/consumers';

import { createMockLogger } from '../../__tests__/utils/logger';
import { SignedUrlUploadApiError, uploadWithSignedUrl } from '../../storage/uploadWithSignedUrl';
import RemoteLoggerStream from '../RemoteLoggerStream';

jest.unmock('fs');
jest.unmock('node:fs');
jest.mock('../../storage/uploadWithSignedUrl', () => ({
  ...jest.requireActual('../../storage/uploadWithSignedUrl'),
  uploadWithSignedUrl: jest.fn(),
}));

const uploadMock = jest.mocked(uploadWithSignedUrl);
const signedUrl = { url: 'https://example.test/logs', headers: {} };
const createOnlySignedUrl = {
  url: 'https://example.test/logs?signature=fixture',
  headers: { 'x-goog-if-generation-match': '0' },
};

describe(RemoteLoggerStream.name, () => {
  beforeEach(() => {
    uploadMock.mockReset().mockResolvedValue(undefined);
  });

  afterEach(() => {
    jest.restoreAllMocks();
  });

  it('reports an expired initial upload and still flushes the buffered logs with defaults', async () => {
    const logger = createMockLogger();
    const stream = new RemoteLoggerStream({
      logger,
      uploadMethod: { signedUrl },
      options: { uploadIntervalMs: 10_000 },
    });
    const controller = new AbortController();
    const timeout = jest.spyOn(AbortSignal, 'timeout').mockReturnValue(controller.signal);
    const onFailure = jest.fn();
    const error = new DOMException('Initial upload timed out', 'TimeoutError');
    let finalLogs: string | undefined;
    uploadMock
      .mockImplementationOnce(async ({ srcGeneratorAsync }) => {
        expect(await text(await srcGeneratorAsync())).toBe('');
        controller.abort(error);
        throw error;
      })
      .mockImplementationOnce(async ({ srcGeneratorAsync }) => {
        finalLogs = await text(await srcGeneratorAsync());
      });

    await stream.init({ createOnlySignedUrl, timeoutMs: 5_000, onFailure });
    stream.write({ msg: 'first record' });
    stream.write({ msg: 'second record' });
    await stream.cleanUp();

    expect(timeout).toHaveBeenCalledWith(5_000);
    expect(uploadMock).toHaveBeenCalledTimes(2);
    expect(uploadMock.mock.calls[0][0].signedUrl).toEqual(createOnlySignedUrl);
    expect(uploadMock.mock.calls[0][1]).toEqual({ retries: 0, signal: controller.signal });
    expect(uploadMock.mock.calls[1][0].signedUrl).toEqual(signedUrl);
    expect(uploadMock.mock.calls[1][1]).toBeUndefined();
    expect(jest.mocked(logger.error).mock.calls).toEqual([
      [{ err: error }, 'Failed to upload logs file'],
    ]);
    expect(onFailure).toHaveBeenCalledTimes(1);
    expect(onFailure).toHaveBeenCalledWith({
      error,
      timedOut: true,
      elapsedMs: expect.any(Number),
    });
    expect(finalLogs).toBe('{"msg":"first record"}\n{"msg":"second record"}\n');
  });

  it('does not report a create-only rejection when the log object already exists', async () => {
    const logger = createMockLogger();
    const stream = new RemoteLoggerStream({
      logger,
      uploadMethod: { signedUrl },
      options: { uploadIntervalMs: 10_000 },
    });
    const onFailure = jest.fn();
    uploadMock.mockRejectedValueOnce(
      new SignedUrlUploadApiError({ status: 412, statusText: 'Precondition Failed' })
    );

    await stream.init({ createOnlySignedUrl, timeoutMs: 5_000, onFailure });
    await stream.cleanUp();

    expect(logger.error).not.toHaveBeenCalled();
    expect(onFailure).not.toHaveBeenCalled();
    expect(uploadMock.mock.calls[1][0].signedUrl).toEqual(signedUrl);
  });

  it('uses the normal URL and retry policy when no create-only URL is supplied', async () => {
    const stream = new RemoteLoggerStream({
      logger: createMockLogger(),
      uploadMethod: { signedUrl },
      options: { uploadIntervalMs: 10_000 },
    });
    await stream.init();
    await stream.cleanUp();

    expect(uploadMock.mock.calls).toEqual([
      [expect.objectContaining({ signedUrl }), undefined],
      [expect.objectContaining({ signedUrl }), undefined],
    ]);
  });

  it('allows cleanup when the initial upload observer throws', async () => {
    const stream = new RemoteLoggerStream({
      logger: createMockLogger(),
      uploadMethod: { signedUrl },
      options: { uploadIntervalMs: 10_000 },
    });
    const onFailure = jest.fn(() => {
      throw new Error('observer failed');
    });
    uploadMock.mockRejectedValueOnce(
      new SignedUrlUploadApiError({ status: 503, statusText: 'Service Unavailable' })
    );

    await stream.init({ createOnlySignedUrl, timeoutMs: 5_000, onFailure });
    await stream.cleanUp();

    expect(onFailure).toHaveBeenCalledTimes(1);
    expect(uploadMock).toHaveBeenCalledTimes(2);
  });
});
