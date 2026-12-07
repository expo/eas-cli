import { Env } from '@expo/eas-build-job';

import { resolveEasCliAsync } from './resolver';

export interface EasCliCommand {
  args: string[];
  env: Env;
}

export async function getEasCliCommandAsync({ env }: { env: Env }): Promise<EasCliCommand> {
  const { easCli } = await resolveEasCliAsync({ env });
  if (easCli.binPath) {
    return { args: ['node', easCli.binPath], env: {} };
  }
  return {
    args: ['npx', '-y', `eas-cli@${easCli.version}`],
    env: { NPM_CONFIG_MIN_RELEASE_AGE: '0' },
  };
}
