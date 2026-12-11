import fs from 'fs-extra';

import { getMockOclifConfig } from '../../../__tests__/commands/utils';
import { runBuildAndSubmitAsync } from '../../../build/runBuildAndSubmit';
import { RequestedPlatform } from '../../../platform';
import { enableJsonOutput } from '../../../utils/json';
import Build from '../index';

jest.mock('fs-extra', () => ({
  pathExists: jest.fn(),
}));
jest.mock('../../../build/runBuildAndSubmit', () => ({
  runBuildAndSubmitAsync: jest.fn(),
}));
jest.mock('../../../build/simulatorsLaunchHint');
jest.mock('../../../log');
jest.mock('../../../utils/json');
jest.mock('../../../utils/statuspageService');

const mockRunBuildAndSubmitAsync = jest.mocked(runBuildAndSubmitAsync);

describe(Build, () => {
  const mockConfig = getMockOclifConfig();

  beforeEach(() => {
    jest.clearAllMocks();
    jest.mocked(fs.pathExists).mockImplementation(async () => false);
    mockRunBuildAndSubmitAsync.mockResolvedValue({ buildIds: [] });
  });

  function createCommand(argv: string[]): Build {
    const command = new Build(argv, mockConfig);
    jest.spyOn(command as any, 'getContextAsync').mockResolvedValue({
      loggedIn: { actor: {}, graphqlClient: {}, authenticationInfo: {} },
      getDynamicPrivateProjectConfigAsync: jest.fn(),
      projectDir: '/app',
      analytics: {},
      vcsClient: {},
      experimentation: {},
    });
    return command;
  }

  it('passes --skip-on-matching-fingerprint to the build', async () => {
    await createCommand([
      '-e',
      'production',
      '-p',
      'all',
      '--skip-on-matching-fingerprint',
      '--no-wait',
      '--json',
    ]).runAsync();

    expect(enableJsonOutput).toHaveBeenCalled();
    expect(mockRunBuildAndSubmitAsync).toHaveBeenCalledWith(
      expect.objectContaining({
        flags: expect.objectContaining({
          requestedPlatform: RequestedPlatform.All,
          profile: 'production',
          wait: false,
          json: true,
          nonInteractive: true,
          skipOnMatchingFingerprint: true,
        }),
      })
    );
  });

  it('does not skip builds by default', async () => {
    await createCommand(['-p', 'android', '--non-interactive']).runAsync();

    expect(mockRunBuildAndSubmitAsync).toHaveBeenCalledWith(
      expect.objectContaining({
        flags: expect.objectContaining({ skipOnMatchingFingerprint: false }),
      })
    );
  });

  it('rejects --skip-on-matching-fingerprint for local builds', async () => {
    await expect(
      createCommand([
        '-p',
        'android',
        '--non-interactive',
        '--local',
        '--skip-on-matching-fingerprint',
      ]).runAsync()
    ).rejects.toThrow('--skip-on-matching-fingerprint is not supported for local builds');
    expect(mockRunBuildAndSubmitAsync).not.toHaveBeenCalled();
  });
});
