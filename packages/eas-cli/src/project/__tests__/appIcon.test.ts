import { ExpoConfig } from '@expo/config';
import { vol } from 'memfs';

import { Client as VcsClient } from '../../vcs/vcs';
import { findAppIconAsync, getAppIconSourceAsync } from '../appIcon';

jest.mock('fs');

const projectDir = '/app';
const baseExp = { name: 'My App', slug: 'my-app' };

beforeEach(() => {
  vol.reset();
});

describe(findAppIconAsync, () => {
  it('uses the first app config icon that is a file', async () => {
    vol.fromJSON({ '/app/assets/android.png': 'android' });

    await expect(
      findAppIconAsync(projectDir, {
        ...baseExp,
        icon: './assets/missing.png',
        ios: { icon: 'https://example.com/icon.png' },
        android: { icon: './assets/android.png' },
      } as ExpoConfig)
    ).resolves.toEqual({ field: 'android.icon', path: '/app/assets/android.png' });
  });

  it('uses the light variant of ios.icon', async () => {
    vol.fromJSON({ '/app/assets/light.png': 'light' });

    await expect(
      findAppIconAsync(projectDir, {
        ...baseExp,
        ios: { icon: { light: './assets/light.png', dark: './assets/dark.png' } },
      } as ExpoConfig)
    ).resolves.toEqual({ field: 'ios.icon', path: '/app/assets/light.png' });
  });

  it('skips ignored files', async () => {
    vol.fromJSON({ '/app/assets/icon.png': 'icon' });

    await expect(
      findAppIconAsync(projectDir, { ...baseExp, icon: './assets/icon.png' } as ExpoConfig, {
        vcsClient: {
          getRootPathAsync: async () => '/app',
          isFileIgnoredAsync: async () => true,
        } as unknown as VcsClient,
      })
    ).resolves.toBeNull();
  });

  it('uses icons outside the repository and icons whose ignore check fails', async () => {
    vol.fromJSON({ '/app/assets/icon.png': 'icon' });
    const exp = { ...baseExp, icon: './assets/icon.png' } as ExpoConfig;
    const expected = { field: 'icon', path: '/app/assets/icon.png' };

    await expect(
      findAppIconAsync(projectDir, exp, {
        vcsClient: {
          getRootPathAsync: async () => '/repo',
          isFileIgnoredAsync: async () => true,
        } as unknown as VcsClient,
      })
    ).resolves.toEqual(expected);
    await expect(
      findAppIconAsync(projectDir, exp, {
        vcsClient: {
          getRootPathAsync: async () => '/app',
          isFileIgnoredAsync: async () => {
            throw new Error('git failed');
          },
        } as unknown as VcsClient,
      })
    ).resolves.toEqual(expected);
  });
});

describe(getAppIconSourceAsync, () => {
  it('hashes the icon image', async () => {
    vol.fromJSON({ '/app/icon.png': 'icon' });

    await expect(getAppIconSourceAsync({ field: 'icon', path: '/app/icon.png' })).resolves.toEqual({
      // sha256 of "ICON:<sha256 of the file>"
      fingerprint: 'v1:afdf0fde4485d38614a4dee4e06bc57dc105d693f79c4966b8ea96601d7da98b',
      sourceFiles: [
        {
          role: 'ICON',
          // sha256 of "icon"
          sha256: 'c2d4b446a44ce54fab8e01150e24dd24f3d850c7c14dcfe31f6321341dd86874',
        },
      ],
    });
  });
});
