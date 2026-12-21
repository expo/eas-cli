import fs from 'fs';

import { EAS_CLI_DIR_ENV, EAS_CLI_TARBALL_BASE_URL_ENV } from '../easCli/envVars';
import { resolveEasCliAsync } from '../easCli/resolver';

const COMMAND_FD = 3;

async function printEasCliCommandAsync(): Promise<void> {
  const env = process.env;
  const { binPath, version } = await resolveEasCliAsync({
    channel: env.EXPO_STAGING || env.EXPO_LOCAL ? 'STAGING' : 'PRODUCTION',
    easCliDir: env[EAS_CLI_DIR_ENV],
    tarballBaseUrl: env[EAS_CLI_TARBALL_BASE_URL_ENV],
    env,
  });
  const command = binPath
    ? ['node', binPath]
    : ['NPM_CONFIG_MIN_RELEASE_AGE=0', 'npx', '-y', `eas-cli@${version ?? 'latest'}`];
  fs.writeFileSync(COMMAND_FD, command.join('\n'));
}

void printEasCliCommandAsync();
