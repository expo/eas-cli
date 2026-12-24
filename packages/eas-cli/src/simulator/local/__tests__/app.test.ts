import { getAppBundleIdentifierAsync } from '../../../run/ios/run';
import { simctlAsync } from '../../../run/ios/simctl';
import { installAndLaunchLocalAppAsync } from '../app';

jest.mock('../../../run/ios/run');
jest.mock('../../../run/ios/simctl');
jest.mock('../../../log');

describe(installAndLaunchLocalAppAsync, () => {
  beforeEach(() => {
    jest.resetAllMocks();
    jest.mocked(getAppBundleIdentifierAsync).mockResolvedValue('com.example.app');
  });

  it('approves the custom URL scheme on the session Simulator before it opens the URL', async () => {
    await installAndLaunchLocalAppAsync('ios', 'udid-1', '/tmp/MyApp.app', {
      launchArgs: ['-flag'],
      openUrl: 'myapp://home',
    });

    expect(jest.mocked(simctlAsync).mock.calls.map(([args]) => args)).toEqual([
      ['install', 'udid-1', '/tmp/MyApp.app'],
      ['launch', 'udid-1', 'com.example.app', '-flag'],
      [
        'spawn',
        'udid-1',
        'defaults',
        'write',
        'com.apple.launchservices.schemeapproval',
        'com.apple.CoreSimulator.CoreSimulatorBridge-->myapp',
        '-string',
        'com.example.app',
      ],
      ['openurl', 'udid-1', 'myapp://home'],
    ]);
  });

  it('opens the URL when the approval fails', async () => {
    jest.mocked(simctlAsync).mockImplementation(async args => {
      if (args[0] === 'spawn') {
        throw new Error('defaults failed');
      }
      return {} as Awaited<ReturnType<typeof simctlAsync>>;
    });

    await installAndLaunchLocalAppAsync('ios', 'udid-1', '/tmp/MyApp.app', {
      launchArgs: [],
      openUrl: 'myapp://home',
    });

    expect(simctlAsync).toHaveBeenLastCalledWith(['openurl', 'udid-1', 'myapp://home']);
  });
});
