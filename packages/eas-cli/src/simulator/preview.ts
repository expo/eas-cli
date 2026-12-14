import readline from 'node:readline';

import { getPreviewApiAccess } from './utils';
import { type SimulatorSession } from './artifacts';
import { fetchSimulatorResponseAsync } from './http';
import { RequestError, type Response } from '../fetch';
import { DeviceRunSessionStatus } from '../graphql/generated';

const PREVIEW_API_TIMEOUT_MS = 30_000;
// The preview server sends a heartbeat every 15 seconds, so a longer silence means the stream is gone.
const PREVIEW_STREAM_IDLE_TIMEOUT_MS = 60_000;
const INVALID_PREVIEW_API_URL_MESSAGE =
  'The simulator session has an invalid preview API URL. The session reported a URL that is not a valid HTTP(S) URL. Start a new session with `eas simulator:start`.';
const PREVIEW_STREAM_ENDED_MESSAGE =
  "The simulator preview stream ended unexpectedly. The connection to the session's preview server closed. Run `eas simulator:get` to check that the session is still running, then run the command again.";
const PREVIEW_DATA_NOT_FOUND_MESSAGE =
  "The requested preview data was not found. The session's preview server does not support this request. Start a new session with `eas simulator:start`, then try again.";

export type SimulatorPreview = {
  deviceRunSessionId: string;
  baseUrl: URL;
  token: string;
};

type SimulatorPreviewRequestOptions = {
  query?: Record<string, string>;
  signal?: AbortSignal;
  /** Message for a 404 response. Defaults to a generic message for unsupported preview data. */
  notFoundMessage?: string;
};

export async function resolveSimulatorPreviewAsync(
  session: SimulatorSession
): Promise<SimulatorPreview> {
  if (session.status !== DeviceRunSessionStatus.InProgress) {
    throw new Error(
      'The simulator session is not running. Live preview data is only available while a session runs. Start a new session with `eas simulator:start`.'
    );
  }
  const access = session.remoteConfig ? getPreviewApiAccess(session.remoteConfig) : null;
  if (!access) {
    throw new Error(
      'This simulator session does not expose a preview API. The command reads live data through the preview API, and the session did not report its URL and token. Start a new iOS session with `eas simulator:start --platform ios`.'
    );
  }
  let baseUrl: URL;
  try {
    baseUrl = new URL(access.apiUrl);
  } catch {
    throw new Error(INVALID_PREVIEW_API_URL_MESSAGE);
  }
  if (!['https:', 'http:'].includes(baseUrl.protocol)) {
    throw new Error(INVALID_PREVIEW_API_URL_MESSAGE);
  }
  // Requests send the token in a header, so keep it out of URLs that can appear in errors.
  baseUrl.searchParams.delete('token');
  baseUrl.hash = '';
  return { deviceRunSessionId: session.id, baseUrl, token: access.token };
}

export async function fetchSimulatorPreviewAsync(
  preview: SimulatorPreview,
  route: string,
  {
    query,
    signal,
    notFoundMessage = PREVIEW_DATA_NOT_FOUND_MESSAGE,
    accept,
  }: SimulatorPreviewRequestOptions & { accept?: string } = {}
): Promise<Response> {
  const url = new URL(route, preview.baseUrl);
  for (const [key, value] of Object.entries(query ?? {})) {
    url.searchParams.set(key, value);
  }
  // Aborting closes the connection of an error response, whose body is never read.
  const controller = new AbortController();
  try {
    return await fetchSimulatorResponseAsync(url.toString(), {
      timeout: PREVIEW_API_TIMEOUT_MS,
      redirect: 'error',
      signal: signal ? AbortSignal.any([signal, controller.signal]) : controller.signal,
      headers: {
        Authorization: `Bearer ${preview.token}`,
        ...(accept ? { Accept: accept } : {}),
      },
    });
  } catch (error) {
    if (signal?.aborted) {
      throw error;
    }
    if (error instanceof RequestError) {
      controller.abort();
      if (error.response.headers.get('ngrok-error-code') === 'ERR_NGROK_3200') {
        throw new Error(
          'The simulator preview is offline. The session may have stopped or reached its time limit. Start a new session with `eas simulator:start`.'
        );
      }
      const { status } = error.response;
      if (status === 401 || status === 403) {
        throw new Error(
          "The preview API refused access. It did not accept the session's preview token. Run `eas simulator:get` to check that the session is still running, then try again."
        );
      }
      if (status === 404) {
        throw new Error(notFoundMessage);
      }
      throw new Error(
        `The preview API request failed (HTTP ${status}). The session's preview server returned an error. Run \`eas simulator:get\` to check that the session is still running, then try again.`
      );
    }
    throw new Error(
      "Could not connect to the simulator preview API. The request did not reach the session's preview server. Check your internet connection. Run `eas simulator:get` to check that the session is still running."
    );
  }
}

export async function fetchSimulatorPreviewJsonAsync<T>(
  preview: SimulatorPreview,
  route: string,
  options: Omit<SimulatorPreviewRequestOptions, 'signal'> = {}
): Promise<T> {
  const controller = new AbortController();
  const response = await fetchSimulatorPreviewAsync(preview, route, {
    ...options,
    signal: controller.signal,
    accept: 'application/json',
  });
  const deadline = setTimeout(() => {
    controller.abort();
  }, PREVIEW_API_TIMEOUT_MS);
  try {
    return (await response.json()) as T;
  } catch {
    throw new Error(
      'Could not read the simulator preview API response. The response was incomplete or not valid JSON. Try again.'
    );
  } finally {
    clearTimeout(deadline);
    controller.abort();
  }
}

/**
 * Calls `onData` with each server-sent event's data until `signal` aborts. The stream ending is an error.
 * Errors thrown by `onData` stop the stream and are rethrown unchanged.
 */
export async function streamSimulatorPreviewAsync(
  preview: SimulatorPreview,
  route: string,
  onData: (data: string) => void,
  { signal, ...options }: SimulatorPreviewRequestOptions & { signal: AbortSignal }
): Promise<void> {
  // Aborting closes the connection, including when the stream stops because of an error.
  const controller = new AbortController();
  let reading = false;
  let onDataError: unknown;
  let lines: readline.Interface | undefined;
  let idleTimer: NodeJS.Timeout | undefined;
  const resetIdleTimer = (): void => {
    clearTimeout(idleTimer);
    idleTimer = setTimeout(() => {
      controller.abort();
    }, PREVIEW_STREAM_IDLE_TIMEOUT_MS);
  };
  try {
    const response = await fetchSimulatorPreviewAsync(preview, route, {
      ...options,
      signal: AbortSignal.any([signal, controller.signal]),
      accept: 'text/event-stream',
    });
    if (!response.headers.get('content-type')?.includes('text/event-stream')) {
      throw new Error(
        'This simulator session does not support streaming. Its preview server did not return an event stream. Run the command without --follow.'
      );
    }
    reading = true;
    resetIdleTimer();
    let data: string[] = [];
    lines = readline.createInterface({
      input: response.body,
      crlfDelay: Infinity,
    });
    for await (const line of lines) {
      resetIdleTimer();
      if (line === '' && data.length > 0) {
        const frame = data.join('\n');
        data = [];
        try {
          onData(frame);
        } catch (error) {
          onDataError = error;
          throw error;
        }
      } else if (line.startsWith('data:')) {
        data.push(line.slice(5).replace(/^ /, ''));
      }
    }
    // The server keeps the stream open while the session runs, so a clean end is unexpected too.
    throw new Error(PREVIEW_STREAM_ENDED_MESSAGE);
  } catch (error) {
    if (signal.aborted) {
      return;
    }
    if (!reading || error === onDataError) {
      throw error;
    }
    throw new Error(PREVIEW_STREAM_ENDED_MESSAGE);
  } finally {
    clearTimeout(idleTimer);
    lines?.close();
    controller.abort();
  }
}
