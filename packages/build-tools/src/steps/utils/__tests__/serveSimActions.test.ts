import { ExpoError, SystemError, UserError } from '@expo/eas-build-job';
import { once } from 'node:events';
import {
  access,
  lstat,
  mkdir,
  mkdtemp,
  readFile,
  readdir,
  readlink,
  rm,
  stat,
  symlink,
  writeFile,
} from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { type WebSocket, WebSocketServer } from 'ws';

import {
  captureServeSimScreenshotAsync,
  runServeSimActionAsync,
  runServeSimActionWithResultAsync,
  stageServeSimAppAsync,
} from '../serveSimActions';

jest.unmock('fs');
jest.unmock('node:fs');
jest.unmock('fs/promises');
jest.unmock('node:fs/promises');

let server: WebSocketServer;
let port: number;
const token = 'test-session-token';
const request = () => ({
  port,
  token,
  action: 'app.install',
  params: { udid: 'device', path: '/tmp/App.app' },
  timeoutMs: 2_000,
});

beforeEach(async () => {
  server = new WebSocketServer({ host: '127.0.0.1', port: 0 });
  await once(server, 'listening');
  port = (server.address() as { port: number }).port;
});

afterEach(async () => {
  for (const socket of server.clients) {
    socket.terminate();
  }
  await new Promise<void>(resolve => server.close(() => resolve()));
});

it('authenticates the upgrade, waits for ready, and sends the action once', async () => {
  const actions: unknown[] = [];
  const upgrades: unknown[] = [];
  server.on('connection', (socket, upgrade) => {
    upgrades.push({
      url: upgrade.url,
      protocol: upgrade.headers['sec-websocket-protocol'],
    });
    socket.on('message', raw => {
      actions.push(JSON.parse(raw.toString()));
      socket.send(JSON.stringify({ id: 1, stdout: '', stderr: '', exitCode: 0 }));
    });
    socket.send(JSON.stringify({ ready: true }));
    socket.send(JSON.stringify({ ready: true }));
  });
  await runServeSimActionAsync(request());
  expect(upgrades).toEqual([{ url: '/exec-ws', protocol: `serve-sim.token.${token}` }]);
  expect(actions).toEqual([{ id: 1, action: 'app.install', params: request().params }]);
});

it('returns stdout from an authenticated action for catalog inspection', async () => {
  server.on('connection', socket => {
    socket.on('message', () =>
      socket.send(JSON.stringify({ id: 1, stdout: '{"actions":[]}', exitCode: 0 }))
    );
    socket.send(JSON.stringify({ ready: true }));
  });
  await expect(
    runServeSimActionWithResultAsync({ ...request(), action: 'actions.describe', params: {} })
  ).resolves.toEqual({ stdout: '{"actions":[]}' });
});

it.each([
  [{ id: 1, exitCode: 1, stderr: 'install refused' }, 'install refused'],
  [{ id: 1, error: 'unknown action app.install' }, 'unknown action'],
  [{ id: 1, stdout: '' }, 'invalid response'],
  [{ id: 1, exitCode: 1, stderr: '' }, 'invalid response'],
])('rejects unsuccessful action replies without retrying', async (reply, message) => {
  let attempts = 0;
  server.on('connection', socket => {
    socket.send(JSON.stringify({ ready: true }));
    socket.on('message', () => {
      attempts++;
      socket.send(JSON.stringify(reply));
    });
  });
  await expect(runServeSimActionAsync(request())).rejects.toThrow(message);
  expect(attempts).toBe(1);
});

// `xcrun simctl install` output for an app whose minimum iOS version is above the Simulator runtime.
const NEWER_IOS_REQUIRED_STDERR = [
  'An error was encountered processing the command (domain=IXUserPresentableErrorDomain, code=16):',
  'App installation failed: “Example” Requires a Newer Version of iOS',
  'You need to update this iPhone to iOS 99.0 to install this app.',
].join('\n');

const INCOMPATIBLE_ARCH_STDERR = [
  'An error was encountered processing the command (domain=IXUserPresentableErrorDomain, code=4):',
  'App installation failed: “Example” Needs to Be Updated',
  'This app needs to be updated by the developer to work on this version of iOS.',
  'Failed to find matching arch for input file: /tmp/serve-sim-uploads/eas-app-123/Example.app/Example',
].join('\n');

const INCOMPATIBLE_ARCH_PLATFORM_STDERR = [
  'An error was encountered processing the command (domain=IXUserPresentableErrorDomain, code=4):',
  'The executable at "/tmp/serve-sim-uploads/eas-app-123/Example.app/Example" does not contain code for any platform and CPU architecture combination that is runnable on this device. The executable has code for these platforms and architectures: [iOS, arm64]. This device can run code for these platforms: iOS Simulator',
].join('\n');

const INCOMPATIBLE_DEVICE_FAMILY_STDERR = [
  'An error was encountered processing the command (domain=IXUserPresentableErrorDomain, code=6):',
  'App installation failed: Unable to Install “Example”',
  'This app is not made for this device.',
  'This app was not built to support this device family; app is compatible with (',
  '    3',
  ') but this device supports (',
  '    1',
  ')',
].join('\n');

const UNREGISTERED_URL_SCHEME_STDERR = [
  'simctl openurl: An error was encountered processing the command (domain=LSApplicationWorkspaceErrorDomain, code=115):',
  'Simulator device failed to open exp+my-app://expo-development-client/?url=https%3A%2F%2Fexample.test',
  'Underlying error (domain=LSApplicationWorkspaceErrorDomain, code=115):',
  '    The operation couldn’t be completed. (LSApplicationWorkspaceErrorDomain error 115.)',
].join('\n');

async function rejectActionAsync(action: string, stderr: string): Promise<ExpoError> {
  server.on('connection', socket => {
    socket.send(JSON.stringify({ ready: true }));
    socket.on('message', () => socket.send(JSON.stringify({ id: 1, exitCode: 1, stderr })));
  });
  const error = await runServeSimActionAsync({ ...request(), action }).catch(err => err);
  expect(error).toBeInstanceOf(ExpoError);
  return error;
}

it('classifies an app install that requires a newer iOS version as a user error', async () => {
  const error = await rejectActionAsync('app.install', NEWER_IOS_REQUIRED_STDERR);
  expect(error).toBeInstanceOf(UserError);
  expect(error.toExternalExpoError()).toMatchObject({
    errorCode: 'EAS_INSTALL_APPLICATION_REQUIRES_NEWER_IOS',
    message: expect.stringContaining('Choose an iOS Simulator device whose iOS version meets'),
  });
  expect((error.cause as Error).message).toContain('Requires a Newer Version of iOS');
});

it('recognizes the standalone newer-iOS title with an unnumbered install header', async () => {
  const error = await rejectActionAsync(
    'app.install',
    [
      'An error was encountered processing the command (domain=IXUserPresentableErrorDomain):',
      'Requires a Newer Version of iOS',
      '“Example” requires a newer version of iOS.',
    ].join('\n')
  );
  expect(error.toExternalExpoError().errorCode).toBe('EAS_INSTALL_APPLICATION_REQUIRES_NEWER_IOS');
});

it.each([
  ['matching arch failure', INCOMPATIBLE_ARCH_STDERR],
  ['missing platform/arch combination', INCOMPATIBLE_ARCH_PLATFORM_STDERR],
  [
    'serve-sim redacted the macOS temp path including its closing quote',
    INCOMPATIBLE_ARCH_PLATFORM_STDERR.replace(
      '/tmp/serve-sim-uploads/eas-app-123/Example.app/Example"',
      '<tmp>'
    ),
  ],
])(
  'classifies an incompatible architecture app install (%s) as a user error',
  async (_, stderr) => {
    const error = await rejectActionAsync('app.install', stderr);
    expect(error).toBeInstanceOf(UserError);
    expect(error.toExternalExpoError()).toMatchObject({
      errorCode: 'EAS_INSTALL_APPLICATION_INCOMPATIBLE_ARCH',
      message: expect.stringContaining('compatible iOS Simulator CPU architecture'),
    });
    expect((error.cause as Error).message).toBe(`serve-sim app.install failed: ${stderr}`);
  }
);

it.each([
  ['full device family stderr', INCOMPATIBLE_DEVICE_FAMILY_STDERR],
  [
    'display name containing an architecture diagnostic',
    INCOMPATIBLE_DEVICE_FAMILY_STDERR.replace('“Example”', '“Failed to find matching arch”'),
  ],
  [
    'not made for this device only',
    'An error was encountered processing the command (domain=IXUserPresentableErrorDomain, code=6):\nThis app is not made for this device.',
  ],
  [
    'not built to support device family only',
    'An error was encountered processing the command (domain=IXUserPresentableErrorDomain, code=6):\nThis app was not built to support this device family; app is compatible with (2) but this device supports (1)',
  ],
])(
  'classifies an incompatible device family app install (%s) as a user error',
  async (_, stderr) => {
    const error = await rejectActionAsync('app.install', stderr);
    expect(error).toBeInstanceOf(UserError);
    expect(error.toExternalExpoError()).toMatchObject({
      errorCode: 'EAS_INSTALL_APPLICATION_INCOMPATIBLE_DEVICE_FAMILY',
      message: expect.stringContaining('selected iOS Simulator device family'),
    });
    expect((error.cause as Error).message).toBe(`serve-sim app.install failed: ${stderr}`);
  }
);

it.each([
  ['full openurl stderr', UNREGISTERED_URL_SCHEME_STDERR],
  [
    'command error line only',
    'An error was encountered processing the command (domain=LSApplicationWorkspaceErrorDomain, code=115):\nSimulator device failed to open myapp://home',
  ],
  [
    'underlying error line only',
    'simctl openurl: The operation couldn’t be completed. (LSApplicationWorkspaceErrorDomain error 115.)',
  ],
])(
  'classifies an unregistered URL scheme on app launch (%s) as a user error',
  async (_, stderr) => {
    const error = await rejectActionAsync('app.launch', stderr);
    expect(error).toBeInstanceOf(UserError);
    expect(error.toExternalExpoError()).toMatchObject({
      errorCode: 'EAS_LAUNCH_APPLICATION_UNREGISTERED_URL_SCHEME',
      message: expect.stringContaining('registers the URL scheme specified in open_url'),
    });
    expect((error.cause as Error).message).toBe(`serve-sim app.launch failed: ${stderr}`);
  }
);

it.each([
  [
    'app.install',
    'An error was encountered processing the command (domain=IXUserPresentableErrorDomain):\nThis app could not be installed at this time.',
  ],
  [
    'app.install',
    'An error was encountered processing the command (domain=IXUserPresentableErrorDomain, code=4):\nThis app could not be installed at this time.',
  ],
  [
    'app.install',
    'An error was encountered processing the command (domain=IXUserPresentableErrorDomain, code=4):\nApp installation failed: Unable to Install “Failed to find matching arch for input file: Example”',
  ],
  [
    'app.install',
    'An error was encountered processing the command (domain=IXUserPresentableErrorDomain, code=6):\nThis app could not be installed at this time.',
  ],
  ['app.install', UNREGISTERED_URL_SCHEME_STDERR],
  ['app.install', 'install refused'],
  ['app.launch', NEWER_IOS_REQUIRED_STDERR],
  ['app.launch', INCOMPATIBLE_ARCH_STDERR],
  ['app.launch', INCOMPATIBLE_DEVICE_FAMILY_STDERR],
  [
    'app.launch',
    'simctl openurl: An error was encountered processing the command (domain=LSApplicationWorkspaceErrorDomain, code=114):\nSimulator device failed to open myapp://home',
  ],
  [
    'app.launch',
    'simctl openurl: An error was encountered processing the command (domain=LSApplicationWorkspaceErrorDomain, code=1150):\nSimulator device failed to open myapp://home',
  ],
])('keeps other %s failures as server errors', async (action, stderr) => {
  const error = await rejectActionAsync(action, stderr);
  expect(error).toBeInstanceOf(SystemError);
  expect(error.toExternalExpoError()).toMatchObject({
    errorCode: 'SERVER_ERROR',
    message: `serve-sim ${action} failed: ${stderr}`,
  });
});

it('rejects a connection that closes before its action finishes', async () => {
  server.on('connection', socket => socket.close());
  await expect(runServeSimActionAsync(request())).rejects.toThrow('closed before completion');
});

it('rejects an upgrade refused by the server without executing an action', async () => {
  const connected = jest.fn();
  server.options.verifyClient = () => false;
  server.on('connection', connected);
  await expect(runServeSimActionAsync(request())).rejects.toThrow('connection failed');
  expect(connected).not.toHaveBeenCalled();
});

it('rejects malformed replies without resending the action', async () => {
  const actions = jest.fn();
  server.on('connection', socket => {
    socket.send(JSON.stringify({ ready: true }));
    socket.on('message', () => {
      actions();
      socket.send('not JSON');
    });
  });
  await expect(runServeSimActionAsync(request())).rejects.toThrow('returned invalid JSON');
  expect(actions).toHaveBeenCalledTimes(1);
});

it('times out and closes a socket that never becomes ready', async () => {
  const disconnected = new Promise(resolve =>
    server.on('connection', socket => socket.on('close', resolve))
  );
  await expect(runServeSimActionAsync({ ...request(), timeoutMs: 30 })).rejects.toThrow(
    'timed out'
  );
  await disconnected;
});

it('aborts an in-flight action without resending it', async () => {
  const controller = new AbortController();
  let attempts = 0;
  server.on('connection', socket => {
    socket.send(JSON.stringify({ ready: true }));
    socket.on('message', () => {
      attempts++;
      controller.abort(new Error('session stopped'));
    });
  });
  await expect(runServeSimActionAsync({ ...request(), signal: controller.signal })).rejects.toThrow(
    'session stopped'
  );
  expect(attempts).toBe(1);
});

it('cancels before dispatch while waiting for ready in drain mode', async () => {
  const controller = new AbortController();
  const actions = jest.fn();
  server.on('connection', socket => {
    socket.on('message', actions);
    controller.abort(new Error('stopped before ready'));
    socket.send(JSON.stringify({ ready: true }));
  });
  await expect(
    runServeSimActionAsync({
      ...request(),
      signal: controller.signal,
      drainAfterDispatch: true,
    })
  ).rejects.toThrow('stopped before ready');
  expect(actions).not.toHaveBeenCalled();
});

it('drains dispatched actions after cancellation in drain mode', async () => {
  const controller = new AbortController();
  let reply!: () => void;
  let dispatched!: () => void;
  const ready = new Promise<void>(resolve => {
    dispatched = resolve;
  });
  server.on('connection', socket => {
    socket.send(JSON.stringify({ ready: true }));
    socket.on('message', () => {
      reply = () => socket.send(JSON.stringify({ id: 1, stdout: 'completed', exitCode: 0 }));
      dispatched();
    });
  });
  let settled = false;
  const action = runServeSimActionAsync({
    ...request(),
    signal: controller.signal,
    drainAfterDispatch: true,
  });
  void action.finally(() => {
    settled = true;
  });
  await ready;
  controller.abort(new Error('stopped after dispatch'));
  await new Promise(resolve => setImmediate(resolve));
  expect(settled).toBe(false);
  reply();
  await expect(action).resolves.toBeUndefined();
});

it('does not connect when already aborted', async () => {
  const connected = jest.fn();
  server.on('connection', connected);
  await expect(
    runServeSimActionAsync({
      ...request(),
      signal: AbortSignal.abort(new Error('already stopped')),
    })
  ).rejects.toThrow('already stopped');
  expect(connected).not.toHaveBeenCalled();
});

describe(captureServeSimScreenshotAsync, () => {
  const png = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0xff, 0x00]);
  const metadata = { width: 2556, height: 1179, displayRotation: 'landscape-left' };
  const capture = (overrides: Partial<Parameters<typeof captureServeSimScreenshotAsync>[0]> = {}) =>
    captureServeSimScreenshotAsync({
      port,
      token,
      params: { udid: 'device', automation: true },
      timeoutMs: 2_000,
      waitForMetadata: true,
      ...overrides,
    });
  // serve-sim prefixes the PNG with the request id as a uint32 big-endian.
  const imageFrame = (id: number, image: Buffer) => {
    const frame = Buffer.alloc(4 + image.length);
    frame.writeUInt32BE(id);
    image.copy(frame, 4);
    return frame;
  };
  const serve = (reply: (socket: WebSocket, request: unknown) => void) => {
    const requests: unknown[] = [];
    server.on('connection', socket => {
      socket.on('message', raw => {
        const request = JSON.parse(raw.toString());
        requests.push(request);
        reply(socket, request);
      });
      socket.send(JSON.stringify({ ready: true }));
    });
    return requests;
  };

  it('requests binary output and returns the image with the metadata frame that follows', async () => {
    const requests = serve(socket => {
      // Replies for other ids are not for this capture.
      socket.send(JSON.stringify({ id: 2, error: 'not this capture' }));
      socket.send(imageFrame(1, png));
      socket.send(JSON.stringify({ id: 1, screenshotMetadata: metadata }));
    });
    await expect(capture()).resolves.toEqual({ image: png, metadata });
    expect(requests).toEqual([
      {
        id: 1,
        action: 'screenshot.capture',
        params: { udid: 'device', automation: true, output: 'binary' },
      },
    ]);
  });

  it('finishes on the image when the server does not send a metadata frame', async () => {
    serve(socket => socket.send(imageFrame(1, png)));
    await expect(capture({ waitForMetadata: false })).resolves.toEqual({ image: png });
  });

  it('waits for the metadata frame after the image when the server advertises it', async () => {
    let sendMetadata!: () => void;
    let imageSent!: () => void;
    const sent = new Promise<void>(resolve => {
      imageSent = resolve;
    });
    serve(socket => {
      socket.send(imageFrame(1, png), () => imageSent());
      sendMetadata = () => socket.send(JSON.stringify({ id: 1, screenshotMetadata: metadata }));
    });
    let settled = false;
    const capturing = capture();
    void capturing.finally(() => {
      settled = true;
    });
    await sent;
    await new Promise(resolve => setTimeout(resolve, 20));
    expect(settled).toBe(false);
    sendMetadata();
    await expect(capturing).resolves.toEqual({ image: png, metadata });
  });

  it.each([
    [{ id: 1, error: 'Simulator is not booted' }, 'failed: Simulator is not booted'],
    // A path reply means the server ignored binary output.
    [{ id: 1, exitCode: 0, stdout: '/tmp/shot.png' }, 'failed: invalid response'],
    [{ id: 1, screenshotMetadata: metadata }, 'failed: invalid response'],
  ])('rejects the JSON reply %j without an image', async (reply, message) => {
    serve(socket => socket.send(JSON.stringify(reply)));
    const capturing = capture();
    await expect(capturing).rejects.toThrow(SystemError);
    await expect(capturing).rejects.toThrow(`serve-sim screenshot.capture ${message}`);
  });

  it.each([
    ['an error frame', JSON.stringify({ id: 1, error: 'Screenshot failed' })],
    ['a second image frame', imageFrame(1, png)],
    ['an invalid JSON frame', 'not JSON'],
  ])('returns the image alone when %s follows it', async (_description, frame) => {
    serve(socket => {
      socket.send(imageFrame(1, png));
      socket.send(frame);
    });
    await expect(capture()).resolves.toEqual({ image: png });
  });

  it('returns the image alone when the metadata frame does not arrive in time', async () => {
    serve(socket => socket.send(imageFrame(1, png)));
    await expect(capture({ metadataTimeoutMs: 30 })).resolves.toEqual({ image: png });
  });

  it('waits for the metadata frame no longer than the capture deadline', async () => {
    serve(socket => socket.send(imageFrame(1, png)));
    const started = Date.now();
    await expect(capture({ timeoutMs: 100, metadataTimeoutMs: 10_000 })).resolves.toEqual({
      image: png,
    });
    expect(Date.now() - started).toBeLessThan(2_000);
  });

  it('returns the image alone when the connection closes before the metadata frame', async () => {
    serve(socket => socket.send(imageFrame(1, png), () => socket.close()));
    await expect(capture()).resolves.toEqual({ image: png });
  });

  it('stops waiting for the metadata frame on abort', async () => {
    const controller = new AbortController();
    let imageSent!: () => void;
    const sent = new Promise<void>(resolve => {
      imageSent = resolve;
    });
    serve(socket => socket.send(imageFrame(1, png), () => imageSent()));
    const capturing = capture({ signal: controller.signal });
    await sent;
    await new Promise(resolve => setTimeout(resolve, 20));
    controller.abort(new Error('session stopped'));
    await expect(capturing).rejects.toThrow('session stopped');
  });

  it.each([
    ['a frame shorter than its id', Buffer.from([0, 0, 1]), 'malformed image frame'],
    ['a frame for another id', imageFrame(2, png), 'malformed image frame'],
    ['an empty image', imageFrame(1, Buffer.alloc(0)), 'returned an empty image'],
  ])('rejects %s', async (_description, frame, message) => {
    serve(socket => socket.send(frame));
    await expect(capture()).rejects.toThrow(message);
  });

  it('rejects an invalid JSON reply', async () => {
    serve(socket => socket.send('not JSON'));
    await expect(capture()).rejects.toThrow('returned invalid JSON');
  });

  it('drains a sent capture until its image before honoring abort', async () => {
    const controller = new AbortController();
    let reply!: () => void;
    let dispatched!: () => void;
    const received = new Promise<void>(resolve => {
      dispatched = resolve;
    });
    serve(socket => {
      reply = () => {
        socket.send(imageFrame(1, png));
        socket.send(JSON.stringify({ id: 1, screenshotMetadata: metadata }));
      };
      dispatched();
    });
    let settled = false;
    const capturing = capture({ signal: controller.signal });
    void capturing
      .finally(() => {
        settled = true;
      })
      .catch(() => {});
    await received;
    controller.abort(new Error('session stopped'));
    await new Promise(resolve => setImmediate(resolve));
    expect(settled).toBe(false);
    reply();
    await expect(capturing).rejects.toThrow('session stopped');
  });

  it('stops at the image when the abort came while the capture was draining', async () => {
    const controller = new AbortController();
    let reply!: () => void;
    let dispatched!: () => void;
    const received = new Promise<void>(resolve => {
      dispatched = resolve;
    });
    serve(socket => {
      // The server sends the image but never the metadata frame.
      reply = () => socket.send(imageFrame(1, png));
      dispatched();
    });
    const capturing = capture({ signal: controller.signal, metadataTimeoutMs: 10_000 });
    await received;
    controller.abort(new Error('session stopped'));
    await new Promise(resolve => setImmediate(resolve));
    const started = Date.now();
    reply();
    await expect(capturing).rejects.toThrow('session stopped');
    expect(Date.now() - started).toBeLessThan(1_000);
  });

  it('times out a capture that never replies', async () => {
    serve(() => {});
    await expect(capture({ timeoutMs: 30 })).rejects.toThrow('screenshot.capture timed out');
  });
});

it("stages a local app without consuming the caller's original", async () => {
  const root = await mkdtemp(path.join(os.tmpdir(), 'serve-sim-stage-test-'));
  try {
    const source = path.join(root, 'downloaded', 'App.app');
    await mkdir(source, { recursive: true });
    await writeFile(path.join(source, 'marker'), 'app');
    await symlink('marker', path.join(source, 'current'));
    const alias = path.join(root, 'Alias.app');
    await symlink(source, alias);
    const staged = await stageServeSimAppAsync(alias, root);
    expect(staged.path).toMatch(/serve-sim-uploads\/eas-app-[^/]+\/Alias.app$/);
    expect((await lstat(staged.path)).isDirectory()).toBe(true);
    await access(path.join(staged.path, 'marker'));
    expect(await readlink(path.join(staged.path, 'current'))).toBe('marker');
    expect((await stat(path.join(root, 'serve-sim-uploads'))).mode & 0o777).toBe(0o700);
    await rm(staged.directory, { recursive: true, force: true });
    expect(await readFile(path.join(source, 'marker'), 'utf8')).toBe('app');
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

it('removes its staging directory when the source app cannot be read', async () => {
  const root = await mkdtemp(path.join(os.tmpdir(), 'serve-sim-stage-test-'));
  try {
    await expect(stageServeSimAppAsync(path.join(root, 'Missing.app'), root)).rejects.toThrow(
      'ENOENT'
    );
    expect(await readdir(path.join(root, 'serve-sim-uploads'))).toEqual([]);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});
