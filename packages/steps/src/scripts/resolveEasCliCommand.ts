import { getEasCliCommandAsync } from '../easCli/command';

async function printEasCliCommandAsync(): Promise<void> {
  const { args, env } = await getEasCliCommandAsync({ env: process.env });
  const envAssignments = Object.entries(env).map(([name, value]) => `${name}=${value}`);
  console.log([...envAssignments, ...args].join('\n'));
}

void printEasCliCommandAsync();
