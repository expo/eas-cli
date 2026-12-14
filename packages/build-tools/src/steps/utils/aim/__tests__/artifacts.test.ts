import { createHash } from 'node:crypto';
import fs from 'node:fs/promises';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';

import { createMockLogger } from '../../../../__tests__/utils/logger';
import { AIM_ARTIFACTS, downloadAimArtifactAsync, downloadAimReleaseAsync } from '../artifacts';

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
    if (req.url === '/release') {
      res.writeHead(302, { Location: '/valid' }).end();
    } else if (req.url === '/expired') {
      res.writeHead(403).end();
    } else if (req.url === '/transient' && requests.length === 1) {
      res.writeHead(503).end();
    } else if (req.url === '/gone') {
      res.writeHead(404).end();
    } else if (req.url === '/corrupt') {
      res.end(Buffer.alloc(bytes.length));
    } else if (req.url === '/oversized') {
      res.end(Buffer.alloc(bytes.length + 1));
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

function downloadArtifact(url: string) {
  return downloadAimArtifactAsync({
    kind: 'image',
    pin: { ...pin, url },
    destination: path.join(dir, 'guest.dmg'),
    signal: new AbortController().signal,
    logger: createMockLogger(),
  });
}

it.each(Object.values(AIM_ARTIFACTS))(
  'uses a public release with no credentials or query string',
  ({ url }) => {
    const link = new URL(url);
    expect(link.origin).toBe('https://github.com');
    expect(link.pathname).toContain('/releases/download/');
    expect(link.href).toBe(link.origin + link.pathname);
  }
);

it('follows a direct release link when storage redirects to the file', async () => {
  const file = await downloadArtifact(baseUrl + '/release');
  expect(await fs.readFile(file)).toEqual(bytes);
  expect(requests).toEqual(['/release', '/valid']);
});

it('downloads both release files afresh for each job', async () => {
  const logger = createMockLogger();
  const signal = new AbortController().signal;
  jest.replaceProperty(AIM_ARTIFACTS, 'runtime', { ...pin, url: baseUrl + '/runtime' });
  jest.replaceProperty(AIM_ARTIFACTS, 'image', { ...pin, url: baseUrl + '/image' });
  try {
    for (const job of ['first', 'second']) {
      const work = path.join(dir, job);
      await fs.mkdir(work);
      const release = await downloadAimReleaseAsync(work, logger, signal);
      expect(release).toEqual({
        runtimeArchive: path.join(work, 'runtime.tar.gz'),
        image: path.join(work, 'guest.dmg'),
      });
      expect(await fs.readFile(release.runtimeArchive)).toEqual(bytes);
      expect(await fs.readFile(release.image)).toEqual(bytes);
    }
    expect(requests.sort()).toEqual(['/image', '/image', '/runtime', '/runtime']);
  } finally {
    jest.restoreAllMocks();
  }
});

it('retries a transient response from the release URL', async () => {
  const file = await downloadArtifact(baseUrl + '/transient');
  expect(requests).toEqual(['/transient', '/transient']);
  expect(await fs.readFile(file)).toEqual(bytes);
});

it.each(['/gone', '/expired', '/corrupt', '/truncated', '/oversized'])(
  'leaves no file after an unsuccessful download (%s)',
  async route => {
    await expect(downloadArtifact(baseUrl + route)).rejects.toThrow('Check the release URL');
    expect(requests).toEqual([route, route]);
    expect(await fs.readdir(dir)).toEqual([]);
  }
);
