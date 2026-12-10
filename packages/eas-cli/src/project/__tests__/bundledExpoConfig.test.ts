import { ConfigError } from '@expo/config';
import fs from 'fs/promises';
import os from 'os';
import path from 'path';

import { createOrModifyExpoConfigAsync, getPrivateExpoConfigAsync } from '../expoConfig';

jest.mock('../../utils/json', () => ({ isJsonOutputEnabled: () => true }));

it('applies project env after startup and finishes when app config leaves a timer running', async () => {
  const projectDir = await fs.mkdtemp(path.join(os.tmpdir(), 'eas-config-'));
  try {
    await fs.writeFile(path.join(projectDir, 'package.json'), '{}');
    await fs.writeFile(
      path.join(projectDir, 'app.config.js'),
      `setTimeout(() => process.exit(77), 1000);
       module.exports = { name: process.env.NODE_OPTIONS, slug: 'fixture', extra: { sample: 1n, hasPath: process.env.PATH !== undefined } };`
    );
    const env = { NODE_OPTIONS: '--eas-config-fixture', PATH: undefined };
    const config = await getPrivateExpoConfigAsync(projectDir, { env });
    expect(config.extra?.hasPath).toBe(false);
    expect(config.extra?.sample).toBe(1n);
    expect(config.name).toBe(env.NODE_OPTIONS);
  } finally {
    await fs.rm(projectDir, { recursive: true, force: true });
  }
});

it('evaluates dynamic config outside the CLI process when saving a project ID', async () => {
  const projectDir = await fs.mkdtemp(path.join(os.tmpdir(), 'eas-config-'));
  try {
    await fs.writeFile(path.join(projectDir, 'package.json'), '{}');
    await fs.writeFile(
      path.join(projectDir, 'app.config.js'),
      `if (process.pid === ${process.pid}) throw new Error('Evaluated in CLI process');
       require('fs').writeSync(1, 'config diagnostic\\n');
       module.exports = { name: 'Example', slug: 'example' };`
    );
    const result = await createOrModifyExpoConfigAsync(
      projectDir,
      { extra: { eas: { projectId: 'example' } } },
      { skipSDKVersionRequirement: true }
    );
    expect(result.type).toBe('warn');
  } finally {
    await fs.rm(projectDir, { recursive: true, force: true });
  }
});

it('preserves the missing Expo SDK error when modifying config in JSON mode', async () => {
  const projectDir = await fs.mkdtemp(path.join(os.tmpdir(), 'eas-config-'));
  try {
    await fs.writeFile(path.join(projectDir, 'package.json'), '{}');
    await fs.writeFile(
      path.join(projectDir, 'app.json'),
      '{"expo":{"name":"Example","slug":"example"}}'
    );
    const modification = createOrModifyExpoConfigAsync(projectDir, { owner: 'example' });
    await expect(modification).rejects.toBeInstanceOf(ConfigError);
    await expect(modification).rejects.toMatchObject({ code: 'MODULE_NOT_FOUND' });
  } finally {
    await fs.rm(projectDir, { recursive: true, force: true });
  }
});
