import { ExpoConfig } from '@expo/config';
import { vol } from 'memfs';

import { Client as VcsClient } from '../../vcs/vcs';
import { findAppIconAsync, getAppIconSourceAsync } from '../appIcon';

jest.mock('fs');

const projectDir = '/app';
const baseExp = { name: 'My App', slug: 'my-app' };

const nativeIconSet = {
  '/app/ios/MyApp/Images.xcassets/AppIcon.appiconset/Contents.json': JSON.stringify({
    images: [{ filename: 'icon.png', size: '1024x1024', scale: '1x' }],
  }),
  '/app/ios/MyApp/Images.xcassets/AppIcon.appiconset/icon.png': 'native',
};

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

  it('uses a .icon file and the light variant of ios.icon', async () => {
    vol.fromJSON({ '/app/assets/app.icon/icon.json': '{}' });

    await expect(
      findAppIconAsync(projectDir, {
        ...baseExp,
        ios: { icon: { light: './assets/app.icon', dark: './assets/dark.icon' } },
      } as ExpoConfig)
    ).resolves.toEqual({ field: 'ios.icon', path: '/app/assets/app.icon', iconComposer: true });
  });

  it('uses the adaptive icon with its background', async () => {
    vol.fromJSON({ '/app/fg.png': 'fg', '/app/bg.png': 'bg' });

    await expect(
      findAppIconAsync(projectDir, {
        ...baseExp,
        android: { adaptiveIcon: { foregroundImage: './fg.png', backgroundImage: './bg.png' } },
      } as ExpoConfig)
    ).resolves.toEqual({
      field: 'android.adaptiveIcon',
      path: '/app/fg.png',
      adaptiveIcon: { backgroundImagePath: '/app/bg.png', backgroundColor: null },
    });
  });

  it('uses only PNG layers for an adaptive icon', async () => {
    vol.fromJSON({ '/app/fg.webp': 'fg', '/app/fg.png': 'fg', '/app/bg.jpg': 'bg' });

    await expect(
      findAppIconAsync(projectDir, {
        ...baseExp,
        android: { adaptiveIcon: { foregroundImage: './fg.webp' } },
      } as ExpoConfig)
    ).resolves.toBeNull();
    await expect(
      findAppIconAsync(projectDir, {
        ...baseExp,
        android: { adaptiveIcon: { foregroundImage: './fg.png', backgroundImage: './bg.jpg' } },
      } as ExpoConfig)
    ).resolves.toBeNull();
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

  it('searches the native projects only when the app config sets no icon', async () => {
    vol.fromJSON(nativeIconSet);

    await expect(findAppIconAsync(projectDir, baseExp as ExpoConfig)).resolves.toMatchObject({
      path: '/app/ios/MyApp/Images.xcassets/AppIcon.appiconset/icon.png',
    });
    await expect(
      findAppIconAsync(projectDir, { ...baseExp, icon: './missing.png' } as ExpoConfig)
    ).resolves.toBeNull();
  });

  it('does not search the native projects when the app config sets any icon field', async () => {
    vol.fromJSON(nativeIconSet);

    await expect(
      findAppIconAsync(projectDir, {
        ...baseExp,
        ios: { icon: { dark: './assets/dark.png' } },
      } as ExpoConfig)
    ).resolves.toBeNull();
  });

  it('uses the next native icon when builds leave one out', async () => {
    vol.fromJSON({
      ...nativeIconSet,
      '/app/android/app/src/main/AndroidManifest.xml': '<manifest><application/></manifest>',
      '/app/android/app/src/main/res/mipmap-mdpi/ic_launcher.png': 'android',
    });

    await expect(
      findAppIconAsync(projectDir, baseExp as ExpoConfig, {
        vcsClient: {
          getRootPathAsync: async () => '/app',
          isFileIgnoredAsync: async (filePath: string) => filePath.startsWith('ios/'),
        } as unknown as VcsClient,
      })
    ).resolves.toMatchObject({ path: '/app/android/app/src/main/res/mipmap-mdpi/ic_launcher.png' });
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

  it('changes the fingerprint when the adaptive icon background color changes', async () => {
    vol.fromJSON({ '/app/fg.png': 'fg' });
    const icon = (backgroundColor: string): Parameters<typeof getAppIconSourceAsync>[0] => ({
      field: 'android.adaptiveIcon',
      path: '/app/fg.png',
      adaptiveIcon: { backgroundImagePath: null, backgroundColor },
    });

    const red = await getAppIconSourceAsync(icon('#FF0000'));
    const blue = await getAppIconSourceAsync(icon('#0000FF'));

    expect(red?.sourceFiles).toEqual(blue?.sourceFiles);
    expect(red?.fingerprint).not.toEqual(blue?.fingerprint);
  });

  it('accepts a .icon file with 50 layer images', async () => {
    vol.fromJSON({
      '/app/app.icon/icon.json': '{}',
      ...Object.fromEntries(
        Array.from({ length: 50 }, (_, i) => [`/app/app.icon/Assets/layer-${i}.png`, `${i}`])
      ),
    });

    expect(
      (
        await getAppIconSourceAsync({
          field: 'ios.icon',
          path: '/app/app.icon',
          iconComposer: true,
        })
      )?.sourceFiles
    ).toHaveLength(50);
  });

  it('is null for a .icon file that expo.dev cannot accept', async () => {
    const icon = { field: 'ios.icon', path: '/app/app.icon', iconComposer: true as const };
    vol.fromJSON({ '/app/app.icon/icon.json': '{}' });
    await expect(getAppIconSourceAsync(icon)).resolves.toBeNull();

    vol.fromJSON(
      Object.fromEntries(
        Array.from({ length: 51 }, (_, i) => [`/app/app.icon/Assets/layer-${i}.png`, `${i}`])
      )
    );
    await expect(getAppIconSourceAsync(icon)).resolves.toBeNull();
  });

  it('changes the fingerprint of a .icon file when only icon.json changes', async () => {
    vol.fromJSON({ '/app/app.icon/icon.json': '{"a":1}', '/app/app.icon/Assets/logo.png': 'logo' });
    const icon = { field: 'ios.icon', path: '/app/app.icon', iconComposer: true as const };
    const before = await getAppIconSourceAsync(icon);

    vol.writeFileSync('/app/app.icon/icon.json', '{"a":2}');
    const after = await getAppIconSourceAsync(icon);

    expect(before?.sourceFiles).toEqual([
      { role: 'ICON_COMPOSER_ASSET', sha256: expect.stringMatching(/^[0-9a-f]{64}$/) },
    ]);
    expect(after?.sourceFiles).toEqual(before?.sourceFiles);
    expect(after?.fingerprint).not.toEqual(before?.fingerprint);
  });

  it('gives the same fingerprint for colors that draw the same', async () => {
    vol.fromJSON({ '/app/fg.png': 'fg' });
    const fingerprintOfAsync = async (backgroundColor: string | null): Promise<string> =>
      (
        await getAppIconSourceAsync({
          field: 'android.adaptiveIcon',
          path: '/app/fg.png',
          adaptiveIcon: { backgroundImagePath: null, backgroundColor },
        })
      )?.fingerprint ?? '';

    const white = await fingerprintOfAsync('#FFFFFF');
    await expect(fingerprintOfAsync('#fff')).resolves.toBe(white);
    await expect(fingerprintOfAsync(null)).resolves.toBe(white);
  });
});
