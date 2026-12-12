import { spawnSync } from 'child_process';
import fs from 'fs';
import os from 'os';
import path from 'path';

import { EAS_CLI_BUNDLE_DIR_ENV, EAS_CLI_CACHE_FILE_ENV } from '../easCli/envVars';
import { BIN_PATH } from '../utils/shell/bin';

const FAKE_NPX = `#!/usr/bin/env bash
echo "tool=npx"
echo "NPM_CONFIG_MIN_RELEASE_AGE=\${NPM_CONFIG_MIN_RELEASE_AGE-<unset>}"
for arg in "$@"; do
  echo "arg=$arg"
done
exit 3
`;

const FAKE_BUNDLED_EAS_CLI = `const path = require('path');
console.log('tool=' + path.basename(path.resolve(__dirname, '..')));
console.log('NPM_CONFIG_MIN_RELEASE_AGE=' + (process.env.NPM_CONFIG_MIN_RELEASE_AGE ?? '<unset>'));
for (const arg of process.argv.slice(2)) {
  console.log('arg=' + arg);
}
`;

const FAILING_FETCH = `globalThis.fetch = async () => {
  throw new Error('getaddrinfo ENOTFOUND raw.githubusercontent.com');
};
`;

describe('eas-cli', () => {
  let tempDir: string;
  let bundleDir: string;
  let cacheFile: string;

  beforeEach(() => {
    tempDir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'eas-cli-bin-')));
    fs.mkdirSync(path.join(tempDir, 'tools'));
    fs.writeFileSync(path.join(tempDir, 'tools', 'npx'), FAKE_NPX, { mode: 0o755 });
    fs.writeFileSync(path.join(tempDir, 'failing-fetch.js'), FAILING_FETCH);
    bundleDir = path.join(tempDir, 'eas-cli-bundle');
    installAlias('eas-cli-staging', '28.3.0');
    installAlias('eas-cli-production', '28.2.0');
    cacheFile = path.join(tempDir, 'eas-cli-resolution.json');
  });

  afterEach(() => {
    fs.rmSync(tempDir, { recursive: true, force: true });
  });

  function installAlias(alias: string, version: string): void {
    const packageDir = path.join(bundleDir, 'node_modules', alias);
    fs.mkdirSync(path.join(packageDir, 'bin'), { recursive: true });
    fs.writeFileSync(path.join(packageDir, 'package.json'), JSON.stringify({ version }));
    fs.writeFileSync(path.join(packageDir, 'bin', 'run'), FAKE_BUNDLED_EAS_CLI);
  }

  function runEasCli(
    args: string[],
    env: Record<string, string> = {}
  ): { status: number | null; lines: string[]; stderr: string } {
    const result = spawnSync(path.join(BIN_PATH, 'eas-cli'), args, {
      env: {
        PATH: `${path.join(tempDir, 'tools')}:${process.env.PATH}`,
        NODE_OPTIONS: `--require ${path.join(tempDir, 'failing-fetch.js')}`,
        [EAS_CLI_BUNDLE_DIR_ENV]: bundleDir,
        [EAS_CLI_CACHE_FILE_ENV]: cacheFile,
        ...env,
      },
      encoding: 'utf8',
    });
    return {
      status: result.status,
      lines: result.stdout.trim().split('\n'),
      stderr: result.stderr,
    };
  }

  it('runs the resolved bundled eas-cli with node', () => {
    fs.writeFileSync(
      cacheFile,
      JSON.stringify({
        easCli: {
          binPath: path.join(bundleDir, 'node_modules', 'eas-cli-production', 'bin', 'run'),
          version: '28.2.0',
        },
      })
    );

    const { status, lines, stderr } = runEasCli(['fingerprint:generate', '--json']);

    expect(status).toBe(0);
    expect(lines).toEqual([
      'tool=eas-cli-production',
      'NPM_CONFIG_MIN_RELEASE_AGE=<unset>',
      'arg=fingerprint:generate',
      'arg=--json',
    ]);
    expect(stderr).toBe('');
  });

  it('runs the resolved version with npx and exits with its exit code', () => {
    fs.writeFileSync(cacheFile, JSON.stringify({ easCli: { version: '28.2.0' } }));

    const { status, lines } = runEasCli(['deploy', '--prod']);

    expect(status).toBe(3);
    expect(lines).toEqual([
      'tool=npx',
      'NPM_CONFIG_MIN_RELEASE_AGE=0',
      'arg=-y',
      'arg=eas-cli@28.2.0',
      'arg=deploy',
      'arg=--prod',
    ]);
  });

  it('runs the bundled alias of the channel when the fetch fails', () => {
    const { status, lines } = runEasCli(['update'], { EXPO_STAGING: '1' });

    expect(status).toBe(0);
    expect(lines).toEqual([
      'tool=eas-cli-staging',
      'NPM_CONFIG_MIN_RELEASE_AGE=<unset>',
      'arg=update',
    ]);
  });

  it('fails without running anything when the resolution fails', () => {
    fs.writeFileSync(
      path.join(bundleDir, 'node_modules', 'eas-cli-production', 'package.json'),
      'not json'
    );

    const { status, lines } = runEasCli(['INJECTED=1']);

    expect(status).not.toBe(0);
    expect(lines).toEqual(['']);
  });

  it('passes arguments through unchanged', () => {
    fs.writeFileSync(cacheFile, JSON.stringify({ easCli: { version: '28.2.0' } }));

    const { lines } = runEasCli([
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
