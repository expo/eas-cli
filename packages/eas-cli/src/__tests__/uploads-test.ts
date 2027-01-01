import crypto from 'node:crypto';
import { EventEmitter } from 'node:events';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { PassThrough, Readable } from 'node:stream';
import util from 'node:util';

import fs from 'fs-extra';

import { ExpoGraphqlClient } from '../commandUtils/context/contextUtils/createGraphqlClient';
import fetch, { Headers, RequestError, RequestInit, Response } from '../fetch';
import { UploadSessionType } from '../graphql/generated';
import { UploadSessionMutation } from '../graphql/mutations/UploadSessionMutation';
import Log from '../log';
import {
  computeFileMd5Base64Async,
  formatGcsErrorSummary,
  parseGcsJsonError,
  parseGcsXmlError,
  readResponseTextSafelyAsync,
  uploadFileAtPathToGCSAsync,
  uploadFileToSignedUrlAsync,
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

  it('extracts fields from a truncated Error block missing closing Error tag', () => {
    const truncatedXml = `<?xml version='1.0' encoding='UTF-8'?>
<Error>
  <Code>SignatureDoesNotMatch</Code>
  <Message>The request signature we calculated does not match the signature you provided.</Message>
  <StringToSign>${'A'.repeat(20_000)}`;

    expect(parseGcsXmlError(truncatedXml)).toEqual({
      code: 'SignatureDoesNotMatch',
      message: 'The request signature we calculated does not match the signature you provided.',
    });
  });

  it('strips C0 and C1 control characters decoded from XML or raw input', () => {
    const xml = `<Error>
  <Code>AccessDenied</Code>
  <Message>x&#27;[2Jy&#0;z</Message>
  <Details>bad\u001b[31mtext\u009b</Details>
</Error>`;

    expect(parseGcsXmlError(xml)).toEqual({
      code: 'AccessDenied',
      message: 'x[2Jyz',
      details: 'bad[31mtext',
    });
  });

  it('strips Unicode format characters and redacts uppercase HTTPS URLs', () => {
    const xml = `<Error>
  <Code>AccessDenied</Code>
  <Message>x\u202e&#x202e;\u200by</Message>
  <Details>Blocked HTTPS://STORAGE.EXAMPLE.INVALID/bucket/obj?X-Goog-Signature=secret</Details>
</Error>`;

    expect(parseGcsXmlError(xml)).toEqual({
      code: 'AccessDenied',
      message: 'xy',
      details: 'Blocked HTTPS://STORAGE.EXAMPLE.INVALID/bucket/obj?<redacted>',
    });
  });

  it('redacts scheme-less paths, quoted URL queries, and standalone X-Goog-Signature params while preserving questions', () => {
    const xml = `<Error>
  <Code>AccessDenied</Code>
  <Message>Why did it fail?</Message>
  <Details>storage.googleapis.com/b/o?X-Goog-Signature=s1 /b/o?X-Goog-Signature=s2 https://h/p?a="b"&amp;X-Goog-Signature=s3 X-Goog-Signature=s4</Details>
</Error>`;

    expect(parseGcsXmlError(xml)).toEqual({
      code: 'AccessDenied',
      message: 'Why did it fail?',
      details:
        'storage.googleapis.com/b/o?<redacted> /b/o?<redacted> https://h/p?<redacted> X-Goog-Signature=<redacted>',
    });
  });

  it('returns null when an Error block has no Code, Message, or Details', () => {
    expect(parseGcsXmlError('<Error><Other>ignored</Other></Error>')).toBeNull();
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

  it('returns null for malformed, primitive, missing-error, or empty JSON payloads', () => {
    expect(parseGcsJsonError('not valid json')).toBeNull();
    expect(parseGcsJsonError('null')).toBeNull();
    expect(parseGcsJsonError('42')).toBeNull();
    expect(parseGcsJsonError('{}')).toBeNull();
    expect(parseGcsJsonError('{"error":[]}')).toBeNull();
    expect(parseGcsJsonError('{"error":{}}')).toBeNull();
  });

  it('deduplicates identical error entry message and handles missing errors array', () => {
    expect(
      parseGcsJsonError(
        JSON.stringify({
          error: {
            message: 'Access denied.',
            errors: [{ reason: 'forbidden', message: 'Access denied.' }],
          },
        })
      )
    ).toEqual({
      code: 'forbidden',
      message: 'Access denied.',
    });

    expect(
      parseGcsJsonError(
        JSON.stringify({
          error: {
            message: 'Service unavailable.',
          },
        })
      )
    ).toEqual({
      message: 'Service unavailable.',
    });
  });
});

describe(formatGcsErrorSummary, () => {
  it('formats partial field combinations and deduplicates matching details', () => {
    expect(formatGcsErrorSummary({ details: 'Only details' })).toBe('Only details');
    expect(formatGcsErrorSummary({ message: 'Access denied.' })).toBe('Access denied.');
    expect(
      formatGcsErrorSummary({
        code: 'AccessDenied',
        message: 'Access denied.',
        details: 'Access denied',
      })
    ).toBe('AccessDenied: Access denied.');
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
      url: 'https://storage.googleapis.com/example-bucket/prod/actor/key?X-Goog-Algorithm=GOOG4-RSA-SHA256&X-Goog-Signature=signed-secret',
      status: 403,
      statusText: 'Forbidden',
      headers: new Headers({
        'content-type': 'application/xml; charset=UTF-8',
        date: 'Thu, 10 Dec 2026 21:04:05 GMT',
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
    expect(reqErr.response).toBeInstanceOf(Response);
    expect(reqErr.response.status).toBe(403);
    expect(reqErr.response.url).toBe(
      'https://storage.googleapis.com/example-bucket/prod/actor/key'
    );
    expect(util.inspect(reqErr, { depth: 5 })).not.toContain('signed-secret');
    expect(await reqErr.response.text()).toBe('');
    expect(reqErr.message).toBe(
      "Request failed: 403 (Forbidden) - AccessDenied: Access denied. (We're sorry, but this service is not available in your location)\n" +
        'GCS request details: upload ID upload-id-123, time 2026-12-10T21:04:05Z, URL https://storage.googleapis.com/example-bucket/prod/actor/key'
    );
    // Analytics groups failures by reason, so the reason leaves out the per-request details.
    expect((reqErr as RequestError & { analyticsReason?: string }).analyticsReason).toBe(
      "Request failed: 403 (Forbidden) - AccessDenied: Access denied. (We're sorry, but this service is not available in your location)"
    );

    expect(debugSpy).toHaveBeenCalledTimes(1);
    const debugOutput = String(debugSpy.mock.calls[0][0]);
    expect(debugOutput).toContain('https://storage.googleapis.com/example-bucket/prod/actor/key');
    expect(debugOutput).toContain('"bytesReadFromFile":');
    expect(debugOutput).not.toContain('"bytesSent":');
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

  it('adds proxy/firewall hint for HTML 403 responses without echoing raw HTML and sanitizes server header', async () => {
    const debugSpy = jest.spyOn(Log, 'debug').mockImplementation(() => {});
    mockCreateUploadSessionAsync.mockResolvedValue({
      url: 'https://storage.googleapis.com/example-bucket/prod/actor/key?X-Goog-Signature=secret',
      headers: { 'x-goog-content-length-range': '0,2147483648' },
      bucketKey: 'prod/actor/key',
    });

    const htmlBody = '<html><body>Corporate Proxy Blocked Upload Token=abc</body></html>';
    const longServerHeader = `example-\u001b[2Jproxy-${'x'.repeat(250)}`;
    const response = {
      status: 403,
      statusText: 'Forbidden',
      body: Readable.from([htmlBody]),
      headers: {
        get: (name: string) => {
          const lower = name.toLowerCase();
          if (lower === 'content-type') {
            return 'text/html; charset=utf-8';
          }
          if (lower === 'server') {
            return longServerHeader;
          }
          return null;
        },
      },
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
    const reqErr = caughtError as RequestError;
    expect(reqErr.message).toContain(
      'Request failed: 403 (Forbidden) - Received an HTML response (server: example-[2Jproxy-'
    );
    expect(reqErr.message).toContain('...) instead of a Google Cloud Storage response');
    expect(reqErr.message).not.toContain('\u001b');
    expect(reqErr.message).not.toContain('Corporate Proxy Blocked Upload');
    expect(reqErr.message).toMatch(
      /\nGCS request details: time \d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}Z, URL https:\/\/storage\.googleapis\.com\/example-bucket\/prod\/actor\/key$/
    );
    expect(String(debugSpy.mock.calls[0][0])).not.toContain('Corporate Proxy Blocked Upload');
  });

  // Date.parse reads the asctime format as local time, so only IMF-fixdate headers are used.
  it.each(['not-a-date', 'Thu Dec 10 21:04:05 2020', '0'])(
    'uses the local clock for Date header %p and prints a virtual-hosted URL without the query string',
    async dateHeader => {
      jest.spyOn(Log, 'debug').mockImplementation(() => {});
      mockCreateUploadSessionAsync.mockResolvedValue({
        url: 'https://example-bucket.storage.googleapis.com/prod/actor/key?X-Goog-Signature=signed-secret',
        headers: {},
        bucketKey: 'prod/actor/key',
      });
      const response = new Response(
        '<Error><Code>AccessDenied</Code><Message>Access denied.</Message></Error>',
        {
          status: 403,
          statusText: 'Forbidden',
          headers: new Headers({
            'content-type': 'application/xml',
            date: dateHeader,
            'x-guploader-uploadid': 'upload-id-456',
          }),
        }
      );
      mockFetch.mockRejectedValue(new RequestError('Request failed: 403 (Forbidden)', response));

      const before = Date.now();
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
      const after = Date.now();

      expect(caughtError).toBeInstanceOf(RequestError);
      const [firstLine, supportLine, ...otherLines] = (caughtError as RequestError).message.split(
        '\n'
      );
      expect(firstLine).toBe('Request failed: 403 (Forbidden) - AccessDenied: Access denied.');
      expect(otherLines).toEqual([]);
      const match = supportLine.match(
        /^GCS request details: upload ID upload-id-456, time (\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}Z), URL https:\/\/example-bucket\.storage\.googleapis\.com\/prod\/actor\/key$/
      );
      expect(match).not.toBeNull();
      const reportedTimeMs = Date.parse(match![1]);
      expect(reportedTimeMs).toBeGreaterThanOrEqual(Math.floor(before / 1000) * 1000);
      expect(reportedTimeMs).toBeLessThanOrEqual(after);
      expect(supportLine).not.toContain('signed-secret');
    }
  );

  it('redacts signed URL query strings from bodyReadError and network errors', async () => {
    const debugSpy = jest.spyOn(Log, 'debug').mockImplementation(() => {});
    mockCreateUploadSessionAsync.mockResolvedValue({
      url: 'https://storage.googleapis.com/example-bucket/prod/actor/key?X-Goog-Signature=secret-sig',
      headers: {},
      bucketKey: 'prod/actor/key',
    });

    const failingStream = new Readable({
      read() {
        this.destroy(
          new Error(
            'stream failed for https://storage.googleapis.com/example-bucket/prod/actor/key?X-Goog-Signature=secret-sig'
          )
        );
      },
    });
    const response = {
      status: 403,
      statusText: 'Forbidden',
      body: failingStream,
      headers: new Headers({ 'content-type': 'application/xml' }),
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
    expect((caughtError as RequestError).message).toMatch(
      /^Request failed: 403 \(Forbidden\)\nGCS request details: time \d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}Z, URL https:\/\/storage\.googleapis\.com\/example-bucket\/prod\/actor\/key$/
    );
    expect(debugSpy).toHaveBeenCalledTimes(1);
    const debugText = String(debugSpy.mock.calls[0][0]);
    expect(debugText).toContain(
      '"bodyReadError": "stream failed for https://storage.googleapis.com/example-bucket/prod/actor/key?<redacted>"'
    );
    expect(debugText).not.toContain('secret-sig');

    debugSpy.mockClear();
    const fetchErr = Object.assign(
      new Error(
        'request to https://storage.googleapis.com/example-bucket/prod/actor/key?X-Goog-Signature=secret-sig failed, reason: connect ECONNREFUSED 127.0.0.1:443'
      ),
      { name: 'FetchError', code: 'ECONNREFUSED', type: 'system' }
    );
    mockFetch.mockRejectedValue(fetchErr);

    let caughtNetworkErr: unknown;
    try {
      await uploadFileAtPathToGCSAsync(
        {} as ExpoGraphqlClient,
        UploadSessionType.EasBuildGcsProjectSources,
        testFile
      );
    } catch (err) {
      caughtNetworkErr = err;
    }

    expect(caughtNetworkErr).toBeInstanceOf(Error);
    expect((caughtNetworkErr as Error).name).toBe('FetchError');
    expect((caughtNetworkErr as Error & { code?: string }).code).toBe('ECONNREFUSED');
    expect((caughtNetworkErr as Error).message).toBe(
      'request to https://storage.googleapis.com/example-bucket/prod/actor/key?<redacted> failed, reason: connect ECONNREFUSED 127.0.0.1:443'
    );
    expect((caughtNetworkErr as Error).message).not.toContain('secret-sig');
    expect(String(debugSpy.mock.calls[0][0])).not.toContain('secret-sig');
  });

  it('sanitizes signed URLs and control characters in proxy statusText', async () => {
    const debugSpy = jest.spyOn(Log, 'debug').mockImplementation(() => {});
    mockCreateUploadSessionAsync.mockResolvedValue({
      url: 'https://storage.googleapis.com/example-bucket/prod/actor/key?X-Goog-Signature=signed-secret',
      headers: {},
      bucketKey: 'prod/actor/key',
    });

    const dirtyStatusText =
      'Proxy blocked \u001b[2Jhttps://storage.googleapis.com/example-bucket/prod/actor/key?X-Goog-Signature=status-secret';
    const response = {
      status: 403,
      statusText: dirtyStatusText,
      body: Buffer.from('', 'utf8'),
      headers: new Headers(),
    } as unknown as Response;
    mockFetch.mockRejectedValue(
      new RequestError(`Request failed: 403 (${dirtyStatusText})`, response)
    );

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
    expect(reqErr.message).not.toContain('status-secret');
    expect(reqErr.message).not.toContain('\u001b');
    expect(reqErr.message).toContain('?<redacted>');
    expect(reqErr.response.statusText).not.toContain('status-secret');
    expect(reqErr.response.statusText).toContain('?<redacted>');
    const debugOutput = String(debugSpy.mock.calls[0][0]);
    expect(debugOutput).not.toContain('status-secret');
    expect(debugOutput).toContain('?<redacted>');
  });

  it('sanitizes scheme-less path and query in proxy statusText', async () => {
    const debugSpy = jest.spyOn(Log, 'debug').mockImplementation(() => {});
    mockCreateUploadSessionAsync.mockResolvedValue({
      url: 'https://storage.googleapis.com/example-bucket/prod/actor/key?X-Goog-Signature=signed-secret',
      headers: {},
      bucketKey: 'prod/actor/key',
    });

    const dirtyStatusText = 'Blocked /example-bucket/prod/key?X-Goog-Signature=path-secret';
    const response = {
      status: 403,
      statusText: dirtyStatusText,
      body: Buffer.from('', 'utf8'),
      headers: new Headers(),
    } as unknown as Response;
    mockFetch.mockRejectedValue(
      new RequestError(`Request failed: 403 (${dirtyStatusText})`, response)
    );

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
    expect(reqErr.message).not.toContain('path-secret');
    expect(reqErr.message).toContain('/example-bucket/prod/key?<redacted>');
    expect(reqErr.response.statusText).not.toContain('path-secret');
    expect(util.inspect(reqErr, { depth: 5 })).not.toContain('path-secret');
    expect(String(debugSpy.mock.calls[0][0])).not.toContain('path-secret');
  });

  it('enriches application/json 403 errors and handles malformed upload URLs without throwing', async () => {
    const debugSpy = jest.spyOn(Log, 'debug').mockImplementation(() => {});
    mockCreateUploadSessionAsync.mockResolvedValue({
      url: 'not-a-valid-url?X-Goog-Signature=bad-url-secret',
      headers: {},
      bucketKey: 'prod/actor/key',
    });

    const jsonBody = JSON.stringify({
      error: {
        message: 'Access denied.',
        errors: [{ reason: 'countryBlocked', message: 'Restricted region.' }],
      },
    });
    const response = new Response(jsonBody, {
      status: 403,
      statusText: 'Forbidden',
      headers: new Headers({ 'content-type': 'application/json; charset=utf-8' }),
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
    expect(reqErr.message).toContain(
      'Request failed: 403 (Forbidden) - countryBlocked: Access denied. (Restricted region.)'
    );
    expect(reqErr.message).toContain('URL not-a-valid-url');
    expect(reqErr.message).not.toContain('bad-url-secret');
    expect(String(debugSpy.mock.calls[0][0])).toContain('"url": "not-a-valid-url"');
    expect(String(debugSpy.mock.calls[0][0])).not.toContain('bad-url-secret');
  });

  it('logs and rethrows non-Error strings and plain network Errors unchanged', async () => {
    const debugSpy = jest.spyOn(Log, 'debug').mockImplementation(() => {});
    mockCreateUploadSessionAsync.mockResolvedValue({
      url: 'https://storage.googleapis.com/example-bucket/prod/actor/key?X-Goog-Signature=secret',
      headers: {},
      bucketKey: 'prod/actor/key',
    });

    mockFetch.mockRejectedValueOnce('socket closed unexpectedly');
    await expect(
      uploadFileAtPathToGCSAsync(
        {} as ExpoGraphqlClient,
        UploadSessionType.EasBuildGcsProjectSources,
        testFile
      )
    ).rejects.toBe('socket closed unexpectedly');
    expect(String(debugSpy.mock.calls[0][0])).toContain('"message": "socket closed unexpectedly"');

    debugSpy.mockClear();
    const plainError = new Error('network unreachable');
    mockFetch.mockRejectedValueOnce(plainError);
    let caughtPlain: unknown;
    try {
      await uploadFileAtPathToGCSAsync(
        {} as ExpoGraphqlClient,
        UploadSessionType.EasBuildGcsProjectSources,
        testFile
      );
    } catch (err) {
      caughtPlain = err;
    }
    expect(caughtPlain).toBe(plainError);
    expect(String(debugSpy.mock.calls[0][0])).toContain('"message": "network unreachable"');
  });
});

describe(uploadFileToSignedUrlAsync, () => {
  const signedUrl = {
    url: 'https://storage.googleapis.com/example-bucket/icon.png?X-Goog-Signature=secret',
    headers: { 'content-type': 'image/png' },
    bucketKey: 'icon.png',
  };
  let tmpDir: string;
  let testFile: string;

  beforeAll(async () => {
    tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'eas-cli-signed-url-test-'));
    testFile = path.join(tmpDir, 'icon.png');
    await fs.writeFile(testFile, 'icon-bytes');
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

  it('uploads the file to the signed URL with its size and checksum', async () => {
    let uploadedBody = '';
    mockFetch.mockImplementationOnce(async (_url, init) => {
      for await (const chunk of init?.body as unknown as AsyncIterable<Buffer>) {
        uploadedBody += chunk.toString();
      }
      return new Response('', { status: 200 });
    });

    await expect(uploadFileToSignedUrlAsync(testFile, signedUrl)).resolves.toBeUndefined();

    expect(uploadedBody).toBe('icon-bytes');
    const [url, init] = mockFetch.mock.calls[0];
    expect(url).toBe(signedUrl.url);
    expect(init).toMatchObject({
      method: 'PUT',
      headers: {
        'content-type': 'image/png',
        'Content-Length': String('icon-bytes'.length),
        'Content-MD5': await computeFileMd5Base64Async(testFile),
      },
    });
  });

  it('rejects before any request when the signal is already aborted', async () => {
    const controller = new AbortController();
    controller.abort(new Error('time limit reached'));

    await expect(
      uploadFileToSignedUrlAsync(testFile, signedUrl, { signal: controller.signal })
    ).rejects.toThrow('time limit reached');
    expect(mockFetch).not.toHaveBeenCalled();
  });

  it('stops the request when the signal aborts during the upload', async () => {
    const controller = new AbortController();
    let requestSignal: AbortSignal | undefined;
    mockFetch.mockImplementationOnce(
      (_url, init) =>
        new Promise((_resolve, reject) => {
          requestSignal = init?.signal as AbortSignal;
          requestSignal.addEventListener('abort', () => {
            reject(new Error('The user aborted a request.'));
          });
          controller.abort();
        })
    );

    await expect(
      uploadFileToSignedUrlAsync(testFile, signedUrl, { signal: controller.signal })
    ).rejects.toThrow('The user aborted a request.');
    expect(requestSignal?.aborted).toBe(true);
  });
});

describe(readResponseTextSafelyAsync, () => {
  it('returns empty string immediately when response body is null', async () => {
    const response = new Response(undefined, { status: 403, statusText: 'Forbidden' });
    expect(response.body).toBeNull();
    await expect(readResponseTextSafelyAsync(response)).resolves.toEqual({ text: '' });
  });

  it('handles bodyUsed, string bodies, and missing bodies safely', async () => {
    await expect(
      readResponseTextSafelyAsync({ bodyUsed: true } as unknown as Response)
    ).resolves.toEqual({ text: null, readError: 'Response body already used' });

    await expect(
      readResponseTextSafelyAsync({ body: 'abcdef' } as unknown as Response, 1000, 4)
    ).resolves.toEqual({ text: 'abcd' });

    await expect(
      readResponseTextSafelyAsync({ body: undefined } as unknown as Response)
    ).resolves.toEqual({ text: null, readError: 'Response body stream unavailable' });
  });

  it('falls back to pause when a stream lacks destroy and settles when a stream emits close without end', async () => {
    const pauseMock = jest.fn();
    const pauseOnlyStream = Object.assign(new EventEmitter(), { pause: pauseMock });
    const cappedPromise = readResponseTextSafelyAsync(
      { body: pauseOnlyStream } as unknown as Response,
      1000,
      4
    );
    pauseOnlyStream.emit('data', '123456');
    await expect(cappedPromise).resolves.toEqual({ text: '1234' });
    expect(pauseMock).toHaveBeenCalledTimes(1);

    const closeOnlyStream = new EventEmitter();
    const closePromise = readResponseTextSafelyAsync(
      { body: closeOnlyStream } as unknown as Response,
      1000,
      1024
    );
    closeOnlyStream.emit('data', Buffer.from('partial', 'utf8'));
    closeOnlyStream.emit('close');
    await expect(closePromise).resolves.toEqual({ text: 'partial' });
  });

  it('stops reading and destroys stream when response body exceeds maxBytes', async () => {
    const prefix = '<Error><Code>AccessDenied</Code><Message>Access denied.</Message>';
    const stream = new Readable({
      read() {
        this.push(Buffer.from(prefix + 'Z'.repeat(32_768), 'utf8'));
        this.push(null);
      },
    });
    const response = { body: stream } as unknown as Response;
    const onAbort = jest.fn();

    const result = await readResponseTextSafelyAsync(response, 1000, 1024, onAbort);

    expect(result.readError).toBeUndefined();
    expect(result.text).not.toBeNull();
    expect(Buffer.byteLength(result.text!, 'utf8')).toBeLessThanOrEqual(1024);
    expect(parseGcsXmlError(result.text!)).toEqual({
      code: 'AccessDenied',
      message: 'Access denied.',
    });
    expect(stream.destroyed).toBe(true);
    expect(onAbort).toHaveBeenCalledTimes(1);
  });

  it('keeps timeout timer referenced, preserves partial body, and invokes onAbort on timeout', async () => {
    const stream = new PassThrough();
    const response = { body: stream } as unknown as Response;
    const onAbort = jest.fn();
    const realSetTimeout = global.setTimeout;
    const observedTimers: ReturnType<typeof setTimeout>[] = [];
    const setTimeoutSpy = jest.spyOn(global, 'setTimeout').mockImplementation(((
      ...args: Parameters<typeof setTimeout>
    ) => {
      const timer = realSetTimeout(...args);
      observedTimers.push(timer);
      return timer;
    }) as unknown as typeof setTimeout);

    try {
      const readPromise = readResponseTextSafelyAsync(response, 30, 1024, onAbort);
      stream.write('<Error><Code>AccessDenied</Code><Message>Access denied.</Message>');
      const result = await readPromise;

      expect(result).toEqual({
        text: '<Error><Code>AccessDenied</Code><Message>Access denied.</Message>',
        readError: 'Timed out reading response body',
      });
      expect(observedTimers.length).toBeGreaterThanOrEqual(1);
      expect(observedTimers.every(timer => timer.hasRef())).toBe(true);
      expect(stream.destroyed).toBe(true);
      expect(onAbort).toHaveBeenCalledTimes(1);
    } finally {
      setTimeoutSpy.mockRestore();
    }
  });

  it('destroys a hanging empty stream on timeout and returns Timed out reading response body', async () => {
    const stream = new PassThrough();
    const response = { body: stream } as unknown as Response;

    const result = await readResponseTextSafelyAsync(response, 30, 1024);

    expect(result).toEqual({
      text: null,
      readError: 'Timed out reading response body',
    });
    expect(stream.destroyed).toBe(true);
  });

  it('redacts signed URL query parameters from stream errors', async () => {
    const stream = new PassThrough();
    const response = { body: stream } as unknown as Response;

    const readPromise = readResponseTextSafelyAsync(response, 1000, 1024);
    stream.emit(
      'error',
      new Error(
        'read failed at https://storage.googleapis.com/bucket/key?X-Goog-Signature=secret999'
      )
    );

    const result = await readPromise;
    expect(result).toEqual({
      text: null,
      readError: 'read failed at https://storage.googleapis.com/bucket/key?<redacted>',
    });
  });
});

describe('loopback HTTP upload error handling', () => {
  let tmpDir: string;
  let testFile: string;
  let server: http.Server | undefined;
  const nodeFetch = jest.requireActual<typeof import('node-fetch')>('node-fetch').default;
  const directFetch: typeof fetch = async (url, init) => {
    const response = await nodeFetch(url, init);
    if (response.status >= 400) {
      throw new RequestError(
        `Request failed: ${response.status} (${response.statusText})`,
        response
      );
    }
    return response;
  };

  beforeAll(async () => {
    tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'eas-cli-loopback-upload-test-'));
    testFile = path.join(tmpDir, 'archive.tar.gz');
    await fs.writeFile(testFile, 'archive-contents');
  });

  afterAll(async () => {
    await fs.remove(tmpDir);
  });

  beforeEach(() => {
    jest.clearAllMocks();
    mockFetch.mockImplementation(directFetch);
  });

  afterEach(async () => {
    jest.restoreAllMocks();
    if (server) {
      server.closeAllConnections?.();
      await new Promise<void>(resolve => {
        server!.close(() => {
          resolve();
        });
      });
      server = undefined;
    }
  });

  it('redacts signed URL from real node-fetch RequestError inspect and statusText on 403', async () => {
    const debugSpy = jest.spyOn(Log, 'debug').mockImplementation(() => {});
    server = http.createServer((req, res) => {
      req.resume();
      res.writeHead(
        403,
        'Blocked https://example-bucket.storage.googleapis.com/item?X-Goog-Signature=leak-status',
        { 'content-type': 'application/xml' }
      );
      res.end('<Error><Code>AccessDenied</Code><Message>Access denied.</Message></Error>');
    });
    await new Promise<void>(resolve => {
      server!.listen(0, '127.0.0.1', resolve);
    });
    const address = server.address();
    if (!address || typeof address === 'string') {
      throw new Error('Unexpected server address');
    }

    mockCreateUploadSessionAsync.mockResolvedValue({
      url: `http://127.0.0.1:${address.port}/prod/actor/key?X-Goog-Signature=leak-url`,
      headers: {},
      bucketKey: 'prod/actor/key',
    });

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
    expect(reqErr.response.status).toBe(403);
    expect(reqErr.response.url).toBe(`http://127.0.0.1:${address.port}/prod/actor/key`);
    expect(reqErr.message).not.toContain('leak-url');
    expect(reqErr.message).not.toContain('leak-status');
    expect(reqErr.message).toContain('?<redacted>');
    expect(reqErr.message).toContain('AccessDenied: Access denied.');
    // The loopback server sends no upload ID, so the line has only the time and the URL.
    const [, supportLine, ...otherLines] = reqErr.message.split('\n');
    expect(supportLine).toMatch(
      new RegExp(
        `^GCS request details: time \\d{4}-\\d{2}-\\d{2}T\\d{2}:\\d{2}:\\d{2}Z, URL http://127\\.0\\.0\\.1:${address.port}/prod/actor/key$`
      )
    );
    expect(otherLines).toEqual([]);
    expect(util.inspect(reqErr, { depth: 5 })).not.toContain('leak-url');
    expect(util.inspect(reqErr, { depth: 5 })).not.toContain('leak-status');
    expect(await reqErr.response.text()).toBe('');
    const debugOutput = String(debugSpy.mock.calls[0][0]);
    expect(debugOutput).not.toContain('leak-url');
    expect(debugOutput).not.toContain('leak-status');
  });

  it('aborts request and closes peer socket when error body exceeds byte cap', async () => {
    jest.spyOn(Log, 'debug').mockImplementation(() => {});
    let socketClosedPromise: Promise<void> | undefined;

    server = http.createServer((req, res) => {
      req.resume();
      socketClosedPromise = new Promise<void>(resolve => {
        req.socket.once('close', () => {
          resolve();
        });
      });
      res.writeHead(403, { 'content-type': 'application/xml' });
      res.write('<Error><Code>AccessDenied</Code><Message>Access denied.</Message>');
      res.write('Z'.repeat(32_768));
    });
    await new Promise<void>(resolve => {
      server!.listen(0, '127.0.0.1', resolve);
    });
    const address = server.address();
    if (!address || typeof address === 'string') {
      throw new Error('Unexpected server address');
    }

    mockCreateUploadSessionAsync.mockResolvedValue({
      url: `http://127.0.0.1:${address.port}/prod/actor/key?X-Goog-Signature=cap-secret`,
      headers: {},
      bucketKey: 'prod/actor/key',
    });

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
    expect((caughtError as RequestError).message).toContain('AccessDenied: Access denied.');
    await expect(socketClosedPromise).resolves.toBeUndefined();
  });

  it('aborts request, closes peer socket, and keeps partial XML when response body stalls', async () => {
    let socketClosedPromise: Promise<void> | undefined;

    server = http.createServer((req, res) => {
      req.resume();
      socketClosedPromise = new Promise<void>(resolve => {
        req.socket.once('close', () => {
          resolve();
        });
      });
      res.writeHead(403, { 'content-type': 'application/xml' });
      res.write('<Error><Code>AccessDenied</Code><Message>Access denied.</Message>');
    });
    await new Promise<void>(resolve => {
      server!.listen(0, '127.0.0.1', resolve);
    });
    const address = server.address();
    if (!address || typeof address === 'string') {
      throw new Error('Unexpected server address');
    }

    const abortController = new AbortController();
    let caughtError: unknown;
    try {
      await directFetch(
        `http://127.0.0.1:${address.port}/prod/actor/key?X-Goog-Signature=stall-secret`,
        {
          method: 'GET',
          signal: abortController.signal as RequestInit['signal'],
        }
      );
    } catch (err) {
      caughtError = err;
    }

    expect(caughtError).toBeInstanceOf(RequestError);
    const result = await readResponseTextSafelyAsync(
      (caughtError as RequestError).response,
      50,
      16_384,
      () => {
        abortController.abort();
      }
    );
    expect(result.readError).toBe('Timed out reading response body');
    expect(result.text).not.toBeNull();
    expect(parseGcsXmlError(result.text!)).toEqual({
      code: 'AccessDenied',
      message: 'Access denied.',
    });
    await expect(socketClosedPromise).resolves.toBeUndefined();
  });

  it('aborts presigned POST request and closes peer socket when error body exceeds byte cap', async () => {
    jest.spyOn(Log, 'debug').mockImplementation(() => {});
    let socketClosedPromise: Promise<void> | undefined;

    server = http.createServer((req, res) => {
      req.resume();
      socketClosedPromise = new Promise<void>(resolve => {
        req.socket.once('close', () => {
          resolve();
        });
      });
      res.writeHead(403, { 'content-type': 'application/xml' });
      res.write('<Error><Code>AccessDenied</Code><Message>Access denied.</Message>');
      res.write('Z'.repeat(32_768));
    });
    await new Promise<void>(resolve => {
      server!.listen(0, '127.0.0.1', resolve);
    });
    const address = server.address();
    if (!address || typeof address === 'string') {
      throw new Error('Unexpected server address');
    }

    let caughtError: unknown;
    try {
      await uploadWithPresignedPostWithRetryAsync(
        testFile,
        {
          url: `http://127.0.0.1:${address.port}/post-upload?X-Goog-Signature=post-cap-secret`,
          fields: { key: 'asset' },
        },
        jest.fn()
      );
    } catch (err) {
      caughtError = err;
    }

    expect(caughtError).toBeInstanceOf(RequestError);
    expect((caughtError as RequestError).message).toContain('AccessDenied: Access denied.');
    expect((caughtError as RequestError).message).not.toContain('post-cap-secret');
    await expect(socketClosedPromise).resolves.toBeUndefined();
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
      /^Request failed: 403 \(Forbidden\) - AccessDenied: Access denied\. \(We're sorry, but this service is not available in your location\)\nGCS request details: time \d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}Z, URL https:\/\/example-bucket\.storage\.googleapis\.com\/$/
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

  it('stops immediately on 400 Bad Request without retrying', async () => {
    const response = new Response('<Error><Code>InvalidArgument</Code></Error>', {
      status: 400,
      statusText: 'Bad Request',
      headers: new Headers({ 'content-type': 'application/xml' }),
    });
    mockFetch.mockRejectedValue(new RequestError('Request failed: 400 (Bad Request)', response));

    const onBegin = jest.fn();
    await expect(
      uploadWithPresignedPostWithRetryAsync(
        testFile,
        { url: 'https://example-bucket.storage.googleapis.com/', fields: { key: 'asset' } },
        onBegin
      )
    ).rejects.toThrow('Request failed: 400 (Bad Request) - InvalidArgument');
    expect(onBegin).toHaveBeenCalledTimes(1);
    expect(mockFetch).toHaveBeenCalledTimes(1);
  });

  it('retries 429 Too Many Requests and succeeds on the next attempt', async () => {
    const errorResponse = new Response('<Error><Code>RateLimitExceeded</Code></Error>', {
      status: 429,
      statusText: 'Too Many Requests',
      headers: new Headers({ 'content-type': 'application/xml' }),
    });
    const okResponse = new Response('', { status: 204, statusText: 'No Content' });
    mockFetch
      .mockRejectedValueOnce(
        new RequestError('Request failed: 429 (Too Many Requests)', errorResponse)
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

  it('destroys the source file stream when presigned POST fails with 403', async () => {
    const originalCreateReadStream = fs.createReadStream.bind(fs);
    const createdStreams: fs.ReadStream[] = [];
    jest.spyOn(fs, 'createReadStream').mockImplementation(((
      ...args: Parameters<typeof fs.createReadStream>
    ) => {
      const stream = originalCreateReadStream(...args);
      createdStreams.push(stream);
      return stream;
    }) as typeof fs.createReadStream);

    const response = new Response('<Error><Code>AccessDenied</Code></Error>', {
      status: 403,
      statusText: 'Forbidden',
      headers: new Headers({ 'content-type': 'application/xml' }),
    });
    mockFetch.mockRejectedValue(new RequestError('Request failed: 403 (Forbidden)', response));

    await expect(
      uploadWithPresignedPostWithRetryAsync(
        testFile,
        { url: 'https://example-bucket.storage.googleapis.com/', fields: { key: 'asset' } },
        jest.fn()
      )
    ).rejects.toThrow('Request failed: 403 (Forbidden) - AccessDenied');

    expect(createdStreams).toHaveLength(1);
    expect(createdStreams[0].destroyed).toBe(true);
  });

  it('retries 400 RequestTimeout and succeeds on the next attempt', async () => {
    const timeoutResponse = new Response(
      '<Error><Code>RequestTimeout</Code><Message>Your socket connection to the server was not read from or written to within the timeout period.</Message></Error>',
      {
        status: 400,
        statusText: 'Bad Request',
        headers: new Headers({ 'content-type': 'application/xml' }),
      }
    );
    const okResponse = new Response('', { status: 204, statusText: 'No Content' });
    mockFetch
      .mockRejectedValueOnce(new RequestError('Request failed: 400 (Bad Request)', timeoutResponse))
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
