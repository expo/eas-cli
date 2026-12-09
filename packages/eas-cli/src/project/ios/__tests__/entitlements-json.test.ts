import { spawnSync } from 'child_process';
import fs from 'fs/promises';
import os from 'os';
import path from 'path';

it('keeps bundled iOS entitlement diagnostics off JSON stdout', async () => {
  const projectDir = await fs.mkdtemp(path.join(os.tmpdir(), 'eas-entitlements-'));
  try {
    await fs.writeFile(path.join(projectDir, 'package.json'), '{}');
    const autolinkingDir = path.join(projectDir, 'node_modules', 'expo-modules-autolinking');
    await fs.mkdir(autolinkingDir, { recursive: true });
    await fs.writeFile(
      path.join(autolinkingDir, 'exports.js'),
      'exports.resolveSearchPathsAsync = async () => []; exports.findModulesAsync = async () => ({});'
    );
    await fs.writeFile(
      path.join(projectDir, 'app.config.js'),
      `require('fs').writeSync(1, 'introspecting app config\\n');
       module.exports = { name: 'Example', slug: 'example', sdkVersion: '56.0.0',
         ios: { entitlements: { 'aps-environment': process.env.EXAMPLE_APS_ENV } } };`
    );
    const result = spawnSync(
      process.execPath,
      [
        '-r',
        require.resolve('ts-node/register/transpile-only'),
        '-e',
        `
        const { enableJsonOutput, printJsonOnlyOutput } = require('./src/utils/json');
        const { getManagedApplicationTargetEntitlementsAsync } = require('./src/project/ios/entitlements');
        const projectDir = process.argv[1];
        enableJsonOutput();
        getManagedApplicationTargetEntitlementsAsync(projectDir, { EXAMPLE_APS_ENV: 'development' }, {
          getRootPathAsync: async () => projectDir,
        }).then(printJsonOnlyOutput);
      `,
        projectDir,
      ],
      { cwd: path.resolve(__dirname, '../../../..'), encoding: 'utf8', timeout: 30000 }
    );
    expect(result.error).toBeUndefined();
    if (result.status !== 0) {
      throw new Error(result.stderr);
    }
    expect(JSON.parse(result.stdout)).toMatchObject({ 'aps-environment': 'development' });
    expect(result.stderr).toContain('introspecting app config');
  } finally {
    await fs.rm(projectDir, { recursive: true, force: true });
  }
}, 60_000);
