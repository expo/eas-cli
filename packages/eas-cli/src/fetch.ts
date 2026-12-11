import { Agent } from 'https';
import { constants } from 'os';
import { HttpsProxyAgent } from 'https-proxy-agent';
import fetch, { RequestInfo, RequestInit, Response } from 'node-fetch';

export { Headers, RequestInfo, RequestInit, Response } from 'node-fetch';

export class RequestError extends Error {
  constructor(
    message: string,
    public readonly response: Response
  ) {
    super(message);
  }
}

export function formatTransferError(error: unknown, operation: string): Error {
  if (error instanceof RequestError) {
    return new Error(`${operation} failed (HTTP ${error.response.status}).`);
  }
  const code = error instanceof Error && 'code' in error ? error.code : undefined;
  const reason =
    typeof code === 'string' &&
    (Object.hasOwn(constants.errno, code) || code === 'ENOTFOUND' || code === 'EAI_AGAIN')
      ? ` (${code})`
      : '';
  return new Error(`${operation} failed${reason}. Check your connection and try again.`);
}

function createHttpsAgent(): Agent | null {
  const httpsProxyUrl = process.env.https_proxy;
  if (!httpsProxyUrl) {
    return null;
  }
  return new HttpsProxyAgent(httpsProxyUrl);
}

export const httpsProxyAgent: Agent | null = createHttpsAgent();

export default async function (url: RequestInfo, init?: RequestInit): Promise<Response> {
  const response = await fetch(url, {
    ...init,
    ...(httpsProxyAgent ? { agent: httpsProxyAgent } : {}),
  });
  if (response.status >= 400) {
    throw new RequestError(`Request failed: ${response.status} (${response.statusText})`, response);
  }
  return response;
}
