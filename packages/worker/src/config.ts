import { RemoteLoggerStream, type SignedUrl } from '@expo/build-tools';
import path from 'path';

import { Environment } from './constants';
import { Worker } from './external/turtle';
import env from './utils/env';

type ReplaceUndefinedWithNull<T> = undefined extends T ? Exclude<T, undefined> | null : T;

function createBase64EnvTransformer<TFieldName extends string>(
  field: TFieldName
): (
  valueRaw: string
) => TFieldName extends keyof Worker.RuntimeConfig
  ? ReplaceUndefinedWithNull<Worker.RuntimeConfig[TFieldName]>
  : null {
  return (valueRaw: string) => {
    const json = JSON.parse(Buffer.from(valueRaw, 'base64').toString('utf8'));
    const value = json?.[field];
    return value ?? null;
  };
}

export default {
  env: env<Environment>('ENVIRONMENT', { oneOf: Environment }),
  port: env('PORT', { defaultValue: 3005, transform: Number }),
  metricsServerPort: env('METRICS_SERVER_PORT', { defaultValue: 3007, transform: Number }),
  workerDescriptionPath: env('WORKER_DESCRIPTION_PATH', {
    defaultValue: '/usr/local/share/eas-build/worker-description',
  }),
  loggers: {
    base: {
      name: env('LOGGER_NAME', { defaultValue: 'worker' }),
    },
    gcs: {
      uploadIntervalMs: env('LOGGER_INTERVAL_MS', { defaultValue: 10000, transform: Number }),
      compressionMethod: RemoteLoggerStream.CompressionMethod.BR,
      signedUploadUrlForLogs: env<SignedUrl | null>('WORKER_RUNTIME_CONFIG_BASE64', {
        transform: createBase64EnvTransformer('gcsSignedUploadUrlForLogs'),
        defaultValue: null,
      }),
      signedUploadUrlForInitialLogs: env<SignedUrl | null>('WORKER_RUNTIME_CONFIG_BASE64', {
        transform: createBase64EnvTransformer('gcsSignedUploadUrlForInitialLogs'),
        defaultValue: null,
      }),
      signedUploadUrlForXcodeBuildLogs: env<SignedUrl | null>('WORKER_RUNTIME_CONFIG_BASE64', {
        transform: createBase64EnvTransformer('gcsSignedUploadUrlForXcodeBuildLogs'),
        defaultValue: null,
      }),
    },
    http: {
      baseUrl:
        process.env.ENVIRONMENT === 'development'
          ? 'http://localhost:4999/logs/'
          : process.env.ENVIRONMENT === 'staging'
            ? 'https://staging-logs.expo.dev/logs/'
            : process.env.ENVIRONMENT === 'production'
              ? 'https://logs.expo.dev/logs/'
              : null,
    },
  },
  buildCache: {
    gcsSignedUploadUrlForBuildCache: env<SignedUrl | null>('WORKER_RUNTIME_CONFIG_BASE64', {
      transform: createBase64EnvTransformer('gcsSignedUploadUrlForBuildCache'),
      defaultValue: null,
    }),
    gcsSignedBuildCacheDownloadUrl: env<string | null>('WORKER_RUNTIME_CONFIG_BASE64', {
      transform: createBase64EnvTransformer('gcsSignedBuildCacheDownloadUrl'),
      defaultValue: null,
    }),
  },
  workingdir: env('WORKINGDIR', { defaultValue: path.join(__dirname, '../workingdir') }),
  sentry: {
    dsn: env('SENTRY_DSN', { defaultValue: '' }),
  },
  rudderstack: {
    dataPlaneURL: env<string | null>('RUDDERSTACK_DATA_PLANE_URL', { defaultValue: null }),
    writeKey: env<string | null>('RUDDERSTACK_WRITE_KEY', { defaultValue: null }),
  },
  runMetricsServer: env<boolean | null>('WORKER_RUNTIME_CONFIG_BASE64', {
    transform: createBase64EnvTransformer('runMetricsServer'),
    defaultValue: null,
  }),
  buildId: env<string>('WORKER_RUNTIME_CONFIG_BASE64', {
    transform: createBase64EnvTransformer('buildId'),
  }),
  wwwApiV2BaseUrl:
    process.env.ENVIRONMENT === 'development'
      ? 'http://api.expo.test/v2/'
      : process.env.ENVIRONMENT === 'staging'
        ? 'https://staging-api.expo.dev/v2/'
        : 'https://api.expo.dev/v2/',
  mcpServerUrl:
    process.env.ENVIRONMENT === 'development' || process.env.ENVIRONMENT === 'test'
      ? 'ws://localhost:8787'
      : process.env.ENVIRONMENT === 'staging'
        ? 'wss://staging-mcp.expo.dev'
        : 'wss://mcp.expo.dev',
};
