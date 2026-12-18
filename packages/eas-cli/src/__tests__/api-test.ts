import assert from 'assert';
import nock from 'nock';

import { ApiV2Error } from '../ApiV2Error';
import { ApiV2Client, getExpoApiBaseUrl } from '../api';
import { RequestError } from '../fetch';

describe(ApiV2Client, () => {
  afterEach(() => {
    nock.cleanAll();
  });

  it('converts Expo APIv2 error to ApiV2Error', async () => {
    nock(getExpoApiBaseUrl())
      .post('/v2/test')
      .reply(400, {
        errors: [
          {
            message: 'hellomessage',
            code: 'TEST_CODE',
            stack: 'line 1: hello',
            details: { who: 'world' },
            metadata: { an: 'object' },
            requestId: 'request-id',
          },
        ],
      });

    let error: Error | null = null;
    try {
      await new ApiV2Client({ accessToken: null, sessionSecret: null }).postAsync('test', {
        body: {},
      });
    } catch (e: any) {
      error = e;
    }

    expect(error).toBeInstanceOf(ApiV2Error);
    assert(error instanceof ApiV2Error);

    expect(error.message).toEqual('hellomessage');
    expect(error.expoApiV2ErrorCode).toEqual('TEST_CODE');
    expect(error.expoApiV2ErrorDetails).toEqual({ who: 'world' });
    expect(error.expoApiV2ErrorMetadata).toEqual({ an: 'object' });
    expect(error.expoApiV2ErrorServerStack).toEqual('line 1: hello');
    expect(error.expoApiV2ErrorRequestId).toEqual('request-id');
    expect(error.httpStatus).toEqual(400);
  });

  it('does not convert non-APIv2 error to ApiV2Error and preserves httpStatus', async () => {
    nock(getExpoApiBaseUrl()).post('/v2/test').reply(500, 'Something went wrong');

    let error: (Error & { httpStatus?: number }) | null = null;
    try {
      await new ApiV2Client({ accessToken: null, sessionSecret: null }).postAsync('test', {
        body: {},
      });
    } catch (e: any) {
      error = e;
    }
    expect(error).not.toBeNull();
    expect(error).not.toBeInstanceOf(ApiV2Error);
    expect(error?.message).toEqual('Malformed api response: Something went wrong');
    expect(error?.httpStatus).toEqual(500);
  });

  it('rethrows RequestError when an error JSON body has no errors array', async () => {
    nock(getExpoApiBaseUrl()).get('/v2/test').reply(404, { message: 'Not Found' });

    let error: unknown = null;
    try {
      await new ApiV2Client({ accessToken: null, sessionSecret: null }).getAsync('test');
    } catch (e) {
      error = e;
    }
    expect(error).toBeInstanceOf(RequestError);
    assert(error instanceof RequestError);
    expect(error.response.status).toEqual(404);
  });

  it('forwards AbortSignal in getAsync', async () => {
    nock(getExpoApiBaseUrl())
      .get('/v2/device-run-sessions/session-123/wait')
      .query({ timeoutMs: '25000' })
      .delay(5_000)
      .reply(200, { data: { status: 'in-progress', ready: true, jobRunStatus: 'in-progress' } });

    const controller = new AbortController();
    const requestPromise = new ApiV2Client({
      accessToken: 'token-123',
      sessionSecret: null,
    }).getAsync('device-run-sessions/session-123/wait?timeoutMs=25000', {
      signal: controller.signal,
    });
    controller.abort();

    await expect(requestPromise).rejects.toMatchObject({ name: 'AbortError' });
  });
});
