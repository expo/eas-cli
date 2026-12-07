import { resolveEasCliAsync } from '../easCli/resolver';

async function printEasCliCommandAsync(): Promise<void> {
  const { binPath, version } = await resolveEasCliAsync({ env: process.env });
  const command = binPath
    ? ['node', binPath]
    : ['NPM_CONFIG_MIN_RELEASE_AGE=0', 'npx', '-y', `eas-cli@${version}`];
  console.log(command.join('\n'));
}

void printEasCliCommandAsync();
