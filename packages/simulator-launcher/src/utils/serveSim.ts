import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { setTimeout as sleepAsync } from 'node:timers/promises';
import { z } from 'zod';

import { serveSimPackageSpec } from './packageSpecs';
import { type ChildProcessHandle, commands, isProcessOwnedByServiceAsync } from './processes';
import { PackageVersionSchema, type WarmServer } from './state';

const SERVE_SIM_READY_TIMEOUT_MS = 120_000;
export const getServeSimLogPath = (): string =>
  path.join(os.homedir(), 'Library/Logs/expo-simulator-startup/serve-sim.log');
// The job needs the token from this file; /readyz itself is not token-gated.
const ServeSimStateSchema = z.object({
  pid: z.number().int().min(2),
  port: z.number().int().min(1).max(65535),
  device: z.string(),
  url: z.string(),
  token: z.string().min(1),
});

// Probe the exact package we will boot. Resident egress enrolls only a single warm device.
export async function prepareResidentEgressVersionAsync(
  deviceCount: number,
  signal: AbortSignal
): Promise<string | undefined> {
  signal.throwIfAborted();
  if (deviceCount !== 1) {
    return undefined;
  }
  const probeSignal = AbortSignal.any([signal, AbortSignal.timeout(30_000)]);
  try {
    const configured = PackageVersionSchema.safeParse(process.env.SERVE_SIM_VERSION);
    const version = configured.success
      ? configured.data
      : PackageVersionSchema.parse(
          (
            await commands.runOwnedAsync('bunx', [serveSimPackageSpec(), '--version'], probeSignal)
          ).trim()
        );
    const support = await commands.runOwnedAsync(
      'bunx',
      [`@expo/serve-sim@${version}`, '--egress-guard-support'],
      probeSignal
    );
    probeSignal.throwIfAborted();
    return support.trim() === 'resident-egress-v1' ? version : undefined;
  } catch {
    signal.throwIfAborted();
    commands.throwIfCommandCloseTimedOut();
    return undefined;
  }
}

export function startServeSim(
  devices: string[],
  signal: AbortSignal,
  options: { port?: number; residentEgressVersion?: string } = {}
): ChildProcessHandle {
  const { port = 3200, residentEgressVersion } = options;
  signal.throwIfAborted();
  return commands.start(
    'bunx',
    [
      residentEgressVersion ? `@expo/serve-sim@${residentEgressVersion}` : serveSimPackageSpec(),
      ...devices,
      '--host',
      '127.0.0.1',
      '--port',
      String(port),
      '--require-token',
      '--orphan',
      ...(residentEgressVersion ? ['--disable', 'egressGuard'] : []),
      '--transport',
      'webrtc',
      '--webrtc-codec',
      'h264',
      '--max-dimension',
      '1600',
      '--mjpeg-quality',
      '0.55',
      '--video-bitrate',
      '10000000',
      '--video-fps',
      '60',
      '--disable-share',
      '--quiet',
    ],
    // The orphan owns boot, device selection and its native children for this VM's job.
    { detached: true, logPath: getServeSimLogPath() }
  );
}

/** A job reads serve-sim's state and calls /readyz as soon as its claim returns. */
export async function waitForServeSimReadyAsync(
  udid: string,
  server: ChildProcessHandle,
  signal: AbortSignal,
  port = 3200
): Promise<WarmServer> {
  const url = `http://127.0.0.1:${port}`;
  let exited = false;
  // Handle both outcomes: a rejection here would otherwise be unhandled and end the launcher.
  const markExited = (): void => {
    exited = true;
  };
  void server.resultPromise.then(markExited, markExited);
  const throwIfExited = (): void => {
    if (exited || server.child.exitCode != null || server.child.signalCode != null) {
      throw new Error(
        `serve-sim exited before ${udid} became ready. Console log: ${getServeSimLogPath()}`
      );
    }
  };
  const stateDirectory = process.env.SERVE_SIM_STATE_DIR || path.join(os.tmpdir(), 'serve-sim');
  const stateFile = path.join(stateDirectory, `server-${udid}.json`);
  const deadline = Date.now() + SERVE_SIM_READY_TIMEOUT_MS;
  for (;;) {
    signal.throwIfAborted();
    throwIfExited();
    if (Date.now() >= deadline) {
      throw new Error(
        `Timed out waiting for serve-sim on ${udid} to become ready. Console log: ${getServeSimLogPath()}`
      );
    }
    const state = await fs
      .readFile(stateFile, 'utf8')
      .then(contents => ServeSimStateSchema.parse(JSON.parse(contents)))
      .catch(() => undefined);
    // Only the local serve-sim this launcher started may be probed; the job checks the same.
    if (state && state.url !== url) {
      throw new Error(`serve-sim on ${udid} reports ${state.url}, not ${url}.`);
    }
    if (state && (state.port !== port || state.device.toUpperCase() !== udid.toUpperCase())) {
      throw new Error('The warm serve-sim registration reports a different device or port.');
    }
    let readyForDevice = false;
    if (state && (await isProcessOwnedByServiceAsync(state.pid, server.child, signal))) {
      try {
        const response = await fetch(`${url}/readyz`, {
          signal: AbortSignal.any([signal, AbortSignal.timeout(2_000)]),
        });
        const ready = response.ok
          ? ((await response.json()) as { status?: string; device?: string })
          : {};
        readyForDevice =
          ready.status === 'ready' && ready.device?.toUpperCase() === udid.toUpperCase();
      } catch {
        // serve-sim writes its state and answers /readyz only once it is listening.
      }
    }
    signal.throwIfAborted();
    throwIfExited();
    if (
      readyForDevice &&
      state &&
      (await isProcessOwnedByServiceAsync(state.pid, server.child, signal))
    ) {
      signal.throwIfAborted();
      throwIfExited();
      const nativeStartTime = (
        await commands.runAsync('ps', ['-p', String(state.pid), '-o', 'lstart='], signal)
      ).trim();
      signal.throwIfAborted();
      throwIfExited();
      if (
        !nativeStartTime ||
        !(await isProcessOwnedByServiceAsync(state.pid, server.child, signal))
      ) {
        throw new Error('The warm serve-sim process identity could not be confirmed.');
      }
      return {
        startupDevice: udid,
        pid: state.pid,
        nativeStartTime,
        port,
        url,
        token: state.token,
      };
    }
    await sleepAsync(250, undefined, { signal });
  }
}
