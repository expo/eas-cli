import { get as httpGet } from 'node:http';
import { get as httpsGet } from 'node:https';

import { Headers, RequestError, Response, httpsProxyAgent } from '../fetch';

const REDIRECT_STATUSES = new Set([301, 302, 303, 307, 308]);
const MAX_REDIRECTS = 20;

interface SimulatorResponseOptions {
  signal: AbortSignal;
  timeout: number;
  headers?: Record<string, string>;
  redirect: 'error' | 'follow';
}

export async function fetchSimulatorResponseAsync(
  url: string,
  options: SimulatorResponseOptions
): Promise<Response> {
  let destination = new URL(url);
  for (let redirects = 0; ; redirects++) {
    const { response, destroyBody } = await openSimulatorResponseAsync(destination, options);
    if (REDIRECT_STATUSES.has(response.status)) {
      const location = response.headers.get('location');
      if (options.redirect === 'error' || (location && redirects >= MAX_REDIRECTS)) {
        destroyBody();
        throw new Error('Unexpected redirect from the simulator.');
      }
      if (location) {
        destroyBody();
        destination = new URL(location, destination);
        continue;
      }
    }
    if (response.status >= 400) {
      destroyBody();
      throw new RequestError(`Simulator request failed (HTTP ${response.status}).`, response);
    }
    return response;
  }
}

async function openSimulatorResponseAsync(
  url: URL,
  { signal, timeout, headers }: SimulatorResponseOptions
): Promise<{ response: Response; destroyBody: () => void }> {
  if (url.protocol !== 'http:' && url.protocol !== 'https:') {
    throw new Error('The simulator response URL must use HTTP or HTTPS.');
  }
  const get = url.protocol === 'https:' ? httpsGet : httpGet;
  return await new Promise((resolve, reject) => {
    const request = get(
      url,
      {
        signal,
        headers: { 'Accept-Encoding': 'identity', ...headers },
        agent: httpsProxyAgent ?? undefined,
      },
      incoming => {
        clearTimeout(deadline);
        const responseHeaders = new Headers();
        for (let i = 0; i < incoming.rawHeaders.length; i += 2) {
          responseHeaders.append(incoming.rawHeaders[i], incoming.rawHeaders[i + 1]);
        }
        resolve({
          response: new Response(incoming, {
            status: incoming.statusCode,
            statusText: incoming.statusMessage,
            headers: responseHeaders,
          }),
          destroyBody: () => incoming.destroy(),
        });
      }
    );
    const deadline = setTimeout(
      () => request.destroy(new Error('Simulator request timed out.')),
      timeout
    );
    request.once('error', error => {
      clearTimeout(deadline);
      reject(error);
    });
  });
}
