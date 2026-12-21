import { readEasCliFallbacksAsync } from '@expo/steps';
import path from 'path';

import config from '../config';
import { reportEasCliFallbacksAsync } from '../easCli';
import Sentry from '../sentry';

jest.mock('../sentry', () => ({ capture: jest.fn() }));
jest.mock('@expo/steps', () => ({
  ...jest.requireActual('@expo/steps'),
  readEasCliFallbacksAsync: jest.fn(),
}));

describe(reportEasCliFallbacksAsync, () => {
  it('reports the fallbacks of the eas-cli resolution in the working directory', async () => {
    const fallbacks = { version: '28.6.0', ranFromTarball: false, reasons: ['fetch failed'] };
    jest.mocked(readEasCliFallbacksAsync).mockResolvedValue(fallbacks);

    await reportEasCliFallbacksAsync({ buildId: 'build-id' });

    expect(readEasCliFallbacksAsync).toHaveBeenCalledWith({
      easCliDir: path.join(config.workingdir, 'eas-cli'),
    });
    expect(Sentry.capture).toHaveBeenCalledWith('eas-cli resolution fell back', {
      level: 'warning',
      extras: { buildId: 'build-id', ...fallbacks },
    });
  });

  it('reports nothing when the resolution did not fall back', async () => {
    jest.mocked(readEasCliFallbacksAsync).mockResolvedValue(undefined);

    await reportEasCliFallbacksAsync({ buildId: 'build-id' });

    expect(Sentry.capture).not.toHaveBeenCalled();
  });
});
