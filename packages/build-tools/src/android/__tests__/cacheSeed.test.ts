import { Workflow } from '@expo/eas-build-job';
import { vol } from 'memfs';
import { execFile } from 'node:child_process';
import { createHash } from 'node:crypto';

import { prepareCacheSeedAsync } from '../cacheSeed';
import { createTestAndroidJob } from '../../__tests__/utils/job';
import { createMockLogger } from '../../__tests__/utils/logger';
import { BuildContext } from '../../context';
import { Datadog } from '../../datadog';
import { turtleFetch } from '../../utils/turtleFetch';

jest.mock('../../utils/turtleFetch');
jest.mock('node:child_process', () => ({
  ...jest.requireActual('node:child_process'),
  execFile: jest.fn(),
}));

const task = ':app:bundleRelease';
const api = jest.mocked(turtleFetch);
const log = jest.spyOn(Datadog, 'log');
function context(mode = 'shadow') {
  const job = createTestAndroidJob();
  job.type = Workflow.MANAGED;
  job.builderEnvironment = { image: 'ubuntu-test' };
  job.secrets = { robotAccessToken: 'token' };
  return new BuildContext(job, {
    workingdir: '/worker',
    logger: createMockLogger(),
    uploadArtifact: jest.fn(),
    logBuffer: { getLogs: () => [], getPhaseLogs: () => [] },
    expoApiV2BaseUrl: 'https://api.expo.test/v2/',
    env: {
      __API_SERVER_URL: 'https://api.expo.test',
      EAS_BUILD_RUNNER: 'eas-build',
      HOME: '/home/expo',
      EAS_USE_PUBLIC_CACHE: mode,
      EAS_USE_CACHE: '0',
      ANDROID_NDK_HOME: '/ndk/27.1',
    },
  });
}

function fixture(project: string): void {
  const core = 'node_modules/expo-modules-core/';
  vol.fromJSON(
    {
      'node_modules/expo/package.json': '{"version":"58.0.26"}',
      'node_modules/react-native/package.json': '{"version":"0.88.1"}',
      'node_modules/react-native-reanimated/package.json': '{"version":"4.7.1"}',
      'node_modules/private-package/package.json': '{"version":"9.9.9"}',
      [core + 'package.json']: '{"version":"58.1.0"}',
      [core + 'android/CMakeLists.txt']: 'sample',
      [core + 'android/prebuilt/metadata.json']: JSON.stringify({
        reactNativeVersion: '0.88.1',
        variants: ['release', 'debug'],
        abis: ['arm64-v8a', 'armeabi-v7a', 'x86', 'x86_64'],
        sourceHash: createHash('md5').update('android/CMakeLists.txt\0sample\0').digest('hex'),
      }),
      [core + 'android/prebuilt/native-libs.tar.xz']: 'sample',
      'android/gradle.properties': 'reactNativeArchitectures=arm64-v8a\nandroid.minSdkVersion=26',
      'android/gradle/wrapper/gradle-wrapper.properties':
        'distributionUrl=https\\://services.gradle.org/distributions/gradle-9.4.1-bin.zip',
    },
    project
  );
}

beforeEach(() => {
  jest.mocked(execFile).mockImplementation(((
    _file: string,
    _args: string[],
    _opts: object,
    callback: Function
  ) => {
    callback(null, { stderr: 'openjdk 17\nextra', stdout: 'ccache 4\nextra' });
  }) as unknown as typeof execFile);
});

function respond(data: object): void {
  api.mockResolvedValueOnce({ json: async () => ({ data }) } as Awaited<
    ReturnType<typeof turtleFetch>
  >);
}

it('reports a shadow match from installed inputs with private caching disabled', async () => {
  const ctx = context();
  fixture(ctx.getReactNativeProjectDirectory());
  const files = vol.toJSON();
  respond({ target: 'example', matched: ['react-native-reanimated'], bytes: 1024 });
  await prepareCacheSeedAsync(ctx, task);
  expect(api).toHaveBeenCalledTimes(1);
  expect(api).toHaveBeenCalledWith(
    'https://api.expo.test/v2/public-turtle-caches/android-seeds/v1/select',
    'POST',
    expect.objectContaining({
      headers: { Authorization: 'Bearer token' },
      json: expect.objectContaining({
        task,
        minSdk: 26,
        abis: ['arm64-v8a'],
        image: 'ubuntu-test',
        layout: 'standard',
        toolchain: expect.objectContaining({ ndk: '27.1', java: 'openjdk 17', ccache: 'ccache 4' }),
        dependencies: {
          expo: '58.0.26',
          'react-native': '0.88.1',
          'react-native-reanimated': '4.7.1',
        },
        prebuilt: expect.objectContaining({
          archiveSha256: createHash('sha256').update('sample').digest('hex'),
        }),
      }),
    })
  );
  expect(log).toHaveBeenCalledWith(
    expect.any(String),
    expect.objectContaining({ outcome: 'match', target: 'example' })
  );
  expect(vol.toJSON()).toEqual(files);
});

it('skips unsupported projects, custom commands, cache clears and disabled builds', async () => {
  const ctx = context();
  fixture(ctx.getReactNativeProjectDirectory());
  await prepareCacheSeedAsync(ctx, task + ' --no-build-cache');
  ctx.job.type = Workflow.GENERIC;
  await prepareCacheSeedAsync(ctx, task);
  ctx.job.type = Workflow.MANAGED;
  ctx.job.cache = { clear: true, disabled: false, paths: [] };
  await prepareCacheSeedAsync(ctx, task);
  await prepareCacheSeedAsync(context('0'), task);
  expect(api).not.toHaveBeenCalled();
});

it('does not probe a modified Core prebuilt or forced source build', async () => {
  const ctx = context();
  const root = ctx.getReactNativeProjectDirectory();
  fixture(root);
  ctx.env['ORG_GRADLE_PROJECT_expo.core.buildFromSource'] = 'true';
  await prepareCacheSeedAsync(ctx, task);
  delete ctx.env['ORG_GRADLE_PROJECT_expo.core.buildFromSource'];
  vol.fromJSON({ 'node_modules/expo-modules-core/android/CMakeLists.txt': 'patched' }, root);
  await prepareCacheSeedAsync(ctx, task);
  expect(api).not.toHaveBeenCalled();
});

it('runs normally on a miss or unavailable API without leaking response errors', async () => {
  const ctx = context('1');
  fixture(ctx.getReactNativeProjectDirectory());
  const files = vol.toJSON();
  respond({ target: null, reason: 'No matching native packages' });
  expect(await prepareCacheSeedAsync(ctx, task)).toBeUndefined();
  expect(log).toHaveBeenCalledWith(
    expect.any(String),
    expect.objectContaining({ outcome: 'miss' })
  );
  api.mockRejectedValueOnce(new Error('credential-value'));
  expect(await prepareCacheSeedAsync(ctx, task)).toBeUndefined();
  expect(log).toHaveBeenCalledWith(
    expect.any(String),
    expect.objectContaining({ outcome: 'error', reason: 'select' })
  );
  expect(api).toHaveBeenCalledTimes(2);
  expect(JSON.stringify(log.mock.calls)).not.toContain('credential-value');
  expect(vol.toJSON()).toEqual(files);
});

it('hashes only the unambiguous installed pnpm peer snapshot', async () => {
  const ctx = context();
  const project = ctx.getReactNativeProjectDirectory();
  const modules = project + '/node_modules';
  fixture(project);
  const store = modules + '/.pnpm';
  const linked = store + '/expo@58/node_modules';
  const rn = store + '/react-native@0.88.1/node_modules/react-native';
  vol.mkdirSync(linked, { recursive: true });
  vol.mkdirSync(store + '/react-native@0.88.1/node_modules', { recursive: true });
  for (const name of ['expo', 'expo-modules-core']) {
    vol.renameSync(modules + '/' + name, linked + '/' + name);
  }
  vol.symlinkSync(linked + '/expo', modules + '/expo');
  vol.renameSync(modules + '/react-native', rn);
  vol.symlinkSync(rn, modules + '/react-native');
  const snapshot = '  react-native@0.88.1(react@19.3.0):';
  vol.writeFileSync(store + '/lock.yaml', "lockfileVersion: '9.0'\nsnapshots:\n" + snapshot + '\n');
  respond({ target: null, reason: 'No compatible seed' });
  await prepareCacheSeedAsync(ctx, ':app:assembleDebug');
  expect(api.mock.calls[0]?.[2].json).toMatchObject({
    layout: 'pnpm-isolated',
    pnpmPeers: createHash('sha256').update(snapshot).digest('hex'),
  });
  vol.appendFileSync(store + '/lock.yaml', '  react-native@0.88.1(react@19.2.0):\n');
  respond({ target: null, reason: 'Missing or ambiguous pnpm peer resolution' });
  await prepareCacheSeedAsync(ctx, task);
  expect(api.mock.calls[1]?.[2].json).toMatchObject({ pnpmPeers: null });
});
