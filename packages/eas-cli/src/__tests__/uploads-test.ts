import crypto from 'node:crypto';
import os from 'node:os';
import path from 'node:path';

import fs from 'fs-extra';

import { ExpoGraphqlClient } from '../commandUtils/context/contextUtils/createGraphqlClient';
import fetch, { Headers, RequestError, Response } from '../fetch';
import { UploadSessionType } from '../graphql/generated';
import { UploadSessionMutation } from '../graphql/mutations/UploadSessionMutation';
import Log from '../log';
import {
  computeFileMd5Base64Async,
  formatGcsErrorSummary,
  parseGcsJsonError,
  parseGcsXmlError,
  uploadFileAtPathToGCSAsync,
  uploadWithPresignedPostWithRetryAsync,
} from '../uploads';

jest.mock('../fetch', () => {
  const actual = jest.requireActual('../fetch');
  return {
    __esModule: true,
    ...actual,
    default: jest.fn(),
  };
});

jest.mock('../graphql/mutations/UploadSessionMutation', () => ({
  UploadSessionMutation: {
    createUploadSessionAsync: jest.fn(),
  },
}));

const mockFetch = jest.mocked(fetch);
const mockCreateUploadSessionAsync = jest.mocked(UploadSessionMutation.createUploadSessionAsync);

describe(computeFileMd5Base64Async, () => {
  let tmpDir: string;

  beforeAll(async () => {
    tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'eas-cli-uploads-test-'));
  });

  afterAll(async () => {
    await fs.remove(tmpDir);
  });

  it('computes the base64 MD5 checksum of a small file', async () => {
    const file = path.join(tmpDir, 'small.txt');
    await fs.writeFile(file, 'abc');
    // md5("abc") = 900150983cd24fb0d6963f7d28e17f72
    expect(await computeFileMd5Base64Async(file)).toBe('kAFQmDzST7DWlj99KOF/cg==');
  });

  it('computes the same checksum as a one-shot hash for a file larger than one stream chunk', async () => {
    const file = path.join(tmpDir, 'large.bin');
    const data = Buffer.alloc(256 * 1024);
    for (let i = 0; i < data.length; i++) {
      data[i] = i % 251;
    }
    await fs.writeFile(file, data);
    const expected = crypto.createHash('md5').update(data).digest('base64');
    expect(await computeFileMd5Base64Async(file)).toBe(expected);
  });
});

describe(parseGcsXmlError, () => {
  it('parses GCS location-block XML and decodes XML entities', () => {
    const xml = `<?xml version='1.0' encoding='UTF-8'?>
<Error>
  <Code>AccessDenied</Code>
  <Message>Access denied.</Message>
  <Details>We&apos;re sorry, but this service is not available in your location</Details>
</Error>`;

    const parsed = parseGcsXmlError(xml);
    expect(parsed).toEqual({
      code: 'AccessDenied',
      message: 'Access denied.',
      details: "We're sorry, but this service is not available in your location",
    });
    expect(formatGcsErrorSummary(parsed!)).toBe(
      "AccessDenied: Access denied. (We're sorry, but this service is not available in your location)"
    );
  });

  it('decodes named, numeric, and double-encoded entities without double-unescaping', () => {
    const xml = `<Error>
  <Code>AccessDenied</Code>
  <Message>Quote &quot;a&quot; &#39;b&#39; &#x27;c&#x27; &lt;tag&gt;</Message>
  <Details>Double encoded &amp;lt;tag&amp;gt;</Details>
</Error>`;

    expect(parseGcsXmlError(xml)).toEqual({
      code: 'AccessDenied',
      message: `Quote "a" 'b' 'c' <tag>`,
      details: 'Double encoded &lt;tag&gt;',
    });
  });

  it('parses SignatureDoesNotMatch XML and omits StringToSign and CanonicalRequest', () => {
    const xml = `<Error>
  <Code>SignatureDoesNotMatch</Code>
  <Message>The request signature we calculated does not match the signature you provided.</Message>
  <StringToSign>GOOG4-RSA-SHA256\nsecret-string-to-sign</StringToSign>
  <CanonicalRequest>PUT\n/example-bucket/file\nX-Goog-Signature=supersecret</CanonicalRequest>
</Error>`;

    const parsed = parseGcsXmlError(xml);
    expect(parsed).toEqual({
      code: 'SignatureDoesNotMatch',
      message: 'The request signature we calculated does not match the signature you provided.',
    });
    expect(JSON.stringify(parsed)).not.toContain('StringToSign');
    expect(JSON.stringify(parsed)).not.toContain('supersecret');
    expect(formatGcsErrorSummary(parsed!)).toBe(
      'SignatureDoesNotMatch: The request signature we calculated does not match the signature you provided.'
    );
  });

  it('parses XML without Details', () => {
    const xml = `<Error><Code>AccountProblem</Code><Message>Account issue.</Message></Error>`;
    expect(parseGcsXmlError(xml)).toEqual({
      code: 'AccountProblem',
      message: 'Account issue.',
    });
  });

  it('returns null for HTML or non-GCS XML', () => {
    expect(parseGcsXmlError('<html><body><h1>403 Forbidden</h1></body></html>')).toBeNull();
    expect(parseGcsXmlError('<Response><Status>Forbidden</Status></Response>')).toBeNull();
  });

  it('redacts URL query parameters inside Details', () => {
    const xml = `<Error>
  <Code>AccessDenied</Code>
  <Message>Access denied.</Message>
  <Details>Blocked request to https://storage.googleapis.com/example-bucket/obj?X-Goog-Signature=secret123</Details>
</Error>`;

    expect(parseGcsXmlError(xml)?.details).toBe(
      'Blocked request to https://storage.googleapis.com/example-bucket/obj?<redacted>'
    );
  });
});

describe(parseGcsJsonError, () => {
  it('parses GCS JSON error responses', () => {
    const body = JSON.stringify({
      error: {
        code: 403,
        message: 'Access denied.',
        errors: [
          {
            domain: 'global',
            reason: 'countryBlocked',
            message: 'The Cloud Storage JSON API is restricted in this region.',
          },
        ],
      },
    });

    expect(parseGcsJsonError(body)).toEqual({
      code: 'countryBlocked',
      message: 'Access denied.',
      details: 'The Cloud Storage JSON API is restricted in this region.',
    });
  });
});

describe(uploadFileAtPathToGCSAsync, () => {
  let tmpDir: string;
  let testFile: string;
  const originalHttpsProxy = process.env.https_proxy;
  const originalUpperHttpsProxy = process.env.HTTPS_PROXY;

  beforeAll(async () => {
    tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'eas-cli-gcs-upload-test-'));
    testFile = path.join(tmpDir, 'archive.tar.gz');
    await fs.writeFile(testFile, 'archive-contents');
  });

  afterAll(async () => {
    await fs.remove(tmpDir);
  });

  beforeEach(() => {
    jest.clearAllMocks();
    delete process.env.https_proxy;
    delete process.env.HTTPS_PROXY;
  });

  afterEach(() => {
    if (originalHttpsProxy === undefined) {
      delete process.env.https_proxy;
    } else {
      process.env.https_proxy = originalHttpsProxy;
    }
    if (originalUpperHttpsProxy === undefined) {
      delete process.env.HTTPS_PROXY;
    } else {
      process.env.HTTPS_PROXY = originalUpperHttpsProxy;
    }
    jest.restoreAllMocks();
  });

  it('enriches 403 GCS XML RequestError and logs safe debug diagnostics', async () => {
    process.env.https_proxy = 'http://proxy-user:proxy-secret@proxy.example.invalid:8080';
    process.env.HTTPS_PROXY = 'http://upper-secret@proxy.example.invalid:8081';

    const debugSpy = jest.spyOn(Log, 'debug').mockImplementation(() => {});
    mockCreateUploadSessionAsync.mockResolvedValue({
      url: 'https://storage.googleapis.com/example-bucket/prod/actor/key?X-Goog-Algorithm=GOOG4-RSA-SHA256&X-Goog-Signature=signed-secret',
      headers: { 'x-goog-content-length-range': '0,2147483648' },
      bucketKey: 'prod/actor/key',
    });

    const xmlBody = `<?xml version='1.0' encoding='UTF-8'?>
<Error>
  <Code>AccessDenied</Code>
  <Message>Access denied.</Message>
  <Details>We&apos;re sorry, but this service is not available in your location</Details>
</Error>`;
    const response = new Response(xmlBody, {
      status: 403,
      statusText: 'Forbidden',
      headers: new Headers({
        'content-type': 'application/xml; charset=UTF-8',
        server: 'UploadServer',
        'x-guploader-uploadid': 'upload-id-123',
        'x-secret-header': 'should-not-appear',
      }),
    });
    mockFetch.mockRejectedValue(new RequestError('Request failed: 403 (Forbidden)', response));

    let caughtError: unknown;
    try {
      await uploadFileAtPathToGCSAsync(
        {} as ExpoGraphqlClient,
        UploadSessionType.EasBuildGcsProjectSources,
        testFile
      );
    } catch (err) {
      caughtError = err;
    }

    expect(caughtError).toBeInstanceOf(RequestError);
    const reqErr = caughtError as RequestError;
    expect(reqErr.response).toBe(response);
    expect(reqErr.message).toBe(
      "Request failed: 403 (Forbidden) - AccessDenied: Access denied. (We're sorry, but this service is not available in your location)"
    );

    expect(debugSpy).toHaveBeenCalledTimes(1);
    const debugOutput = String(debugSpy.mock.calls[0][0]);
    expect(debugOutput).toContain('https://storage.googleapis.com/example-bucket/prod/actor/key');
    expect(debugOutput).not.toContain('signed-secret');
    expect(debugOutput).not.toContain('proxy-secret');
    expect(debugOutput).not.toContain('upper-secret');
    expect(debugOutput).not.toContain('should-not-appear');
    expect(debugOutput).toContain('"httpsProxyConfigured": true');
    expect(debugOutput).toContain('"uppercaseHttpsProxySet": true');
    expect(debugOutput).toContain('"server": "UploadServer"');
    expect(debugOutput).toContain('"x-guploader-uploadid": "upload-id-123"');
    expect(debugOutput).toContain('"code": "AccessDenied"');
  });

  it('adds proxy/firewall hint for HTML 403 responses without echoing raw HTML', async () => {
    const debugSpy = jest.spyOn(Log, 'debug').mockImplementation(() => {});
    mockCreateUploadSessionAsync.mockResolvedValue({
      url: 'https://storage.googleapis.com/example-bucket/prod/actor/key?X-Goog-Signature=secret',
      headers: { 'x-goog-content-length-range': '0,2147483648' },
      bucketKey: 'prod/actor/key',
    });

    const htmlBody = '<html><body>Corporate Proxy Blocked Upload Token=abc</body></html>';
    const response = new Response(htmlBody, {
      status: 403,
      statusText: 'Forbidden',
      headers: new Headers({
        'content-type': 'text/html; charset=utf-8',
        server: 'example-proxy',
      }),
    });
    mockFetch.mockRejectedValue(new RequestError('Request failed: 403 (Forbidden)', response));

    let caughtError: unknown;
    try {
      await uploadFileAtPathToGCSAsync(
        {} as ExpoGraphqlClient,
        UploadSessionType.EasBuildGcsProjectSources,
        testFile
      );
    } catch (err) {
      caughtError = err;
    }

    expect(caughtError).toBeInstanceOf(RequestError);
    const reqErr = caughtError as RequestError;
    expect(reqErr.message).toBe(
      'Request failed: 403 (Forbidden) - Received an HTML response (server: example-proxy) instead of a Google Cloud Storage response, which may indicate a proxy or firewall intercepted the upload.'
    );
    expect(reqErr.message).not.toContain('Corporate Proxy Blocked Upload');
    expect(String(debugSpy.mock.calls[0][0])).not.toContain('Corporate Proxy Blocked Upload');
  });

  it('preserves base RequestError message and logs bodyReadError when reading body fails', async () => {
    const debugSpy = jest.spyOn(Log, 'debug').mockImplementation(() => {});
    mockCreateUploadSessionAsync.mockResolvedValue({
      url: 'https://storage.googleapis.com/example-bucket/prod/actor/key?X-Goog-Signature=secret',
      headers: {},
      bucketKey: 'prod/actor/key',
    });

    const response = {
      status: 403,
      statusText: 'Forbidden',
      headers: new Headers({ 'content-type': 'application/xml' }),
      text: jest.fn().mockRejectedValue(new Error('stream aborted')),
    } as unknown as Response;
    mockFetch.mockRejectedValue(new RequestError('Request failed: 403 (Forbidden)', response));

    let caughtError: unknown;
    try {
      await uploadFileAtPathToGCSAsync(
        {} as ExpoGraphqlClient,
        UploadSessionType.EasBuildGcsProjectSources,
        testFile
      );
    } catch (err) {
      caughtError = err;
    }

    expect(caughtError).toBeInstanceOf(RequestError);
    expect((caughtError as RequestError).message).toBe('Request failed: 403 (Forbidden)');
    expect(debugSpy).toHaveBeenCalledTimes(1);
    expect(String(debugSpy.mock.calls[0][0])).toContain('"bodyReadError": "stream aborted"');
  });
});

describe(uploadWithPresignedPostWithRetryAsync, () => {
  let tmpDir: string;
  let testFile: string;

  beforeAll(async () => {
    tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'eas-cli-presigned-post-test-'));
    testFile = path.join(tmpDir, 'asset.bin');
    await fs.writeFile(testFile, 'asset-bytes');
  });

  afterAll(async () => {
    await fs.remove(tmpDir);
  });

  beforeEach(() => {
    jest.clearAllMocks();
    jest.spyOn(Log, 'debug').mockImplementation(() => {});
  });

  afterEach(() => {
    jest.restoreAllMocks();
  });

  it('does not retry 403 RequestError and surfaces parsed GCS XML details', async () => {
    const xmlBody = `<Error><Code>AccessDenied</Code><Message>Access denied.</Message><Details>We&apos;re sorry, but this service is not available in your location</Details></Error>`;
    const response = new Response(xmlBody, {
      status: 403,
      statusText: 'Forbidden',
      headers: new Headers({ 'content-type': 'application/xml' }),
    });
    mockFetch.mockRejectedValue(new RequestError('Request failed: 403 (Forbidden)', response));

    const onBegin = jest.fn();
    await expect(
      uploadWithPresignedPostWithRetryAsync(
        testFile,
        { url: 'https://example-bucket.storage.googleapis.com/', fields: { key: 'asset' } },
        onBegin
      )
    ).rejects.toThrow(
      "Request failed: 403 (Forbidden) - AccessDenied: Access denied. (We're sorry, but this service is not available in your location)"
    );
    expect(onBegin).toHaveBeenCalledTimes(1);
    expect(mockFetch).toHaveBeenCalledTimes(1);
  });

  it('retries 503 RequestError and succeeds on the next attempt', async () => {
    const errorResponse = new Response('<Error><Code>ServiceUnavailable</Code></Error>', {
      status: 503,
      statusText: 'Service Unavailable',
      headers: new Headers({ 'content-type': 'application/xml' }),
    });
    const okResponse = new Response('', { status: 204, statusText: 'No Content' });
    mockFetch
      .mockRejectedValueOnce(
        new RequestError('Request failed: 503 (Service Unavailable)', errorResponse)
      )
      .mockResolvedValueOnce(okResponse);

    const onBegin = jest.fn();
    const result = await uploadWithPresignedPostWithRetryAsync(
      testFile,
      { url: 'https://example-bucket.storage.googleapis.com/', fields: { key: 'asset' } },
      onBegin
    );

    expect(result).toBe(okResponse);
    expect(onBegin).toHaveBeenCalledTimes(2);
    expect(mockFetch).toHaveBeenCalledTimes(2);
  });
});
