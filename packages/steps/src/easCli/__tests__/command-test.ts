import { getEasCliCommandAsync } from '../command';
import { resolveEasCliAsync } from '../resolver';

jest.mock('../resolver');

describe(getEasCliCommandAsync, () => {
  it('runs the bundled eas-cli with node', async () => {
    const binPath = '/worker/eas-cli-bundle/node_modules/eas-cli-production/bin/run';
    jest
      .mocked(resolveEasCliAsync)
      .mockResolvedValueOnce({ easCli: { binPath, version: '28.2.0' } });
    const env = { EXPO_STAGING: '1' };

    const command = await getEasCliCommandAsync({ env });

    expect(command).toEqual({ args: ['node', binPath], env: {} });
    expect(resolveEasCliAsync).toHaveBeenCalledWith({ env });
  });

  it('runs a version that is not bundled with npx and no minimum release age', async () => {
    jest.mocked(resolveEasCliAsync).mockResolvedValueOnce({ easCli: { version: '28.4.0' } });

    const command = await getEasCliCommandAsync({ env: {} });

    expect(command).toEqual({
      args: ['npx', '-y', 'eas-cli@28.4.0'],
      env: { NPM_CONFIG_MIN_RELEASE_AGE: '0' },
    });
  });
});
