import fs from 'fs';

import { resolveEasCliAsync } from '../easCli/resolver';

const COMMAND_FD = 3;

async function printEasCliCommandAsync(): Promise<void> {
  const { binPath, version } = await resolveEasCliAsync({ env: process.env });
  const command = binPath
    ? ['node', binPath]
    : ['NPM_CONFIG_MIN_RELEASE_AGE=0', 'npx', '-y', `eas-cli@${version}`];
  fs.writeFileSync(COMMAND_FD, command.join('\n'));
}

void printEasCliCommandAsync();
