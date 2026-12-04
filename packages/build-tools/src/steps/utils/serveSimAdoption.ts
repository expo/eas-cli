import { type BuildStepEnv } from '@expo/steps';
import fs from 'node:fs';
import net from 'node:net';
import path from 'node:path';
import semver from 'semver';

import { readBootSessionUuidAsync } from '../../utils/warmSimulator';
import { isProcessRunning } from './remoteDeviceRunSession';

const MAX_MESSAGE_BYTES = 64 * 1024;
const MAX_OWNER_FILE_BYTES = 8 * 1024;
const MAX_DEVICE_STATE_FILE_BYTES = 64 * 1024;
const IDENTITY_TIMEOUT_MS = 5_000;
const CONFIGURATION_TIMEOUT_MS = 360_000;
const UPPERCASE_UUID_PATTERN = /^[0-9A-F]{8}(?:-[0-9A-F]{4}){3}-[0-9A-F]{12}$/;
const OWNER_DIR_PATTERN = /^serve-sim-owner-[A-Za-z0-9]{6}$/;
const SUPPORTED_CAPTURE_FIELDS = new Set(['header', 'query', 'request-body', 'response-body']);
const UNSUPPORTED_IDENTITY_METHOD_ERRORS = new Set(['unknown_method', 'unsupported_method']);

export type ServeSimIceServer = {
  urls: string[];
  username?: string;
  credential?: string;
};

export type ServeSimAdoptionOptions = {
  host: string;
  port: number;
  stateDir: string;
  tmpdir: string;
  corsOrigins: string[];
  frameAncestors: string[];
  shareUrl?: string;
  disableShare: boolean;
  screenshotsDirectory?: string;
  networkCapture: boolean;
  networkCaptureFields: string[];
  networkCaptureProxy?: string;
  iceServers?: ServeSimIceServer[];
  stream: {
    transport: 'webrtc';
    codec: 'h264';
    mjpegFps: number;
    mjpegQuality: number;
    maxDimension: number;
    h264Bitrate: number;
    h264Fps: number;
  };
};

type SessionIdentity = {
  version: string;
  pid: number;
  device: string;
  bootSession: string;
  host: string;
  port: number;
  stateDirectory: string;
  temporaryDirectory: string;
  environment: Record<string, string>;
};

type ServeSimDeviceState = {
  pid: number;
  port: number;
  device: string;
  url: string;
  token?: string;
};

export function parseIceServersFromTurnArgs(turnArgs: readonly string[]): ServeSimIceServer[] {
  let stunUrls: string[] = [];
  let turnUrls: string[] = [];
  let turnUsername: string | undefined;
  let turnCredential: string | undefined;
  for (let i = 0; i < turnArgs.length; i++) {
    const flag = turnArgs[i];
    const value = turnArgs[i + 1];
    if (value === undefined) {
      continue;
    }
    switch (flag) {
      case '--stun-url':
        stunUrls = value
          .split(',')
          .map(entry => entry.trim())
          .filter(Boolean);
        i++;
        break;
      case '--turn-url':
        turnUrls = value
          .split(',')
          .map(entry => entry.trim())
          .filter(Boolean);
        i++;
        break;
      case '--turn-username':
        turnUsername = value;
        i++;
        break;
      case '--turn-credential':
        turnCredential = value;
        i++;
        break;
    }
  }
  const iceServers: ServeSimIceServer[] = [];
  if (stunUrls.length > 0) {
    iceServers.push({ urls: stunUrls });
  }
  if (turnUrls.length > 0) {
    iceServers.push({
      urls: turnUrls,
      ...(turnUsername !== undefined ? { username: turnUsername } : {}),
      ...(turnCredential !== undefined ? { credential: turnCredential } : {}),
    });
  }
  return iceServers;
}

/** Matches serve-sim's parseCaptureFields(): split commas, trim, lowercase, validate, deduplicate. */
export function normalizeNetworkCaptureFields(values: readonly string[]): string[] {
  const seen = new Set<string>();
  for (const part of values.flatMap(value => value.split(','))) {
    const normalized = part.trim().toLowerCase();
    if (!normalized) {
      continue;
    }
    if (!SUPPORTED_CAPTURE_FIELDS.has(normalized)) {
      throw new Error(`Unknown network capture field '${part.trim()}'.`);
    }
    seen.add(normalized);
  }
  return [...seen];
}

function isLoopbackHost(hostname: string): boolean {
  const normalized = hostname.toLowerCase();
  return (
    normalized === '127.0.0.1' ||
    normalized === 'localhost' ||
    normalized === '::1' ||
    normalized === '[::1]'
  );
}

/** Matches serve-sim's sessionEnvironment(): process-bound settings that cannot change on adopt. */
function collectSessionEnvironment(env: BuildStepEnv): Record<string, string> {
  return Object.fromEntries(
    Object.entries(env)
      .filter(
        (entry): entry is [string, string] =>
          entry[1] !== undefined &&
          entry[0] !== 'SERVE_SIM_STATE_DIR' &&
          entry[0] !== 'SERVE_SIM_VERSION' &&
          (entry[0] === 'DEVELOPER_DIR' ||
            entry[0].startsWith('SERVE_SIM_') ||
            entry[0].startsWith('SIMCTL_CHILD_'))
      )
      .sort(([left], [right]) => left.localeCompare(right))
  );
}

function identityMatches(identity: unknown, expected: SessionIdentity): boolean {
  if (!identity || typeof identity !== 'object') {
    return false;
  }
  const actual = identity as Record<string, unknown>;
  return Object.entries(expected).every(([name, value]) =>
    name === 'environment'
      ? JSON.stringify(actual[name]) === JSON.stringify(value)
      : actual[name] === value
  );
}

function readBoundedRegularFile(
  file: string,
  { maxBytes, requireMode0600 }: { maxBytes: number; requireMode0600: boolean }
): string {
  const fd = fs.openSync(
    file,
    fs.constants.O_RDONLY | fs.constants.O_NOFOLLOW | fs.constants.O_NONBLOCK
  );
  try {
    const stat = fs.fstatSync(fd);
    if (
      !stat.isFile() ||
      stat.uid !== process.getuid?.() ||
      (requireMode0600 && (stat.mode & 0o777) !== 0o600) ||
      stat.size > maxBytes
    ) {
      throw new Error(
        requireMode0600 ? 'Invalid local session owner file.' : 'Invalid local device state file.'
      );
    }
    const chunks: Buffer[] = [];
    let totalBytes = 0;
    const buffer = Buffer.allocUnsafe(Math.min(maxBytes + 1, 16 * 1024));
    for (;;) {
      const bytesRead = fs.readSync(fd, buffer, 0, buffer.length, null);
      if (bytesRead === 0) {
        break;
      }
      totalBytes += bytesRead;
      if (totalBytes > maxBytes) {
        throw new Error(
          requireMode0600 ? 'Invalid local session owner file.' : 'Invalid local device state file.'
        );
      }
      chunks.push(Buffer.from(buffer.subarray(0, bytesRead)));
    }
    return Buffer.concat(chunks, totalBytes).toString('utf8');
  } finally {
    fs.closeSync(fd);
  }
}

function readOwnerFile(file: string): string {
  return readBoundedRegularFile(file, { maxBytes: MAX_OWNER_FILE_BYTES, requireMode0600: true });
}

function readDeviceStateFile(stateDir: string, device: string): ServeSimDeviceState {
  return JSON.parse(
    readBoundedRegularFile(path.join(stateDir, `server-${device}.json`), {
      maxBytes: MAX_DEVICE_STATE_FILE_BYTES,
      requireMode0600: false,
    })
  ) as ServeSimDeviceState;
}

class LocalOwnerProtocolError extends Error {
  constructor(
    message: string,
    readonly remoteError?: string
  ) {
    super(message);
    this.name = 'LocalOwnerProtocolError';
  }
}

function localOwnerRequestAsync(
  socketPath: string,
  secret: string,
  request: object,
  { timeoutMs, signal }: { timeoutMs: number; signal?: AbortSignal }
): Promise<Record<string, unknown>> {
  if (signal?.aborted) {
    return Promise.reject(signal.reason);
  }
  return new Promise((resolve, reject) => {
    const socket = net.createConnection(socketPath);
    let message = Buffer.alloc(0);
    let finished = false;
    const onAbort = (): void => {
      finish(
        signal?.reason instanceof Error
          ? signal.reason
          : new Error('Local session owner request aborted.')
      );
    };
    const finish = (error?: unknown, result?: Record<string, unknown>): void => {
      if (finished) {
        return;
      }
      finished = true;
      clearTimeout(timer);
      signal?.removeEventListener('abort', onAbort);
      socket.destroy();
      if (error !== undefined) {
        reject(error);
      } else {
        resolve(result!);
      }
    };
    const timer = setTimeout(
      () => finish(new Error('Local session owner request timed out.')),
      timeoutMs
    );
    signal?.addEventListener('abort', onAbort, { once: true });
    socket.on('error', error => finish(error));
    socket.on('close', () => finish(new Error('Local session owner closed before confirmation.')));
    socket.once('connect', () => {
      socket.write(`${JSON.stringify({ ...request, secret })}\n`);
    });
    socket.on('data', (chunk: Buffer) => {
      message = Buffer.concat([message, chunk]);
      if (message.length > MAX_MESSAGE_BYTES) {
        finish(new LocalOwnerProtocolError('Invalid local owner response.'));
        return;
      }
      if (!message.includes(10)) {
        return;
      }
      try {
        const result = JSON.parse(message.toString('utf8')) as Record<string, unknown>;
        if (result.ok !== true) {
          // Only attach a fallback-eligible remote error when `ok` is explicitly boolean false.
          const remoteError =
            result.ok === false && typeof result.error === 'string' ? result.error : undefined;
          finish(
            new LocalOwnerProtocolError(
              `Prepared serve-sim rejected adoption: ${remoteError ?? 'invalid_response'}.`,
              remoteError
            )
          );
          return;
        }
        finish(undefined, result);
      } catch (error) {
        finish(
          new LocalOwnerProtocolError(
            error instanceof Error ? error.message : 'Invalid local owner JSON response.'
          )
        );
      }
    });
  });
}

/**
 * Adopts a running warm `serve-sim --orphan` directly over its OS-user Unix domain socket
 * (`owner-port-<port>.json` -> `authority` + `control.sock`), eliminating the `npx`/`bunx
 * @expo/serve-sim --adopt` process spawn.
 *
 * Returns `'adopted'` when adoption succeeded, or `'fallback'` only when the orphan is still
 * alive and untouched and does not speak this socket protocol (so the caller can fall back to the
 * CLI `--adopt` command). Throws on incompatibility, security violations, cancellation, or
 * post-claim configuration failures.
 */
export async function adoptWarmServeSimDirectAsync({
  udid,
  expectedServer,
  bootUuid,
  env,
  adoption,
  recording,
  signal,
  ownerRoot,
}: {
  udid: string;
  expectedServer: { pid: number; port: number; token: string; version?: string };
  bootUuid?: string;
  env: BuildStepEnv;
  adoption: ServeSimAdoptionOptions;
  recording?: { output: string; recordingId: string };
  signal?: AbortSignal;
  /** Override `/tmp` realpath in tests. */
  ownerRoot?: string;
}): Promise<'adopted' | 'fallback'> {
  signal?.throwIfAborted();
  const targetDevice = udid.toUpperCase();
  if (!UPPERCASE_UUID_PATTERN.test(targetDevice)) {
    throw new Error('Direct serve-sim adoption requires an exact Simulator UDID.');
  }
  if (env.SERVE_SIM_ADDITIONAL_DYLIBS || env.SIMCTL_CHILD_DYLD_INSERT_LIBRARIES) {
    throw new Error('Cannot change boot-time dylibs during warm adoption.');
  }
  if (
    !Number.isInteger(adoption.port) ||
    adoption.port < 1 ||
    adoption.port > 65535 ||
    adoption.port !== expectedServer.port
  ) {
    throw new Error('Direct serve-sim adoption requires a matching server port.');
  }

  // Normalize and validate capture fields before probing/consuming the owner so invalid inputs
  // never consume the warm server.
  const normalizedCaptureFields = adoption.networkCapture
    ? normalizeNetworkCaptureFields(adoption.networkCaptureFields)
    : [];

  const ownerFile = path.join(adoption.stateDir, `owner-port-${adoption.port}.json`);
  const ownerRaw = readOwnerFile(ownerFile);

  const owner = JSON.parse(ownerRaw) as { pid?: unknown; directory?: unknown; device?: unknown };
  if (typeof owner.device !== 'string' || !UPPERCASE_UUID_PATTERN.test(owner.device)) {
    throw new Error('Prepared serve-sim has no compatible startup device.');
  }

  const state = readDeviceStateFile(adoption.stateDir, owner.device);
  const url = new URL(state.url);
  if (
    !Number.isSafeInteger(state.pid) ||
    state.pid <= 0 ||
    state.pid !== expectedServer.pid ||
    state.device !== owner.device ||
    !state.token ||
    state.token !== expectedServer.token ||
    !isLoopbackHost(url.hostname) ||
    url.protocol !== 'http:' ||
    url.username ||
    url.password ||
    url.pathname !== '/' ||
    url.search ||
    url.hash ||
    Number(url.port || 80) !== state.port ||
    state.port !== adoption.port
  ) {
    throw new Error('Prepared serve-sim state does not match the claimed warm server.');
  }
  process.kill(state.pid, 0);

  const resolvedOwnerRoot = ownerRoot ?? fs.realpathSync('/tmp');
  if (
    owner.pid !== state.pid ||
    typeof owner.directory !== 'string' ||
    path.dirname(owner.directory) !== resolvedOwnerRoot ||
    !OWNER_DIR_PATTERN.test(path.basename(owner.directory))
  ) {
    throw new Error('Prepared serve-sim has no compatible local owner.');
  }
  const directoryStat = fs.lstatSync(owner.directory);
  const socketPath = path.join(owner.directory, 'control.sock');
  const socketStat = fs.lstatSync(socketPath);
  if (
    !directoryStat.isDirectory() ||
    directoryStat.uid !== process.getuid?.() ||
    (directoryStat.mode & 0o777) !== 0o700 ||
    !socketStat.isSocket() ||
    socketStat.uid !== process.getuid?.() ||
    (socketStat.mode & 0o777) !== 0o600
  ) {
    throw new Error('Prepared serve-sim local owner permissions are invalid.');
  }
  const secret = readOwnerFile(path.join(owner.directory, 'authority'));

  let identityResponse: Record<string, unknown>;
  try {
    identityResponse = await localOwnerRequestAsync(
      socketPath,
      secret,
      { method: 'identity' },
      { timeoutMs: IDENTITY_TIMEOUT_MS, signal }
    );
  } catch (error) {
    signal?.throwIfAborted();
    if (
      error instanceof LocalOwnerProtocolError &&
      error.remoteError !== undefined &&
      UNSUPPORTED_IDENTITY_METHOD_ERRORS.has(error.remoteError) &&
      isProcessRunning(expectedServer.pid)
    ) {
      return 'fallback';
    }
    throw error;
  }

  const remoteIdentity = identityResponse.identity;
  if (!remoteIdentity || typeof remoteIdentity !== 'object') {
    throw new Error('Prepared serve-sim returned an invalid session identity.');
  }
  const remoteVersion = (remoteIdentity as { version?: unknown }).version;
  const expectedVersion =
    expectedServer.version ??
    (typeof remoteVersion === 'string' && semver.valid(remoteVersion) !== null
      ? remoteVersion
      : undefined);
  if (!expectedVersion) {
    throw new Error('Prepared serve-sim reported an invalid version.');
  }

  const resolvedBootUuid = bootUuid ?? (await readBootSessionUuidAsync(signal));
  const expectedIdentity: SessionIdentity = {
    version: expectedVersion,
    pid: state.pid,
    device: owner.device,
    bootSession: resolvedBootUuid,
    host: adoption.host,
    port: state.port,
    stateDirectory: path.resolve(adoption.stateDir),
    temporaryDirectory: path.resolve(adoption.tmpdir),
    environment: collectSessionEnvironment(env),
  };
  if (!identityMatches(remoteIdentity, expectedIdentity)) {
    throw new Error(
      'Prepared serve-sim identity or startup environment is incompatible; use a cold start.'
    );
  }

  const videoRecording = recording
    ? { output: path.resolve(recording.output), recordingId: recording.recordingId }
    : undefined;
  const configuration = {
    device: targetDevice,
    singleDevice: targetDevice,
    stream: {
      transport: adoption.stream.transport,
      codec: adoption.stream.codec,
      ...(adoption.iceServers?.length ? { iceServers: adoption.iceServers } : {}),
      mjpegFps: adoption.stream.mjpegFps,
      mjpegQuality: adoption.stream.mjpegQuality,
      maxDimension: adoption.stream.maxDimension,
      h264Bitrate: adoption.stream.h264Bitrate,
      h264Fps: adoption.stream.h264Fps,
    },
    corsOrigins: adoption.corsOrigins,
    frameAncestors: adoption.frameAncestors,
    ...(adoption.shareUrl !== undefined ? { shareUrl: adoption.shareUrl } : {}),
    disableShare: adoption.disableShare,
    ...(adoption.screenshotsDirectory !== undefined
      ? { screenshotsDirectory: adoption.screenshotsDirectory }
      : {}),
    ...(videoRecording ? { videoRecording } : {}),
    networkCapture: adoption.networkCapture,
    networkCaptureFields: normalizedCaptureFields,
    ...(adoption.networkCaptureProxy !== undefined
      ? { networkCaptureProxy: adoption.networkCaptureProxy }
      : {}),
  };

  const result = await localOwnerRequestAsync(
    socketPath,
    secret,
    {
      method: 'configure',
      identity: expectedIdentity,
      configuration,
    },
    { timeoutMs: CONFIGURATION_TIMEOUT_MS, signal }
  );
  if (result.version !== expectedVersion) {
    throw new Error('Prepared serve-sim did not confirm adoption.');
  }
  if (JSON.stringify(result.recording) !== JSON.stringify(videoRecording)) {
    throw new Error('Prepared serve-sim did not confirm requested recording.');
  }
  const selected = readDeviceStateFile(adoption.stateDir, targetDevice);
  if (
    selected.device !== targetDevice ||
    selected.pid !== state.pid ||
    selected.port !== state.port ||
    selected.token !== state.token ||
    selected.url !== state.url
  ) {
    throw new Error(
      'Prepared serve-sim did not confirm the selected Simulator on the same server.'
    );
  }
  return 'adopted';
}
