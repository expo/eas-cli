import { EAS_CLI_SCRIPT_PATH } from '@expo/steps';
import spawn, { SpawnOptions, SpawnResult } from '@expo/turtle-spawn';

async function probeEasdAsync(): Promise<boolean> {
  try {
    const result = await spawn('easd', ['--help'], {
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    return result.status === 0;
  } catch {
    return false;
  }
}

async function getEasCliExecutableAsync(): Promise<string> {
  if (process.env.ENVIRONMENT === 'development' && (await probeEasdAsync())) {
    return 'easd';
  }
  return EAS_CLI_SCRIPT_PATH;
}

export async function runEasCliCommand({
  args,
  options,
}: {
  args: string[];
  options: SpawnOptions;
}): Promise<SpawnResult> {
  return await spawn(await getEasCliExecutableAsync(), args, options);
}
