import { text } from 'node:stream/consumers';

import { createMockLogger } from '../../__tests__/utils/logger';
import { uploadWithSignedUrl } from '../../storage/uploadWithSignedUrl';
import RemoteLoggerStream from '../RemoteLoggerStream';

jest.unmock('fs');
jest.unmock('node:fs');
jest.mock('../../storage/uploadWithSignedUrl', () => ({ uploadWithSignedUrl: jest.fn() }));

const uploadMock = jest.mocked(uploadWithSignedUrl);
const signedUrl = { url: 'https://example.test/logs', headers: {} };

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
    const onSettled = jest.fn();
    const error = new DOMException('Initial upload timed out', 'TimeoutError');
    let finalLogs: string | undefined;
    uploadMock
      .mockImplementationOnce(async () => {
        controller.abort(error);
        throw error;
      })
      .mockImplementationOnce(async ({ srcGeneratorAsync }) => {
        finalLogs = await text(await srcGeneratorAsync());
      });

    await stream.init({ timeoutMs: 2_000, retries: 0, onSettled });
    stream.write({ msg: 'first record' });
    stream.write({ msg: 'second record' });
    await stream.cleanUp();

    expect(timeout).toHaveBeenCalledWith(2_000);
    expect(uploadMock).toHaveBeenCalledTimes(2);
    expect(uploadMock.mock.calls[0][1]).toEqual({ retries: 0, signal: controller.signal });
    expect(uploadMock.mock.calls[1][1]).toBeUndefined();
    expect(jest.mocked(logger.error).mock.calls).toEqual([
      [{ err: error }, 'Failed to upload logs file'],
    ]);
    expect(onSettled).toHaveBeenCalledTimes(1);
    expect(onSettled).toHaveBeenCalledWith({
      succeeded: false,
      budgetExpired: true,
      elapsedMs: expect.any(Number),
    });
    expect(finalLogs).toBe('{"msg":"first record"}\n{"msg":"second record"}\n');
  });

  it('reports successful initial upload', async () => {
    const stream = new RemoteLoggerStream({
      logger: createMockLogger(),
      uploadMethod: { signedUrl },
      options: { uploadIntervalMs: 10_000 },
    });
    const onSettled = jest.fn();

    await stream.init({ timeoutMs: 2_000, onSettled });
    await stream.cleanUp();

    expect(onSettled).toHaveBeenCalledTimes(1);
    expect(onSettled).toHaveBeenCalledWith({
      succeeded: true,
      budgetExpired: false,
      elapsedMs: expect.any(Number),
    });
  });

  it('allows cleanup when the initial upload observer throws', async () => {
    const stream = new RemoteLoggerStream({
      logger: createMockLogger(),
      uploadMethod: { signedUrl },
      options: { uploadIntervalMs: 10_000 },
    });
    const onSettled = jest.fn(() => {
      throw new Error('observer failed');
    });

    await stream.init({ timeoutMs: 2_000, onSettled });
    await stream.cleanUp();

    expect(onSettled).toHaveBeenCalledTimes(1);
    expect(uploadMock).toHaveBeenCalledTimes(2);
  });
});
