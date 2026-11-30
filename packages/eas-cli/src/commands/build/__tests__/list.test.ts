import { type SpawnSyncReturns, spawnSync } from 'child_process';
import fs from 'fs';
import os from 'os';
import path from 'path';

const configLog = 'Loading the unlinked fixture project';

function runBuildList(...args: string[]): SpawnSyncReturns<string> {
  const projectDir = fs.mkdtempSync(path.join(os.tmpdir(), 'eas-build-list-'));
  try {
    fs.writeFileSync(path.join(projectDir, 'package.json'), JSON.stringify({ name: 'app' }));
    fs.writeFileSync(
      path.join(projectDir, 'app.config.js'),
      `console.log(${JSON.stringify(configLog)}); module.exports = { name: 'app', slug: 'app', sdkVersion: '56.0.0' };`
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
        ...args,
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
  const { error } = JSON.parse(result.stdout);
  expect(error).toMatchObject({
    errorCode: 'EAS_PROJECT_NOT_CONFIGURED',
    accountsWithProjectCreationPermission: ['creator'],
  });
  expect(error).not.toHaveProperty('accountName');
});

it('writes a JSON error when --simulator is passed without --platform ios', () => {
  const result = runBuildList('--simulator');
  expect(result.error).toBeUndefined();
  expect(result.status).toBe(1);
  expect(JSON.parse(result.stdout).error.message).toContain('--platform');
});
