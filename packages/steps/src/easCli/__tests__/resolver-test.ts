import { EasCliVersions, fetchEasCliVersionsAsync } from '@expo/eas-build-job';
import { randomBytes } from 'crypto';
import fs from 'fs/promises';
import http from 'http';
import { AddressInfo } from 'net';
import os from 'os';
import path from 'path';

import {
  EAS_CLI_BIN_PATH_IN_TARBALL,
  FAKE_NPM,
  FileServer,
  createNodeModulesTarball,
  startCloseDelimitedServerAsync,
  startFileServerAsync,
} from '../../__tests__/utils/easCliTarball';
import { EAS_CLI_DIR_ENV, EAS_CLI_TARBALL_BASE_URL_ENV } from '../envVars';
import { resolveEasCliAsync } from '../resolver';

jest.mock('@expo/eas-build-job', () => ({
  ...jest.requireActual('@expo/eas-build-job'),
  fetchEasCliVersionsAsync: jest.fn(),
}));

const VERSIONS = { STAGING: '28.4.0', PRODUCTION: '28.3.1' };
const PRODUCTION_TARBALL_PATH = '/eas-cli/eas-cli-28.3.1.tar.gz';
const FAKE_EAS_CLI = 'console.log("eas-cli");\n';

describe(resolveEasCliAsync, () => {
  let tempDir: string;
  let easCliDir: string;
  let toolsDir: string;
  let server: FileServer;
  let tarball: Buffer;

  beforeEach(async () => {
    jest.mocked(fetchEasCliVersionsAsync).mockReset();
    tempDir = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), 'eas-cli-resolver-')));
    easCliDir = path.join(tempDir, 'eas-cli');
    toolsDir = path.join(tempDir, 'tools');
    await fs.mkdir(toolsDir);
    await fs.writeFile(path.join(toolsDir, 'npm'), FAKE_NPM, { mode: 0o755 });
    tarball = createNodeModulesTarball({
      workDir: tempDir,
      files: { [EAS_CLI_BIN_PATH_IN_TARBALL]: FAKE_EAS_CLI },
    });
    server = await startFileServerAsync();
  });

  afterEach(async () => {
    await server.closeAsync();
    await fs.rm(tempDir, { recursive: true, force: true });
  });

  function mockFetchedVersions(versions: EasCliVersions): void {
    jest.mocked(fetchEasCliVersionsAsync).mockResolvedValue(versions);
  }

  function getEnv(baseUrl = server.baseUrl): Record<string, string> {
    return {
      PATH: `${toolsDir}:${process.env.PATH}`,
      [EAS_CLI_DIR_ENV]: easCliDir,
      [EAS_CLI_TARBALL_BASE_URL_ENV]: baseUrl,
    };
  }

  async function getRefusedBaseUrlAsync(): Promise<string> {
    const closedServer = http.createServer();
    await new Promise<void>(resolve => closedServer.listen(0, '127.0.0.1', resolve));
    const { port } = closedServer.address() as AddressInfo;
    await new Promise(resolve => closedServer.close(resolve));
    return `http://127.0.0.1:${port}/`;
  }

  async function listEasCliDirAsync(): Promise<string[]> {
    return (await fs.readdir(easCliDir)).sort();
  }

  it('downloads and extracts the tarball of the fetched version', async () => {
    server.files.set(PRODUCTION_TARBALL_PATH, tarball);
    mockFetchedVersions(VERSIONS);

    const resolution = await resolveEasCliAsync({ env: getEnv() });

    const binPath = path.join(easCliDir, '28.3.1', EAS_CLI_BIN_PATH_IN_TARBALL);
    expect(resolution).toEqual({ binPath, version: '28.3.1' });
    expect(await fs.readFile(binPath, 'utf8')).toBe(FAKE_EAS_CLI);
    expect(await listEasCliDirAsync()).toEqual(['28.3.1', 'resolution.json']);
  });

  it('downloads a large tarball from a server that ends the response by closing the connection', async () => {
    const largeTarball = createNodeModulesTarball({
      workDir: tempDir,
      files: {
        [EAS_CLI_BIN_PATH_IN_TARBALL]: FAKE_EAS_CLI,
        'node_modules/eas-cli/padding': randomBytes(16 * 1024 * 1024).toString('base64'),
      },
    });
    const closeDelimitedServer = await startCloseDelimitedServerAsync(largeTarball);
    mockFetchedVersions(VERSIONS);

    try {
      const resolution = await resolveEasCliAsync({
        env: getEnv(closeDelimitedServer.baseUrl),
      });

      const binPath = path.join(easCliDir, '28.3.1', EAS_CLI_BIN_PATH_IN_TARBALL);
      expect(resolution).toEqual({ binPath, version: '28.3.1' });
    } finally {
      await closeDelimitedServer.closeAsync();
    }
  });

  it.each([
    ['the tarball does not exist', async () => server.baseUrl],
    [
      'the archive is corrupt',
      async () => {
        server.files.set(PRODUCTION_TARBALL_PATH, Buffer.from('not a tarball'));
        return server.baseUrl;
      },
    ],
    [
      'the archive has no eas-cli',
      async () => {
        server.files.set(
          PRODUCTION_TARBALL_PATH,
          createNodeModulesTarball({
            workDir: tempDir,
            files: { 'node_modules/other/index.js': '' },
          })
        );
        return server.baseUrl;
      },
    ],
    ['the connection is refused', getRefusedBaseUrlAsync],
  ])(
    'runs the fetched version with npx and leaves no partial directory when %s',
    async (_name, getBaseUrlAsync) => {
      mockFetchedVersions(VERSIONS);

      const resolution = await resolveEasCliAsync({ env: getEnv(await getBaseUrlAsync()) });

      expect(resolution).toEqual({ version: '28.3.1' });
      expect(await listEasCliDirAsync()).toEqual(['resolution.json']);
    }
  );

  it('uses the install of the same version that another call already moved into place', async () => {
    const existingBinPath = path.join(easCliDir, '28.3.1', EAS_CLI_BIN_PATH_IN_TARBALL);
    await fs.mkdir(path.dirname(existingBinPath), { recursive: true });
    await fs.writeFile(existingBinPath, FAKE_EAS_CLI);
    server.files.set(PRODUCTION_TARBALL_PATH, tarball);
    mockFetchedVersions(VERSIONS);

    const resolution = await resolveEasCliAsync({ env: getEnv() });

    expect(resolution).toEqual({ binPath: existingBinPath, version: '28.3.1' });
    expect(await listEasCliDirAsync()).toEqual(['28.3.1', 'resolution.json']);
  });

  it('reuses the first resolution without fetching or downloading again', async () => {
    server.files.set(PRODUCTION_TARBALL_PATH, tarball);
    mockFetchedVersions(VERSIONS);
    const firstResolution = await resolveEasCliAsync({ env: getEnv() });
    mockFetchedVersions({ STAGING: '28.5.0', PRODUCTION: '28.5.0' });

    const resolution = await resolveEasCliAsync({ env: getEnv() });

    expect(resolution).toEqual(firstResolution);
    expect(fetchEasCliVersionsAsync).toHaveBeenCalledTimes(1);
    expect(server.requestedPaths).toEqual([PRODUCTION_TARBALL_PATH]);
  });

  it('publishes the resolution only once it is complete, so callers during a slow write agree', async () => {
    jest
      .mocked(fetchEasCliVersionsAsync)
      .mockResolvedValueOnce({ ...VERSIONS, PRODUCTION: '28.1.0' })
      .mockResolvedValueOnce({ ...VERSIONS, PRODUCTION: '28.2.0' })
      .mockResolvedValue({ ...VERSIONS, PRODUCTION: '28.3.0' });
    let onPaused!: () => void;
    const paused = new Promise<void>(resolve => (onPaused = resolve));
    let release!: () => void;
    const released = new Promise<void>(resolve => (release = resolve));
    const writeFileSpy = jest
      .spyOn(fs, 'writeFile')
      .mockImplementationOnce(async (file, data, options) => {
        const flag = typeof options === 'object' && options?.flag ? String(options.flag) : 'w';
        const text = String(data);
        const handle = await fs.open(file as string, flag);
        await handle.write(text.slice(0, text.length / 2));
        onPaused();
        await released;
        await handle.write(text.slice(text.length / 2));
        await handle.close();
      });
    const env = { [EAS_CLI_DIR_ENV]: easCliDir };

    try {
      const firstCall = resolveEasCliAsync({ env });
      await paused;
      const second = await resolveEasCliAsync({ env });
      const third = await resolveEasCliAsync({ env });
      release();

      expect(await firstCall).toEqual({ version: '28.2.0' });
      expect(second).toEqual({ version: '28.2.0' });
      expect(third).toEqual({ version: '28.2.0' });
      expect(fetchEasCliVersionsAsync).toHaveBeenCalledTimes(2);
    } finally {
      release();
      writeFileSpy.mockRestore();
    }
  });

  it('downloads the tarball of the version that latest points to when the fetch fails', async () => {
    server.files.set('/eas-cli/eas-cli-28.6.0.tar.gz', tarball);
    jest.mocked(fetchEasCliVersionsAsync).mockRejectedValue(new Error('fetch failed'));

    const resolution = await resolveEasCliAsync({
      env: { ...getEnv(), FAKE_LATEST_VERSION: '28.6.0' },
    });

    expect(resolution).toEqual({
      binPath: path.join(easCliDir, '28.6.0', EAS_CLI_BIN_PATH_IN_TARBALL),
      version: '28.6.0',
    });
    expect(server.requestedPaths).toEqual(['/eas-cli/eas-cli-28.6.0.tar.gz']);
  });

  it('runs the latest eas-cli with npx without downloading when the fetch and the npm lookup fail', async () => {
    server.files.set(PRODUCTION_TARBALL_PATH, tarball);
    jest.mocked(fetchEasCliVersionsAsync).mockRejectedValue(new Error('fetch failed'));

    const resolution = await resolveEasCliAsync({ env: getEnv() });

    expect(resolution).toEqual({ version: 'latest' });
    expect(server.requestedPaths).toEqual([]);
  });

  it.each([
    ['EXPO_STAGING', { EXPO_STAGING: '1' }, '28.4.0'],
    ['EXPO_LOCAL', { EXPO_LOCAL: '1' }, '28.4.0'],
    ['neither', {}, '28.3.1'],
  ])(
    'downloads the version of the channel when %s is set',
    async (_name, channelEnv, expectedVersion) => {
      server.files.set('/eas-cli/eas-cli-28.3.1.tar.gz', tarball);
      server.files.set('/eas-cli/eas-cli-28.4.0.tar.gz', tarball);
      mockFetchedVersions(VERSIONS);

      const resolution = await resolveEasCliAsync({ env: { ...getEnv(), ...channelEnv } });

      expect(resolution).toEqual({
        binPath: path.join(easCliDir, expectedVersion, EAS_CLI_BIN_PATH_IN_TARBALL),
        version: expectedVersion,
      });
      expect(server.requestedPaths).toEqual([`/eas-cli/eas-cli-${expectedVersion}.tar.gz`]);
    }
  );

  it('runs the fetched version with npx when no tarball base URL is set', async () => {
    mockFetchedVersions(VERSIONS);

    const resolution = await resolveEasCliAsync({ env: { [EAS_CLI_DIR_ENV]: easCliDir } });

    expect(resolution).toEqual({ version: '28.3.1' });
    expect(server.requestedPaths).toEqual([]);
  });

  it('resolves again when the cache file holds an invalid result', async () => {
    await fs.mkdir(easCliDir);
    await fs.writeFile(
      path.join(easCliDir, 'resolution.json'),
      JSON.stringify({ npxVersion: '28.1.0' })
    );
    mockFetchedVersions(VERSIONS);

    const resolution = await resolveEasCliAsync({ env: { [EAS_CLI_DIR_ENV]: easCliDir } });

    expect(resolution).toEqual({ version: '28.3.1' });
  });

  it('runs the fetched version with npx when the eas-cli directory cannot be created', async () => {
    await fs.writeFile(easCliDir, '');
    server.files.set(PRODUCTION_TARBALL_PATH, tarball);
    mockFetchedVersions(VERSIONS);

    const resolution = await resolveEasCliAsync({ env: getEnv() });

    expect(resolution).toEqual({ version: '28.3.1' });
  });
});
