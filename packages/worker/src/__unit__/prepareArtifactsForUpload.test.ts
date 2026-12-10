import { bunyan } from '@expo/logger';
import fs from 'fs-extra';
import os from 'os';
import path from 'path';
import * as tar from 'tar';

import config from '../config';
import { prepareArtifactsForUploadAsync } from '../upload';

// tar v7 does not work when fs is mocked with memfs.
jest.unmock('fs');
jest.unmock('node:fs');

const mockLogger = { info: jest.fn() } as unknown as bunyan;

describe(prepareArtifactsForUploadAsync, () => {
  const originalWorkingdir = config.workingdir;
  let tmpDir: string;

  beforeEach(async () => {
    tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'eas-cli-test-'));
    config.workingdir = tmpDir;
  });

  afterEach(async () => {
    config.workingdir = originalWorkingdir;
    await fs.rm(tmpDir, { recursive: true, force: true });
  });

  async function archiveAsync({
    files,
    artifacts = files,
  }: {
    files: string[];
    artifacts?: string[];
  }): Promise<string[]> {
    const projectDir = path.join(tmpDir, 'project');
    await Promise.all(files.map(file => fs.outputFile(path.join(projectDir, file), 'content')));

    const { localPath } = await prepareArtifactsForUploadAsync(
      mockLogger,
      artifacts.map(artifact => path.join(projectDir, artifact))
    );

    const archiveEntries: string[] = [];
    await tar.t({ file: localPath, onReadEntry: entry => archiveEntries.push(entry.path) });
    return archiveEntries;
  }

  it('archives files with paths relative to their common directory', async () => {
    const archiveEntries = await archiveAsync({
      files: [
        'app/build/outputs/apk/debug/app-debug.apk',
        'app/build/outputs/apk/release/app-release.apk',
      ],
    });

    expect(archiveEntries).toEqual(['debug/app-debug.apk', 'release/app-release.apk']);
  });

  it('archives both files when the name of one directory starts with the name of its sibling', async () => {
    const archiveEntries = await archiveAsync({
      files: ['app/build/app-release.apk', 'appWear/build/appWear-release.apk'],
    });

    expect(archiveEntries).toEqual([
      'app/build/app-release.apk',
      'appWear/build/appWear-release.apk',
    ]);
  });

  it.each([
    { firstDir: 'app', secondDir: 'appWear' },
    { firstDir: 'app', secondDir: 'wear' },
  ])(
    'archives three files under $firstDir and $secondDir with the same layout',
    async ({ firstDir, secondDir }) => {
      const archiveEntries = await archiveAsync({
        files: [`${firstDir}/build/a.apk`, `${secondDir}/build/b.apk`, `${firstDir}/build/c.apk`],
      });

      expect(archiveEntries).toEqual([
        `project/${firstDir}/build/a.apk`,
        `project/${secondDir}/build/b.apk`,
        `project/${firstDir}/build/c.apk`,
      ]);
    }
  );

  it('archives a path that starts with @ as a file', async () => {
    const archiveEntries = await archiveAsync({
      files: ['@scope/app/a.apk', '@scope/wear/b.apk', '@scope/app/c.apk'],
    });

    expect(archiveEntries).toEqual([
      './@scope/app/a.apk',
      './@scope/wear/b.apk',
      './@scope/app/c.apk',
    ]);
  });

  it('keeps a directory as the root of the archive when it is listed after a file inside it', async () => {
    const archiveEntries = await archiveAsync({
      files: ['out/nested/log.txt'],
      artifacts: ['out/nested/log.txt', 'out'],
    });

    expect(archiveEntries).toContain('nested/log.txt');
  });
});
