import { vol } from 'memfs';

import { findNativeProjectIconsAsync } from '../nativeProjectIcon';

jest.mock('fs');

const projectDir = '/app';

/** A project.pbxproj with one build configuration for each name, as Xcode writes it. */
function pbxproj(appIconNameByConfiguration: Record<string, string>): string {
  return Object.entries(appIconNameByConfiguration)
    .map(
      ([configuration, appIconName]) => `
		13B07F941A680F5B00A75B9A /* ${configuration} */ = {
			isa = XCBuildConfiguration;
			buildSettings = {
				ASSETCATALOG_COMPILER_APPICON_NAME = ${appIconName};
				INFOPLIST_FILE = MyApp/Info.plist;
			};
			name = ${configuration};
		};`
    )
    .join('\n');
}

function iconSetContents(filename = 'icon.png'): string {
  return JSON.stringify({
    images: [
      { filename: 'small.png', size: '60x60', scale: '2x' },
      { filename, size: '1024x1024', scale: '1x' },
    ],
    info: { author: 'xcode', version: 1 },
  });
}

beforeEach(() => {
  vol.reset();
});

describe('Xcode projects', () => {
  it('finds the largest image of the app icon set of a project at the root', async () => {
    vol.fromJSON({
      '/app/MyApp.xcodeproj/project.pbxproj': pbxproj({ Debug: 'AppIcon', Release: 'AppIcon' }),
      '/app/MyApp/Assets.xcassets/AppIcon.appiconset/Contents.json': iconSetContents(),
      '/app/MyApp/Assets.xcassets/AppIcon.appiconset/small.png': 'png',
      '/app/MyApp/Assets.xcassets/AppIcon.appiconset/icon.png': 'png',
    });

    await expect(findNativeProjectIconsAsync(projectDir)).resolves.toEqual([
      {
        field: 'MyApp/Assets.xcassets/AppIcon.appiconset/icon.png',
        path: '/app/MyApp/Assets.xcassets/AppIcon.appiconset/icon.png',
      },
    ]);
  });

  it('uses the icon set that the Xcode project names, not other icon sets', async () => {
    vol.fromJSON({
      '/app/ios/MyApp.xcodeproj/project.pbxproj': pbxproj({ Release: '"BrandIcon"' }),
      '/app/ios/MyApp/Images.xcassets/AppIcon.appiconset/Contents.json': iconSetContents(),
      '/app/ios/MyApp/Images.xcassets/AppIcon.appiconset/icon.png': 'png',
      '/app/ios/MyApp/Images.xcassets/BrandIcon.appiconset/Contents.json': iconSetContents(),
      '/app/ios/MyApp/Images.xcassets/BrandIcon.appiconset/icon.png': 'png',
    });

    await expect(findNativeProjectIconsAsync(projectDir)).resolves.toMatchObject([
      { path: '/app/ios/MyApp/Images.xcassets/BrandIcon.appiconset/icon.png' },
    ]);
  });

  it('puts the Release icon before the icons of other build configurations', async () => {
    vol.fromJSON({
      '/app/MyApp.xcodeproj/project.pbxproj': pbxproj({ Debug: 'AppIcon-Dev', Release: 'AppIcon' }),
      '/app/MyApp/Assets.xcassets/AppIcon-Dev.appiconset/Contents.json': iconSetContents(),
      '/app/MyApp/Assets.xcassets/AppIcon-Dev.appiconset/icon.png': 'png',
      '/app/MyApp/Assets.xcassets/AppIcon.appiconset/Contents.json': iconSetContents(),
      '/app/MyApp/Assets.xcassets/AppIcon.appiconset/icon.png': 'png',
    });

    await expect(findNativeProjectIconsAsync(projectDir)).resolves.toMatchObject([
      { path: '/app/MyApp/Assets.xcassets/AppIcon.appiconset/icon.png' },
      { path: '/app/MyApp/Assets.xcassets/AppIcon-Dev.appiconset/icon.png' },
    ]);
  });

  it('reads build settings with braces in their values', async () => {
    const release = `
		13B07F951A680F5B00A75B9A /* Release */ = {
			isa = XCBuildConfiguration;
			buildSettings = {
				ASSETCATALOG_COMPILER_APPICON_NAME = AppIcon;
				HEADER_SEARCH_PATHS = "\${PODS_ROOT}/Headers/Public";
			};
			name = Release;
		};`;
    vol.fromJSON({
      '/app/MyApp.xcodeproj/project.pbxproj': pbxproj({ Debug: 'AppIcon-Dev' }) + release,
      '/app/MyApp/Assets.xcassets/AppIcon-Dev.appiconset/Contents.json': iconSetContents(),
      '/app/MyApp/Assets.xcassets/AppIcon-Dev.appiconset/icon.png': 'png',
      '/app/MyApp/Assets.xcassets/AppIcon.appiconset/Contents.json': iconSetContents(),
      '/app/MyApp/Assets.xcassets/AppIcon.appiconset/icon.png': 'png',
    });

    await expect(findNativeProjectIconsAsync(projectDir)).resolves.toMatchObject([
      { path: '/app/MyApp/Assets.xcassets/AppIcon.appiconset/icon.png' },
      { path: '/app/MyApp/Assets.xcassets/AppIcon-Dev.appiconset/icon.png' },
    ]);
  });

  it('uses AppIcon when the app icon name is a build setting variable', async () => {
    vol.fromJSON({
      '/app/MyApp.xcodeproj/project.pbxproj': pbxproj({
        Debug: '"${APP_ICON_NAME}"',
        Release: '"$(APP_ICON_NAME)"',
      }),
      '/app/MyApp/Assets.xcassets/AppIcon.appiconset/Contents.json': iconSetContents(),
      '/app/MyApp/Assets.xcassets/AppIcon.appiconset/icon.png': 'png',
    });

    await expect(findNativeProjectIconsAsync(projectDir)).resolves.toMatchObject([
      { path: '/app/MyApp/Assets.xcassets/AppIcon.appiconset/icon.png' },
    ]);
  });

  it('stops when the signal aborts', async () => {
    vol.fromJSON({ '/app/MyApp.xcodeproj/project.pbxproj': pbxproj({ Release: 'AppIcon' }) });
    const controller = new AbortController();
    controller.abort();

    await expect(
      findNativeProjectIconsAsync(projectDir, { signal: controller.signal })
    ).rejects.toThrow();
  });

  it('puts an Xcode .icon file before the icon set', async () => {
    vol.fromJSON({
      '/app/MyApp.xcodeproj/project.pbxproj': pbxproj({ Debug: 'AppIcon', Release: 'AppIcon' }),
      '/app/MyApp/AppIcon.icon/icon.json': '{}',
      '/app/MyApp/Assets.xcassets/AppIcon.appiconset/Contents.json': iconSetContents(),
      '/app/MyApp/Assets.xcassets/AppIcon.appiconset/icon.png': 'png',
    });

    await expect(findNativeProjectIconsAsync(projectDir)).resolves.toEqual([
      { field: 'MyApp/AppIcon.icon', path: '/app/MyApp/AppIcon.icon', iconComposer: true },
      expect.objectContaining({ path: '/app/MyApp/Assets.xcassets/AppIcon.appiconset/icon.png' }),
    ]);
  });

  it('does not search dependencies', async () => {
    vol.fromJSON({
      '/app/node_modules/lib/Assets.xcassets/AppIcon.appiconset/Contents.json': iconSetContents(),
      '/app/node_modules/lib/Assets.xcassets/AppIcon.appiconset/icon.png': 'png',
      '/app/ios/Pods/Lib/Assets.xcassets/AppIcon.appiconset/Contents.json': iconSetContents(),
      '/app/ios/Pods/Lib/Assets.xcassets/AppIcon.appiconset/icon.png': 'png',
    });

    await expect(findNativeProjectIconsAsync(projectDir)).resolves.toEqual([]);
  });
});

describe('Gradle projects', () => {
  it('finds the icon that the manifest of an app at the project root names', async () => {
    vol.fromJSON({
      '/app/app/build.gradle.kts': 'plugins { alias(libs.plugins.android.application) }',
      '/app/app/src/main/AndroidManifest.xml':
        '<manifest><application android:label="My App" android:icon="@mipmap/brand_icon"></application></manifest>',
      '/app/app/src/main/res/mipmap-hdpi/brand_icon.webp': 'webp',
      '/app/app/src/main/res/mipmap-xxhdpi/brand_icon.webp': 'webp',
      '/app/app/src/main/res/mipmap-xxxhdpi/ic_launcher.webp': 'webp',
    });

    await expect(findNativeProjectIconsAsync(projectDir)).resolves.toEqual([
      {
        field: 'app/src/main/res/mipmap-xxhdpi/brand_icon.webp',
        path: '/app/app/src/main/res/mipmap-xxhdpi/brand_icon.webp',
      },
    ]);
  });

  it('prefers the Play Store icon from Android Studio and puts app modules first', async () => {
    vol.fromJSON({
      '/app/android/library/build.gradle': "apply plugin: 'com.android.library'",
      '/app/android/library/src/main/AndroidManifest.xml':
        '<manifest><application android:icon="@mipmap/ic_launcher"/></manifest>',
      '/app/android/library/src/main/res/mipmap-mdpi/ic_launcher.png': 'png',
      '/app/android/mobile/build.gradle': "apply plugin: 'com.android.application'",
      '/app/android/mobile/src/main/AndroidManifest.xml':
        '<manifest><application android:icon="@mipmap/ic_launcher"/></manifest>',
      '/app/android/mobile/src/main/ic_launcher-playstore.png': 'png',
      '/app/android/mobile/src/main/res/mipmap-xxxhdpi/ic_launcher.webp': 'webp',
    });

    await expect(findNativeProjectIconsAsync(projectDir)).resolves.toMatchObject([
      { path: '/app/android/mobile/src/main/ic_launcher-playstore.png' },
      { path: '/app/android/library/src/main/res/mipmap-mdpi/ic_launcher.png' },
    ]);
  });

  it('resolves an android:icon placeholder from the Gradle build file', async () => {
    vol.fromJSON({
      '/app/android/app/build.gradle':
        'android { defaultConfig { manifestPlaceholders = [appIcon: "@mipmap/brand_icon"] } }',
      '/app/android/app/src/main/AndroidManifest.xml':
        '<manifest><application android:icon="${appIcon}"/></manifest>',
      '/app/android/app/src/main/res/mipmap-xxhdpi/brand_icon.png': 'png',
    });

    await expect(findNativeProjectIconsAsync(projectDir)).resolves.toMatchObject([
      { path: '/app/android/app/src/main/res/mipmap-xxhdpi/brand_icon.png' },
    ]);
  });

  it('uses ic_launcher when the manifest names no icon', async () => {
    vol.fromJSON({
      '/app/android/app/src/main/AndroidManifest.xml': '<manifest><application/></manifest>',
      '/app/android/app/src/main/res/mipmap-mdpi/ic_launcher.png': 'png',
    });

    await expect(findNativeProjectIconsAsync(projectDir)).resolves.toMatchObject([
      { path: '/app/android/app/src/main/res/mipmap-mdpi/ic_launcher.png' },
    ]);
  });
});
