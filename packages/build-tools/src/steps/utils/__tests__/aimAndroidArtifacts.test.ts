import { createHash } from 'node:crypto';
import fs from 'node:fs/promises';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';

import { createMockLogger } from '../../../__tests__/utils/logger';
import { resolveAimArtifactAsync } from '../aimAndroidArtifacts';

jest.unmock('node-fetch');
jest.unmock('node:fs');
jest.unmock('node:fs/promises');

const bytes = Buffer.from('sealed test fixture');
const pin = { sha256: createHash('sha256').update(bytes).digest('hex'), bytes: bytes.length };
let dir: string;
let server: http.Server;
let requests: string[];
let baseUrl: string;

beforeEach(async () => {
  dir = await fs.mkdtemp(path.join(os.tmpdir(), 'aim-artifact-test-'));
  requests = [];
  server = http.createServer((req, res) => {
    requests.push(req.url!);
    if (req.url === '/expired') {
      res.writeHead(403).end();
    } else if (req.url === '/transient' && requests.length === 1) {
      res.writeHead(503).end();
    } else if (req.url === '/gone') {
      res.writeHead(404).end();
    } else if (req.url === '/corrupt') {
      res.end(Buffer.alloc(bytes.length));
    } else if (req.url === '/truncated') {
      res.end(bytes.subarray(0, -1));
    } else {
      res.end(bytes);
    }
  });
  await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve));
  const address = server.address();
  if (!address || typeof address === 'string') {
    throw new Error('Expected TCP server');
  }
  baseUrl = `http://127.0.0.1:${address.port}`;
});

afterEach(async () => {
  await new Promise<void>(resolve => server.close(() => resolve()));
  await fs.rm(dir, { recursive: true, force: true });
});

function resolveArtifact(getUrlAsync: () => Promise<string>, kind: 'runtime' | 'image' = 'image') {
  return resolveAimArtifactAsync({
    kind,
    pin,
    imageCache: path.join(dir, 'base'),
    workerCache: path.join(dir, 'cache'),
    signal: new AbortController().signal,
    logger: createMockLogger(),
    getUrlAsync,
  });
}

it('downloads a cold artifact once, then verifies and uses it offline', async () => {
  const getUrl = jest.fn(async () => baseUrl + '/valid');
  const file = await resolveArtifact(getUrl);
  expect(await fs.readFile(file)).toEqual(bytes);
  expect(await resolveArtifact(getUrl)).toBe(file);
  expect(getUrl).toHaveBeenCalledTimes(1);
  expect(requests).toEqual(['/valid']);
});

it('uses an exact pre-provisioned copy without requesting a signed URL', async () => {
  const imageCache = path.join(dir, 'base');
  await fs.mkdir(imageCache);
  const file = path.join(imageCache, pin.sha256);
  await fs.writeFile(file, bytes);
  const getUrl = jest.fn();
  expect(await resolveArtifact(getUrl, 'runtime')).toBe(file);
  expect(getUrl).not.toHaveBeenCalled();
});

it('replaces a same-size corrupt cache entry when a retried job gets a fresh URL', async () => {
  const cache = path.join(dir, 'cache');
  await fs.mkdir(cache);
  await fs.writeFile(path.join(cache, pin.sha256), Buffer.alloc(bytes.length));
  await expect(resolveArtifact(async () => baseUrl + '/expired')).rejects.toThrow(
    'fresh artifact URLs'
  );
  const file = await resolveArtifact(async () => baseUrl + '/valid');
  expect(await fs.readFile(file)).toEqual(bytes);
  expect(requests).toEqual(['/expired', '/expired', '/valid']);
  expect(await fs.readdir(cache)).toEqual([pin.sha256]);
});

it('retries a transient response using the object URL issued to this job', async () => {
  const file = await resolveArtifact(async () => baseUrl + '/transient');
  expect(requests).toEqual(['/transient', '/transient']);
  expect(await fs.readFile(file)).toEqual(bytes);
});

it.each(['/gone', '/expired', '/corrupt', '/truncated'])(
  'never publishes a missing or invalid object (%s)',
  async route => {
    await expect(resolveArtifact(async () => baseUrl + route)).rejects.toThrow(
      'workflow artifact retention'
    );
    expect(requests).toEqual([route, route]);
    expect(await fs.readdir(path.join(dir, 'cache'))).toEqual([]);
  }
);
