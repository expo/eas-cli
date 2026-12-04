import { vol } from 'memfs';
import path from 'path';

import pick from '../../../utils/expodash/pick';
import { getAppBuildGradleAsync, parseGradleCommand, resolveConfigValue } from '../gradleUtils';

const fsReal = jest.requireActual('fs');

jest.mock('fs');

describe(getAppBuildGradleAsync, () => {
  afterEach(() => {
    vol.reset();
  });

  test('parsing build.gradle from managed template', async () => {
    vol.fromJSON(
      {
        'android/app/build.gradle': await fsReal.promises.readFile(
          path.join(__dirname, 'fixtures/build.gradle'),
          'utf-8'
        ),
      },
      '/test'
    );
    const buildGradle = await getAppBuildGradleAsync('/test');
    expect(
      pick(buildGradle?.android ?? {}, ['defaultConfig', 'flavorDimensions', 'productFlavors'])
    ).toEqual({
      defaultConfig: {
        applicationId: 'com.helloworld',
        minSdkVersion: 'rootProject.ext.minSdkVersion',
        targetSdkVersion: 'rootProject.ext.targetSdkVersion',
        versionCode: '1',
        versionName: '1.0',
      },
    });
  });

  test('parsing build gradle with empty single line comment', async () => {
    vol.fromJSON(
      {
        'android/app/build.gradle': await fsReal.promises.readFile(
          path.join(__dirname, 'fixtures/empty-single-line-comment-in-build.gradle'),
          'utf-8'
        ),
      },
      '/test'
    );
    const buildGradle = await getAppBuildGradleAsync('/test');
    expect(
      pick(buildGradle?.android ?? {}, ['defaultConfig', 'flavorDimensions', 'productFlavors'])
    ).toEqual({
      defaultConfig: {
        applicationId: 'com.helloworld',
        minSdkVersion: 'rootProject.ext.minSdkVersion',
        targetSdkVersion: 'rootProject.ext.targetSdkVersion',
        versionCode: '1',
        versionName: '1.0',
      },
    });
  });

  test('parsing build.gradle with comments after values', async () => {
    vol.fromJSON(
      {
        'android/app/build.gradle': await fsReal.promises.readFile(
          path.join(__dirname, 'fixtures/comments-after-values-build.gradle'),
          'utf-8'
        ),
      },
      '/test'
    );
    const buildGradle = await getAppBuildGradleAsync('/test');
    expect(
      pick(buildGradle?.android ?? {}, ['defaultConfig', 'flavorDimensions', 'productFlavors'])
    ).toEqual({
      defaultConfig: {
        applicationId: 'com.helloworld',
        versionCode: '7',
        versionName: '1.0',
      },
      flavorDimensions: 'env',
      productFlavors: {
        staging: {
          applicationId: 'com.helloworld.staging',
          versionCode: '8',
        },
        production: {
          versionName: '2.0',
        },
      },
    });
  });

  test('parsing build.gradle with braces in comments, strings and slashy strings', async () => {
    vol.fromJSON(
      {
        'android/app/build.gradle': await fsReal.promises.readFile(
          path.join(__dirname, 'fixtures/braces-in-comments-and-strings-build.gradle'),
          'utf-8'
        ),
      },
      '/test'
    );
    const buildGradle = await getAppBuildGradleAsync('/test');
    expect(
      pick(buildGradle?.android ?? {}, ['defaultConfig', 'flavorDimensions', 'productFlavors'])
    ).toEqual({
      defaultConfig: {
        applicationId: 'com.helloworld',
        versionCode: '7',
        versionName: '1.0',
      },
      flavorDimensions: 'env',
      productFlavors: {
        staging: {
          applicationId: 'com.helloworld.staging',
          versionCode: '8',
        },
        production: {
          versionName: '2.0',
        },
      },
    });
  });

  test('parsing multiflavor build.gradle', async () => {
    vol.fromJSON(
      {
        'android/app/build.gradle': await fsReal.promises.readFile(
          path.join(__dirname, 'fixtures/multiflavor-build.gradle'),
          'utf-8'
        ),
      },
      '/test'
    );
    const buildGradle = await getAppBuildGradleAsync('/test');
    expect(
      pick(buildGradle?.android ?? {}, ['defaultConfig', 'flavorDimensions', 'productFlavors'])
    ).toEqual({
      defaultConfig: {
        applicationId: 'com.testapp',
        minSdkVersion: 'rootProject.ext.minSdkVersion',
        targetSdkVersion: 'rootProject.ext.targetSdkVersion',
        versionCode: '1',
        versionName: '1.0',
      },
      productFlavors: {
        abc: {
          applicationId: 'wefewf.wefew.abc',
          versionCode: '123',
        },
        efg: {
          applicationId: 'wefewf.wefew.efg',
          versionCode: '124',
        },
      },
    });
  });

  test('parsing build.gradle with flavor dimensions', async () => {
    vol.fromJSON(
      {
        'android/app/build.gradle': await fsReal.promises.readFile(
          path.join(__dirname, 'fixtures/multiflavor-with-dimensions-build.gradle'),
          'utf-8'
        ),
      },
      '/test'
    );
    const buildGradle = await getAppBuildGradleAsync('/test');
    expect(
      pick(buildGradle?.android ?? {}, ['defaultConfig', 'flavorDimensions', 'productFlavors'])
    ).toEqual({
      defaultConfig: {
        applicationId: 'com.testapp',
        minSdkVersion: 'rootProject.ext.minSdkVersion',
        targetSdkVersion: 'rootProject.ext.targetSdkVersion',
        versionCode: '1',
        versionName: '1.0',
      },
      flavorDimensions: '"api", "mode"',
      productFlavors: {
        abc: {
          applicationId: 'wefewf.wefew.abc',
          versionCode: '123',
          dimension: 'api',
        },
        efg: {
          applicationId: 'wefewf.wefew.efg',
          versionCode: '124',
          dimension: 'mode',
        },
      },
    });
  });

  test('parsing build.gradle with flavor dimensions as array', async () => {
    vol.fromJSON(
      {
        'android/app/build.gradle': await fsReal.promises.readFile(
          path.join(__dirname, 'fixtures/multiflavor-with-dimensions-array-build.gradle'),
          'utf-8'
        ),
      },
      '/test'
    );
    const buildGradle = await getAppBuildGradleAsync('/test');
    expect(
      pick(buildGradle?.android ?? {}, ['defaultConfig', 'flavorDimensions', 'productFlavors'])
    ).toEqual({
      defaultConfig: {
        applicationId: 'com.testapp',
        minSdkVersion: 'rootProject.ext.minSdkVersion',
        targetSdkVersion: 'rootProject.ext.targetSdkVersion',
        versionCode: '1',
        versionName: '1.0',
      },
      flavorDimensions: ['version'],
      productFlavors: {
        development: {
          applicationId: 'com.amanhimself.multiflavor',
          dimension: 'version',
        },
        production: {
          applicationId: 'com.amanhimself.multiflavor.dark',
          dimension: 'version',
        },
      },
    });
  });
});

describe(parseGradleCommand, () => {
  test('parsing :app:bundleRelease', async () => {
    const result = parseGradleCommand(':app:bundleRelease', {});
    expect(result).toEqual({ moduleName: 'app', buildType: 'release' });
  });
  test('parsing :app:buildExampleDebug', async () => {
    const result = parseGradleCommand(':app:buildExampleRelease', {
      android: { productFlavors: { example: {} } },
    });
    expect(result).toEqual({ moduleName: 'app', flavor: 'example', buildType: 'release' });
  });
  test('parsing :app:buildExampleStage', async () => {
    const result = parseGradleCommand(':app:buildExampleStage', {
      android: { productFlavors: { example: {} } },
    });
    expect(result).toEqual({ moduleName: 'app', flavor: 'example', buildType: 'stage' });
  });
  test('parsing :app:buildExampleDebug when flavor is named with uper-case', async () => {
    const result = parseGradleCommand(':app:buildExampleRelease', {
      android: { productFlavors: { Example: {} } },
    });
    expect(result).toEqual({ moduleName: 'app', flavor: 'Example', buildType: 'release' });
  });
  test('parsing :app:buildExampleDebug when flavor does not exists', async () => {
    const result = (): any => {
      parseGradleCommand(':app:buildExampleRelease', {
        android: { productFlavors: {} },
      });
    };
    expect(result).toThrow('flavor example is not defined');
  });
  test('parsing with aditional cmdline options', async () => {
    const result = parseGradleCommand(':app:bundleRelease --console verbose', {});
    expect(result).toEqual({ moduleName: 'app', buildType: 'release' });
  });
  test('parsing without module name specified', async () => {
    const result = parseGradleCommand('bundleRelease --console verbose', {});
    expect(result).toEqual({ buildType: 'release' });
  });
  test('parsing with array flavor dimensions', async () => {
    const result = parseGradleCommand(':app:buildExampleRelease', {
      android: { flavorDimensions: ['version'], productFlavors: { example: {} } },
    });
    expect(result).toEqual({ moduleName: 'app', flavor: 'example', buildType: 'release' });
  });
});

describe(resolveConfigValue, () => {
  it('get versionCode for default flavor', async () => {
    const buildGradle = {
      android: {
        defaultConfig: { versionCode: '123' },
        productFlavors: { example: { versionCode: '1234' } },
      },
    };
    const result = resolveConfigValue(buildGradle, 'versionCode');
    expect(result).toEqual('123');
  });
  it('get versionCode for example flavor', async () => {
    const buildGradle = {
      android: {
        defaultConfig: { versionCode: '123' },
        productFlavors: { example: { versionCode: '1234' } },
      },
    };
    const result = resolveConfigValue(buildGradle, 'versionCode', 'example');
    expect(result).toEqual('1234');
  });
  it('get versionCode for example flavor from default config', async () => {
    const buildGradle = {
      android: {
        defaultConfig: { versionCode: '123' },
        productFlavors: { example: { versionName: '1234' } },
      },
    };
    const result = resolveConfigValue(buildGradle, 'versionCode', 'example');
    expect(result).toEqual('123');
  });
  it('get versionCode for example flavor from default config', async () => {
    const buildGradle = {
      android: {
        defaultConfig: { versionCode: '123' },
        productFlavors: { example: { versionName: '1234' } },
      },
    };
    const result = resolveConfigValue(buildGradle, 'versionCode', 'example');
    expect(result).toEqual('123');
  });
});
