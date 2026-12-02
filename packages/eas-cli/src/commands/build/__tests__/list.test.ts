import { type SpawnSyncReturns, spawnSync } from 'child_process';
import fs from 'fs';
import os from 'os';
import path from 'path';

import { getMockOclifConfig } from '../../../__tests__/commands/utils';
import BuildList from '../list';

const configLog = 'Loading the unlinked fixture project';
const configFdWrite = 'Writing to fd 1 from the app config';
const configChildLog = 'Printing from a child that inherits stdout';

function runBuildList(): SpawnSyncReturns<string> {
  const projectDir = fs.mkdtempSync(path.join(os.tmpdir(), 'eas-build-list-'));
  try {
    fs.writeFileSync(path.join(projectDir, 'package.json'), JSON.stringify({ name: 'app' }));
    fs.writeFileSync(
      path.join(projectDir, 'app.config.js'),
      [
        `console.log(${JSON.stringify(configLog)});`,
        `require('fs').writeSync(1, ${JSON.stringify(`${configFdWrite}\n`)});`,
        `require('child_process').execFileSync(process.execPath, ['-e', ${JSON.stringify(`console.log(${JSON.stringify(configChildLog)})`)}], { stdio: 'inherit' });`,
        `module.exports = { name: 'app', slug: 'app', sdkVersion: '56.0.0' };`,
      ].join('\n')
    );
    // A fresh update-check cache keeps oclif from spawning a registry request in the fixture.
    fs.writeFileSync(path.join(projectDir, 'version'), '{}');
    return spawnSync(
      process.execPath,
      [
        '--require',
        require.resolve('../../../../jest/unlinkedProject.cjs'),
        path.resolve(__dirname, '../../../../bin/dev'),
        'build:list',
        '--json',
      ],
      {
        cwd: projectDir,
        env: {
          PATH: process.env.PATH,
          HOME: projectDir,
          USERPROFILE: projectDir,
          EXPO_TOKEN: 'fixture-token',
          EAS_NO_VCS: '1',
          EAS_PROJECT_ROOT: projectDir,
          EAS_CACHE_DIR: projectDir,
          EXPO_LOCAL: '1',
          EXPO_NO_TELEMETRY: '1',
          CI: '1',
          NO_COLOR: '1',
        },
        timeout: 60000,
        encoding: 'utf8',
      }
    );
  } finally {
    fs.rmSync(projectDir, { recursive: true, force: true });
  }
}

it('writes unlinked project details to stdout for build:list --json', () => {
  const result = runBuildList();
  expect(result.error).toBeUndefined();
  expect(result.status).toBe(1);
  expect(result.stderr).toContain('eas init --id');
  expect(result.stderr).toContain(configLog);
  expect(result.stderr).toContain(configFdWrite);
  expect(result.stderr).toContain(configChildLog);
  const { error } = JSON.parse(result.stdout);
  expect(error).toMatchObject({
    errorCode: 'EAS_PROJECT_NOT_CONFIGURED',
    accountsWithProjectCreationPermission: ['creator'],
  });
  expect(error).not.toHaveProperty('accountName');
});

it('rejects --simulator without --platform ios before fetching builds', async () => {
  const command = new BuildList(['--json', '--simulator'], getMockOclifConfig());
  await expect(command.runAsync()).rejects.toThrow('--platform');
});
