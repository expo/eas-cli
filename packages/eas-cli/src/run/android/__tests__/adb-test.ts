import spawnAsync from '@expo/spawn-async';

import { waitForEmulatorToBeBootedAsync } from '../adb';

jest.mock('@expo/spawn-async');
jest.mock('../sdk', () => ({ getAndroidSdkRootAsync: async () => null }));
jest.mock('../../../log');

type SpawnResult = Awaited<ReturnType<typeof spawnAsync>>;

describe(waitForEmulatorToBeBootedAsync, () => {
  it('returns the emulator of the named AVD, not another running emulator', async () => {
    const avdNames: Record<string, string> = {
      'emulator-5554': 'pixel_9',
      'emulator-5556': 'pixel_tablet',
    };
    jest.mocked(spawnAsync).mockImplementation((async (_command: string, args: string[]) => {
      let stdout = '';
      if (args[0] === 'devices') {
        stdout =
          'List of devices attached\nemulator-5554 device transport_id:1\nemulator-5556 device transport_id:2\n';
      } else if (args.includes('avd')) {
        stdout = `${avdNames[args[1]]}\nOK\n`;
      } else if (args.includes('getprop')) {
        stdout = '1\n';
      }
      return { stdout, stderr: '' } as SpawnResult;
    }) as unknown as typeof spawnAsync);

    await expect(waitForEmulatorToBeBootedAsync('pixel_tablet', 1000, 1)).resolves.toEqual({
      pid: 'emulator-5556',
      name: 'pixel_tablet',
    });
  });

  it('times out while only another emulator runs', async () => {
    jest.mocked(spawnAsync).mockImplementation((async (_command: string, args: string[]) => {
      const stdout =
        args[0] === 'devices'
          ? 'List of devices attached\nemulator-5554 device transport_id:1\n'
          : args.includes('avd')
            ? 'pixel_9\nOK\n'
            : '1\n';
      return { stdout, stderr: '' } as SpawnResult;
    }) as unknown as typeof spawnAsync);

    await expect(waitForEmulatorToBeBootedAsync('pixel_tablet', 20, 1)).rejects.toThrow(
      'Timed out waiting for the Android emulator to start.'
    );
  });
});
