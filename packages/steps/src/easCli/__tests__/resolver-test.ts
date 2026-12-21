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
import { readEasCliFallbacksAsync, resolveEasCliAsync } from '../resolver';

jest.mock('@expo/eas-build-job', () => ({
  ...jest.requireActual('@expo/eas-build-job'),
  fetchEasCliVersionsAsync: jest.fn(),
}));

const VERSIONS = { STAGING: '28.4.0', PRODUCTION: '28.3.1' };
const PRODUCTION_TARBALL_PATH = '/eas-cli/eas-cli-28.3.1.tar.gz';
const FAKE_EAS_CLI = 'console.log("eas-cli");\n';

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

function getOptions(
  overrides: Partial<Parameters<typeof resolveEasCliAsync>[0]> = {}
): Parameters<typeof resolveEasCliAsync>[0] {
  return {
    channel: 'PRODUCTION',
    easCliDir,
    tarballBaseUrl: server.baseUrl,
    env: { PATH: `${toolsDir}:${process.env.PATH}` },
    ...overrides,
  };
}

describe(resolveEasCliAsync, () => {
  async function getRefusedBaseUrlAsync(): Promise<string> {
    const closedServer = http.createServer();
    await new Promise<void>(resolve => closedServer.listen(0, '127.0.0.1', resolve));
    const { port } = closedServer.address() as AddressInfo;
    await new Promise(resolve => closedServer.close(resolve));
    return `http://127.0.0.1:${port}`;
  }

  async function listEasCliDirAsync(): Promise<string[]> {
    return (await fs.readdir(easCliDir)).sort();
  }

  it('downloads and extracts the tarball of the fetched version', async () => {
    server.files.set(PRODUCTION_TARBALL_PATH, tarball);
    mockFetchedVersions(VERSIONS);

    const resolution = await resolveEasCliAsync(getOptions());

    expect(resolution).toEqual({
      binPath: expect.any(String),
      version: '28.3.1',
      fallbackReasons: [],
    });
    expect(await fs.readFile(resolution.binPath!, 'utf8')).toBe(FAKE_EAS_CLI);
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
      const resolution = await resolveEasCliAsync(
        getOptions({ tarballBaseUrl: closeDelimitedServer.baseUrl })
      );

      expect(await fs.readFile(resolution.binPath!, 'utf8')).toBe(FAKE_EAS_CLI);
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
    'runs the fetched version with npx, records why and leaves no partial directory when %s',
    async (_name, getBaseUrlAsync) => {
      mockFetchedVersions(VERSIONS);

      const resolution = await resolveEasCliAsync(
        getOptions({ tarballBaseUrl: await getBaseUrlAsync() })
      );

      expect(resolution).toEqual({
        version: '28.3.1',
        fallbackReasons: [
          expect.stringMatching(/^Failed to install .*eas-cli-28\.3\.1\.tar\.gz: ./),
        ],
      });
      expect(await listEasCliDirAsync()).toEqual(['resolution.json']);
    }
  );

  it('uses the install of the same version that another call already moved into place', async () => {
    const existingBinPath = path.join(easCliDir, '28.3.1', EAS_CLI_BIN_PATH_IN_TARBALL);
    await fs.mkdir(path.dirname(existingBinPath), { recursive: true });
    await fs.writeFile(existingBinPath, FAKE_EAS_CLI);
    server.files.set(PRODUCTION_TARBALL_PATH, tarball);
    mockFetchedVersions(VERSIONS);

    const resolution = await resolveEasCliAsync(getOptions());

    expect(resolution).toEqual({
      binPath: existingBinPath,
      version: '28.3.1',
      fallbackReasons: [],
    });
    expect(await listEasCliDirAsync()).toEqual(['28.3.1', 'resolution.json']);
  });

  it('reuses the first resolution without fetching or downloading again', async () => {
    server.files.set(PRODUCTION_TARBALL_PATH, tarball);
    mockFetchedVersions(VERSIONS);
    const firstResolution = await resolveEasCliAsync(getOptions());
    mockFetchedVersions({ STAGING: '28.5.0', PRODUCTION: '28.5.0' });

    const resolution = await resolveEasCliAsync(getOptions());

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
    const options = getOptions({ tarballBaseUrl: undefined });

    try {
      const firstCall = resolveEasCliAsync(options);
      await paused;
      const second = await resolveEasCliAsync(options);
      const third = await resolveEasCliAsync(options);
      release();

      expect(await firstCall).toEqual({ version: '28.2.0', fallbackReasons: [] });
      expect(second).toEqual({ version: '28.2.0', fallbackReasons: [] });
      expect(third).toEqual({ version: '28.2.0', fallbackReasons: [] });
      expect(fetchEasCliVersionsAsync).toHaveBeenCalledTimes(2);
    } finally {
      release();
      writeFileSpy.mockRestore();
    }
  });

  it('downloads the tarball of the version that latest points to and records why when the fetch fails', async () => {
    server.files.set('/eas-cli/eas-cli-28.6.0.tar.gz', tarball);
    jest.mocked(fetchEasCliVersionsAsync).mockRejectedValue(new Error('fetch failed'));

    const resolution = await resolveEasCliAsync(
      getOptions({ env: { ...getOptions().env, FAKE_LATEST_VERSION: '28.6.0' } })
    );

    expect(resolution).toEqual({
      binPath: expect.any(String),
      version: '28.6.0',
      fallbackReasons: ['Failed to fetch cli-versions.json: fetch failed'],
    });
    expect(server.requestedPaths).toEqual(['/eas-cli/eas-cli-28.6.0.tar.gz']);
  });

  it('pins no version and downloads nothing, and records why, when the fetch and the npm lookup fail', async () => {
    server.files.set(PRODUCTION_TARBALL_PATH, tarball);
    jest.mocked(fetchEasCliVersionsAsync).mockRejectedValue(new Error('fetch failed'));

    const resolution = await resolveEasCliAsync(getOptions());

    expect(resolution).toEqual({
      fallbackReasons: [
        'Failed to fetch cli-versions.json: fetch failed',
        expect.stringMatching(/^npm view eas-cli@latest failed: ./),
      ],
    });
    expect(server.requestedPaths).toEqual([]);
  });

  it.each([
    ['STAGING', '28.4.0'],
    ['PRODUCTION', '28.3.1'],
  ] as const)('downloads the %s version', async (channel, expectedVersion) => {
    server.files.set('/eas-cli/eas-cli-28.3.1.tar.gz', tarball);
    server.files.set('/eas-cli/eas-cli-28.4.0.tar.gz', tarball);
    mockFetchedVersions(VERSIONS);

    const resolution = await resolveEasCliAsync(getOptions({ channel }));

    expect(resolution.version).toBe(expectedVersion);
    expect(server.requestedPaths).toEqual([`/eas-cli/eas-cli-${expectedVersion}.tar.gz`]);
  });

  it('runs the fetched version with npx when no tarball base URL is set', async () => {
    mockFetchedVersions(VERSIONS);

    const resolution = await resolveEasCliAsync(getOptions({ tarballBaseUrl: undefined }));

    expect(resolution).toEqual({ version: '28.3.1', fallbackReasons: [] });
    expect(server.requestedPaths).toEqual([]);
  });

  it('resolves again when the cache file holds an invalid result', async () => {
    await fs.mkdir(easCliDir);
    await fs.writeFile(
      path.join(easCliDir, 'resolution.json'),
      JSON.stringify({ npxVersion: '28.1.0' })
    );
    mockFetchedVersions(VERSIONS);

    const resolution = await resolveEasCliAsync(getOptions({ tarballBaseUrl: undefined }));

    expect(resolution).toEqual({ version: '28.3.1', fallbackReasons: [] });
  });

  it('runs the fetched version with npx when the eas-cli directory cannot be created', async () => {
    await fs.writeFile(easCliDir, '');
    server.files.set(PRODUCTION_TARBALL_PATH, tarball);
    mockFetchedVersions(VERSIONS);

    const resolution = await resolveEasCliAsync(getOptions());

    expect(resolution).toEqual({
      version: '28.3.1',
      fallbackReasons: [expect.stringMatching(/^Failed to install .*eas-cli-28\.3\.1\.tar\.gz: ./)],
    });
  });
});

describe(readEasCliFallbacksAsync, () => {
  it('reads the version, the install and the reasons of a resolution that fell back', async () => {
    jest.mocked(fetchEasCliVersionsAsync).mockRejectedValue(new Error('fetch failed'));
    await resolveEasCliAsync(
      getOptions({ env: { ...getOptions().env, FAKE_LATEST_VERSION: '28.6.0' } })
    );

    const fallbacks = await readEasCliFallbacksAsync({ easCliDir });

    expect(fallbacks).toEqual({
      version: '28.6.0',
      ranFromTarball: false,
      reasons: [
        'Failed to fetch cli-versions.json: fetch failed',
        expect.stringMatching(/^Failed to install .*eas-cli-28\.6\.0\.tar\.gz: ./),
      ],
    });
  });

  it('reads nothing when the resolution did not fall back', async () => {
    server.files.set(PRODUCTION_TARBALL_PATH, tarball);
    mockFetchedVersions(VERSIONS);
    await resolveEasCliAsync(getOptions());

    expect(await readEasCliFallbacksAsync({ easCliDir })).toBeUndefined();
  });

  it('reads nothing when the job never resolved eas-cli', async () => {
    expect(await readEasCliFallbacksAsync({ easCliDir })).toBeUndefined();
  });
});
