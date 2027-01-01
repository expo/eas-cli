import { createHash } from 'node:crypto';
import fs from 'node:fs/promises';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';

import { testAimArtifacts } from '../../../../__tests__/utils/aimArtifacts';
import { createMockLogger } from '../../../../__tests__/utils/logger';
import { type AimArtifacts, AimArtifactsSchema, downloadAimReleaseAsync } from '../artifacts';

jest.unmock('fs');
jest.unmock('node:fs');
jest.unmock('node:fs/promises');

it.each([
  { url: 'http://example.test/image.dmg', bytes: 5 },
  { url: 'https://example.test/image.dmg', bytes: 0 },
  undefined,
])('rejects invalid image input %j', image => {
  expect(AimArtifactsSchema.safeParse({ ...testAimArtifacts, image }).success).toBe(false);
});

describe(downloadAimReleaseAsync, () => {
  const logger = createMockLogger();
  let artifacts: AimArtifacts;
  let dir: string;
  let server: http.Server;

  beforeEach(async () => {
    dir = await fs.mkdtemp(path.join(os.tmpdir(), 'aim-release-'));
    server = http.createServer();
    await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve));
    const address = server.address();
    if (!address || typeof address === 'string') {
      throw new Error('Expected TCP server');
    }
    const base = `http://127.0.0.1:${address.port}`;
    artifacts = {
      runtime: { url: base + '/runtime', bytes: 7 },
      image: { url: base + '/image', bytes: 5 },
    };
  });

  afterEach(async () => {
    server.closeAllConnections();
    await new Promise<void>(resolve => server.close(() => resolve()));
    await fs.rm(dir, { recursive: true, force: true });
  });

  it('follows release redirects and downloads both files afresh for each job', async () => {
    const requests: string[] = [];
    server.on('request', (req, res) => {
      requests.push(req.url!);
      if (req.url === '/runtime') {
        res.writeHead(302, { Location: '/archive' }).end();
      } else {
        res.end(req.url === '/archive' ? 'runtime' : 'image');
      }
    });
    for (const job of ['first', 'second']) {
      const work = path.join(dir, job);
      await fs.mkdir(work);
      const release = await downloadAimReleaseAsync(work, artifacts, logger);
      expect(release).toEqual({
        runtimeArchive: path.join(work, 'runtime.tar.gz'),
        image: path.join(work, 'guest.dmg'),
      });
      expect(await fs.readFile(release.runtimeArchive, 'utf8')).toBe('runtime');
      expect(await fs.readFile(release.image, 'utf8')).toBe('image');
    }
    expect(requests.sort()).toEqual([
      '/archive',
      '/archive',
      '/image',
      '/image',
      '/runtime',
      '/runtime',
    ]);
  });

  it('waits for the other download before reporting an incomplete file', async () => {
    server.on('request', (req, res) => {
      if (req.url === '/runtime') {
        setTimeout(() => res.end('runtime'), 50);
      } else {
        res.end('bad');
      }
    });
    await expect(downloadAimReleaseAsync(dir, artifacts, logger)).rejects.toThrow(
      'Expected 5 bytes for guest.dmg, received 3'
    );
    expect(await fs.readFile(path.join(dir, 'runtime.tar.gz'), 'utf8')).toBe('runtime');
  });

  it('verifies the guarded runtime archive digest even when the file size matches', async () => {
    server.on('request', (req, res) => res.end(req.url === '/runtime' ? 'runtime' : 'image'));
    artifacts.runtime.sha256 = '0'.repeat(64);
    await expect(downloadAimReleaseAsync(dir, artifacts, logger)).rejects.toThrow(
      'did not match its SHA-256 checksum'
    );
    artifacts.runtime.sha256 = createHash('sha256').update('runtime').digest('hex');
    await expect(downloadAimReleaseAsync(dir, artifacts, logger)).resolves.toEqual({
      runtimeArchive: path.join(dir, 'runtime.tar.gz'),
      image: path.join(dir, 'guest.dmg'),
    });
  });
});
