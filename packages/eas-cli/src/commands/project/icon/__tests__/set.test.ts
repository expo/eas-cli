import { Config } from '@oclif/core';
import { vol } from 'memfs';

import { ExpoGraphqlClient } from '../../../../commandUtils/context/contextUtils/createGraphqlClient';
import { AppUploadSessionType } from '../../../../graphql/generated';
import { UploadSessionMutation } from '../../../../graphql/mutations/UploadSessionMutation';
import { AppQuery } from '../../../../graphql/queries/AppQuery';
import { getAppIconSourceAsync } from '../../../../project/appIcon';
import { getPrivateExpoConfigAsync } from '../../../../project/expoConfig';
import {
  uploadAppScopedFileAtPathToGCSAsync,
  uploadFileToSignedUrlAsync,
} from '../../../../uploads';
import { sleepAsync } from '../../../../utils/promise';
import { resolveVcsClient } from '../../../../vcs';
import { Client as VcsClient } from '../../../../vcs/vcs';
import Log from '../../../../log';
import ProjectIconSet from '../set';

jest.mock('fs');
jest.mock('../../../../graphql/mutations/UploadSessionMutation');
jest.mock('../../../../graphql/queries/AppQuery');
jest.mock('../../../../project/expoConfig');
jest.mock('../../../../log');
jest.mock('../../../../ora', () => ({
  ora: jest.fn(() => {
    const spinner = {
      fail: jest.fn(),
      start: jest.fn(),
      stop: jest.fn(),
      succeed: jest.fn(),
    };
    spinner.start.mockReturnValue(spinner);
    return spinner;
  }),
}));
jest.mock('../../../../uploads');
jest.mock('../../../../utils/promise');
jest.mock('../../../../vcs');

const mockByIdAsync = jest.mocked(AppQuery.byIdAsync);
const mockByIdProfileImageUrlAsync = jest.mocked(AppQuery.byIdProfileImageUrlAsync);
const mockUploadAsync = jest.mocked(uploadAppScopedFileAtPathToGCSAsync);
const mockSleepAsync = jest.mocked(sleepAsync);
const mockCreateSessionWithFingerprintAsync = jest.mocked(
  UploadSessionMutation.createProfileImageUploadSessionWithAppIconFingerprintAsync
);
const mockUploadToSignedUrlAsync = jest.mocked(uploadFileToSignedUrlAsync);
const mockGetPrivateExpoConfigAsync = jest.mocked(getPrivateExpoConfigAsync);
const mockIsFileIgnoredAsync = jest.fn<Promise<boolean>, [string]>();

function getMockOclifConfig(): Config {
  const config = new Config({ root: __dirname });
  config.runHook = async () => ({
    failures: [],
    successes: [],
  });
  return config;
}

describe(ProjectIconSet, () => {
  const graphqlClient = {} as ExpoGraphqlClient;
  const mockConfig = getMockOclifConfig();
  const projectId = 'project-123';

  let now: number;

  beforeEach(() => {
    vol.reset();
    jest.clearAllMocks();

    now = 0;
    jest.spyOn(Date, 'now').mockImplementation(() => now);
    mockSleepAsync.mockImplementation(async ms => {
      now += ms;
    });

    mockGetPrivateExpoConfigAsync.mockResolvedValue({ name: 'My App', slug: 'my-app' });
    mockIsFileIgnoredAsync.mockResolvedValue(false);
    jest.mocked(resolveVcsClient).mockReturnValue({
      getRootPathAsync: async () => '/app',
      isFileIgnoredAsync: mockIsFileIgnoredAsync,
    } as unknown as VcsClient);
    mockByIdAsync.mockResolvedValue({
      id: projectId,
      fullName: '@test-account/test-project',
      slug: 'test-project',
      ownerAccount: { name: 'test-account' },
    } as any);
  });

  afterEach(() => {
    jest.restoreAllMocks();
  });

  function createCommand(argv: string[]): ProjectIconSet {
    const command = new ProjectIconSet(argv, mockConfig);
    // @ts-expect-error getContextAsync is protected
    jest.spyOn(command, 'getContextAsync').mockResolvedValue({
      projectId,
      projectDir: '/app',
      loggedIn: { graphqlClient },
    });
    return command;
  }

  it('uploads the icon and polls until the icon URL changes', async () => {
    vol.fromJSON({ '/app/icon.png': 'fake-png-bytes' });
    mockByIdProfileImageUrlAsync
      .mockResolvedValueOnce('https://example.com/old.png')
      .mockResolvedValueOnce('https://example.com/old.png')
      .mockResolvedValueOnce('https://example.com/new.png');

    const command = createCommand(['/app/icon.png']);
    await command.runAsync();

    expect(mockUploadAsync).toHaveBeenCalledWith(graphqlClient, {
      type: AppUploadSessionType.ProfileImageUpload,
      appId: projectId,
      path: '/app/icon.png',
    });
    expect(mockByIdProfileImageUrlAsync).toHaveBeenCalledTimes(3);
    expect(mockCreateSessionWithFingerprintAsync).not.toHaveBeenCalled();
  });

  describe('when the app icon is an Xcode .icon file', () => {
    const uploadSession = {
      url: 'https://storage.example.com/upload',
      headers: {},
      bucketKey: 'profile-images/upload',
    };

    beforeEach(() => {
      vol.fromJSON({
        '/app/icon.png': 'fake-png-bytes',
        '/app/assets/app.icon/icon.json': '{}',
        '/app/assets/app.icon/Assets/logo.png': 'logo',
      });
      mockGetPrivateExpoConfigAsync.mockResolvedValue({
        name: 'My App',
        slug: 'my-app',
        ios: { icon: './assets/app.icon' },
      });
      mockByIdProfileImageUrlAsync
        .mockResolvedValueOnce(null)
        .mockResolvedValueOnce('https://example.com/new.png');
      mockCreateSessionWithFingerprintAsync.mockResolvedValue(uploadSession);
    });

    it('uploads the image with the fingerprint of the .icon file', async () => {
      await createCommand(['/app/icon.png']).runAsync();

      // The same fingerprint as builds send, so that builds stop asking for the image.
      const buildSource = await getAppIconSourceAsync({
        field: 'ios.icon',
        path: '/app/assets/app.icon',
        iconComposer: true,
      });
      expect(mockCreateSessionWithFingerprintAsync).toHaveBeenCalledWith(graphqlClient, {
        appID: projectId,
        appIconFingerprint: buildSource?.fingerprint,
      });
      expect(mockUploadToSignedUrlAsync).toHaveBeenCalledWith('/app/icon.png', uploadSession, {
        signal: expect.any(AbortSignal),
      });
      expect(mockUploadAsync).not.toHaveBeenCalled();
    });

    it('uploads the image without the fingerprint when the server rejects it', async () => {
      mockCreateSessionWithFingerprintAsync.mockRejectedValue(
        new Error('Unknown argument "appIconFingerprint"')
      );

      await createCommand(['/app/icon.png']).runAsync();

      expect(mockUploadToSignedUrlAsync).not.toHaveBeenCalled();
      expect(mockUploadAsync).toHaveBeenCalledTimes(1);
      expect(Log.warn).not.toHaveBeenCalled();
    });

    it('uploads the image without the fingerprint when the fingerprint cannot be computed', async () => {
      mockGetPrivateExpoConfigAsync.mockRejectedValue(new Error('Invalid app config'));

      await createCommand(['/app/icon.png']).runAsync();

      expect(mockCreateSessionWithFingerprintAsync).not.toHaveBeenCalled();
      expect(mockUploadAsync).toHaveBeenCalledTimes(1);
      expect(Log.warn).not.toHaveBeenCalled();
    });

    it('retries a failed upload with a new session that has the fingerprint', async () => {
      mockUploadToSignedUrlAsync.mockRejectedValueOnce(new Error('Upload failed'));

      await createCommand(['/app/icon.png']).runAsync();

      expect(mockCreateSessionWithFingerprintAsync).toHaveBeenCalledTimes(2);
      expect(mockUploadToSignedUrlAsync).toHaveBeenCalledTimes(2);
      expect(mockUploadAsync).not.toHaveBeenCalled();
    });

    it('warns when the session for the retry cannot be created', async () => {
      mockUploadToSignedUrlAsync.mockRejectedValueOnce(new Error('Upload failed'));
      mockCreateSessionWithFingerprintAsync
        .mockResolvedValueOnce(uploadSession)
        .mockRejectedValueOnce(new Error('Server error'));

      await createCommand(['/app/icon.png']).runAsync();

      expect(mockUploadAsync).toHaveBeenCalledTimes(1);
      expect(Log.warn).toHaveBeenCalled();
    });

    it('uploads the image without the fingerprint when both uploads with it fail', async () => {
      mockUploadToSignedUrlAsync.mockRejectedValue(new Error('Upload failed'));

      await createCommand(['/app/icon.png']).runAsync();

      expect(mockCreateSessionWithFingerprintAsync).toHaveBeenCalledTimes(2);
      expect(mockUploadAsync).toHaveBeenCalledTimes(1);
      expect(Log.warn).toHaveBeenCalled();
    });

    it('does not use a .icon file that builds leave out', async () => {
      mockIsFileIgnoredAsync.mockResolvedValue(true);

      await createCommand(['/app/icon.png']).runAsync();

      expect(mockIsFileIgnoredAsync).toHaveBeenCalledWith('assets/app.icon/icon.json');
      expect(mockCreateSessionWithFingerprintAsync).not.toHaveBeenCalled();
      expect(mockUploadAsync).toHaveBeenCalledTimes(1);
    });
  });

  it('succeeds when the project had no icon before', async () => {
    vol.fromJSON({ '/app/icon.jpg': 'fake-jpg-bytes' });
    mockByIdProfileImageUrlAsync
      .mockResolvedValueOnce(null)
      .mockResolvedValueOnce('https://example.com/new.png');

    const command = createCommand(['/app/icon.jpg']);
    await command.runAsync();

    expect(mockUploadAsync).toHaveBeenCalledTimes(1);
  });

  it('throws when the file does not exist', async () => {
    const command = createCommand(['/app/missing.png']);
    await expect(command.runAsync()).rejects.toThrow('No file found at /app/missing.png');
    expect(mockUploadAsync).not.toHaveBeenCalled();
  });

  it('throws for an unsupported image format', async () => {
    vol.fromJSON({ '/app/icon.gif': 'fake-gif-bytes' });

    const command = createCommand(['/app/icon.gif']);
    await expect(command.runAsync()).rejects.toThrow('Unsupported image format ".gif"');
    expect(mockUploadAsync).not.toHaveBeenCalled();
  });

  it('throws for a file over the size limit', async () => {
    vol.fromJSON({ '/app/icon.png': 'x'.repeat(10 * 1024 * 1024 + 1) });

    const command = createCommand(['/app/icon.png']);
    await expect(command.runAsync()).rejects.toThrow('maximum allowed size is 10 MB');
    expect(mockUploadAsync).not.toHaveBeenCalled();
  });

  it('throws when the icon is not processed before the timeout', async () => {
    vol.fromJSON({ '/app/icon.png': 'fake-png-bytes' });
    mockByIdProfileImageUrlAsync.mockResolvedValue('https://example.com/old.png');

    const command = createCommand(['/app/icon.png']);
    await expect(command.runAsync()).rejects.toThrow(
      'Timed out waiting for the icon to be processed'
    );
    expect(mockUploadAsync).toHaveBeenCalledTimes(1);
  });
});
