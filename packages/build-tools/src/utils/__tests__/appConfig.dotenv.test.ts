import { bunyan } from '@expo/logger';
import { vol } from 'memfs';

import { readAppConfig } from '../appConfig';

jest.mock('../expoCli');

const { expoCommandAsync } = jest.requireMock('../expoCli') as {
  expoCommandAsync: jest.Mock;
};

const logger = { warn: jest.fn(), info: jest.fn(), error: jest.fn() } as unknown as bunyan;

// Keep one test here: the real `@expo/env` `get()` memoizes its first result per test file.
describe(readAppConfig, () => {
  it('passes PATH from the given env to expo CLI when a .env file exists', async () => {
    vol.fromJSON({ '/project/.env': 'FROM_DOTENV=true\n' });
    expoCommandAsync.mockResolvedValue({
      stdout: JSON.stringify({ exp: { name: 'test-app', slug: 'test-app' } }),
    });
    const env = { PATH: '/nvm/versions/node/v24.0.0/bin:/usr/bin' };

    await readAppConfig({ projectDir: '/project', env, logger, sdkVersion: '49.0.0' });

    expect(expoCommandAsync).toHaveBeenCalledWith('/project', expect.any(Array), {
      env: { ...env, FROM_DOTENV: 'true' },
    });
  });
});
