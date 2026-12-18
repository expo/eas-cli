import { JSONValue } from '@expo/json-file';

import { ApiV2Error } from './ApiV2Error';
import fetch, { RequestError, RequestInit } from './fetch';

interface RequestOptions {
  body: JSONValue;
}

interface GetRequestOptions {
  signal?: AbortSignal;
}

export class ApiV2Client {
  constructor(
    private readonly authInfo: {
      accessToken: string | null;
      sessionSecret: string | null;
    }
  ) {}

  public async putAsync(path: string, options: RequestOptions): Promise<any> {
    return await this.requestAsync(path, { method: 'PUT', body: JSON.stringify(options.body) });
  }

  public async postAsync(path: string, options: RequestOptions): Promise<any> {
    return await this.requestAsync(path, { method: 'POST', body: JSON.stringify(options.body) });
  }

  public async deleteAsync(path: string): Promise<any> {
    return await this.requestAsync(path, { method: 'DELETE' });
  }

  public async getAsync(path: string, options?: GetRequestOptions): Promise<any> {
    return await this.requestAsync(path, {
      method: 'GET',
      ...(options?.signal ? { signal: options.signal } : {}),
    });
  }

  private getAuthHeaders(): Record<string, string> {
    const token = this.authInfo.accessToken;
    if (token) {
      return { authorization: `Bearer ${token}` };
    }
    const sessionSecret = this.authInfo.sessionSecret;
    if (sessionSecret) {
      return { 'expo-session': sessionSecret };
    }
    return {};
  }

  private async requestAsync(path: string, options: RequestInit): Promise<any> {
    try {
      const response = await fetch(`${getExpoApiBaseUrl()}/v2/${path}`, {
        ...options,
        headers: {
          'Content-Type': 'application/json',
          ...this.getAuthHeaders(),
        },
      });
      return await response.json();
    } catch (err) {
      await ApiV2Client.handleApiErrorAsync(err);
    }
  }

  private static async handleApiErrorAsync(err: any): Promise<never> {
    if (err instanceof RequestError) {
      const responseText = await err.response.text();
      let result: { [key: string]: any };
      try {
        result = JSON.parse(responseText) as { [key: string]: any };
      } catch {
        throw Object.assign(new Error(`Malformed api response: ${responseText}`), {
          httpStatus: err.response.status,
        });
      }
      if (result.errors?.length) {
        throw new ApiV2Error(result.errors[0], err.response.status);
      }
      throw err;
    } else {
      throw err;
    }
  }
}

export function getExpoApiBaseUrl(): string {
  if (process.env.EXPO_STAGING) {
    return `https://staging-api.expo.dev`;
  } else if (process.env.EXPO_LOCAL) {
    return `http://127.0.0.1:3000`;
  } else {
    return `https://api.expo.dev`;
  }
}

export function getExpoWebsiteBaseUrl(): string {
  if (process.env.EXPO_STAGING) {
    return `https://staging.expo.dev`;
  } else if (process.env.EXPO_LOCAL) {
    return `http://expo.test`;
  } else {
    return `https://expo.dev`;
  }
}

export function getEASUpdateURL(projectId: string, manifestHostOverride: string | null): string {
  if (manifestHostOverride) {
    return new URL(projectId, `https://${manifestHostOverride}`).href;
  }

  if (process.env.EXPO_STAGING) {
    return new URL(projectId, `https://staging-u.expo.dev`).href;
  } else if (process.env.EXPO_LOCAL) {
    return new URL(`expo-updates/${projectId}`, `http://127.0.0.1:3000`).href;
  } else {
    return new URL(projectId, `https://u.expo.dev`).href;
  }
}

export function getExpoApiWorkflowSchemaURL(): string {
  return getExpoApiBaseUrl() + '/v2/workflows/schema';
}

export function getEASLogsWebsocketUrl(): string {
  if (process.env.EXPO_STAGING) {
    return `wss://staging-logs.expo.dev/connection/websocket`;
  } else if (process.env.EXPO_LOCAL) {
    return `ws://localhost:4997/connection/websocket`;
  } else {
    return `wss://logs.expo.dev/connection/websocket`;
  }
}
