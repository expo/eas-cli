import { Env } from '@expo/eas-build-job';
import fs from 'node:fs/promises';
import path from 'node:path';

import { SeedArchive, downloadSeedArchiveAsync } from './cacheSeedArchive';
import { seedCompilerEnv } from './cacheSeedInputs';
import { getCcachePath } from '../utils/cacheKey';

// Leave the app and node_modules untouched. Defer until Reanimated has created
// its target and scope this flag to the Gradle invocation using the seed.
async function configureThinLtoAsync(root: string): Promise<string> {
  const init = path.join(root, 'thinlto.gradle');
  const cmake = path.join(root, 'thinlto.cmake');
  await fs.writeFile(
    cmake,
    [
      'function(eas_reanimated_link_options)',
      '  if(TARGET reanimated)',
      '    target_link_options(reanimated PRIVATE "-Wl,--thinlto-cache-dir=' +
        root +
        '/thinlto/${ANDROID_ABI}")',
      '  endif()',
      'endfunction()',
      'cmake_language(DEFER CALL eas_reanimated_link_options)',
    ].join('\n')
  );
  await fs.writeFile(
    init,
    [
      'gradle.beforeProject { project ->',
      "  if (project.name == 'react-native-reanimated') {",
      "    project.pluginManager.withPlugin('com.android.library') {",
      '      project.androidComponents.finalizeDsl { android ->',
      "        android.defaultConfig.externalNativeBuild.cmake.arguments('-DCMAKE_PROJECT_Reanimated_INCLUDE=" +
        cmake +
        "')",
      '      }',
      '    }',
      '  }',
      '}',
    ].join('\n')
  );
  return ' --init-script ' + init;
}

async function isFreshAsync(directory: string): Promise<boolean> {
  try {
    // Do not replace a private cache or traverse a symlink in a restored workspace.
    if ((await fs.realpath(directory)) !== directory) {
      return false;
    }
    return (await fs.readdir(directory)).length === 0;
  } catch (err: any) {
    if (err.code !== 'ENOENT') {
      throw err;
    }
    const parent = path.dirname(directory);
    await fs.mkdir(parent, { recursive: true });
    return (await fs.realpath(parent)) === parent;
  }
}

export async function restoreCacheSeedAsync(
  archives: SeedArchive[],
  env: Env,
  gradle: string,
  release: boolean,
  apiBase: string,
  token: string
): Promise<{ args: string; env: Env } | undefined> {
  const home = env.HOME;
  const version =
    /^https\\:\/\/services\.gradle\.org\/distributions\/gradle-(\d+\.\d+(?:\.\d+)?)-bin\.zip$/.exec(
      gradle
    )?.[1];
  if (
    !home ||
    !/^\/[a-zA-Z0-9_/-]+$/.test(home) ||
    !version ||
    env.GRADLE_RO_DEP_CACHE ||
    (env.GRADLE_USER_HOME && env.GRADLE_USER_HOME !== path.join(home, '.gradle')) ||
    env.CMAKE_CXX_LINKER_LAUNCHER ||
    Object.entries(seedCompilerEnv).some(([key, value]) => env[key] && env[key] !== value)
  ) {
    return;
  }
  const compiler = getCcachePath(env);
  const caches = path.join(home, '.gradle/caches');
  const destinations = new Map([
    ['ccache', compiler],
    ['gradle', path.join(caches, 'build-cache-1')],
    ['transforms/transforms', path.join(caches, version, 'transforms')],
  ]);
  if (env.CCACHE_DIR && env.CCACHE_DIR !== compiler) {
    return;
  }
  for (const dir of destinations.values()) {
    if (!(await isFreshAsync(dir))) {
      return;
    }
  }

  const expected: SeedArchive['layer'][] = ['ccache', 'deps', 'gradle', 'transforms'];
  if (release) {
    expected.push('thinlto');
  }
  const layers = archives.map(a => a.layer);
  if (
    layers.filter(layer => layer === 'ccache').length > 2 ||
    layers.filter(layer => layer !== 'ccache').length !== expected.length - 1 ||
    !expected.every(layer => layers.includes(layer))
  ) {
    throw new Error('Unexpected Android seed layers');
  }

  const root = await fs.mkdtemp(path.join(home, '.eas-seed-'));
  const activated = new Map<string, string>();
  try {
    const controller = new AbortController();
    const signal = AbortSignal.any([controller.signal, AbortSignal.timeout(120000)]);
    // Fetch at most two layers at a time, and serialize the optional ccache extension.
    // Wait for in-flight operations to settle before removing a failed staging area.
    const native = archives.filter(a => a.layer !== 'deps' && a.layer !== 'transforms');
    const dependencies = archives.filter(a => a.layer === 'deps' || a.layer === 'transforms');
    const fetchLayers = async (group: SeedArchive[]): Promise<void> => {
      for (const layer of group) {
        signal.throwIfAborted();
        try {
          await downloadSeedArchiveAsync(layer, root, apiBase, token, signal);
        } catch (err) {
          controller.abort();
          throw err;
        }
      }
    };
    const results = await Promise.allSettled([fetchLayers(native), fetchLayers(dependencies)]);
    if (results.some(result => result.status === 'rejected')) {
      throw new Error('Seed download failed');
    }

    const args = ' --build-cache' + (release ? await configureThinLtoAsync(root) : '');
    // All layers must pass validation before anything becomes visible to Gradle.
    for (const [source, dest] of destinations) {
      await fs.rename(path.join(root, source), dest);
      activated.set(dest, path.join(root, source));
    }
    return {
      args,
      env: {
        ...seedCompilerEnv,
        CCACHE_DIR: compiler,
        ANDROID_CCACHE: env.ANDROID_CCACHE ?? '/usr/bin/ccache',
        GRADLE_RO_DEP_CACHE: path.join(root, 'deps'),
      },
    };
  } catch (err) {
    await Promise.allSettled([...activated].map(([dest, source]) => fs.rename(dest, source)));
    await fs.rm(root, { recursive: true, force: true });
    throw err;
  }
}
