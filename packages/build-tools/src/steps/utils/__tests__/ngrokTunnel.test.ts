import { type bunyan } from '@expo/logger';
import * as ngrok from '@ngrok/ngrok';
import { EventEmitter, once } from 'node:events';
import { createServer } from 'node:http';
import WebSocket, { WebSocketServer } from 'ws';
import {
  type AddressInfo,
  type Socket,
  createConnection,
  createServer as createTcpServer,
} from 'node:net';

import { Datadog } from '../../../datadog';
import { turtleFetch } from '../../../utils/turtleFetch';
import {
  classifySocketErrorFamily,
  createTunnelActivityRecorder,
  startNgrokTunnelAsync,
  wireProxySocketPair,
} from '../ngrokTunnel';

jest.mock('@ngrok/ngrok');
jest.mock('node:timers', () => ({
  setTimeout: (...args: Parameters<typeof setTimeout>) => setTimeout(...args),
  clearTimeout: (...args: Parameters<typeof clearTimeout>) => clearTimeout(...args),
  setInterval: (...args: Parameters<typeof setInterval>) => setInterval(...args),
  clearInterval: (...args: Parameters<typeof clearInterval>) => clearInterval(...args),
}));
jest.mock('../../../utils/turtleFetch');
jest.mock('../../../datadog');

const { Response } = jest.requireActual<typeof import('node-fetch')>('node-fetch');
const url = 'https://web-preview-fixed.example.test';
const logger = { info: jest.fn(), warn: jest.fn() } as unknown as bunyan;
const options = {
  port: 4321,
  subdomainPrefix: 'web-preview',
  subdomainId: 'fixed',
  baseDomain: 'example.test',
  authtoken: 'token',
  rewriteHostHeader: true,
  healthCheck: { path: '/healthz' },
  logger,
};

function listener(publicUrl = url) {
  return { url: () => publicUrl, close: jest.fn().mockResolvedValue(undefined) };
}

let initial: ReturnType<typeof listener>;
let replacement: ReturnType<typeof listener>;

beforeEach(() => {
  jest.useFakeTimers({ doNotFake: ['nextTick', 'setImmediate'] });
  jest.clearAllMocks();
  initial = listener();
  replacement = listener();
  jest
    .mocked(ngrok.forward)
    .mockReset()
    .mockResolvedValueOnce(initial as never)
    .mockResolvedValue(replacement as never);
  jest
    .mocked(turtleFetch)
    .mockReset()
    .mockResolvedValue(new Response(undefined, { status: 200 }));
});

afterEach(() => {
  jest.useRealTimers();
});

function failPublicProbes() {
  jest.mocked(turtleFetch).mockImplementation(
    async target =>
      new Response(undefined, {
        status: target.startsWith('https:') ? 503 : 200,
      })
  );
}

it('keeps tunnels without a health check unsupervised and closes them on stop', async () => {
  const tunnel = await startNgrokTunnelAsync({ ...options, healthCheck: undefined });
  await jest.advanceTimersByTimeAsync(90_000);
  expect(turtleFetch).not.toHaveBeenCalled();
  expect(ngrok.forward).toHaveBeenCalledTimes(1);
  await tunnel.stopAsync();
  expect(initial.close).toHaveBeenCalledTimes(1);
});

it('probes the public service and keeps a healthy listener open', async () => {
  const tunnel = await startNgrokTunnelAsync(options);
  try {
    await jest.advanceTimersByTimeAsync(45_000);
    expect(turtleFetch).toHaveBeenCalledTimes(3);
    expect(turtleFetch).toHaveBeenCalledWith(
      `${url}/healthz`,
      'GET',
      expect.objectContaining({
        retries: 0,
        redirect: 'manual',
        headers: expect.objectContaining({ 'ngrok-skip-browser-warning': 'true' }),
      })
    );
    expect(ngrok.forward).toHaveBeenCalledTimes(1);
  } finally {
    await tunnel.stopAsync();
  }
  expect(initial.close).toHaveBeenCalledTimes(1);
  await jest.advanceTimersByTimeAsync(60_000);
  expect(turtleFetch).toHaveBeenCalledTimes(3);
});

it('reopens after three failed public probes with a healthy local service, preserving the endpoint', async () => {
  failPublicProbes();
  const tunnel = await startNgrokTunnelAsync(options);
  try {
    await jest.advanceTimersByTimeAsync(30_000);
    expect(initial.close).not.toHaveBeenCalled();
    await jest.advanceTimersByTimeAsync(15_000);
    expect(initial.close).toHaveBeenCalledTimes(1);
    expect(ngrok.forward).toHaveBeenCalledTimes(2);
    expect(jest.mocked(ngrok.forward).mock.calls[1][0]).toEqual({
      addr: expect.any(Number),
      authtoken: 'token',
      domain: 'web-preview-fixed.example.test',
      request_header_add: ['Host:localhost:4321'],
      force_new_session: true,
    });
    expect(tunnel.url).toBe(url);
    jest.mocked(turtleFetch).mockResolvedValue(new Response(undefined, { status: 200 }));
    await jest.advanceTimersByTimeAsync(15_000);
    expect(logger.info).toHaveBeenCalledWith(expect.stringContaining('healthy again'));
  } finally {
    await tunnel.stopAsync();
  }
  expect(replacement.close).toHaveBeenCalledTimes(1);
});

it('does not reopen when the local service is unhealthy', async () => {
  jest.mocked(turtleFetch).mockResolvedValue(new Response(undefined, { status: 503 }));
  const tunnel = await startNgrokTunnelAsync(options);
  try {
    await jest.advanceTimersByTimeAsync(90_000);
    expect(ngrok.forward).toHaveBeenCalledTimes(1);
    expect(initial.close).not.toHaveBeenCalled();
  } finally {
    await tunnel.stopAsync();
  }
});

it('resets consecutive failures after a successful public probe', async () => {
  failPublicProbes();
  const tunnel = await startNgrokTunnelAsync(options);
  try {
    await jest.advanceTimersByTimeAsync(30_000);
    jest.mocked(turtleFetch).mockResolvedValueOnce(new Response(undefined, { status: 200 }));
    await jest.advanceTimersByTimeAsync(15_000);
    await jest.advanceTimersByTimeAsync(30_000);
    expect(ngrok.forward).toHaveBeenCalledTimes(1);
  } finally {
    await tunnel.stopAsync();
  }
});

it('retries a failed reopen with backoff', async () => {
  failPublicProbes();
  jest
    .mocked(ngrok.forward)
    .mockReset()
    .mockResolvedValueOnce(initial as never)
    .mockRejectedValueOnce(new Error('offline'))
    .mockResolvedValue(replacement as never);
  const tunnel = await startNgrokTunnelAsync(options);
  try {
    await jest.advanceTimersByTimeAsync(45_000);
    expect(ngrok.forward).toHaveBeenCalledTimes(2);
    await jest.advanceTimersByTimeAsync(1_999);
    expect(ngrok.forward).toHaveBeenCalledTimes(2);
    await jest.advanceTimersByTimeAsync(1);
    expect(ngrok.forward).toHaveBeenCalledTimes(3);
  } finally {
    await tunnel.stopAsync();
  }
});

it('closes a listener that finishes opening after shutdown, with idempotent cleanup', async () => {
  failPublicProbes();
  let resolveOpening!: (value: ngrok.Listener) => void;
  jest
    .mocked(ngrok.forward)
    .mockReset()
    .mockResolvedValueOnce(initial as never)
    .mockReturnValueOnce(
      new Promise(resolve => {
        resolveOpening = resolve;
      })
    );
  const tunnel = await startNgrokTunnelAsync(options);
  await jest.advanceTimersByTimeAsync(45_000);
  const stopping = tunnel.stopAsync();
  expect(tunnel.stopAsync()).toBe(stopping);
  const stopped = jest.fn();
  void stopping.then(stopped);
  await jest.advanceTimersByTimeAsync(0);
  expect(stopped).not.toHaveBeenCalled();
  resolveOpening(replacement as never);
  await stopping;
  expect(replacement.close).toHaveBeenCalledTimes(1);
  await jest.advanceTimersByTimeAsync(120_000);
  expect(ngrok.forward).toHaveBeenCalledTimes(2);
});

it('waits for a replacement acquired during shutdown to finish closing', async () => {
  failPublicProbes();
  let resolveOpening!: (value: ngrok.Listener) => void;
  let resolveClose!: () => void;
  jest
    .mocked(ngrok.forward)
    .mockReset()
    .mockResolvedValueOnce(initial as never)
    .mockReturnValueOnce(new Promise(resolve => (resolveOpening = resolve)));
  replacement.close.mockReturnValue(new Promise<void>(resolve => (resolveClose = resolve)));
  const tunnel = await startNgrokTunnelAsync(options);
  await jest.advanceTimersByTimeAsync(45_000);
  let stopped = false;
  const stopping = tunnel.stopAsync().then(() => {
    stopped = true;
  });
  await jest.advanceTimersByTimeAsync(0);
  resolveOpening(replacement as never);
  await jest.advanceTimersByTimeAsync(0);
  const stoppedBeforeClose = stopped;
  resolveClose();
  await jest.advanceTimersByTimeAsync(250);
  await stopping;
  expect(stoppedBeforeClose).toBe(false);
  expect(replacement.close).toHaveBeenCalledTimes(1);
});

it.each([0, 4, 5, 10])('retires a reopen cancelled after %s promise turns', async turns => {
  failPublicProbes();
  let resolveOpening!: (value: ngrok.Listener) => void;
  jest
    .mocked(ngrok.forward)
    .mockReset()
    .mockResolvedValueOnce(initial as never)
    .mockReturnValueOnce(new Promise(resolve => (resolveOpening = resolve)));
  const tunnel = await startNgrokTunnelAsync(options);
  await jest.advanceTimersByTimeAsync(45_000);
  resolveOpening(replacement as never);
  for (let turn = 0; turn < turns; turn++) {
    await Promise.resolve();
  }
  await tunnel.stopAsync();
  await jest.advanceTimersByTimeAsync(0);
  expect(replacement.close).toHaveBeenCalledTimes(1);
});

it('retries a rejected close when a reopen finishes after shutdown', async () => {
  failPublicProbes();
  let resolveOpening!: (value: ngrok.Listener) => void;
  jest
    .mocked(ngrok.forward)
    .mockReset()
    .mockResolvedValueOnce(initial as never)
    .mockReturnValueOnce(new Promise(resolve => (resolveOpening = resolve)));
  const tunnel = await startNgrokTunnelAsync(options);
  await jest.advanceTimersByTimeAsync(45_000);
  const stopping = tunnel.stopAsync();
  replacement.close.mockRejectedValueOnce(new Error('temporary unlisten failure'));
  resolveOpening(replacement as never);
  await jest.advanceTimersByTimeAsync(250);
  await stopping;
  expect(replacement.close).toHaveBeenCalledTimes(2);
  const warnings = jest.mocked(logger.warn).mock.calls.length;
  await jest.advanceTimersByTimeAsync(120_000);
  expect(logger.warn).toHaveBeenCalledTimes(warnings);
});

it('fails stop if an in-flight reopen still has not settled by the stop deadline', async () => {
  failPublicProbes();
  let resolveOpening!: (value: ngrok.Listener) => void;
  jest
    .mocked(ngrok.forward)
    .mockReset()
    .mockResolvedValueOnce(initial as never)
    .mockReturnValueOnce(new Promise(resolve => (resolveOpening = resolve)));
  const tunnel = await startNgrokTunnelAsync(options);
  await jest.advanceTimersByTimeAsync(45_000);
  const rejected = expect(tunnel.stopAsync()).rejects.toThrow(
    'Ngrok tunnel web-preview-fixed.example.test stop timed out after 4000ms'
  );
  await jest.advanceTimersByTimeAsync(4_000);
  await rejected;
  expect(ngrok.forward).toHaveBeenCalledTimes(2);
  resolveOpening(replacement as never);
  await jest.advanceTimersByTimeAsync(0);
  expect(replacement.close).toHaveBeenCalledTimes(1);
});

it('retries an old listener while a reopen outlasts shutdown', async () => {
  failPublicProbes();
  initial.close.mockRejectedValueOnce(new Error('agent disconnected'));
  let resolveOpening!: (value: ngrok.Listener) => void;
  jest
    .mocked(ngrok.forward)
    .mockReset()
    .mockResolvedValueOnce(initial as never)
    .mockReturnValueOnce(new Promise(resolve => (resolveOpening = resolve)));
  const tunnel = await startNgrokTunnelAsync(options);
  await jest.advanceTimersByTimeAsync(45_000);
  expect(initial.close).toHaveBeenCalledTimes(1);
  const rejected = expect(tunnel.stopAsync()).rejects.toThrow(
    'Ngrok tunnel web-preview-fixed.example.test stop timed out after 4000ms'
  );
  await jest.advanceTimersByTimeAsync(4_000);
  await rejected;
  const oldCloseCalls = initial.close.mock.calls.length;
  resolveOpening(replacement as never);
  await jest.advanceTimersByTimeAsync(0);
  expect(oldCloseCalls).toBe(2);
  expect(replacement.close).toHaveBeenCalledTimes(1);
  expect(ngrok.forward).toHaveBeenCalledTimes(2);
});

it('fails stop if a pending reopen arrives but cannot be retired', async () => {
  failPublicProbes();
  let resolveOpening!: (value: ngrok.Listener) => void;
  jest
    .mocked(ngrok.forward)
    .mockReset()
    .mockResolvedValueOnce(initial as never)
    .mockReturnValueOnce(new Promise(resolve => (resolveOpening = resolve)));
  replacement.close.mockRejectedValue(new Error('unlisten failed'));
  const tunnel = await startNgrokTunnelAsync(options);
  await jest.advanceTimersByTimeAsync(45_000);
  const rejected = expect(tunnel.stopAsync()).rejects.toThrow(
    'Ngrok tunnel web-preview-fixed.example.test stop timed out'
  );
  resolveOpening(replacement as never);
  await jest.advanceTimersByTimeAsync(4_000);
  await rejected;
  expect(replacement.close.mock.calls.length).toBeGreaterThan(1);
  expect(logger.warn).toHaveBeenCalledWith(
    expect.objectContaining({ err: expect.any(Error) }),
    'Could not retire late ngrok tunnel web-preview-fixed.example.test.'
  );
  const warnings = jest.mocked(logger.warn).mock.calls.length;
  await jest.advanceTimersByTimeAsync(120_000);
  expect(logger.warn).toHaveBeenCalledTimes(warnings);
  expect(ngrok.forward).toHaveBeenCalledTimes(2);
});

it('rejects a changed public URL and closes the replacement', async () => {
  failPublicProbes();
  const changed = listener('https://different.example.test');
  jest
    .mocked(ngrok.forward)
    .mockReset()
    .mockResolvedValueOnce(initial as never)
    .mockResolvedValue(changed as never);
  const tunnel = await startNgrokTunnelAsync(options);
  try {
    await jest.advanceTimersByTimeAsync(45_000);
    expect(changed.close).toHaveBeenCalledTimes(1);
    expect(tunnel.url).toBe(url);
    expect(logger.warn).toHaveBeenCalledWith(
      expect.objectContaining({ err: expect.any(Error) }),
      expect.stringContaining('Could not reopen')
    );
  } finally {
    await tunnel.stopAsync();
  }
});

it('treats ngrok error responses as failures even if their status is accepted', async () => {
  jest.mocked(turtleFetch).mockImplementation(
    async target =>
      new Response(undefined, {
        status: 200,
        headers: target.startsWith('https:') ? { 'ngrok-error-code': 'ERR_NGROK_3200' } : {},
      })
  );
  const tunnel = await startNgrokTunnelAsync(options);
  try {
    await jest.advanceTimersByTimeAsync(45_000);
    expect(ngrok.forward).toHaveBeenCalledTimes(2);
  } finally {
    await tunnel.stopAsync();
  }
});

it('reopens on a fresh agent session even if closing the old listener fails', async () => {
  failPublicProbes();
  initial.close.mockRejectedValueOnce(new Error('agent disconnected'));
  const tunnel = await startNgrokTunnelAsync(options);
  try {
    await jest.advanceTimersByTimeAsync(45_000);
    expect(ngrok.forward).toHaveBeenCalledTimes(2);
    expect(ngrok.forward).toHaveBeenLastCalledWith(
      expect.objectContaining({ force_new_session: true })
    );
    expect(ngrok.disconnect).not.toHaveBeenCalled();
  } finally {
    await tunnel.stopAsync();
  }
  expect(initial.close).toHaveBeenCalledTimes(2);
  expect(replacement.close).toHaveBeenCalledTimes(1);
});

it('retries a rejected close before reopening an endpoint that remains bound', async () => {
  failPublicProbes();
  let domainOccupied = true;
  initial.close
    .mockRejectedValueOnce(new Error('agent disconnected'))
    .mockImplementation(async () => {
      domainOccupied = false;
    });
  jest
    .mocked(ngrok.forward)
    .mockReset()
    .mockResolvedValueOnce(initial as never)
    .mockImplementation(async () => {
      if (domainOccupied) {
        throw new Error('endpoint is still bound');
      }
      return replacement as never;
    });
  const tunnel = await startNgrokTunnelAsync(options);
  try {
    await jest.advanceTimersByTimeAsync(45_000);
    expect(initial.close).toHaveBeenCalledTimes(1);
    expect(ngrok.forward).toHaveBeenCalledTimes(2);
    await jest.advanceTimersByTimeAsync(2_000);
    expect(initial.close).toHaveBeenCalledTimes(2);
    expect(ngrok.forward).toHaveBeenCalledTimes(3);
    expect(tunnel.url).toBe(url);
  } finally {
    await tunnel.stopAsync();
  }
  expect(replacement.close).toHaveBeenCalledTimes(1);
});

it('retires an old listener even after its replacement is healthy', async () => {
  failPublicProbes();
  initial.close.mockRejectedValueOnce(new Error('agent disconnected'));
  const tunnel = await startNgrokTunnelAsync(options);
  try {
    await jest.advanceTimersByTimeAsync(45_000);
    expect(initial.close).toHaveBeenCalledTimes(1);
    jest.mocked(turtleFetch).mockResolvedValue(new Response(undefined, { status: 200 }));
    await jest.advanceTimersByTimeAsync(15_000);
    expect(initial.close).toHaveBeenCalledTimes(2);
    expect(ngrok.forward).toHaveBeenCalledTimes(2);
  } finally {
    await tunnel.stopAsync();
  }
});

it('retries an old listener without repeating its close warning on every probe', async () => {
  failPublicProbes();
  initial.close.mockRejectedValue(new Error('old session disconnected'));
  const tunnel = await startNgrokTunnelAsync(options);
  await jest.advanceTimersByTimeAsync(45_000);
  const warnings = jest.mocked(logger.warn).mock.calls.length;
  expect(warnings).toBeGreaterThan(0);
  jest.mocked(turtleFetch).mockResolvedValue(new Response(undefined, { status: 200 }));
  await jest.advanceTimersByTimeAsync(120_000);
  expect(initial.close.mock.calls.length).toBeGreaterThan(1);
  expect(ngrok.forward).toHaveBeenCalledTimes(2);
  expect(logger.warn).toHaveBeenCalledTimes(warnings);
  const rejected = expect(tunnel.stopAsync()).rejects.toThrow(
    'Ngrok tunnel web-preview-fixed.example.test stop timed out'
  );
  await jest.advanceTimersByTimeAsync(4_000);
  await rejected;
  expect(replacement.close).toHaveBeenCalledTimes(1);
});

it('retries a rejected close during shutdown', async () => {
  const failure = new Error('agent disconnected');
  initial.close.mockRejectedValueOnce(failure);
  const tunnel = await startNgrokTunnelAsync(options);
  const stopping = tunnel.stopAsync();
  await jest.advanceTimersByTimeAsync(250);
  await stopping;
  expect(initial.close).toHaveBeenCalledTimes(2);
  expect(logger.warn).toHaveBeenCalledTimes(1);
  expect(logger.warn).toHaveBeenCalledWith(
    { err: failure },
    'Could not stop ngrok tunnel web-preview-fixed.example.test.'
  );
});

it('logs the first close rejection once while bounded shutdown retries it', async () => {
  const failure = new Error('agent disconnected');
  initial.close.mockRejectedValue(failure);
  const tunnel = await startNgrokTunnelAsync(options);
  const rejected = expect(tunnel.stopAsync()).rejects.toThrow('stop timed out');
  await jest.advanceTimersByTimeAsync(4_000);
  await rejected;
  expect(initial.close.mock.calls.length).toBeGreaterThan(1);
  expect(logger.warn).toHaveBeenCalledTimes(1);
  expect(logger.warn).toHaveBeenCalledWith(
    { err: failure },
    'Could not stop ngrok tunnel web-preview-fixed.example.test.'
  );
});

it('bounds shutdown during recovery without duplicating a pending native close', async () => {
  failPublicProbes();
  let finishClose!: () => void;
  initial.close.mockReturnValueOnce(new Promise<void>(resolve => (finishClose = resolve)));
  const tunnel = await startNgrokTunnelAsync(options);
  await jest.advanceTimersByTimeAsync(45_000);
  const stopping = tunnel.stopAsync();
  expect(tunnel.stopAsync()).toBe(stopping);
  const rejected = expect(stopping).rejects.toThrow(
    'Ngrok tunnel web-preview-fixed.example.test stop timed out after 4000ms'
  );
  await jest.advanceTimersByTimeAsync(4_000);
  await rejected;
  expect(initial.close).toHaveBeenCalledTimes(1);
  expect(ngrok.forward).toHaveBeenCalledTimes(1);
  const warnings = jest.mocked(logger.warn).mock.calls.length;
  finishClose();
  await jest.advanceTimersByTimeAsync(120_000);
  expect(logger.warn).toHaveBeenCalledTimes(warnings);
  expect(initial.close).toHaveBeenCalledTimes(1);
});

it('bounds a stalled listener close before reopening', async () => {
  failPublicProbes();
  initial.close.mockImplementationOnce(async () => await new Promise(() => {}));
  const tunnel = await startNgrokTunnelAsync(options);
  try {
    await jest.advanceTimersByTimeAsync(49_999);
    expect(ngrok.forward).toHaveBeenCalledTimes(1);
    await jest.advanceTimersByTimeAsync(1);
    expect(ngrok.forward).toHaveBeenCalledTimes(2);
  } finally {
    const stopping = tunnel.stopAsync();
    const rejected = expect(stopping).rejects.toThrow(
      'Ngrok tunnel web-preview-fixed.example.test stop timed out'
    );
    await jest.advanceTimersByTimeAsync(4_000);
    await rejected;
  }
});

it('does not queue more native opens while a timed-out open is still pending', async () => {
  failPublicProbes();
  let resolveOpening!: (value: ngrok.Listener) => void;
  jest
    .mocked(ngrok.forward)
    .mockReset()
    .mockResolvedValueOnce(initial as never)
    .mockReturnValueOnce(
      new Promise(resolve => {
        resolveOpening = resolve;
      })
    )
    .mockResolvedValue(replacement as never);
  const tunnel = await startNgrokTunnelAsync(options);
  const late = listener();
  try {
    await jest.advanceTimersByTimeAsync(180_000);
    expect(ngrok.forward).toHaveBeenCalledTimes(2);
    resolveOpening(late as never);
    await jest.advanceTimersByTimeAsync(30_000);
    expect(late.close).toHaveBeenCalledTimes(1);
    expect(ngrok.forward).toHaveBeenCalledTimes(3);
  } finally {
    await tunnel.stopAsync();
  }
  expect(replacement.close).toHaveBeenCalledTimes(1);
});

const ERR_802 = 'failed to start listener: internal server error error_code: ERR_NGROK_802';

it('bounds initial tunnel creation, does not retry a timed-out open, and retires a late listener', async () => {
  let resolveOpening!: (value: ngrok.Listener) => void;
  jest
    .mocked(ngrok.forward)
    .mockReset()
    .mockReturnValueOnce(new Promise(resolve => (resolveOpening = resolve)))
    .mockResolvedValue(replacement as never);
  const opening = startNgrokTunnelAsync(options);
  const rejected = expect(opening).rejects.toThrow('Ngrok tunnel open timed out after 19000ms');
  await jest.advanceTimersByTimeAsync(19_000);
  await rejected;
  // ngrok runs opens one at a time, so a retry would only wait behind the stuck open.
  expect(ngrok.forward).toHaveBeenCalledTimes(1);
  expect(logger.warn).not.toHaveBeenCalledWith(
    expect.anything(),
    expect.stringContaining('); retrying.')
  );
  resolveOpening(initial as never);
  await jest.advanceTimersByTimeAsync(0);
  expect(initial.close).toHaveBeenCalledTimes(1);
  expect(logger.info).toHaveBeenCalledWith(
    expect.objectContaining({ outcome: 'opened', elapsedMs: 19_000 }),
    'ngrok tunnel open for web-preview-fixed.example.test opened after 19000 ms, after it timed out or was cancelled.'
  );
});

it('keeps a first open that settles after the reopen time-out', async () => {
  let resolveOpening!: (value: ngrok.Listener) => void;
  jest
    .mocked(ngrok.forward)
    .mockReset()
    .mockReturnValueOnce(new Promise(resolve => (resolveOpening = resolve)))
    .mockResolvedValue(replacement as never);
  const opening = startNgrokTunnelAsync(options);
  await jest.advanceTimersByTimeAsync(16_000);
  resolveOpening(initial as never);
  const tunnel = await opening;
  try {
    expect(tunnel.url).toBe(url);
    expect(ngrok.forward).toHaveBeenCalledTimes(1);
    expect(initial.close).not.toHaveBeenCalled();
  } finally {
    await tunnel.stopAsync();
  }
  expect(initial.close).toHaveBeenCalledTimes(1);
});

it('fails without a retry when the first open fails for another reason after 15 seconds', async () => {
  let rejectOpening!: (error: Error) => void;
  jest
    .mocked(ngrok.forward)
    .mockReset()
    .mockReturnValueOnce(new Promise((_, reject) => (rejectOpening = reject)))
    .mockResolvedValue(replacement as never);
  const error = new Error('invalid authtoken');
  const opening = startNgrokTunnelAsync(options);
  const rejected = expect(opening).rejects.toBe(error);
  await jest.advanceTimersByTimeAsync(16_000);
  rejectOpening(error);
  await rejected;
  await jest.advanceTimersByTimeAsync(10_000);
  expect(ngrok.forward).toHaveBeenCalledTimes(1);
});

it('does not retry a timed-out open that ngrok rejects later', async () => {
  let rejectOpening!: (error: Error) => void;
  jest
    .mocked(ngrok.forward)
    .mockReset()
    .mockReturnValueOnce(new Promise((_, reject) => (rejectOpening = reject)))
    .mockResolvedValue(replacement as never);
  const opening = startNgrokTunnelAsync(options);
  const rejected = expect(opening).rejects.toThrow('Ngrok tunnel open timed out');
  await jest.advanceTimersByTimeAsync(19_000);
  await rejected;
  rejectOpening(new Error(ERR_802));
  await jest.advanceTimersByTimeAsync(10_000);
  expect(ngrok.forward).toHaveBeenCalledTimes(1);
});

it('retries an initial open that ngrok rejects on a new agent session', async () => {
  jest
    .mocked(ngrok.forward)
    .mockReset()
    .mockRejectedValueOnce(new Error(ERR_802))
    .mockResolvedValue(initial as never);
  const opening = startNgrokTunnelAsync(options);
  await jest.advanceTimersByTimeAsync(1_000);
  const tunnel = await opening;
  try {
    expect(ngrok.forward).toHaveBeenCalledTimes(2);
    expect(jest.mocked(ngrok.forward).mock.calls[0][0]).not.toHaveProperty('force_new_session');
    expect(jest.mocked(ngrok.forward).mock.calls[1][0]).toMatchObject({ force_new_session: true });
    expect(logger.warn).toHaveBeenCalledWith(
      expect.objectContaining({ attempt: 1 }),
      'Could not open ngrok tunnel web-preview-fixed.example.test (attempt 1 of 3); retrying.'
    );
    expect(tunnel.url).toBe(url);
  } finally {
    await tunnel.stopAsync();
  }
});

it('retries an initial open whose error carries the ngrok error code', async () => {
  const error = Object.assign(new Error('failed to start listener'), {
    errorCode: 'ERR_NGROK_802',
  });
  jest
    .mocked(ngrok.forward)
    .mockReset()
    .mockRejectedValueOnce(error)
    .mockResolvedValue(initial as never);
  const opening = startNgrokTunnelAsync(options);
  await jest.advanceTimersByTimeAsync(1_000);
  const tunnel = await opening;
  try {
    expect(ngrok.forward).toHaveBeenCalledTimes(2);
  } finally {
    await tunnel.stopAsync();
  }
});

it('gives a retry the reopen time-out', async () => {
  jest
    .mocked(ngrok.forward)
    .mockReset()
    .mockRejectedValueOnce(new Error(ERR_802))
    .mockReturnValueOnce(new Promise(() => {}));
  const opening = startNgrokTunnelAsync(options);
  const rejected = expect(opening).rejects.toThrow('Ngrok tunnel open timed out after 15000ms');
  await jest.advanceTimersByTimeAsync(1_000 + 15_000);
  await rejected;
  expect(ngrok.forward).toHaveBeenCalledTimes(2);
});

it('fails after three rejected initial opens', async () => {
  jest.mocked(ngrok.forward).mockReset().mockRejectedValue(new Error(ERR_802));
  const opening = startNgrokTunnelAsync(options);
  const rejected = expect(opening).rejects.toThrow('ERR_NGROK_802');
  await jest.advanceTimersByTimeAsync(1_000 + 2_000);
  await rejected;
  expect(ngrok.forward).toHaveBeenCalledTimes(3);
  expect(jest.mocked(ngrok.forward).mock.calls[2][0]).toMatchObject({ force_new_session: true });
});

it.each([
  ['another reason', 'invalid authtoken'],
  ['a longer error code', 'internal server error error_code: ERR_NGROK_8021'],
])('does not retry an initial open that fails for %s', async (_, message) => {
  jest.mocked(ngrok.forward).mockReset().mockRejectedValue(new Error(message));
  await expect(startNgrokTunnelAsync(options)).rejects.toThrow(message);
  expect(ngrok.forward).toHaveBeenCalledTimes(1);
});

it('fails with the abort reason when the caller aborts during the retry backoff', async () => {
  jest
    .mocked(ngrok.forward)
    .mockReset()
    .mockRejectedValueOnce(new Error(ERR_802))
    .mockResolvedValue(initial as never);
  const startup = new AbortController();
  const reason = new Error('startup aborted');
  const opening = startNgrokTunnelAsync({ ...options, signal: startup.signal });
  const rejected = expect(opening).rejects.toBe(reason);
  await jest.advanceTimersByTimeAsync(500);
  startup.abort(reason);
  await rejected;
  await jest.advanceTimersByTimeAsync(10_000);
  expect(ngrok.forward).toHaveBeenCalledTimes(1);
});

it('does not open when the caller aborts while the local target starts', async () => {
  const startup = new AbortController();
  const reason = new Error('startup aborted');
  const opening = startNgrokTunnelAsync({ ...options, signal: startup.signal });
  startup.abort(reason);
  await expect(opening).rejects.toBe(reason);
  expect(ngrok.forward).not.toHaveBeenCalled();
});

it.each([1, 2])(
  'fails with the abort reason and retires the late listener when the caller aborts while open %s is pending',
  async pendingAttempt => {
    let resolveOpening!: (value: ngrok.Listener) => void;
    const pending = new Promise<ngrok.Listener>(resolve => (resolveOpening = resolve));
    const forward = jest.mocked(ngrok.forward).mockReset();
    if (pendingAttempt === 2) {
      forward.mockRejectedValueOnce(new Error(ERR_802));
    }
    forward.mockReturnValueOnce(pending as never).mockResolvedValue(replacement as never);
    const startup = new AbortController();
    const reason = new Error('startup aborted');
    const opening = startNgrokTunnelAsync({ ...options, signal: startup.signal });
    const rejected = expect(opening).rejects.toBe(reason);
    await jest.advanceTimersByTimeAsync(5_000);
    expect(ngrok.forward).toHaveBeenCalledTimes(pendingAttempt);
    startup.abort(reason);
    await rejected;
    resolveOpening(initial as never);
    await jest.advanceTimersByTimeAsync(0);
    expect(initial.close).toHaveBeenCalledTimes(1);
    await jest.advanceTimersByTimeAsync(30_000);
    expect(ngrok.forward).toHaveBeenCalledTimes(pendingAttempt);
  }
);

it('stops retrying without a new open when the retry signal aborts during the backoff', async () => {
  const error = new Error(ERR_802);
  jest
    .mocked(ngrok.forward)
    .mockReset()
    .mockRejectedValueOnce(error)
    .mockResolvedValue(initial as never);
  const retries = new AbortController();
  const opening = startNgrokTunnelAsync({ ...options, retrySignal: retries.signal });
  const rejected = expect(opening).rejects.toBe(error);
  await jest.advanceTimersByTimeAsync(500);
  retries.abort();
  await rejected;
  await jest.advanceTimersByTimeAsync(10_000);
  expect(ngrok.forward).toHaveBeenCalledTimes(1);
});

it('lets the open in progress finish when the retry signal aborts', async () => {
  let resolveOpening!: (value: ngrok.Listener) => void;
  jest
    .mocked(ngrok.forward)
    .mockReset()
    .mockReturnValueOnce(new Promise(resolve => (resolveOpening = resolve)));
  const retries = new AbortController();
  const opening = startNgrokTunnelAsync({ ...options, retrySignal: retries.signal });
  await jest.advanceTimersByTimeAsync(5_000);
  retries.abort();
  resolveOpening(initial as never);
  const tunnel = await opening;
  try {
    expect(tunnel.url).toBe(url);
    expect(initial.close).not.toHaveBeenCalled();
  } finally {
    await tunnel.stopAsync();
  }
});

it('stops listening for the startup signal after startup fails', async () => {
  jest.mocked(ngrok.forward).mockReset().mockRejectedValue(new Error('invalid authtoken'));
  const startup = new AbortController();
  const removeEventListener = jest.spyOn(startup.signal, 'removeEventListener');
  await expect(startNgrokTunnelAsync({ ...options, signal: startup.signal })).rejects.toThrow(
    'invalid authtoken'
  );
  expect(removeEventListener).toHaveBeenCalledWith('abort', expect.any(Function));
});

it('keeps the tunnel open when the startup signal aborts after startup', async () => {
  const startup = new AbortController();
  const tunnel = await startNgrokTunnelAsync({ ...options, signal: startup.signal });
  try {
    startup.abort();
    await jest.advanceTimersByTimeAsync(15_000);
    expect(initial.close).not.toHaveBeenCalled();
    expect(turtleFetch).toHaveBeenCalledTimes(1);
  } finally {
    await tunnel.stopAsync();
  }
  expect(initial.close).toHaveBeenCalledTimes(1);
});

it('retries a rejected close of a late listener after initial tunnel creation timed out', async () => {
  let resolveOpening!: (value: ngrok.Listener) => void;
  jest
    .mocked(ngrok.forward)
    .mockReset()
    .mockReturnValueOnce(new Promise(resolve => (resolveOpening = resolve)));
  const opening = startNgrokTunnelAsync(options);
  const rejected = expect(opening).rejects.toThrow('Ngrok tunnel open timed out');
  await jest.advanceTimersByTimeAsync(19_000);
  await rejected;
  initial.close.mockRejectedValueOnce(new Error('temporary unlisten failure'));
  resolveOpening(initial as never);
  await jest.advanceTimersByTimeAsync(250);
  expect(initial.close).toHaveBeenCalledTimes(2);
});

it('retires only the late listener without blaming it for an older stuck listener', async () => {
  failPublicProbes();
  initial.close.mockRejectedValue(new Error('old session disconnected'));
  let resolveOpening!: (value: ngrok.Listener) => void;
  jest
    .mocked(ngrok.forward)
    .mockReset()
    .mockResolvedValueOnce(initial as never)
    .mockReturnValueOnce(new Promise(resolve => (resolveOpening = resolve)))
    .mockResolvedValue(replacement as never);
  const tunnel = await startNgrokTunnelAsync(options);
  try {
    await jest.advanceTimersByTimeAsync(60_000);
    const late = listener();
    resolveOpening(late as never);
    jest.mocked(turtleFetch).mockResolvedValue(new Response(undefined, { status: 200 }));
    await jest.advanceTimersByTimeAsync(4_000);
    expect(late.close).toHaveBeenCalledTimes(1);
    expect(
      jest
        .mocked(logger.warn)
        .mock.calls.some(([, message]) => message?.includes('Could not retire late'))
    ).toBe(false);
  } finally {
    initial.close.mockResolvedValue(undefined);
    await tunnel.stopAsync();
  }
});

it('recovers using actual HTTP health probes with a local ngrok adapter', async () => {
  const actualFetch = jest.requireActual<typeof import('node-fetch')>('node-fetch').default;
  const realSetTimeout = jest.requireActual<typeof import('node:timers')>('node:timers').setTimeout;
  let broken = true;
  const local = createServer((_req, res) => {
    res.writeHead(200);
    res.end('healthy');
  });
  const publicServer = createServer((_req, res) => {
    res.writeHead(broken ? 503 : 200);
    res.end('probe');
  });
  await Promise.all(
    [local, publicServer].map(
      server => new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve))
    )
  );
  const publicUrl = `http://127.0.0.1:${(publicServer.address() as AddressInfo).port}`;
  let completedRequests = 0;
  jest.mocked(turtleFetch).mockImplementation(async (target, method, requestOptions) => {
    const response = await actualFetch(target, { ...requestOptions, method });
    completedRequests++;
    return response;
  });
  const first = listener(publicUrl);
  const next = listener(publicUrl);
  jest
    .mocked(ngrok.forward)
    .mockReset()
    .mockResolvedValueOnce(first as never)
    .mockImplementation(async () => {
      broken = false;
      return next as never;
    });
  const tunnel = await startNgrokTunnelAsync({
    ...options,
    port: (local.address() as AddressInfo).port,
  });
  try {
    for (let count = 0; count < 3; count++) {
      await jest.advanceTimersByTimeAsync(15_000);
      for (let turns = 0; turns < 50 && completedRequests < (count + 1) * 2; turns++) {
        await new Promise(resolve => realSetTimeout(resolve, 10));
      }
      expect(completedRequests).toBe((count + 1) * 2);
    }
    expect(ngrok.forward).toHaveBeenCalledTimes(2);
    expect(first.close).toHaveBeenCalledTimes(1);
    expect((await actualFetch(`${tunnel.url}/healthz`)).status).toBe(200);
  } finally {
    await tunnel.stopAsync();
    await Promise.all(
      [local, publicServer].map(
        server =>
          new Promise<void>((resolve, reject) =>
            server.close(err => (err ? reject(err) : resolve()))
          )
      )
    );
  }
  expect(next.close).toHaveBeenCalledTimes(1);
});

it('blocks HTTP and existing WebSockets on Stop even when ngrok cannot close', async () => {
  jest.useRealTimers();
  const actualFetch = jest.requireActual<typeof import('node-fetch')>('node-fetch').default;
  let requests = 0;
  let messages = 0;
  const backend = createServer((_request, response) => {
    requests++;
    response.end('owned backend');
  });
  const websockets = new WebSocketServer({ server: backend });
  websockets.on('connection', socket => {
    socket.on('message', data => {
      messages++;
      socket.send(data);
    });
  });
  backend.listen(0, '127.0.0.1');
  await once(backend, 'listening');
  const backendPort = (backend.address() as AddressInfo).port;
  const tunnel = await startNgrokTunnelAsync({
    ...options,
    port: backendPort,
    healthCheck: undefined,
  });
  const targetPort = (jest.mocked(ngrok.forward).mock.calls[0][0] as ngrok.Config).addr;
  const targetUrl = `http://127.0.0.1:${targetPort}`;
  const socket = new WebSocket(`ws://127.0.0.1:${targetPort}`);
  const opened = once(socket, 'open');
  try {
    expect(await (await actualFetch(targetUrl)).text()).toBe('owned backend');
    await opened;
    const echoed = once(socket, 'message');
    socket.send('before-stop');
    expect((await echoed)[0].toString()).toBe('before-stop');
    const closed = once(socket, 'close');
    initial.close.mockRejectedValue(new Error('agent disconnected'));
    const stopping = tunnel.stopAsync();
    const rejected = expect(stopping).rejects.toThrow('stop timed out after 4000ms');
    await expect(actualFetch(targetUrl, { timeout: 1_000 })).rejects.toThrow();
    await closed;
    expect(requests).toBe(1);
    expect(messages).toBe(1);
    expect(await (await actualFetch(`http://127.0.0.1:${backendPort}`)).text()).toBe(
      'owned backend'
    );
    await rejected;
    await expect(actualFetch(targetUrl, { timeout: 1_000 })).rejects.toThrow();
    expect(requests).toBe(2);
    expect(messages).toBe(1);
    const competing = createTcpServer();
    const conflict = once(competing, 'error');
    competing.listen(targetPort as number, '127.0.0.1');
    expect((await conflict)[0]).toMatchObject({ code: 'EADDRINUSE' });
  } finally {
    socket.terminate();
    for (const client of websockets.clients) {
      client.terminate();
    }
    websockets.close();
    backend.closeAllConnections();
    await new Promise<void>(resolve => backend.close(() => resolve()));
    await tunnel.stopAsync().catch(() => {});
  }
});

it('releases its local target when initial tunnel creation fails', async () => {
  jest.useRealTimers();
  jest.mocked(ngrok.forward).mockReset().mockRejectedValue(new Error('forward failed'));
  await expect(startNgrokTunnelAsync(options)).rejects.toThrow('forward failed');
  const targetPort = (jest.mocked(ngrok.forward).mock.calls[0][0] as ngrok.Config).addr;
  const server = createServer();
  server.listen(targetPort as number, '127.0.0.1');
  await once(server, 'listening');
  await new Promise<void>(resolve => server.close(() => resolve()));
});

it('preserves a full response for a half-closed slow reader', async () => {
  jest.useRealTimers();
  const payload = Buffer.alloc(4 * 1024 * 1024, 37);
  const backend = createTcpServer({ allowHalfOpen: true }, socket => {
    socket.resume();
    socket.on('end', () => socket.end(payload));
  });
  backend.listen(0, '127.0.0.1');
  await once(backend, 'listening');
  const tunnel = await startNgrokTunnelAsync({
    ...options,
    port: (backend.address() as AddressInfo).port,
    healthCheck: undefined,
  });
  const targetPort = (jest.mocked(ngrok.forward).mock.calls[0][0] as ngrok.Config).addr as number;
  const socket = createConnection({ host: '127.0.0.1', port: targetPort, allowHalfOpen: true });
  try {
    const chunks: Buffer[] = [];
    socket.on('data', chunk => chunks.push(chunk));
    const ended = once(socket, 'end');
    socket.pause();
    socket.end('request');
    await new Promise(resolve => setTimeout(resolve, 100));
    socket.resume();
    await ended;
    expect(Buffer.concat(chunks).equals(payload)).toBe(true);
  } finally {
    socket.destroy();
    await tunnel.stopAsync();
    await new Promise<void>(resolve => backend.close(() => resolve()));
  }
});

it.each(['resolve', 'reject'])(
  'releases the target after timed-out startup later %s',
  async outcome => {
    let resolveOpening!: (value: ngrok.Listener) => void;
    let rejectOpening!: (error: Error) => void;
    jest
      .mocked(ngrok.forward)
      .mockReset()
      .mockReturnValue(
        new Promise((resolve, reject) => {
          resolveOpening = resolve;
          rejectOpening = reject;
        })
      );
    const opening = startNgrokTunnelAsync(options);
    const rejected = expect(opening).rejects.toThrow('open timed out');
    await new Promise<void>(resolve => setImmediate(resolve));
    // The first open times out, and startup does not retry it while it is still pending.
    await jest.advanceTimersByTimeAsync(19_000);
    await rejected;
    expect(ngrok.forward).toHaveBeenCalledTimes(1);
    const targetPort = (jest.mocked(ngrok.forward).mock.calls[0][0] as ngrok.Config).addr as number;
    if (outcome === 'resolve') {
      resolveOpening(replacement as never);
    } else {
      rejectOpening(new Error('forward failed'));
    }
    await jest.advanceTimersByTimeAsync(0);
    const server = createTcpServer();
    server.listen(targetPort, '127.0.0.1');
    await once(server, 'listening');
    await new Promise<void>(resolve => server.close(() => resolve()));
  }
);

it('drains a full upload when the backend ends its response early', async () => {
  jest.useRealTimers();
  const payload = Buffer.alloc(4 * 1024 * 1024, 51);
  let received!: Buffer;
  let receivedRequest!: () => void;
  const completed = new Promise<void>(resolve => {
    receivedRequest = resolve;
  });
  const backend = createTcpServer({ allowHalfOpen: true }, socket => {
    const chunks: Buffer[] = [];
    socket.on('data', chunk => chunks.push(chunk));
    socket.on('end', () => {
      received = Buffer.concat(chunks);
      receivedRequest();
    });
    socket.pause();
    socket.end('early response');
    setTimeout(() => socket.resume(), 100);
  });
  backend.listen(0, '127.0.0.1');
  await once(backend, 'listening');
  const tunnel = await startNgrokTunnelAsync({
    ...options,
    port: (backend.address() as AddressInfo).port,
    healthCheck: undefined,
  });
  const targetPort = (jest.mocked(ngrok.forward).mock.calls[0][0] as ngrok.Config).addr as number;
  const socket = createConnection({ host: '127.0.0.1', port: targetPort, allowHalfOpen: true });
  try {
    socket.resume();
    socket.end(payload);
    await completed;
    expect(received.equals(payload)).toBe(true);
  } finally {
    socket.destroy();
    await tunnel.stopAsync();
    await new Promise<void>(resolve => backend.close(() => resolve()));
  }
});

describe('metrics', () => {
  function metrics(): [string, number, Record<string, string>][] {
    return jest.mocked(Datadog.distribution).mock.calls as [
      string,
      number,
      Record<string, string>,
    ][];
  }

  it('reports a successful open, startup, and stop', async () => {
    const tunnel = await startNgrokTunnelAsync({ ...options, healthCheck: undefined });
    await tunnel.stopAsync();
    expect(metrics()).toEqual([
      [
        'eas.device_run_session.ngrok_tunnel.open',
        0,
        { tunnel: 'web-preview', kind: 'initial_1', result: 'opened', error_code: 'none' },
      ],
      [
        'eas.device_run_session.ngrok_tunnel.startup',
        1,
        { tunnel: 'web-preview', result: 'started', error_code: 'none' },
      ],
      ['eas.device_run_session.ngrok_tunnel.stop', 0, { tunnel: 'web-preview', result: 'stopped' }],
    ]);
  });

  it('opens and stops the tunnel when a metric cannot be reported', async () => {
    jest.mocked(Datadog.distribution).mockImplementation(() => {
      throw new Error('metrics are down');
    });
    try {
      const tunnel = await startNgrokTunnelAsync({ ...options, healthCheck: undefined });
      expect(tunnel.url).toBe(url);
      await tunnel.stopAsync();
      expect(logger.warn).toHaveBeenCalledWith(
        { err: expect.objectContaining({ message: 'metrics are down' }) },
        expect.stringContaining('Could not report the stop metric')
      );
      expect(logger.warn).toHaveBeenCalledTimes(3);
    } finally {
      jest.mocked(Datadog.distribution).mockReset();
    }
  });

  it('reports a startup that a retry saved', async () => {
    jest
      .mocked(ngrok.forward)
      .mockReset()
      .mockRejectedValueOnce(new Error(ERR_802))
      .mockResolvedValue(initial as never);
    const opening = startNgrokTunnelAsync({ ...options, healthCheck: undefined });
    await jest.advanceTimersByTimeAsync(1_000);
    const tunnel = await opening;
    await tunnel.stopAsync();
    expect(metrics().slice(0, 3)).toEqual([
      [
        'eas.device_run_session.ngrok_tunnel.open',
        0,
        {
          tunnel: 'web-preview',
          kind: 'initial_1',
          result: 'failed',
          error_code: 'ERR_NGROK_802',
        },
      ],
      [
        'eas.device_run_session.ngrok_tunnel.open',
        0,
        { tunnel: 'web-preview', kind: 'initial_2', result: 'opened', error_code: 'none' },
      ],
      [
        'eas.device_run_session.ngrok_tunnel.startup',
        2,
        { tunnel: 'web-preview', result: 'started', error_code: 'none' },
      ],
    ]);
  });

  it('reports a failed startup with the error code of the last attempt', async () => {
    jest.mocked(ngrok.forward).mockReset().mockRejectedValue(new Error(ERR_802));
    const opening = startNgrokTunnelAsync(options);
    const rejected = expect(opening).rejects.toThrow('ERR_NGROK_802');
    await jest.advanceTimersByTimeAsync(3_000);
    await rejected;
    expect(
      metrics().map(([name, value, tags]) => [name.split('.').pop(), value, tags.kind])
    ).toEqual([
      ['open', 0, 'initial_1'],
      ['open', 0, 'initial_2'],
      ['open', 0, 'initial_3'],
      ['startup', 3, undefined],
    ]);
    expect(metrics()[3][2]).toEqual({
      tunnel: 'web-preview',
      result: 'failed',
      error_code: 'ERR_NGROK_802',
    });
  });

  it('reports a timed-out open and the time until it settled late', async () => {
    let resolveOpening!: (value: ngrok.Listener) => void;
    jest
      .mocked(ngrok.forward)
      .mockReset()
      .mockReturnValueOnce(new Promise(resolve => (resolveOpening = resolve)));
    const opening = startNgrokTunnelAsync(options);
    const rejected = expect(opening).rejects.toThrow('Ngrok tunnel open timed out after 19000ms');
    await jest.advanceTimersByTimeAsync(19_000);
    await rejected;
    await jest.advanceTimersByTimeAsync(6_000);
    resolveOpening(initial as never);
    await jest.advanceTimersByTimeAsync(0);
    expect(metrics()).toEqual([
      [
        'eas.device_run_session.ngrok_tunnel.open',
        19_000,
        { tunnel: 'web-preview', kind: 'initial_1', result: 'timed_out', error_code: 'none' },
      ],
      [
        'eas.device_run_session.ngrok_tunnel.startup',
        1,
        { tunnel: 'web-preview', result: 'timed_out', error_code: 'none' },
      ],
      [
        'eas.device_run_session.ngrok_tunnel.late_open',
        25_000,
        { tunnel: 'web-preview', kind: 'initial_1', result: 'opened', error_code: 'none' },
      ],
    ]);
  });

  it('reports a cancelled open and startup without the error code of the abort reason', async () => {
    jest
      .mocked(ngrok.forward)
      .mockReset()
      .mockReturnValueOnce(new Promise(() => {}));
    const startup = new AbortController();
    // A caller aborts with the error that failed its startup, which can be another tunnel's.
    const reason = new Error(ERR_802);
    const opening = startNgrokTunnelAsync({ ...options, signal: startup.signal });
    const rejected = expect(opening).rejects.toBe(reason);
    await jest.advanceTimersByTimeAsync(2_000);
    startup.abort(reason);
    await rejected;
    expect(metrics()).toEqual([
      [
        'eas.device_run_session.ngrok_tunnel.open',
        2_000,
        { tunnel: 'web-preview', kind: 'initial_1', result: 'cancelled', error_code: 'none' },
      ],
      [
        'eas.device_run_session.ngrok_tunnel.startup',
        1,
        { tunnel: 'web-preview', result: 'cancelled', error_code: 'none' },
      ],
    ]);
  });

  it('reports no open when startup is cancelled before ngrok is called', async () => {
    const startup = new AbortController();
    const reason = new Error('startup aborted');
    const opening = startNgrokTunnelAsync({ ...options, signal: startup.signal });
    startup.abort(reason);
    await expect(opening).rejects.toBe(reason);
    expect(metrics()).toEqual([
      [
        'eas.device_run_session.ngrok_tunnel.startup',
        0,
        { tunnel: 'web-preview', result: 'cancelled', error_code: 'none' },
      ],
    ]);
  });

  it('reports a failed startup when ngrok returns no public URL', async () => {
    jest
      .mocked(ngrok.forward)
      .mockReset()
      .mockResolvedValue(listener(null as unknown as string) as never);
    await expect(startNgrokTunnelAsync(options)).rejects.toThrow('did not return a public URL');
    expect(metrics().at(-1)).toEqual([
      'eas.device_run_session.ngrok_tunnel.startup',
      1,
      { tunnel: 'web-preview', result: 'failed', error_code: 'none' },
    ]);
  });

  it('reports a timed-out open that ngrok rejects later with its error code', async () => {
    let rejectOpening!: (error: Error) => void;
    jest
      .mocked(ngrok.forward)
      .mockReset()
      .mockReturnValueOnce(new Promise((_, reject) => (rejectOpening = reject)));
    const opening = startNgrokTunnelAsync(options);
    const rejected = expect(opening).rejects.toThrow('Ngrok tunnel open timed out');
    await jest.advanceTimersByTimeAsync(19_000);
    await rejected;
    await jest.advanceTimersByTimeAsync(2_000);
    rejectOpening(new Error(ERR_802));
    await jest.advanceTimersByTimeAsync(0);
    expect(metrics().at(-1)).toEqual([
      'eas.device_run_session.ngrok_tunnel.late_open',
      21_000,
      { tunnel: 'web-preview', kind: 'initial_1', result: 'failed', error_code: 'ERR_NGROK_802' },
    ]);
  });

  it('reports a supervised reopen', async () => {
    failPublicProbes();
    const tunnel = await startNgrokTunnelAsync(options);
    try {
      await jest.advanceTimersByTimeAsync(45_000);
      expect(ngrok.forward).toHaveBeenCalledTimes(2);
    } finally {
      await tunnel.stopAsync();
    }
    expect(metrics()).toContainEqual([
      'eas.device_run_session.ngrok_tunnel.open',
      0,
      { tunnel: 'web-preview', kind: 'reopen', result: 'opened', error_code: 'none' },
    ]);
  });

  it('reports a stop that timed out', async () => {
    initial.close.mockReturnValue(new Promise(() => {}));
    const tunnel = await startNgrokTunnelAsync({ ...options, healthCheck: undefined });
    const rejected = expect(tunnel.stopAsync()).rejects.toThrow('stop timed out after 4000ms');
    await jest.advanceTimersByTimeAsync(4_000);
    await rejected;
    expect(metrics().at(-1)).toEqual([
      'eas.device_run_session.ngrok_tunnel.stop',
      4_000,
      { tunnel: 'web-preview', result: 'timed_out' },
    ]);
  });
});

describe('activity sink', () => {
  function createSink() {
    const finalFlushes: (() => void)[] = [];
    return {
      writeHealthEvent: jest.fn(),
      onStopObserving: jest.fn((finalFlush: () => void) => finalFlushes.push(finalFlush)),
      stopObserving: () => finalFlushes.forEach(finalFlush => finalFlush()),
    };
  }
  const connectionErrors = {
    type: 'tunnel.connection_errors' as const,
    summary: 'Connections to the tool failed.',
    data: { side: 'upstream', family: 'refused' },
  };

  it('registers the final flush with the sink and stops observing at the tunnel stop', async () => {
    const sink = createSink();
    const tunnel = await startNgrokTunnelAsync({ ...options, activitySink: sink });
    expect(sink.onStopObserving).toHaveBeenCalledTimes(1);

    await tunnel.stopAsync();
    // The session's own stop after the tunnel stop is harmless and writes nothing more.
    sink.stopObserving();
    await jest.advanceTimersByTimeAsync(120_000);

    expect(sink.writeHealthEvent).not.toHaveBeenCalled();
  });

  it('stops observing when startup fails', async () => {
    jest.mocked(ngrok.forward).mockReset().mockRejectedValue(new Error('denied'));
    const sink = createSink();

    await expect(startNgrokTunnelAsync({ ...options, activitySink: sink })).rejects.toThrow(
      'denied'
    );

    expect(sink.onStopObserving).toHaveBeenCalledTimes(1);
    expect(jest.getTimerCount()).toBe(0);
  });

  it('writes aggregates at the periodic flush with their counts', async () => {
    const sink = createSink();
    const recorder = createTunnelActivityRecorder({ sink, logger, flushIntervalMs: 30_000 });

    recorder.increment('upstream:refused', connectionErrors);
    recorder.increment('upstream:refused', connectionErrors);
    expect(sink.writeHealthEvent).not.toHaveBeenCalled();
    await jest.advanceTimersByTimeAsync(30_000);
    recorder.increment('upstream:refused', connectionErrors);
    await jest.advanceTimersByTimeAsync(30_000);
    await jest.advanceTimersByTimeAsync(30_000);
    recorder.stopObserving();

    expect(sink.writeHealthEvent.mock.calls).toEqual([
      [{ ...connectionErrors, count: 2 }],
      [{ ...connectionErrors, count: 1 }],
    ]);
  });

  it('keeps the final aggregate when observation stops before the periodic flush', () => {
    const sink = createSink();
    const recorder = createTunnelActivityRecorder({ sink, logger, flushIntervalMs: 30_000 });
    sink.onStopObserving(recorder.stopObserving);

    recorder.record({ type: 'tunnel.reopened', summary: 'The tunnel was reopened.' });
    recorder.increment('upstream:refused', connectionErrors);
    sink.stopObserving();
    recorder.increment('upstream:refused', connectionErrors);
    recorder.record({ type: 'tunnel.reopened', summary: 'The tunnel was reopened.' });
    recorder.stopObserving();

    expect(sink.writeHealthEvent.mock.calls).toEqual([
      [{ type: 'tunnel.reopened', summary: 'The tunnel was reopened.' }],
      [{ ...connectionErrors, count: 1 }],
    ]);
    expect(jest.getTimerCount()).toBe(0);
  });

  it('counts increments of keys over the limit', () => {
    const sink = createSink();
    const recorder = createTunnelActivityRecorder({ sink, logger });

    for (let i = 0; i < 66; i += 1) {
      recorder.increment(`key-${i}`, connectionErrors);
    }
    recorder.stopObserving();

    expect(sink.writeHealthEvent).toHaveBeenCalledTimes(65);
    expect(sink.writeHealthEvent).toHaveBeenLastCalledWith(
      expect.objectContaining({ type: 'health_events.dropped', count: 2 })
    );
  });

  it('never throws when the sink throws', () => {
    const sink = createSink();
    sink.writeHealthEvent.mockImplementation(() => {
      throw new Error('closed');
    });
    const recorder = createTunnelActivityRecorder({ sink, logger });

    expect(() => {
      recorder.record({ type: 'tunnel.reopened', summary: 'The tunnel was reopened.' });
      recorder.record({ type: 'tunnel.reopened', summary: 'The tunnel was reopened.' });
    }).not.toThrow();
    expect(logger.warn).toHaveBeenCalledTimes(1);
    recorder.stopObserving();
  });

  it('does nothing and starts no timer without a sink', () => {
    const recorder = createTunnelActivityRecorder({ sink: undefined, logger });

    recorder.increment('upstream:refused', connectionErrors);
    recorder.record({ type: 'tunnel.reopened', summary: 'The tunnel was reopened.' });
    recorder.stopObserving();

    expect(jest.getTimerCount()).toBe(0);
  });
});

describe('tunnel instrumentation', () => {
  function createSink() {
    const finalFlushes: (() => void)[] = [];
    return {
      writeHealthEvent: jest.fn(),
      onStopObserving: jest.fn((finalFlush: () => void) => finalFlushes.push(finalFlush)),
      stopObserving: () => finalFlushes.forEach(finalFlush => finalFlush()),
    };
  }

  function createFakeSocket() {
    const emitter = new EventEmitter();
    return Object.assign(emitter, {
      destroyed: false,
      pipe: jest.fn().mockImplementation((dest: unknown) => dest),
      destroy: jest.fn(function (this: { destroyed: boolean }) {
        this.destroyed = true;
        return this;
      }),
    }) as unknown as Socket & { destroy: jest.Mock; pipe: jest.Mock };
  }

  async function waitForRealIoAsync(predicate: () => boolean): Promise<void> {
    const realSetTimeout =
      jest.requireActual<typeof import('node:timers')>('node:timers').setTimeout;
    for (let attempt = 0; attempt < 100; attempt++) {
      if (predicate()) {
        return;
      }
      await new Promise(resolve => realSetTimeout(resolve, 10));
    }
    throw new Error('Timed out waiting for socket I/O.');
  }

  it('records local unhealthy once per outage and local recovered on the public probe path', async () => {
    const sink = createSink();
    jest.mocked(turtleFetch).mockResolvedValue(new Response(undefined, { status: 503 }));
    const tunnel = await startNgrokTunnelAsync({ ...options, activitySink: sink });
    try {
      await jest.advanceTimersByTimeAsync(15_000);
      await jest.advanceTimersByTimeAsync(30_000);
      expect(sink.writeHealthEvent.mock.calls).toEqual([
        [
          {
            type: 'tunnel.local_unhealthy',
            summary: 'Local service health probe failed.',
            outcome: 'failure',
            data: { origin: 'probe', probe: 'local' },
          },
        ],
      ]);

      jest.mocked(turtleFetch).mockResolvedValue(new Response(undefined, { status: 200 }));
      await jest.advanceTimersByTimeAsync(30_000);
      expect(sink.writeHealthEvent.mock.calls).toEqual([
        [
          {
            type: 'tunnel.local_unhealthy',
            summary: 'Local service health probe failed.',
            outcome: 'failure',
            data: { origin: 'probe', probe: 'local' },
          },
        ],
        [
          {
            type: 'tunnel.local_recovered',
            summary: 'Local service recovered during public health probe.',
            outcome: 'success',
            data: { origin: 'probe', probe: 'public' },
          },
        ],
      ]);

      // A second outage and recovery records both transitions again.
      jest.mocked(turtleFetch).mockResolvedValue(new Response(undefined, { status: 503 }));
      await jest.advanceTimersByTimeAsync(15_000);
      jest.mocked(turtleFetch).mockResolvedValue(new Response(undefined, { status: 200 }));
      await jest.advanceTimersByTimeAsync(15_000);
      expect(sink.writeHealthEvent.mock.calls.map(([event]) => event.type)).toEqual([
        'tunnel.local_unhealthy',
        'tunnel.local_recovered',
        'tunnel.local_unhealthy',
        'tunnel.local_recovered',
      ]);
    } finally {
      await tunnel.stopAsync();
    }
  });

  it('records local recovered on the local probe path without duplicating on the next public probe', async () => {
    const sink = createSink();
    jest.mocked(turtleFetch).mockResolvedValue(new Response(undefined, { status: 503 }));
    const tunnel = await startNgrokTunnelAsync({ ...options, activitySink: sink });
    try {
      await jest.advanceTimersByTimeAsync(15_000);
      expect(sink.writeHealthEvent).toHaveBeenCalledTimes(1);

      // Public still fails, but local recovers.
      failPublicProbes();
      await jest.advanceTimersByTimeAsync(15_000);
      expect(sink.writeHealthEvent.mock.calls).toEqual([
        [
          {
            type: 'tunnel.local_unhealthy',
            summary: 'Local service health probe failed.',
            outcome: 'failure',
            data: { origin: 'probe', probe: 'local' },
          },
        ],
        [
          {
            type: 'tunnel.local_recovered',
            summary: 'Local service recovered during local health probe.',
            outcome: 'success',
            data: { origin: 'probe', probe: 'local' },
          },
        ],
      ]);

      // Public recovers on the next probe; local_recovered must not fire a second time.
      jest.mocked(turtleFetch).mockResolvedValue(new Response(undefined, { status: 200 }));
      await jest.advanceTimersByTimeAsync(15_000);
      expect(sink.writeHealthEvent).toHaveBeenCalledTimes(2);
    } finally {
      await tunnel.stopAsync();
    }
  });

  it('records local unhealthy and recovered during reopen retries when no listener is active', async () => {
    const sink = createSink();
    failPublicProbes();
    jest
      .mocked(ngrok.forward)
      .mockReset()
      .mockResolvedValueOnce(initial as never)
      .mockRejectedValueOnce(new Error('offline'))
      .mockResolvedValue(replacement as never);
    const tunnel = await startNgrokTunnelAsync({ ...options, activitySink: sink });
    try {
      // Three failed public probes close the listener and attempt 1 of reopen fails.
      await jest.advanceTimersByTimeAsync(45_000);
      expect(sink.writeHealthEvent).not.toHaveBeenCalled();

      // Local becomes unhealthy before the backoff retry.
      jest.mocked(turtleFetch).mockResolvedValue(new Response(undefined, { status: 503 }));
      await jest.advanceTimersByTimeAsync(2_000);
      expect(sink.writeHealthEvent.mock.calls).toEqual([
        [
          {
            type: 'tunnel.local_unhealthy',
            summary: 'Local service health probe failed.',
            outcome: 'failure',
            data: { origin: 'probe', probe: 'local' },
          },
        ],
      ]);

      // Local recovers while currentListener is still undefined, then reopen succeeds and is adopted.
      failPublicProbes();
      await jest.advanceTimersByTimeAsync(15_000);
      expect(sink.writeHealthEvent.mock.calls).toEqual([
        [
          {
            type: 'tunnel.local_unhealthy',
            summary: 'Local service health probe failed.',
            outcome: 'failure',
            data: { origin: 'probe', probe: 'local' },
          },
        ],
        [
          {
            type: 'tunnel.local_recovered',
            summary: 'Local service recovered during local health probe.',
            outcome: 'success',
            data: { origin: 'probe', probe: 'local' },
          },
        ],
        [
          {
            type: 'tunnel.reopened',
            summary: 'Ngrok tunnel reopened after failed public health probes.',
            outcome: 'success',
            data: { origin: 'probe', attempt: 2 },
          },
        ],
      ]);
    } finally {
      await tunnel.stopAsync();
    }
  });

  it('records reopen once only when a reopened listener is adopted', async () => {
    const sink = createSink();
    const changed = listener('https://different.example.test');
    let resolveTimedOut!: (value: ngrok.Listener) => void;
    jest
      .mocked(ngrok.forward)
      .mockReset()
      // Initial retry should not emit tunnel.reopened.
      .mockRejectedValueOnce(new Error(ERR_802))
      .mockResolvedValueOnce(initial as never)
      // Reopen attempt 1: fails.
      .mockRejectedValueOnce(new Error('offline'))
      // Reopen attempt 2: returns a different URL (rejected, not adopted).
      .mockResolvedValueOnce(changed as never)
      // Reopen attempt 3: times out and resolves late (retired, not adopted).
      .mockReturnValueOnce(new Promise(resolve => (resolveTimedOut = resolve)))
      // Reopen attempt 4: succeeds with matching URL (adopted).
      .mockResolvedValue(replacement as never);

    const opening = startNgrokTunnelAsync({ ...options, activitySink: sink });
    await jest.advanceTimersByTimeAsync(1_000);
    const tunnel = await opening;
    try {
      expect(sink.writeHealthEvent).not.toHaveBeenCalled();

      failPublicProbes();
      // Attempt 1 (45s): failed.
      await jest.advanceTimersByTimeAsync(45_000);
      // Attempt 2 (+2s): changed URL, rejected.
      await jest.advanceTimersByTimeAsync(2_000);
      expect(changed.close).toHaveBeenCalledTimes(1);
      // Attempt 3 (+4s backoff + 15s open timeout): timed out.
      await jest.advanceTimersByTimeAsync(4_000 + 15_000);
      const late = listener();
      resolveTimedOut(late as never);
      await jest.advanceTimersByTimeAsync(0);
      expect(late.close).toHaveBeenCalledTimes(1);
      expect(sink.writeHealthEvent).not.toHaveBeenCalled();

      // Attempt 4 (+8s backoff): matching URL, adopted.
      await jest.advanceTimersByTimeAsync(8_000);
      expect(sink.writeHealthEvent.mock.calls).toEqual([
        [
          {
            type: 'tunnel.reopened',
            summary: 'Ngrok tunnel reopened after failed public health probes.',
            outcome: 'success',
            data: { origin: 'probe', attempt: 4 },
          },
        ],
      ]);
    } finally {
      await tunnel.stopAsync();
    }
  });

  it('does not record reopen when a late reopen resolves during planned stop', async () => {
    const sink = createSink();
    failPublicProbes();
    let resolveOpening!: (value: ngrok.Listener) => void;
    jest
      .mocked(ngrok.forward)
      .mockReset()
      .mockResolvedValueOnce(initial as never)
      .mockReturnValueOnce(new Promise(resolve => (resolveOpening = resolve)));
    const tunnel = await startNgrokTunnelAsync({ ...options, activitySink: sink });
    await jest.advanceTimersByTimeAsync(45_000);
    const stopping = tunnel.stopAsync();
    await jest.advanceTimersByTimeAsync(0);
    resolveOpening(replacement as never);
    await stopping;

    expect(sink.writeHealthEvent).not.toHaveBeenCalled();
  });

  it('suppresses probe health events when planned teardown aborts an in-flight probe', async () => {
    const sink = createSink();
    jest.mocked(turtleFetch).mockImplementation(async (target, _method, reqOptions) => {
      if (target.startsWith('https:')) {
        return new Response(undefined, { status: 503 });
      }
      // Hang the local probe until aborted by stopAsync.
      return await new Promise((_resolve, reject) => {
        reqOptions?.signal?.addEventListener('abort', () => reject(new Error('aborted')), {
          once: true,
        });
      });
    });
    const tunnel = await startNgrokTunnelAsync({ ...options, activitySink: sink });
    await jest.advanceTimersByTimeAsync(15_000);
    await tunnel.stopAsync();

    expect(sink.writeHealthEvent).not.toHaveBeenCalled();
  });

  it('classifies socket errors into fixed families', () => {
    const withCode = (code: string) => Object.assign(new Error('boom'), { code });
    expect(classifySocketErrorFamily(withCode('ECONNREFUSED'))).toBe('refused');
    expect(classifySocketErrorFamily(withCode('ECONNRESET'))).toBe('reset');
    expect(classifySocketErrorFamily(withCode('ECONNABORTED'))).toBe('reset');
    expect(classifySocketErrorFamily(withCode('EPIPE'))).toBe('broken_pipe');
    expect(classifySocketErrorFamily(withCode('ESHUTDOWN'))).toBe('broken_pipe');
    expect(classifySocketErrorFamily(withCode('ETIMEDOUT'))).toBe('timed_out');
    expect(
      classifySocketErrorFamily(new AggregateError([withCode('ECONNREFUSED')], 'aggregate'))
    ).toBe('refused');
    expect(classifySocketErrorFamily(withCode('EADDRNOTAVAIL'))).toBe('other');
    expect(classifySocketErrorFamily(new Error('no code'))).toBe('other');
    expect(classifySocketErrorFamily('not-an-error')).toBe('other');
  });

  it('records only the first error per socket pair with no I/O in socket handlers and suppresses planned teardown', () => {
    const sink = createSink();
    const recorder = createTunnelActivityRecorder({ sink, logger, flushIntervalMs: 30_000 });
    const sockets = new Set<Socket>();

    // Pair 1: upstream errors first, then client errors, then upstream errors again.
    const pair1Controller = new AbortController();
    const client1 = createFakeSocket();
    const upstream1 = createFakeSocket();
    wireProxySocketPair({
      client: client1,
      upstream: upstream1,
      sockets,
      signal: pair1Controller.signal,
      activity: recorder,
    });
    upstream1.emit('error', Object.assign(new Error('refused'), { code: 'ECONNREFUSED' }));
    client1.emit('error', Object.assign(new Error('pipe'), { code: 'EPIPE' }));
    upstream1.emit('error', Object.assign(new Error('reset'), { code: 'ECONNRESET' }));
    expect(client1.destroy).toHaveBeenCalled();
    expect(upstream1.destroy).toHaveBeenCalled();

    // Pair 2: client errors first, then upstream errors.
    const client2 = createFakeSocket();
    const upstream2 = createFakeSocket();
    wireProxySocketPair({
      client: client2,
      upstream: upstream2,
      sockets,
      signal: pair1Controller.signal,
      activity: recorder,
    });
    client2.emit('error', Object.assign(new Error('reset'), { code: 'ECONNRESET' }));
    upstream2.emit('error', Object.assign(new Error('pipe'), { code: 'EPIPE' }));

    // Pair 3: planned teardown already aborted the signal before errors fire.
    const abortedController = new AbortController();
    const client3 = createFakeSocket();
    const upstream3 = createFakeSocket();
    wireProxySocketPair({
      client: client3,
      upstream: upstream3,
      sockets,
      signal: abortedController.signal,
      activity: recorder,
    });
    abortedController.abort();
    upstream3.emit('error', Object.assign(new Error('reset'), { code: 'ECONNRESET' }));
    client3.emit('error', Object.assign(new Error('pipe'), { code: 'EPIPE' }));

    // No I/O happened inside socket handlers.
    expect(sink.writeHealthEvent).not.toHaveBeenCalled();

    recorder.stopObserving();
    expect(sink.writeHealthEvent.mock.calls).toEqual([
      [
        {
          type: 'tunnel.connection_errors',
          summary: 'Upstream tunnel connection errors (refused; may include health probes).',
          outcome: 'failure',
          data: { side: 'upstream', family: 'refused', origin: 'unknown' },
          count: 1,
        },
      ],
      [
        {
          type: 'tunnel.connection_errors',
          summary: 'Client tunnel connection errors (reset; may include health probes).',
          outcome: 'failure',
          data: { side: 'client', family: 'reset', origin: 'unknown' },
          count: 1,
        },
      ],
    ]);
  });

  it('aggregates real upstream refused proxy errors in memory and flushes periodically', async () => {
    const sink = createSink();
    // Reserve an ephemeral port, then close it so upstream connects fail with ECONNREFUSED.
    const unusedServer = createTcpServer();
    unusedServer.listen(0, '127.0.0.1');
    await once(unusedServer, 'listening');
    const closedPort = (unusedServer.address() as AddressInfo).port;
    await new Promise<void>(resolve => unusedServer.close(() => resolve()));

    const tunnel = await startNgrokTunnelAsync({
      ...options,
      port: closedPort,
      healthCheck: undefined,
      activitySink: sink,
    });
    try {
      const targetPort = (jest.mocked(ngrok.forward).mock.calls[0][0] as ngrok.Config)
        .addr as number;
      let closedCount = 0;
      for (let i = 0; i < 2; i++) {
        const socket = createConnection({ host: '127.0.0.1', port: targetPort });
        socket.on('error', () => {});
        socket.on('close', () => {
          closedCount += 1;
        });
      }
      await waitForRealIoAsync(() => closedCount === 2);

      // Errors stay in memory until the periodic flush (no I/O in socket handlers).
      expect(sink.writeHealthEvent).not.toHaveBeenCalled();

      await jest.advanceTimersByTimeAsync(30_000);
      expect(sink.writeHealthEvent.mock.calls).toEqual([
        [
          {
            type: 'tunnel.connection_errors',
            summary: 'Upstream tunnel connection errors (refused; may include health probes).',
            outcome: 'failure',
            data: { side: 'upstream', family: 'refused', origin: 'unknown' },
            count: 2,
          },
        ],
      ]);
    } finally {
      await tunnel.stopAsync();
    }
  });

  it('flushes final aggregate of real upstream and client reset errors at stop before periodic flush', async () => {
    const sink = createSink();
    let mode: 'reset-upstream' | 'hold' = 'reset-upstream';
    let acceptedHeldSocket: Socket | undefined;
    const backend = createTcpServer(socket => {
      socket.on('error', () => {});
      if (mode === 'reset-upstream') {
        socket.resetAndDestroy();
      } else {
        acceptedHeldSocket = socket;
      }
    });
    backend.listen(0, '127.0.0.1');
    await once(backend, 'listening');
    const tunnel = await startNgrokTunnelAsync({
      ...options,
      port: (backend.address() as AddressInfo).port,
      healthCheck: undefined,
      activitySink: sink,
    });
    try {
      const targetPort = (jest.mocked(ngrok.forward).mock.calls[0][0] as ngrok.Config)
        .addr as number;

      // 1. Trigger upstream ECONNRESET.
      let firstClosed = false;
      const client1 = createConnection({ host: '127.0.0.1', port: targetPort });
      client1.on('error', () => {});
      client1.on('close', () => {
        firstClosed = true;
      });
      await waitForRealIoAsync(() => firstClosed);

      // 2. Trigger client ECONNRESET.
      mode = 'hold';
      const client2 = createConnection({ host: '127.0.0.1', port: targetPort });
      client2.on('error', () => {});
      await waitForRealIoAsync(() => acceptedHeldSocket !== undefined);
      let backendClosed = false;
      acceptedHeldSocket!.on('close', () => {
        backendClosed = true;
      });
      client2.resetAndDestroy();
      await waitForRealIoAsync(() => backendClosed);

      // Still buffered in memory before the 30s periodic flush.
      expect(sink.writeHealthEvent).not.toHaveBeenCalled();

      // Stopping observation flushes the final aggregate immediately.
      sink.stopObserving();
      expect(sink.writeHealthEvent.mock.calls).toEqual([
        [
          {
            type: 'tunnel.connection_errors',
            summary: 'Upstream tunnel connection errors (reset; may include health probes).',
            outcome: 'failure',
            data: { side: 'upstream', family: 'reset', origin: 'unknown' },
            count: 1,
          },
        ],
        [
          {
            type: 'tunnel.connection_errors',
            summary: 'Client tunnel connection errors (reset; may include health probes).',
            outcome: 'failure',
            data: { side: 'client', family: 'reset', origin: 'unknown' },
            count: 1,
          },
        ],
      ]);
    } finally {
      acceptedHeldSocket?.destroy();
      await tunnel.stopAsync();
      await new Promise<void>(resolve => backend.close(() => resolve()));
    }
  });

  it('suppresses connection errors when planned teardown destroys active proxy sockets', async () => {
    const sink = createSink();
    let backendSocket: Socket | undefined;
    const backend = createTcpServer(socket => {
      socket.on('error', () => {});
      backendSocket = socket;
    });
    backend.listen(0, '127.0.0.1');
    await once(backend, 'listening');
    const tunnel = await startNgrokTunnelAsync({
      ...options,
      port: (backend.address() as AddressInfo).port,
      healthCheck: undefined,
      activitySink: sink,
    });
    let clientSocket: Socket | undefined;
    try {
      const targetPort = (jest.mocked(ngrok.forward).mock.calls[0][0] as ngrok.Config)
        .addr as number;
      clientSocket = createConnection({ host: '127.0.0.1', port: targetPort });
      clientSocket.on('error', () => {});
      await waitForRealIoAsync(() => backendSocket !== undefined);

      let clientClosed = false;
      let backendClosed = false;
      clientSocket.on('close', () => {
        clientClosed = true;
      });
      backendSocket!.on('close', () => {
        backendClosed = true;
      });

      await tunnel.stopAsync();
      await waitForRealIoAsync(() => clientClosed && backendClosed);

      expect(sink.writeHealthEvent).not.toHaveBeenCalled();
    } finally {
      clientSocket?.destroy();
      backendSocket?.destroy();
      await tunnel.stopAsync().catch(() => {});
      await new Promise<void>(resolve => backend.close(() => resolve()));
    }
  });
});
