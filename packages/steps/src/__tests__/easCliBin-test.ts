import spawnAsync, { SpawnResult } from '@expo/spawn-async';
import fs from 'fs';
import os from 'os';
import path from 'path';

import {
  EAS_CLI_BIN_PATH_IN_TARBALL,
  FAKE_NPM,
  FileServer,
  createNodeModulesTarball,
  startFileServerAsync,
} from './utils/easCliTarball';
import { EAS_CLI_DIR_ENV, EAS_CLI_TARBALL_BASE_URL_ENV } from '../easCli/envVars';
import { BIN_PATH } from '../utils/shell/bin';

const FAKE_NPX = `#!/usr/bin/env bash
echo "tool=npx"
echo "NPM_CONFIG_MIN_RELEASE_AGE=\${NPM_CONFIG_MIN_RELEASE_AGE-<unset>}"
for arg in "$@"; do
  echo "arg=$arg"
done
exit 3
`;

const FAKE_EAS_CLI = `console.log('tool=eas-cli');
console.log('NPM_CONFIG_MIN_RELEASE_AGE=' + (process.env.NPM_CONFIG_MIN_RELEASE_AGE ?? '<unset>'));
for (const arg of process.argv.slice(2)) {
  console.log('arg=' + arg);
}
`;

const FAKE_CLI_VERSIONS_FETCH = `const realFetch = globalThis.fetch;
globalThis.fetch = async (url, init) => {
  if (String(url).startsWith('https://raw.githubusercontent.com/')) {
    if (!process.env.FAKE_CLI_VERSIONS) {
      throw new Error('getaddrinfo ENOTFOUND raw.githubusercontent.com');
    }
    return new Response(process.env.FAKE_CLI_VERSIONS);
  }
  return await realFetch(url, init);
};
`;

describe('eas-cli', () => {
  let tempDir: string;
  let easCliDir: string;
  let server: FileServer;

  beforeEach(async () => {
    tempDir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'eas-cli-bin-')));
    fs.mkdirSync(path.join(tempDir, 'tools'));
    fs.writeFileSync(path.join(tempDir, 'tools', 'npx'), FAKE_NPX, { mode: 0o755 });
    fs.writeFileSync(path.join(tempDir, 'tools', 'npm'), FAKE_NPM, { mode: 0o755 });
    fs.writeFileSync(path.join(tempDir, 'fake-cli-versions-fetch.js'), FAKE_CLI_VERSIONS_FETCH);
    easCliDir = path.join(tempDir, 'eas-cli');
    server = await startFileServerAsync();
  });

  afterEach(async () => {
    await server.closeAsync();
    fs.rmSync(tempDir, { recursive: true, force: true });
  });

  function writeResolution(resolution: object): void {
    fs.mkdirSync(easCliDir, { recursive: true });
    fs.writeFileSync(path.join(easCliDir, 'resolution.json'), JSON.stringify(resolution));
  }

  async function runEasCliAsync(
    args: string[],
    env: Record<string, string> = {}
  ): Promise<{ status: number | null; lines: string[]; stderr: string }> {
    const result = await spawnAsync(path.join(BIN_PATH, 'eas-cli'), args, {
      env: {
        PATH: `${path.join(tempDir, 'tools')}:${process.env.PATH}`,
        NODE_OPTIONS: `--require ${path.join(tempDir, 'fake-cli-versions-fetch.js')}`,
        [EAS_CLI_DIR_ENV]: easCliDir,
        [EAS_CLI_TARBALL_BASE_URL_ENV]: server.baseUrl,
        ...env,
      },
    }).catch((error: SpawnResult) => error);
    return {
      status: result.status,
      lines: result.stdout.trim().split('\n'),
      stderr: result.stderr,
    };
  }

  it('downloads the eas-cli tarball on the first call and runs it with node', async () => {
    server.files.set(
      '/eas-cli/eas-cli-28.3.1.tar.gz',
      createNodeModulesTarball({
        workDir: tempDir,
        files: { [EAS_CLI_BIN_PATH_IN_TARBALL]: FAKE_EAS_CLI },
      })
    );

    const { status, lines, stderr } = await runEasCliAsync(['fingerprint:generate', '--json'], {
      FAKE_CLI_VERSIONS: JSON.stringify({ STAGING: '28.4.0', PRODUCTION: '28.3.1' }),
    });

    expect(status).toBe(0);
    expect(lines).toEqual([
      'tool=eas-cli',
      'NPM_CONFIG_MIN_RELEASE_AGE=<unset>',
      'arg=fingerprint:generate',
      'arg=--json',
    ]);
    expect(stderr).toBe('');
    expect(server.requestedPaths).toEqual(['/eas-cli/eas-cli-28.3.1.tar.gz']);
  });

  it('runs the resolved version with npx and exits with its exit code', async () => {
    writeResolution({ version: '28.3.1' });

    const { status, lines } = await runEasCliAsync(['deploy', '--prod']);

    expect(status).toBe(3);
    expect(lines).toEqual([
      'tool=npx',
      'NPM_CONFIG_MIN_RELEASE_AGE=0',
      'arg=-y',
      'arg=eas-cli@28.3.1',
      'arg=deploy',
      'arg=--prod',
    ]);
  });

  it('runs the version that latest points to with npx when cli-versions.json cannot be fetched', async () => {
    const { status, lines } = await runEasCliAsync(['update'], { FAKE_LATEST_VERSION: '28.6.0' });

    expect(status).toBe(3);
    expect(lines).toEqual([
      'tool=npx',
      'NPM_CONFIG_MIN_RELEASE_AGE=0',
      'arg=-y',
      'arg=eas-cli@28.6.0',
      'arg=update',
    ]);
  });

  it('fails without running anything when the resolution fails', async () => {
    const failingPreload = path.join(tempDir, 'failing-preload.js');
    fs.writeFileSync(failingPreload, "throw new Error('resolution failed');\n");

    const { status, lines } = await runEasCliAsync(['INJECTED=1'], {
      NODE_OPTIONS: `--require ${failingPreload}`,
    });

    expect(status).not.toBe(0);
    expect(lines).toEqual(['']);
  });

  it('keeps stdout output from NODE_OPTIONS preloads out of the eas-cli command', async () => {
    writeResolution({ version: '28.3.1' });
    const loggingPreload = path.join(tempDir, 'logging-preload.js');
    fs.writeFileSync(loggingPreload, "console.log('preload log');\n");

    const { status, lines, stderr } = await runEasCliAsync(['deploy'], {
      NODE_OPTIONS: `--require ${loggingPreload}`,
    });

    expect(status).toBe(3);
    expect(lines).toEqual([
      'tool=npx',
      'NPM_CONFIG_MIN_RELEASE_AGE=0',
      'arg=-y',
      'arg=eas-cli@28.3.1',
      'arg=deploy',
    ]);
    expect(stderr).toContain('preload log');
  });

  it('passes arguments through unchanged', async () => {
    writeResolution({ version: '28.3.1' });

    const { lines } = await runEasCliAsync([
      'update',
      '--message',
      'fix the "login" screen',
      '--branch',
      '',
      '*',
    ]);

    expect(lines.slice(4)).toEqual([
      'arg=update',
      'arg=--message',
      'arg=fix the "login" screen',
      'arg=--branch',
      'arg=',
      'arg=*',
    ]);
  });
});
