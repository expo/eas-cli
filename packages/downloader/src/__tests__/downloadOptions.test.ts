import fs from 'node:fs/promises';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';

import downloadFile from '../index';

let server: http.Server;
let url: string;
let dir: string;
let file: string;

beforeEach(async () => {
  dir = await fs.mkdtemp(path.join(os.tmpdir(), 'downloader-'));
  file = path.join(dir, 'asset');
  server = http.createServer();
  await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve));
  const address = server.address();
  if (!address || typeof address === 'string') {
    throw new Error('Expected TCP server');
  }
  url = `http://127.0.0.1:${address.port}/asset`;
});

afterEach(async () => {
  server.closeAllConnections();
  await new Promise<void>(resolve => server.close(() => resolve()));
  await fs.rm(dir, { recursive: true, force: true });
});

it.each([2, 4])('removes a file of the wrong size when expecting %i bytes', async expectedBytes => {
  server.on('request', (_request, response) => response.end('abc'));
  await expect(downloadFile(url, file, { expectedBytes })).rejects.toThrow(
    `Expected ${expectedBytes} bytes, received 3`
  );
  await expect(fs.readdir(dir)).resolves.toEqual([]);
});

it('retries an incomplete download and keeps only the complete file', async () => {
  let requests = 0;
  server.on('request', (_request, response) => response.end(++requests === 1 ? 'ab' : 'abc'));
  await downloadFile(url, file, { expectedBytes: 3, retry: 1 });
  expect(requests).toBe(2);
  await expect(fs.readFile(file, 'utf8')).resolves.toBe('abc');
});

it('cancels a stalled download without retrying and removes partial output', async () => {
  const controller = new AbortController();
  const reason = new Error('Cancelled');
  let requests = 0;
  server.on('request', (_request, response) => {
    requests++;
    response.write('partial', () => controller.abort(reason));
  });
  await expect(downloadFile(url, file, { signal: controller.signal, retry: 1 })).rejects.toBe(
    reason
  );
  expect(requests).toBe(1);
  await expect(fs.readdir(dir)).resolves.toEqual([]);
});
