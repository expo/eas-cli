import { ExpoConfig } from '@expo/config';
import { vol } from 'memfs';
import { PNG } from 'pngjs';

import {
  ExpoGraphqlClient,
  createGraphqlClient,
} from '../../commandUtils/context/contextUtils/createGraphqlClient';
import { AppMutation } from '../../graphql/mutations/AppMutation';
import Log from '../../log';
import { exportIconComposerImageAsync, getIctoolPathAsync } from '../../project/iconComposer';
import { uploadFileToSignedUrlAsync } from '../../uploads';
import { Client as VcsClient } from '../../vcs/vcs';
import { maybeUpdateProjectIconAfterBuildAsync } from '../projectIconAfterBuild';

jest.mock('fs');
jest.mock('../../commandUtils/context/contextUtils/createGraphqlClient');
jest.mock('../../graphql/mutations/AppMutation');
jest.mock('../../log');
jest.mock('../../project/iconComposer', () => ({
  ...jest.requireActual('../../project/iconComposer'),
  getIctoolPathAsync: jest.fn(),
  exportIconComposerImageAsync: jest.fn(),
}));
jest.mock('../../uploads');

const mockRequestAppIconSyncAsync = jest.mocked(AppMutation.requestAppIconSyncAsync);
const mockUploadAsync = jest.mocked(uploadFileToSignedUrlAsync);
const mockCreateGraphqlClient = jest.mocked(createGraphqlClient);

const graphqlClient = {} as ExpoGraphqlClient;
const mockIsFileIgnoredAsync = jest.fn<Promise<boolean>, [string]>();
const vcsClient = {
  getRootPathAsync: async () => '/app',
  isFileIgnoredAsync: mockIsFileIgnoredAsync,
} as unknown as VcsClient;
const projectId = 'project-123';
const uploadSession = {
  url: 'https://storage.example.com/upload',
  headers: {},
  bucketKey: 'profile-images/upload',
};

function pngBytes(): Buffer {
  const image = new PNG({ width: 4, height: 4 });
  image.data.fill(200);
  return PNG.sync.write(image);
}

async function runAsync(exp: ExpoConfig, { onBuildServer = false } = {}): Promise<void> {
  await maybeUpdateProjectIconAfterBuildAsync(graphqlClient, {
    projectId,
    projectDir: '/app',
    exp,
    vcsClient,
    onBuildServer,
  });
}

beforeEach(() => {
  vol.reset();
  jest.resetAllMocks();
  mockIsFileIgnoredAsync.mockResolvedValue(false);
  mockRequestAppIconSyncAsync.mockResolvedValue({
    needed: false,
    skipReason: 'UP_TO_DATE',
    uploadSession: null,
  });
});

it('does nothing when the app has no icon', async () => {
  vol.fromJSON({ '/app/package.json': '{}' });

  await runAsync({ name: 'My App', slug: 'my-app' });

  expect(mockRequestAppIconSyncAsync).not.toHaveBeenCalled();
});

it('sends the fingerprint and does not upload when expo.dev does not need the icon', async () => {
  vol.fromJSON({ '/app/assets/icon.png': 'icon' });

  await runAsync({ name: 'My App', slug: 'my-app', icon: './assets/icon.png' });

  expect(mockRequestAppIconSyncAsync).toHaveBeenCalledWith(graphqlClient, {
    appId: projectId,
    fingerprint: expect.stringMatching(/^v1:[0-9a-f]{64}$/),
    sourceFiles: [{ role: 'ICON', sha256: expect.stringMatching(/^[0-9a-f]{64}$/) }],
  });
  expect(mockUploadAsync).not.toHaveBeenCalled();
  expect(Log.withTick).not.toHaveBeenCalled();
});

it('uploads the icon when expo.dev needs it', async () => {
  vol.fromJSON({ '/app/assets/icon.png': 'icon' });
  mockRequestAppIconSyncAsync.mockResolvedValue({
    needed: true,
    skipReason: null,
    uploadSession,
  });

  await runAsync({ name: 'My App', slug: 'my-app', icon: './assets/icon.png' });

  expect(mockUploadAsync).toHaveBeenCalledWith('/app/assets/icon.png', uploadSession, {
    signal: expect.any(AbortSignal),
  });
  expect(Log.withTick).toHaveBeenCalledWith(expect.stringContaining('./assets/icon.png'));
});

it('draws an adaptive icon, uploads it, and removes the drawn image', async () => {
  vol.mkdirSync('/app/assets', { recursive: true });
  vol.writeFileSync('/app/assets/foreground.png', pngBytes());
  mockRequestAppIconSyncAsync.mockResolvedValue({
    needed: true,
    skipReason: null,
    uploadSession,
  });

  await runAsync({
    name: 'My App',
    slug: 'my-app',
    android: {
      adaptiveIcon: { foregroundImage: './assets/foreground.png', backgroundColor: '#FF0000' },
    },
  });

  expect(mockRequestAppIconSyncAsync.mock.calls[0][1].sourceFiles).toEqual([
    { role: 'FOREGROUND', sha256: expect.any(String) },
  ]);
  const uploadedPath = mockUploadAsync.mock.calls[0][0];
  expect(uploadedPath).toMatch(/app-icon-.*\.png$/);
  expect(vol.existsSync(uploadedPath)).toBe(false);
});

it('removes the drawn image when the upload fails', async () => {
  vol.mkdirSync('/app/assets', { recursive: true });
  vol.writeFileSync('/app/assets/foreground.png', pngBytes());
  mockRequestAppIconSyncAsync.mockResolvedValue({ needed: true, skipReason: null, uploadSession });
  mockUploadAsync.mockRejectedValue(new Error('Upload failed'));

  await runAsync({
    name: 'My App',
    slug: 'my-app',
    android: { adaptiveIcon: { foregroundImage: './assets/foreground.png' } },
  });

  expect(vol.existsSync(mockUploadAsync.mock.calls[0][0])).toBe(false);
});

it('shows the full path of an icon outside the project', async () => {
  vol.fromJSON({ '/shared/icon.png': 'icon' });
  mockRequestAppIconSyncAsync.mockResolvedValue({ needed: true, skipReason: null, uploadSession });

  await runAsync({ name: 'My App', slug: 'my-app', icon: '../shared/icon.png' });

  expect(Log.withTick).toHaveBeenCalledWith(expect.stringContaining('from /shared/icon.png'));
});

it('uses its own GraphQL client when it gets authentication info', async () => {
  vol.fromJSON({ '/app/assets/icon.png': 'icon' });
  const ownClient = {} as ExpoGraphqlClient;
  mockCreateGraphqlClient.mockReturnValue(ownClient);
  const authenticationInfo = { accessToken: 'token', sessionSecret: null };

  await maybeUpdateProjectIconAfterBuildAsync(graphqlClient, {
    projectId,
    projectDir: '/app',
    exp: { name: 'My App', slug: 'my-app', icon: './assets/icon.png' },
    vcsClient,
    onBuildServer: false,
    authenticationInfo,
  });

  expect(mockCreateGraphqlClient).toHaveBeenCalledWith(authenticationInfo, {
    requestTimeoutMs: expect.any(Number),
  });
  expect(mockRequestAppIconSyncAsync).toHaveBeenCalledWith(ownClient, expect.anything());
});

it('skips icons that builds do not include', async () => {
  vol.fromJSON({ '/app/assets/icon.png': 'icon' });
  mockIsFileIgnoredAsync.mockResolvedValue(true);

  await runAsync({ name: 'My App', slug: 'my-app', icon: './assets/icon.png' });

  expect(mockIsFileIgnoredAsync).toHaveBeenCalledWith('assets/icon.png');
  expect(mockRequestAppIconSyncAsync).not.toHaveBeenCalled();
});

describe('Xcode .icon files without Icon Composer', () => {
  const exp = { name: 'My App', slug: 'my-app', ios: { icon: './assets/app.icon' } } as ExpoConfig;

  beforeEach(() => {
    vol.fromJSON({
      '/app/assets/app.icon/icon.json': '{}',
      '/app/assets/app.icon/Assets/logo.png': 'logo',
    });
    jest.mocked(getIctoolPathAsync).mockResolvedValue(null);
    mockRequestAppIconSyncAsync.mockResolvedValue({
      needed: true,
      skipReason: null,
      uploadSession,
    });
  });

  it('sends the layer hashes and tells how to set the icon by hand', async () => {
    await runAsync(exp);

    expect(mockRequestAppIconSyncAsync.mock.calls[0][1].sourceFiles).toEqual([
      { role: 'ICON_COMPOSER_ASSET', sha256: expect.any(String) },
    ]);
    expect(mockUploadAsync).not.toHaveBeenCalled();
    expect(Log.log).toHaveBeenCalledWith(expect.stringContaining('eas project:icon:set'));
  });

  it('only logs a debug message on a build server', async () => {
    await runAsync(exp, { onBuildServer: true });

    expect(Log.log).not.toHaveBeenCalled();
    expect(Log.debug).toHaveBeenCalled();
  });
});

it('exports a .icon file, uploads it, and removes the exported image', async () => {
  vol.fromJSON({
    '/app/assets/app.icon/icon.json': '{}',
    '/app/assets/app.icon/Assets/logo.png': 'logo',
  });
  jest.mocked(getIctoolPathAsync).mockResolvedValue('/usr/bin/ictool');
  jest.mocked(exportIconComposerImageAsync).mockImplementation(async (_, { outputPath }) => {
    vol.writeFileSync(outputPath, 'exported');
  });
  mockRequestAppIconSyncAsync.mockResolvedValue({ needed: true, skipReason: null, uploadSession });

  await runAsync({ name: 'My App', slug: 'my-app', ios: { icon: './assets/app.icon' } });

  const uploadedPath = mockUploadAsync.mock.calls[0][0];
  expect(uploadedPath).toBe(
    jest.mocked(exportIconComposerImageAsync).mock.calls[0][1].outputPath
  );
  expect(vol.existsSync(uploadedPath)).toBe(false);
  expect(Log.withTick).toHaveBeenCalledWith(expect.stringContaining('your Xcode icon'));
});

it('removes the image when Icon Composer fails', async () => {
  vol.fromJSON({
    '/app/assets/app.icon/icon.json': '{}',
    '/app/assets/app.icon/Assets/logo.png': 'logo',
  });
  jest.mocked(getIctoolPathAsync).mockResolvedValue('/usr/bin/ictool');
  jest.mocked(exportIconComposerImageAsync).mockImplementation(async (_, { outputPath }) => {
    vol.writeFileSync(outputPath, 'partial');
    throw new Error('ictool failed');
  });
  mockRequestAppIconSyncAsync.mockResolvedValue({ needed: true, skipReason: null, uploadSession });

  await runAsync({ name: 'My App', slug: 'my-app', ios: { icon: './assets/app.icon' } });

  const outputPath = jest.mocked(exportIconComposerImageAsync).mock.calls[0][1].outputPath;
  expect(vol.existsSync(outputPath)).toBe(false);
  expect(mockUploadAsync).not.toHaveBeenCalled();
});

it('never throws, even for a rejection that is not an Error', async () => {
  vol.fromJSON({ '/app/assets/icon.png': 'icon' });
  mockRequestAppIconSyncAsync.mockRejectedValue(undefined);

  await expect(
    runAsync({ name: 'My App', slug: 'my-app', icon: './assets/icon.png' })
  ).resolves.toBeUndefined();
});

it('never throws when the upload fails', async () => {
  vol.fromJSON({ '/app/assets/icon.png': 'icon' });
  mockRequestAppIconSyncAsync.mockResolvedValue({ needed: true, skipReason: null, uploadSession });
  mockUploadAsync.mockRejectedValue(new Error('Upload failed'));

  await expect(
    runAsync({ name: 'My App', slug: 'my-app', icon: './assets/icon.png' })
  ).resolves.toBeUndefined();
  expect(Log.withTick).not.toHaveBeenCalled();
});

it('returns after the time limit', async () => {
  const controller = new AbortController();
  const timeoutSpy = jest.spyOn(AbortSignal, 'timeout').mockReturnValue(controller.signal);
  try {
    vol.fromJSON({ '/app/assets/icon.png': 'icon' });
    // The request never answers, so only the time limit can end the step.
    mockRequestAppIconSyncAsync.mockImplementation(() => {
      controller.abort();
      return new Promise(() => {});
    });

    await expect(
      runAsync({ name: 'My App', slug: 'my-app', icon: './assets/icon.png' })
    ).resolves.toBeUndefined();
    expect(mockRequestAppIconSyncAsync).toHaveBeenCalled();
    expect(timeoutSpy).toHaveBeenCalledWith(30_000);
    expect(mockUploadAsync).not.toHaveBeenCalled();
  } finally {
    timeoutSpy.mockRestore();
  }
});

it('never throws', async () => {
  vol.fromJSON({ '/app/assets/icon.png': 'icon' });
  mockRequestAppIconSyncAsync.mockRejectedValue(new Error('Network error'));

  await expect(
    runAsync({ name: 'My App', slug: 'my-app', icon: './assets/icon.png' })
  ).resolves.toBeUndefined();
  expect(Log.debug).toHaveBeenCalledWith(expect.stringContaining('Network error'));
  expect(Log.warn).not.toHaveBeenCalled();
});
