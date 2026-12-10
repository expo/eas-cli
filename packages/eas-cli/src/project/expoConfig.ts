import {
  ConfigError,
  ExpoConfig,
  getConfig,
  getConfigFilePaths,
  modifyConfigAsync,
} from '@expo/config';
import { Env } from '@expo/eas-build-job';
import { JSONObject } from '@expo/json-file';
import { fork } from 'child_process';
import fs from 'fs-extra';
import Joi from 'joi';
import path from 'path';

import { isExpoInstalled } from './projectUtils';
import { spawnExpoCommand } from '../utils/expoCli';
import { isJsonOutputEnabled } from '../utils/json';

export type PublicExpoConfig = Omit<
  ExpoConfig,
  '_internal' | 'hooks' | 'ios' | 'android' | 'updates'
> & {
  ios?: Omit<ExpoConfig['ios'], 'config'>;
  android?: Omit<ExpoConfig['android'], 'config'>;
  updates?: Omit<ExpoConfig['updates'], 'codeSigningCertificate' | 'codeSigningMetadata'>;
};

export interface ExpoConfigOptions {
  env?: Env;
  skipSDKVersionRequirement?: boolean;
  skipPlugins?: boolean;
}

interface ExpoConfigOptionsInternal extends ExpoConfigOptions {
  isPublicConfig?: boolean;
}

export async function createOrModifyExpoConfigAsync(
  projectDir: string,
  exp: Partial<ExpoConfig>,
  readOptions?: { skipSDKVersionRequirement?: boolean }
): ReturnType<typeof modifyConfigAsync> {
  ensureExpoConfigExists(projectDir);

  if (isJsonOutputEnabled()) {
    return await runConfigWorkerAsync(projectDir, {
      operation: 'modify',
      options: readOptions,
      modifications: exp,
    });
  }
  if (readOptions) {
    return await modifyConfigAsync(projectDir, exp, readOptions);
  } else {
    return await modifyConfigAsync(projectDir, exp);
  }
}

async function getExpoConfigInternalAsync(
  projectDir: string,
  opts: ExpoConfigOptionsInternal = {}
): Promise<ExpoConfig> {
  let exp: ExpoConfig;
  if (isExpoInstalled(projectDir)) {
    const { stdout } = await spawnExpoCommand(
      projectDir,
      ['config', '--json', ...(opts.isPublicConfig ? ['--type', 'public'] : [])],
      { env: { ...opts.env, EXPO_NO_DOTENV: '1' } }
    );
    try {
      exp = JSON.parse(stdout);
    } catch {
      throw new Error(
        'The installed Expo CLI returned invalid JSON from `expo config --json`. ' +
          'Check whether your app config, its plugins, or their subprocesses write logs to stdout. Send those logs to stderr.'
      );
    }
  } else {
    const options = {
      skipSDKVersionRequirement: true,
      ...(opts.isPublicConfig ? { isPublicConfig: true } : {}),
      ...(opts.skipPlugins ? { skipPlugins: true } : {}),
    };
    if (isJsonOutputEnabled()) {
      exp = await runConfigWorkerAsync(projectDir, { operation: 'read', options, env: opts.env });
    } else {
      const originalProcessEnv = process.env;
      try {
        process.env = { ...originalProcessEnv, ...opts.env };
        exp = getConfig(projectDir, options).exp;
      } finally {
        process.env = originalProcessEnv;
      }
    }
  }

  const { error } = MinimalAppConfigSchema.validate(exp, {
    allowUnknown: true,
    abortEarly: true,
  });
  if (error) {
    throw new Error(`Invalid app config.\n${error.message}`);
  }
  return exp;
}

type ReadConfig = { operation: 'read'; options: Parameters<typeof getConfig>[1]; env?: Env };
type ModifyConfig = {
  operation: 'modify';
  options: Parameters<typeof modifyConfigAsync>[2];
  modifications: Partial<ExpoConfig>;
};
type ReadEntitlements = { operation: 'entitlements'; ignoreExistingNativeFiles: boolean; env: Env };
type ConfigWorkerResult = ExpoConfig | Awaited<ReturnType<typeof modifyConfigAsync>> | JSONObject;

export function runConfigWorkerAsync(projectDir: string, request: ReadConfig): Promise<ExpoConfig>;
export function runConfigWorkerAsync(
  projectDir: string,
  request: ModifyConfig
): ReturnType<typeof modifyConfigAsync>;
export function runConfigWorkerAsync(
  projectDir: string,
  request: ReadEntitlements
): Promise<JSONObject>;
export async function runConfigWorkerAsync(
  projectDir: string,
  request: ReadConfig | ModifyConfig | ReadEntitlements
): Promise<ConfigWorkerResult> {
  const child = fork(path.resolve(__dirname, '../../bin/read-project-config.cjs'), [], {
    stdio: ['inherit', 2, 2, 'ipc'],
    serialization: 'advanced',
  });
  return await new Promise((resolve, reject) => {
    let result:
      | { result: ConfigWorkerResult }
      | { error: string; configErrorCode?: ConfigError['code'] }
      | undefined;
    child.on('message', message => {
      result = message as typeof result;
    });
    child.once('error', reject);
    child.once('close', (code, signal) => {
      if (code !== 0 || !result) {
        reject(new Error(`Reading the Expo app config exited with ${signal ?? code}.`));
      } else if ('error' in result) {
        reject(
          result.configErrorCode
            ? new ConfigError(result.error, result.configErrorCode)
            : new Error(result.error)
        );
      } else {
        resolve(result.result);
      }
    });
    child.send({ projectDir, ...request });
  });
}

const MinimalAppConfigSchema = Joi.object({
  slug: Joi.string().required(),
  name: Joi.string().required(),
  version: Joi.string(),
  android: Joi.object({
    versionCode: Joi.number().integer(),
  }),
  ios: Joi.object({
    buildNumber: Joi.string(),
  }),
});

export async function getPrivateExpoConfigAsync(
  projectDir: string,
  opts: ExpoConfigOptions = {}
): Promise<ExpoConfig> {
  ensureExpoConfigExists(projectDir);

  return await getExpoConfigInternalAsync(projectDir, { ...opts, isPublicConfig: false });
}

export function ensureExpoConfigExists(projectDir: string): void {
  const paths = getConfigFilePaths(projectDir);
  if (!paths?.staticConfigPath && !paths?.dynamicConfigPath) {
    // eslint-disable-next-line node/no-sync
    fs.writeFileSync(path.join(projectDir, 'app.json'), JSON.stringify({ expo: {} }, null, 2));
  }
}

export function isUsingStaticExpoConfig(projectDir: string): boolean {
  const paths = getConfigFilePaths(projectDir);
  return !!(paths.staticConfigPath?.endsWith('app.json') && !paths.dynamicConfigPath);
}

export async function getPublicExpoConfigAsync(
  projectDir: string,
  opts: ExpoConfigOptions = {}
): Promise<PublicExpoConfig> {
  ensureExpoConfigExists(projectDir);

  return await getExpoConfigInternalAsync(projectDir, { ...opts, isPublicConfig: true });
}
