import os from 'os';
import path from 'path';

import fs from 'fs-extra';
import nock from 'nock';
import { create } from 'tar';

import { downloadAndMaybeExtractAppAsync, extractAppFromLocalArchiveAsync } from '../download';
import * as Paths from '../paths';
import { AppPlatform } from '../../graphql/generated';
import Log from '../../log';
import { promptAsync } from '../../prompts';

jest.mock('../../log');
jest.mock('../../prompts');
jest.mock('../progress', () => ({ createProgressTracker: () => () => {} }));

const mockPromptAsync = jest.mocked(promptAsync);

describe(extractAppFromLocalArchiveAsync, () => {
  let tmpDir: string;

  beforeEach(async () => {
    tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'eas-cli-download-test-'));
    jest.spyOn(Paths, 'getTmpDirectory').mockReturnValue(tmpDir);
    mockPromptAsync.mockReset();
  });

  afterEach(async () => {
    jest.restoreAllMocks();
    await fs.remove(tmpDir);
  });

  async function makeArchiveAsync(appPaths: string[]): Promise<string> {
    const contentsDir = path.join(tmpDir, 'contents');
    await fs.ensureDir(contentsDir);
    for (const appPath of appPaths) {
      await fs.ensureDir(path.join(contentsDir, appPath));
    }
    const archivePath = path.join(tmpDir, 'apps.tar.gz');
    await create({ file: archivePath, cwd: contentsDir, gzip: true }, ['.']);
    return archivePath;
  }

  it('selects the containing app without prompting for its nested App Clip', async () => {
    const archivePath = await makeArchiveAsync([
      'Bluesky.app',
      'Bluesky.app/AppClips/BlueskyClip.app',
    ]);

    const appPath = await extractAppFromLocalArchiveAsync(archivePath, AppPlatform.Ios);

    expect(path.basename(appPath)).toBe('Bluesky.app');
    expect(await fs.pathExists(path.join(appPath, 'AppClips/BlueskyClip.app'))).toBe(true);
    expect(mockPromptAsync).not.toHaveBeenCalled();
  });

  it('prompts for separate apps but excludes nested App Clips from the choices', async () => {
    const archivePath = await makeArchiveAsync([
      'Bluesky.app',
      'Bluesky.app/AppClips/BlueskyClip.app',
      'Bluesky.app.backup.app',
    ]);
    mockPromptAsync.mockResolvedValueOnce({ selectedFile: './Bluesky.app.backup.app' });

    const appPath = await extractAppFromLocalArchiveAsync(archivePath, AppPlatform.Ios);

    expect(path.basename(appPath)).toBe('Bluesky.app.backup.app');
    const [question] = mockPromptAsync.mock.calls[0];
    if (Array.isArray(question)) {
      throw new Error('Expected a single app selection prompt');
    }
    expect(question.choices).toHaveLength(2);
    expect(question.choices).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ title: expect.stringMatching(/Bluesky\.app$/) }),
        expect.objectContaining({ title: expect.stringMatching(/Bluesky\.app\.backup\.app$/) }),
      ])
    );
  });

  it('throws when the archive contains no apps', async () => {
    const archivePath = await makeArchiveAsync([]);

    await expect(extractAppFromLocalArchiveAsync(archivePath, AppPlatform.Ios)).rejects.toThrow(
      'Did not find any installable apps inside tarball.'
    );
    expect(mockPromptAsync).not.toHaveBeenCalled();
  });
});

describe(downloadAndMaybeExtractAppAsync, () => {
  const origin = 'https://artifacts.example.com';
  const apkContents = Buffer.concat([Buffer.from([0x50, 0x4b, 0x03, 0x04]), Buffer.from('apk')]);
  let tmpDir: string;

  beforeEach(async () => {
    tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'eas-cli-download-test-'));
    jest.spyOn(Paths, 'getTmpDirectory').mockReturnValue(tmpDir);
    nock.disableNetConnect();
  });

  afterEach(async () => {
    nock.cleanAll();
    nock.enableNetConnect();
    jest.restoreAllMocks();
    await fs.remove(tmpDir);
  });

  it('keeps an APK from a URL that does not end in .apk', async () => {
    nock(origin)
      .get('/app.apk')
      .query({ signature: 'secret' })
      .reply(200, apkContents, { 'Content-Length': String(apkContents.length) });

    const appPath = await downloadAndMaybeExtractAppAsync(
      `${origin}/app.apk?signature=secret`,
      AppPlatform.Android
    );

    expect(path.extname(appPath)).toBe('.apk');
    expect(await fs.readFile(appPath)).toEqual(apkContents);
  });

  it('extracts the APK from a tarball', async () => {
    const contentsDir = path.join(tmpDir, 'contents');
    await fs.ensureDir(contentsDir);
    await fs.writeFile(path.join(contentsDir, 'app.apk'), apkContents);
    const archivePath = path.join(tmpDir, 'app.tar.gz');
    await create({ file: archivePath, cwd: contentsDir, gzip: true }, ['app.apk']);
    nock(origin)
      .get('/download')
      .reply(200, await fs.readFile(archivePath));

    const appPath = await downloadAndMaybeExtractAppAsync(
      `${origin}/download`,
      AppPlatform.Android
    );

    expect(path.basename(appPath)).toBe('app.apk');
    expect(await fs.readFile(appPath)).toEqual(apkContents);
  });

  it('leaves the query out of the warning about a missing Content-Length', async () => {
    nock(origin)
      .get('/download')
      .query(true)
      .reply(200, () => apkContents);

    await downloadAndMaybeExtractAppAsync(
      `${origin}/download?signature=secret`,
      AppPlatform.Android
    );

    expect(jest.mocked(Log.warn)).toHaveBeenCalledWith(
      expect.stringContaining('Content-Length'),
      `${origin}/download`
    );
  });
});
