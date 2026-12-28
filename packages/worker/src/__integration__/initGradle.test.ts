import templateFile from '@expo/template-file';
import { execFile } from 'child_process';
import fs from 'fs-extra';
import path from 'path';
import { pathToFileURL } from 'url';
import { promisify } from 'util';

// Run with GRADLE_BIN=gradle yarn test:integration initGradle
const gradle = process.env.GRADLE_BIN ?? '';
const testGradle = gradle ? test : test.skip;
jest.setTimeout(120_000);

testGradle('respects the effective repositories mode of each build', async () => {
  const dir = await fs.mkdtemp(path.join(__dirname, 'gradle-'));
  const home = path.join(dir, 'gradle-home');
  const cache = pathToFileURL(dir).href;
  const write = (file: string, content: string): Promise<void> =>
    fs.outputFile(path.join(dir, file), content);
  try {
    // Satisfy the init script classpath offline with a metadata-only Maven module.
    await write(
      'artifactory/libs-release/org/jfrog/buildinfo/build-info-extractor-gradle/5.2.5/build-info-extractor-gradle-5.2.5.pom',
      `<project>
        <modelVersion>4.0.0</modelVersion>
        <groupId>org.jfrog.buildinfo</groupId>
        <artifactId>build-info-extractor-gradle</artifactId>
        <version>5.2.5</version>
        <packaging>pom</packaging>
      </project>`
    );
    await fs.mkdir(home);
    await templateFile(
      path.join(__dirname, '../templates/init.gradle'),
      { URL: cache },
      path.join(home, 'init.gradle')
    );

    await write(
      'settings.gradle',
      `
      rootProject.name = 'strict'
      includeBuild 'preferred'
      includeBuild 'defaultMode'
      def cache = uri('${cache}/artifactory/libs-release')
      def local = uri('local-maven')
      def management = dependencyResolutionManagement
      management.repositories.maven { url = local }
      assert management.repositories*.url == [cache, local]
      assert pluginManagement.repositories*.url == [cache]
      gradle.settingsEvaluated {
          management.repositoriesMode.set(RepositoriesMode.FAIL_ON_PROJECT_REPOS)
      }
    `
    );
    await write(
      'preferred/settings.gradle',
      'dependencyResolutionManagement.repositoriesMode.set(RepositoriesMode.PREFER_SETTINGS)'
    );
    await write('defaultMode/settings.gradle', '');

    // Check during configuration so the assertions also run with --dry-run.
    const settingsOnly = `
      assert buildscript.repositories*.url == [uri('${cache}/artifactory/libs-release')]
      assert repositories.empty
    `;
    await write('build.gradle', settingsOnly);
    await write('preferred/build.gradle', settingsOnly);
    await write(
      'defaultMode/build.gradle',
      `
      def cache = uri('${cache}/artifactory/libs-release')
      def local = uri('local-maven')
      repositories.maven { url = local }
      repositories.maven { url = 'https://jcenter.bintray.com/' }
      assert repositories*.url == [cache, local]
      assert buildscript.repositories*.url == [cache]
    `
    );

    for (const flag of ['--dry-run', '--configuration-cache']) {
      await promisify(execFile)(
        gradle,
        ['--offline', '--no-daemon', flag, ':help', ':preferred:help', ':defaultMode:help'],
        { cwd: dir, env: { ...process.env, GRADLE_USER_HOME: home } }
      );
    }
  } finally {
    await fs.remove(dir);
  }
});
