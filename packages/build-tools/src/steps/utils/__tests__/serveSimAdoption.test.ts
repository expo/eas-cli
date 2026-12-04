jest.unmock('fs');
jest.unmock('node:fs');
jest.unmock('fs/promises');
jest.unmock('node:fs/promises');

import fs from 'node:fs';
import net from 'node:net';
import path from 'node:path';

import {
  type ServeSimAdoptionOptions,
  adoptWarmServeSimDirectAsync,
  normalizeNetworkCaptureFields,
  parseIceServersFromTurnArgs,
} from '../serveSimAdoption';

const STARTUP_UDID = '11111111-2222-3333-4444-555555555555';
const TARGET_UDID = 'AAAAAAAA-BBBB-CCCC-DDDD-EEEEEEEEEEEE';
const BOOT_UUID = 'boot-session-uuid-1';
const SECRET = 'a'.repeat(64);
const TOKEN = 'serve-sim-preview-token';

type MockOwnerServer = {
  ownerRoot: string;
  stateDir: string;
  tmpdir: string;
  ownerDir: string;
  requests: Record<string, unknown>[];
  closeAsync(): Promise<void>;
};

async function startMockOwnerServerAsync({
  version = '0.14.7',
  port = 3200,
  startupDevice = STARTUP_UDID,
  environment = {},
  onRequest,
}: {
  version?: string;
  port?: number;
  startupDevice?: string;
  environment?: Record<string, string>;
  onRequest?: (
    req: Record<string, unknown>,
    defaultResponse: () => Record<string, unknown>
  ) => Record<string, unknown> | Promise<Record<string, unknown>>;
} = {}): Promise<MockOwnerServer> {
  // Keep the Unix socket path short so it stays below Darwin's 104-byte sockaddr_un limit.
  const root = fs.realpathSync(fs.mkdtempSync(path.join('/tmp', 'ssa-')));
  const stateDir = path.join(root, 'state');
  const tmpdir = path.join(root, 'tmp');
  const ownerDir = path.join(root, 'serve-sim-owner-Ab12Cd');
  fs.mkdirSync(stateDir, { recursive: true });
  fs.mkdirSync(tmpdir, { recursive: true });
  fs.mkdirSync(ownerDir, { mode: 0o700 });
  fs.chmodSync(ownerDir, 0o700);
  fs.writeFileSync(path.join(ownerDir, 'authority'), SECRET, { mode: 0o600 });
  fs.writeFileSync(
    path.join(stateDir, `owner-port-${port}.json`),
    JSON.stringify({ pid: process.pid, directory: ownerDir, device: startupDevice }),
    { mode: 0o600 }
  );
  fs.writeFileSync(
    path.join(stateDir, `server-${startupDevice}.json`),
    JSON.stringify({
      pid: process.pid,
      port,
      device: startupDevice,
      url: `http://127.0.0.1:${port}`,
      token: TOKEN,
    })
  );

  const requests: Record<string, unknown>[] = [];
  const socketPath = path.join(ownerDir, 'control.sock');
  const server = net.createServer(socket => {
    let buffer = Buffer.alloc(0);
    socket.on('data', async chunk => {
      buffer = Buffer.concat([buffer, chunk]);
      if (!buffer.includes(10)) {
        return;
      }
      const req = JSON.parse(buffer.toString('utf8')) as Record<string, unknown>;
      requests.push(req);
      const defaultResponse = (): Record<string, unknown> => {
        if (req.secret !== SECRET) {
          return { ok: false, error: 'local_owner_required' };
        }
        if (req.method === 'identity') {
          return {
            ok: true,
            identity: {
              version,
              pid: process.pid,
              device: startupDevice,
              bootSession: BOOT_UUID,
              host: '127.0.0.1',
              port,
              stateDirectory: path.resolve(stateDir),
              temporaryDirectory: path.resolve(tmpdir),
              environment,
            },
          };
        }
        if (req.method === 'configure') {
          const config = req.configuration as {
            device: string;
            videoRecording?: { output: string; recordingId: string };
          };
          fs.writeFileSync(
            path.join(stateDir, `server-${config.device}.json`),
            JSON.stringify({
              pid: process.pid,
              port,
              device: config.device,
              url: `http://127.0.0.1:${port}`,
              token: TOKEN,
            })
          );
          return {
            ok: true,
            version,
            recording: config.videoRecording,
          };
        }
        return { ok: false, error: 'unknown_method' };
      };
      const response = onRequest ? await onRequest(req, defaultResponse) : defaultResponse();
      if (!socket.destroyed) {
        socket.end(`${JSON.stringify(response)}\n`);
      }
    });
  });
  await new Promise<void>((resolve, reject) => {
    server.once('error', reject);
    server.listen(socketPath, () => {
      server.off('error', reject);
      resolve();
    });
  });
  fs.chmodSync(socketPath, 0o600);

  return {
    ownerRoot: root,
    stateDir,
    tmpdir,
    ownerDir,
    requests,
    async closeAsync() {
      await new Promise<void>(resolve => server.close(() => resolve()));
      fs.rmSync(root, { recursive: true, force: true });
    },
  };
}

function baseAdoption(stateDir: string, tmpdir: string): ServeSimAdoptionOptions {
  return {
    host: '127.0.0.1',
    port: 3200,
    stateDir,
    tmpdir,
    corsOrigins: ['https://expo.dev'],
    frameAncestors: ['https://expo.dev'],
    shareUrl: 'https://expo.dev/simulator-preview/abc',
    disableShare: false,
    screenshotsDirectory: '/tmp/screenshots',
    networkCapture: true,
    networkCaptureFields: ['header', 'query'],
    iceServers: [
      { urls: ['stun:stun.example.com:3478'] },
      { urls: ['turn:turn.example.com:3478'], username: 'user', credential: 'super-secret' },
    ],
    stream: {
      transport: 'webrtc',
      codec: 'h264',
      mjpegFps: 60,
      mjpegQuality: 0.55,
      maxDimension: 1600,
      h264Bitrate: 10_000_000,
      h264Fps: 60,
    },
  };
}

describe('parseIceServersFromTurnArgs', () => {
  it('parses STUN and TURN arguments matching serve-sim CLI conventions', () => {
    expect(
      parseIceServersFromTurnArgs([
        '--stun-url',
        'stun:stun1.example.com:3478,stun:stun2.example.com:3478',
        '--turn-url',
        'turn:turn.example.com:3478,turns:turn.example.com:5349',
        '--turn-username',
        'turn-user',
        '--turn-credential',
        'turn-secret',
      ])
    ).toEqual([
      { urls: ['stun:stun1.example.com:3478', 'stun:stun2.example.com:3478'] },
      {
        urls: ['turn:turn.example.com:3478', 'turns:turn.example.com:5349'],
        username: 'turn-user',
        credential: 'turn-secret',
      },
    ]);
    expect(parseIceServersFromTurnArgs([])).toEqual([]);
  });
});

describe('normalizeNetworkCaptureFields', () => {
  it('splits comma-separated values, trims, lowercases, and deduplicates like serve-sim CLI', () => {
    expect(normalizeNetworkCaptureFields([' Header,QUERY ', 'header', ''])).toEqual([
      'header',
      'query',
    ]);
    expect(() => normalizeNetworkCaptureFields(['header', 'bogus'])).toThrow(
      "Unknown network capture field 'bogus'."
    );
  });
});

describe('adoptWarmServeSimDirectAsync', () => {
  it('adopts a warm serve-sim directly over its local owner Unix socket', async () => {
    const mock = await startMockOwnerServerAsync({
      environment: { DEVELOPER_DIR: '/Applications/Xcode.app/Contents/Developer' },
    });
    try {
      const result = await adoptWarmServeSimDirectAsync({
        udid: TARGET_UDID.toLowerCase(),
        expectedServer: { pid: process.pid, port: 3200, token: TOKEN, version: '0.14.7' },
        bootUuid: BOOT_UUID,
        env: {
          DEVELOPER_DIR: '/Applications/Xcode.app/Contents/Developer',
          SERVE_SIM_STATE_DIR: mock.stateDir,
          SERVE_SIM_VERSION: '0.14.7',
          UNRELATED_VAR: 'ignored',
        },
        adoption: baseAdoption(mock.stateDir, mock.tmpdir),
        recording: { output: '/tmp/recordings/rec-1', recordingId: 'rec-1' },
        ownerRoot: mock.ownerRoot,
      });

      expect(result).toBe('adopted');
      expect(mock.requests).toHaveLength(2);
      expect(mock.requests[0]).toEqual({ method: 'identity', secret: SECRET });
      expect(mock.requests[1]).toMatchObject({
        method: 'configure',
        secret: SECRET,
        identity: {
          version: '0.14.7',
          pid: process.pid,
          device: STARTUP_UDID,
          bootSession: BOOT_UUID,
          host: '127.0.0.1',
          port: 3200,
          environment: { DEVELOPER_DIR: '/Applications/Xcode.app/Contents/Developer' },
        },
        configuration: {
          device: TARGET_UDID,
          singleDevice: TARGET_UDID,
          corsOrigins: ['https://expo.dev'],
          frameAncestors: ['https://expo.dev'],
          shareUrl: 'https://expo.dev/simulator-preview/abc',
          disableShare: false,
          screenshotsDirectory: '/tmp/screenshots',
          videoRecording: { output: '/tmp/recordings/rec-1', recordingId: 'rec-1' },
          networkCapture: true,
          networkCaptureFields: ['header', 'query'],
          stream: {
            transport: 'webrtc',
            codec: 'h264',
            iceServers: [
              { urls: ['stun:stun.example.com:3478'] },
              {
                urls: ['turn:turn.example.com:3478'],
                username: 'user',
                credential: 'super-secret',
              },
            ],
            mjpegFps: 60,
            mjpegQuality: 0.55,
            maxDimension: 1600,
            h264Bitrate: 10_000_000,
            h264Fps: 60,
          },
        },
      });
    } finally {
      await mock.closeAsync();
    }
  });

  it('accepts the running orphan semver when expectedServer.version is omitted', async () => {
    const mock = await startMockOwnerServerAsync({ version: '0.15.0' });
    try {
      await expect(
        adoptWarmServeSimDirectAsync({
          udid: STARTUP_UDID,
          expectedServer: { pid: process.pid, port: 3200, token: TOKEN },
          bootUuid: BOOT_UUID,
          env: {},
          adoption: baseAdoption(mock.stateDir, mock.tmpdir),
          ownerRoot: mock.ownerRoot,
        })
      ).resolves.toBe('adopted');
    } finally {
      await mock.closeAsync();
    }
  });

  it('rejects an incompatible environment before sending configure', async () => {
    const mock = await startMockOwnerServerAsync({
      environment: { DEVELOPER_DIR: '/Applications/Xcode-16.app/Contents/Developer' },
    });
    try {
      await expect(
        adoptWarmServeSimDirectAsync({
          udid: STARTUP_UDID,
          expectedServer: { pid: process.pid, port: 3200, token: TOKEN, version: '0.14.7' },
          bootUuid: BOOT_UUID,
          env: { DEVELOPER_DIR: '/Applications/Xcode.app/Contents/Developer' },
          adoption: baseAdoption(mock.stateDir, mock.tmpdir),
          ownerRoot: mock.ownerRoot,
        })
      ).rejects.toThrow('incompatible');
      expect(mock.requests).toHaveLength(1);
    } finally {
      await mock.closeAsync();
    }
  });

  it('rejects insecure owner file permissions without falling back', async () => {
    const mock = await startMockOwnerServerAsync();
    try {
      fs.chmodSync(path.join(mock.stateDir, 'owner-port-3200.json'), 0o644);
      await expect(
        adoptWarmServeSimDirectAsync({
          udid: STARTUP_UDID,
          expectedServer: { pid: process.pid, port: 3200, token: TOKEN, version: '0.14.7' },
          bootUuid: BOOT_UUID,
          env: {},
          adoption: baseAdoption(mock.stateDir, mock.tmpdir),
          ownerRoot: mock.ownerRoot,
        })
      ).rejects.toThrow('Invalid local session owner file');
    } finally {
      await mock.closeAsync();
    }
  });

  it('normalizes comma-separated and mixed-case networkCaptureFields before sending configure', async () => {
    const mock = await startMockOwnerServerAsync();
    try {
      const adoption = {
        ...baseAdoption(mock.stateDir, mock.tmpdir),
        networkCapture: true,
        networkCaptureFields: [' Header,QUERY ', 'header'],
      };
      await expect(
        adoptWarmServeSimDirectAsync({
          udid: STARTUP_UDID,
          expectedServer: { pid: process.pid, port: 3200, token: TOKEN, version: '0.14.7' },
          bootUuid: BOOT_UUID,
          env: {},
          adoption,
          ownerRoot: mock.ownerRoot,
        })
      ).resolves.toBe('adopted');
      expect(mock.requests[1]).toMatchObject({
        method: 'configure',
        configuration: {
          networkCapture: true,
          networkCaptureFields: ['header', 'query'],
        },
      });
    } finally {
      await mock.closeAsync();
    }
  });

  it('rejects unknown networkCaptureFields without probing or consuming the owner', async () => {
    const mock = await startMockOwnerServerAsync();
    try {
      const adoption = {
        ...baseAdoption(mock.stateDir, mock.tmpdir),
        networkCapture: true,
        networkCaptureFields: ['invalid-field'],
      };
      await expect(
        adoptWarmServeSimDirectAsync({
          udid: STARTUP_UDID,
          expectedServer: { pid: process.pid, port: 3200, token: TOKEN, version: '0.14.7' },
          bootUuid: BOOT_UUID,
          env: {},
          adoption,
          ownerRoot: mock.ownerRoot,
        })
      ).rejects.toThrow("Unknown network capture field 'invalid-field'.");
      expect(mock.requests).toHaveLength(0);
    } finally {
      await mock.closeAsync();
    }
  });

  it('rejects symlinked or oversized server state files without blocking', async () => {
    const mock = await startMockOwnerServerAsync();
    try {
      const stateFile = path.join(mock.stateDir, `server-${STARTUP_UDID}.json`);
      const target = path.join(mock.stateDir, 'real-state.json');
      fs.renameSync(stateFile, target);
      fs.symlinkSync(target, stateFile);
      await expect(
        adoptWarmServeSimDirectAsync({
          udid: STARTUP_UDID,
          expectedServer: { pid: process.pid, port: 3200, token: TOKEN, version: '0.14.7' },
          bootUuid: BOOT_UUID,
          env: {},
          adoption: baseAdoption(mock.stateDir, mock.tmpdir),
          ownerRoot: mock.ownerRoot,
        })
      ).rejects.toThrow();

      fs.unlinkSync(stateFile);
      fs.writeFileSync(stateFile, 'x'.repeat(70_000));
      await expect(
        adoptWarmServeSimDirectAsync({
          udid: STARTUP_UDID,
          expectedServer: { pid: process.pid, port: 3200, token: TOKEN, version: '0.14.7' },
          bootUuid: BOOT_UUID,
          env: {},
          adoption: baseAdoption(mock.stateDir, mock.tmpdir),
          ownerRoot: mock.ownerRoot,
        })
      ).rejects.toThrow('Invalid local device state file');
    } finally {
      await mock.closeAsync();
    }
  });

  it('fails closed without falling back when owner-port file is absent (including an already-claimed server)', async () => {
    const mock = await startMockOwnerServerAsync();
    try {
      fs.unlinkSync(path.join(mock.stateDir, 'owner-port-3200.json'));
      await expect(
        adoptWarmServeSimDirectAsync({
          udid: STARTUP_UDID,
          expectedServer: { pid: process.pid, port: 3200, token: TOKEN, version: '0.14.7' },
          bootUuid: BOOT_UUID,
          env: {},
          adoption: baseAdoption(mock.stateDir, mock.tmpdir),
          ownerRoot: mock.ownerRoot,
        })
      ).rejects.toThrow();
    } finally {
      await mock.closeAsync();
    }
  });

  it.each(['incompatible_session', 'session_already_configured', 'local_owner_required'])(
    'treats %s from identity probe as terminal without falling back',
    async remoteError => {
      const mock = await startMockOwnerServerAsync({
        onRequest: () => ({ ok: false, error: remoteError }),
      });
      try {
        await expect(
          adoptWarmServeSimDirectAsync({
            udid: STARTUP_UDID,
            expectedServer: { pid: process.pid, port: 3200, token: TOKEN, version: '0.14.7' },
            bootUuid: BOOT_UUID,
            env: {},
            adoption: baseAdoption(mock.stateDir, mock.tmpdir),
            ownerRoot: mock.ownerRoot,
          })
        ).rejects.toThrow(remoteError);
      } finally {
        await mock.closeAsync();
      }
    }
  );

  it('treats an ok identity response missing the identity object as terminal without falling back', async () => {
    const mock = await startMockOwnerServerAsync({
      onRequest: () => ({ ok: true }),
    });
    try {
      await expect(
        adoptWarmServeSimDirectAsync({
          udid: STARTUP_UDID,
          expectedServer: { pid: process.pid, port: 3200, token: TOKEN, version: '0.14.7' },
          bootUuid: BOOT_UUID,
          env: {},
          adoption: baseAdoption(mock.stateDir, mock.tmpdir),
          ownerRoot: mock.ownerRoot,
        })
      ).rejects.toThrow('invalid session identity');
    } finally {
      await mock.closeAsync();
    }
  });

  it.each([
    ['missing ok', { error: 'unknown_method' }],
    ['non-boolean ok', { ok: 'false', error: 'unsupported_method' }],
  ])(
    'treats malformed identity reply (%s) as terminal without falling back',
    async (_label, reply) => {
      const mock = await startMockOwnerServerAsync({
        onRequest: () => reply,
      });
      try {
        await expect(
          adoptWarmServeSimDirectAsync({
            udid: STARTUP_UDID,
            expectedServer: { pid: process.pid, port: 3200, token: TOKEN, version: '0.14.7' },
            bootUuid: BOOT_UUID,
            env: {},
            adoption: baseAdoption(mock.stateDir, mock.tmpdir),
            ownerRoot: mock.ownerRoot,
          })
        ).rejects.toThrow('invalid_response');
      } finally {
        await mock.closeAsync();
      }
    }
  );

  it.each(['unsupported_method', 'unknown_method'])(
    'returns fallback only when identity probe explicitly reports %s',
    async remoteError => {
      const mock = await startMockOwnerServerAsync({
        onRequest: () => ({ ok: false, error: remoteError }),
      });
      try {
        await expect(
          adoptWarmServeSimDirectAsync({
            udid: STARTUP_UDID,
            expectedServer: { pid: process.pid, port: 3200, token: TOKEN, version: '0.14.7' },
            bootUuid: BOOT_UUID,
            env: {},
            adoption: baseAdoption(mock.stateDir, mock.tmpdir),
            ownerRoot: mock.ownerRoot,
          })
        ).resolves.toBe('fallback');
      } finally {
        await mock.closeAsync();
      }
    }
  );

  it('destroys the socket and rejects when aborted during configure', async () => {
    const controller = new AbortController();
    const mock = await startMockOwnerServerAsync({
      onRequest: (req, defaultResponse) => {
        if (req.method === 'configure') {
          controller.abort(new Error('cancelled'));
          return new Promise(() => {});
        }
        return defaultResponse();
      },
    });
    try {
      await expect(
        adoptWarmServeSimDirectAsync({
          udid: STARTUP_UDID,
          expectedServer: { pid: process.pid, port: 3200, token: TOKEN, version: '0.14.7' },
          bootUuid: BOOT_UUID,
          env: {},
          adoption: baseAdoption(mock.stateDir, mock.tmpdir),
          signal: controller.signal,
          ownerRoot: mock.ownerRoot,
        })
      ).rejects.toThrow('cancelled');
    } finally {
      await mock.closeAsync();
    }
  });
});
