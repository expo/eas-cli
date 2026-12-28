import { App, Build } from '@expo/apple-utils';

import { getIosStoreStatusAsync } from '../status';

jest.mock('@expo/apple-utils', () => ({
  ...jest.requireActual('@expo/apple-utils'),
  Build: { getAsync: jest.fn() },
}));

const context = {};

function createApp(): App {
  return {
    id: 'app-id',
    context,
    getLiveAppStoreVersionAsync: jest.fn().mockResolvedValue(null),
    getInReviewAppStoreVersionAsync: jest.fn().mockResolvedValue(null),
    getPendingReleaseAppStoreVersionAsync: jest.fn().mockResolvedValue(null),
  } as unknown as App;
}

function createBuild(buildNumber: number): Build {
  return {
    id: `build-${buildNumber}`,
    attributes: {
      version: String(buildNumber),
      uploadedDate: '2026-10-20T10:00:00-07:00',
      processingState: 'VALID',
      expired: false,
      preReleaseVersion: { attributes: { version: '1.2.0' } },
      buildBetaDetail: {
        attributes: {
          internalBuildState: 'IN_BETA_TESTING',
          externalBuildState: 'READY_FOR_BETA_SUBMISSION',
        },
      },
    },
  } as unknown as Build;
}

describe(getIosStoreStatusAsync, () => {
  it('fetches only the first page of the newest builds', async () => {
    jest.mocked(Build.getAsync).mockResolvedValueOnce([12, 11, 10, 9, 8].map(createBuild));

    const status = await getIosStoreStatusAsync(createApp(), []);

    expect(Build.getAsync).toHaveBeenCalledTimes(1);
    expect(Build.getAsync).toHaveBeenCalledWith(context, {
      query: {
        filter: { app: 'app-id' },
        sort: '-uploadedDate',
        limit: 5,
        includes: ['buildBetaDetail', 'preReleaseVersion'],
      },
      autoPaginate: false,
    });
    expect(status.testFlightBuilds.map(build => build.buildNumber)).toEqual([
      '12',
      '11',
      '10',
      '9',
      '8',
    ]);
    expect(status.testFlightBuilds[0]).toMatchObject({
      appVersion: '1.2.0',
      internalState: 'IN_BETA_TESTING',
      externalState: 'READY_FOR_BETA_SUBMISSION',
    });
  });
});
