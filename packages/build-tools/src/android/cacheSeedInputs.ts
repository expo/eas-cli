import { Env } from '@expo/eas-build-job';
import { execFile } from 'node:child_process';
import { createHash } from 'node:crypto';
import { createReadStream } from 'node:fs';
import fs from 'node:fs/promises';
import path from 'node:path';
import { promisify } from 'node:util';

const execAsync = promisify(execFile);

// Never send a project's dependency tree, package names or lockfile to the selector.
const packages = [
  'expo',
  'react',
  'react-native',
  'expo-dev-client',
  'expo-updates',
  '@react-native-async-storage/async-storage',
  '@shopify/react-native-skia',
  'react-native-gesture-handler',
  'react-native-mmkv',
  'react-native-nitro-image',
  'react-native-nitro-modules',
  'react-native-reanimated',
  'react-native-safe-area-context',
  'react-native-screens',
  'react-native-svg',
  'react-native-vision-camera',
  'react-native-vision-camera-worklets',
  'react-native-worklets',
];

const architectures = ['arm64-v8a', 'armeabi-v7a', 'x86', 'x86_64'];
export const seedCompilerEnv = {
  CMAKE_C_COMPILER_LAUNCHER: 'ccache',
  CMAKE_CXX_COMPILER_LAUNCHER: 'ccache',
  CCACHE_SLOPPINESS: 'pch_defines,time_macros',
};

async function readOptionalAsync(file: string): Promise<string | undefined> {
  try {
    return await fs.readFile(file, 'utf8');
  } catch (err: any) {
    if (err.code !== 'ENOENT') {
      throw err;
    }
    return undefined;
  }
}

async function installedPackagesAsync(modules: string): Promise<Record<string, string>> {
  const versions: Record<string, string> = {};
  for (const name of packages) {
    const contents = await readOptionalAsync(path.join(modules, name, 'package.json'));
    if (contents === undefined) {
      continue;
    }
    const { version } = JSON.parse(contents);
    if (typeof version !== 'string' || !/^\d+\.\d+\.\d+(?:-[\w.-]+)?$/.test(version)) {
      throw new Error('Unresolved dependency');
    }
    versions[name] = version;
  }
  return versions;
}

async function pnpmPeersAsync(modules: string, rn: string): Promise<string | null> {
  const resolved = await fs.realpath(path.join(modules, 'react-native'));
  const store = resolved.lastIndexOf('/.pnpm/');
  if (store === -1) {
    return null;
  }
  const lock = await fs.readFile(path.join(resolved.slice(0, store), '.pnpm/lock.yaml'), 'utf8');
  if (!lock.startsWith("lockfileVersion: '9.0'\n")) {
    return null;
  }
  const peers = lock
    .split('\nsnapshots:\n')[1]
    ?.split('\n')
    .filter(line => line.startsWith('  react-native@' + rn + '(') && line.endsWith('):'));
  return peers?.length === 1 ? createHash('sha256').update(peers[0]).digest('hex') : null;
}

// Match Expo Modules Core's PrebuiltNativeLibs.computeSourceHash, including local patches.
async function coreSourceHashAsync(core: string): Promise<string> {
  const roots = [
    'android/CMakeLists.txt',
    'android/cmake',
    'android/src/jsi',
    'android/src/main/cpp',
    'common/cpp',
  ];
  const excluded = [
    'android/cmake/tests.cmake',
    'android/cmake/worklets.cmake',
    'android/src/main/cpp/tests',
    'android/src/main/cpp/worklets',
  ];
  const names: string[] = [];
  async function visitAsync(name: string): Promise<void> {
    if (excluded.includes(name)) {
      return;
    }
    const file = path.join(core, name);
    const stat = await fs.lstat(file);
    if (stat.isFile()) {
      names.push(name);
    } else if (stat.isDirectory()) {
      for (const entry of await fs.readdir(file)) {
        if (!entry.startsWith('.')) {
          await visitAsync(path.join(name, entry));
        }
      }
    } else {
      throw new Error('Unsupported Core file');
    }
  }
  for (const root of roots) {
    try {
      await fs.lstat(path.join(core, root));
    } catch (err: any) {
      if (err.code === 'ENOENT') {
        continue;
      }
      throw err;
    }
    await visitAsync(root);
  }
  const hash = createHash('md5');
  for (const name of names.sort()) {
    hash
      .update(name)
      .update('\0')
      .update(await fs.readFile(path.join(core, name)))
      .update('\0');
  }
  return hash.digest('hex');
}

async function corePrebuiltAsync(
  core: string,
  dependencies: Record<string, string>,
  variant: string
) {
  const folder = path.join(core, 'android/prebuilt');
  const metadata = JSON.parse(await fs.readFile(path.join(folder, 'metadata.json'), 'utf8'));
  if (
    metadata.reactNativeVersion !== dependencies['react-native'] ||
    !metadata.variants.includes(variant) ||
    !architectures.every(abi => metadata.abis.includes(abi)) ||
    metadata.sourceHash !== (await coreSourceHashAsync(core))
  ) {
    throw new Error('Incompatible Core binary');
  }
  const archive = createHash('sha256');
  for await (const chunk of createReadStream(path.join(folder, 'native-libs.tar.xz'))) {
    archive.update(chunk);
  }
  return {
    core: JSON.parse(await fs.readFile(path.join(core, 'package.json'), 'utf8')).version,
    expo: dependencies.expo,
    reactNative: dependencies['react-native'],
    sourceHash: metadata.sourceHash,
    archiveSha256: archive.digest('hex'),
  };
}

async function androidPropertiesAsync(android: string, env: Env) {
  if (!env.HOME) {
    throw new Error('Missing worker home');
  }
  const properties = new Map<string, string>();
  for (const dir of [android, path.join(env.HOME, '.gradle')]) {
    const text = await readOptionalAsync(path.join(dir, 'gradle.properties'));
    for (const line of text?.split(/\r?\n/) ?? []) {
      const match = /^\s*([\w.]+)[\s:=]+(.+?)\s*$/.exec(line);
      if (match) {
        properties.set(match[1], match[2]);
      }
    }
  }
  const value = (key: string) => properties.get(key) ?? env['ORG_GRADLE_PROJECT_' + key];
  if (
    value('expo.core.buildFromSource') === 'true' ||
    [env.GRADLE_OPTS, env.JAVA_TOOL_OPTIONS, env.JAVA_OPTS].some(opts =>
      /expo\.core\.buildFromSource|reactNativeArchitectures|android\.minSdkVersion/.test(opts ?? '')
    )
  ) {
    throw new Error('Custom native configuration');
  }
  return {
    minSdk: Number(value('android.minSdkVersion') ?? 24),
    abis:
      value('reactNativeArchitectures')
        ?.split(',')
        .map(abi => abi.trim()) ?? architectures,
  };
}

export async function collectCacheSeedInputsAsync(
  project: string,
  env: Env,
  image: string,
  task: string
) {
  const android = path.join(project, 'android');
  const modules = path.join(project, 'node_modules');
  const dependencies = await installedPackagesAsync(modules);
  // Older SDKs require different compiler and linker wrappers.
  if (!dependencies.expo?.startsWith('58.') || !dependencies['react-native']) {
    return null;
  }
  const expo = await fs.realpath(path.join(modules, 'expo'));
  const isolated = expo.includes('/.pnpm/');
  const variant = task.endsWith('Debug') ? 'debug' : 'release';
  const wrapper = await fs.readFile(
    path.join(android, 'gradle/wrapper/gradle-wrapper.properties'),
    'utf8'
  );
  const gradle = /^distributionUrl=(.+)$/m.exec(wrapper)?.[1];
  if (!gradle || !env.ANDROID_NDK_HOME) {
    return null;
  }
  const properties = await androidPropertiesAsync(android, env);
  const options = { env, timeout: 5000 };
  const [java, ccache, prebuilt] = await Promise.all([
    execAsync('java', ['-version'], options),
    execAsync('ccache', ['--version'], options),
    corePrebuiltAsync(path.join(path.dirname(expo), 'expo-modules-core'), dependencies, variant),
  ]);
  return {
    task,
    image,
    dependencies,
    prebuilt,
    ...properties,
    layout: isolated ? 'pnpm-isolated' : 'standard',
    ...(isolated ? { pnpmPeers: await pnpmPeersAsync(modules, dependencies['react-native']) } : {}),
    toolchain: {
      ndk: path.basename(env.ANDROID_NDK_HOME),
      gradle,
      java: java.stderr.split('\n')[0],
      ccache: ccache.stdout.split('\n')[0],
      compilerLaunchers: [
        seedCompilerEnv.CMAKE_C_COMPILER_LAUNCHER,
        seedCompilerEnv.CMAKE_CXX_COMPILER_LAUNCHER,
      ],
      sloppiness: seedCompilerEnv.CCACHE_SLOPPINESS,
      gradleLocale: { LC_ALL: 'C.UTF-8', LC_CTYPE: env.LC_CTYPE ?? null },
      nativeFlags: { cxx: 'ccache', linker: 'cmake-target' },
    },
  };
}
