import { SystemError } from '@expo/eas-build-job';
import { sleepAsync } from '../../utils/retry';
import { type DetachedProcessHandle, isProcessRunning } from './remoteDeviceRunSession';
import { readServeSimServersAsync } from './serveSimMetricsRecorder';

export const WEB_PREVIEW_READY_POLL_INTERVAL_MS = 250;
export const EXIT_OUTPUT_DRAIN_TIMEOUT_MS = 1_000;

export class PreviewServerPortInUseError extends SystemError {
  retryable = true;

  constructor(
    message: string,
    readonly port: number
  ) {
    super(message);
    this.name = 'PreviewServerPortInUseError';
  }
}

export function isPortInUseOutput(output: string, port: number): boolean {
  const portMessagePattern = new RegExp(
    `\\bport\\s+${port}\\s+(?:is\\s+)?(?:already\\s+)?in\\s+use\\b`,
    'i'
  );
  const bindErrorPortPattern = new RegExp(`(?::|\\bport\\s+)${port}\\b`, 'i');
  return output.split(/\r?\n/).some(line => {
    if (portMessagePattern.test(line)) {
      return true;
    }
    return (
      /\b(?:EADDRINUSE|address already in use)\b/i.test(line) && bindErrorPortPattern.test(line)
    );
  });
}

// Startup output includes bearer URLs (or a token field with --quiet).
export function redactPreviewTokens(output: string): string {
  return output
    .replace(/([?&#]token=)[^\s&"'<>]+/g, '$1[redacted]')
    .replace(/("token"\s*:\s*")[^"]*/g, '$1[redacted]');
}

export async function waitForServeSimControlAsync({
  device,
  port,
  stateDir,
  previewServer,
  timeoutMs,
  signal,
}: {
  device: string;
  port: number;
  stateDir: string;
  previewServer: DetachedProcessHandle;
  timeoutMs: number;
  signal?: AbortSignal;
}): Promise<string> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    signal?.throwIfAborted();
    if (
      previewServer.getExitError() !== undefined ||
      (previewServer.pid !== undefined && !isProcessRunning(previewServer.pid))
    ) {
      await previewServer.waitForOutputDrainAsync?.({
        timeoutMs: Math.min(EXIT_OUTPUT_DRAIN_TIMEOUT_MS, Math.max(0, deadline - Date.now())),
        signal,
      });
      signal?.throwIfAborted();
      const output = redactPreviewTokens(previewServer.getOutput());
      const message = `serve-sim exited before the iOS Simulator was ready. ${output}`;
      if (isPortInUseOutput(output, port)) {
        throw new PreviewServerPortInUseError(message, port);
      }
      throw new SystemError(message);
    }
    const servers = await readServeSimServersAsync(stateDir);
    const server = servers.find(
      server =>
        server.udid.toLowerCase() === device.toLowerCase() &&
        server.url === `http://127.0.0.1:${port}`
    );
    if (server?.token) {
      return server.token;
    }
    await sleepAsync(WEB_PREVIEW_READY_POLL_INTERVAL_MS);
  }
  signal?.throwIfAborted();
  throw new SystemError(
    'serve-sim did not report that the iOS session was ready in time. Check the serve-sim startup logs and retry the job.'
  );
}
