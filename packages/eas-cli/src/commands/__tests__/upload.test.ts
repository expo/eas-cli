import fs from 'fs-extra';
import os from 'os';
import path from 'path';

import { getMockOclifConfig } from '../../__tests__/commands/utils';
import { getBuildLogsUrl } from '../../build/utils/url';
import { ExpoGraphqlClient } from '../../commandUtils/context/contextUtils/createGraphqlClient';
import { findProjectDirAndVerifyProjectSetupAsync } from '../../commandUtils/context/contextUtils/findProjectDirAndVerifyProjectSetupAsync';
import {
  AppPlatform,
  BuildFragment,
  DistributionType,
  LocalBuildArchiveSourceType,
  UploadSessionType,
} from '../../graphql/generated';
import { FingerprintMutation } from '../../graphql/mutations/FingerprintMutation';
import { LocalBuildMutation } from '../../graphql/mutations/LocalBuildMutation';
import Log from '../../log';
import { uploadFileAtPathToGCSAsync } from '../../uploads';
import { enableJsonOutput, printJsonOnlyOutput } from '../../utils/json';
import BuildUpload from '../upload';

jest.mock('../../commandUtils/context/contextUtils/findProjectDirAndVerifyProjectSetupAsync');
jest.mock('../../graphql/mutations/FingerprintMutation');
jest.mock('../../graphql/mutations/LocalBuildMutation');
jest.mock('../../log');
jest.mock('../../uploads');
jest.mock('../../utils/json');

const mockFindProjectDirAndVerifyProjectSetupAsync = jest.mocked(
  findProjectDirAndVerifyProjectSetupAsync
);
const mockCreateFingerprintAsync = jest.mocked(FingerprintMutation.createFingerprintAsync);
const mockCreateLocalBuildAsync = jest.mocked(LocalBuildMutation.createLocalBuildAsync);
const mockUploadFileAtPathToGCSAsync = jest.mocked(uploadFileAtPathToGCSAsync);
const mockEnableJsonOutput = jest.mocked(enableJsonOutput);
const mockPrintJsonOnlyOutput = jest.mocked(printJsonOnlyOutput);

// Minimal valid empty ZIP archive (22-byte End of Central Directory record).
const EMPTY_ZIP_BUFFER = Buffer.from('504b0506000000000000000000000000000000000000', 'hex');

describe(BuildUpload, () => {
  const graphqlClient = {} as ExpoGraphqlClient;
  const mockConfig = getMockOclifConfig();
  const defaultProjectId = 'default-project-id';
  const overrideProjectId = 'override-project-id';
  const mockBuild = {
    id: 'build-123',
    app: {
      id: overrideProjectId,
      slug: 'my-app',
      ownerAccount: {
        name: 'my-account',
      },
    },
  } as BuildFragment;

  let tmpDir: string;
  let apkPath: string;
  let ipaPath: string;

  beforeEach(async () => {
    jest.resetAllMocks();
    tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'eas-upload-test-'));
    apkPath = path.join(tmpDir, 'app.apk');
    ipaPath = path.join(tmpDir, 'app.ipa');
    await fs.writeFile(apkPath, EMPTY_ZIP_BUFFER);
    await fs.writeFile(ipaPath, EMPTY_ZIP_BUFFER);

    mockUploadFileAtPathToGCSAsync.mockResolvedValue('mock-bucket-key');
    mockCreateFingerprintAsync.mockResolvedValue({ id: 'fp-1', hash: 'abc123' } as any);
    mockCreateLocalBuildAsync.mockResolvedValue(mockBuild);
  });

  afterEach(async () => {
    await fs.remove(tmpDir);
  });

  function createCommand(argv: string[]): {
    command: BuildUpload;
    getContextAsync: jest.SpyInstance;
  } {
    const command = new BuildUpload(argv, mockConfig);
    const getContextAsync = jest
      .spyOn(command as any, 'getContextAsync')
      .mockImplementation(async (_commandClass: any, { projectIdOverride }: any) => ({
        projectId: projectIdOverride ?? defaultProjectId,
        loggedIn: { graphqlClient },
      }));
    return { command, getContextAsync };
  }

  it('passes --project-id as projectIdOverride to getContextAsync and uses it for mutations', async () => {
    const { command, getContextAsync } = createCommand([
      '--project-id',
      overrideProjectId,
      '--platform',
      'android',
      '--build-path',
      apkPath,
      '--fingerprint',
      'abc123',
      '--non-interactive',
    ]);

    await command.runAsync();

    expect(getContextAsync).toHaveBeenCalledWith(
      BuildUpload,
      expect.objectContaining({
        nonInteractive: true,
        projectIdOverride: overrideProjectId,
      })
    );
    expect(mockCreateFingerprintAsync).toHaveBeenCalledWith(graphqlClient, overrideProjectId, {
      hash: 'abc123',
    });
    expect(mockUploadFileAtPathToGCSAsync).toHaveBeenCalledWith(
      graphqlClient,
      UploadSessionType.EasShareGcsAppArchive,
      apkPath,
      expect.any(Function)
    );
    expect(mockCreateLocalBuildAsync).toHaveBeenCalledWith(
      graphqlClient,
      overrideProjectId,
      { platform: AppPlatform.Android, simulator: false },
      { type: LocalBuildArchiveSourceType.Gcs, bucketKey: 'mock-bucket-key' },
      expect.objectContaining({
        distribution: DistributionType.Internal,
        fingerprintHash: 'abc123',
      })
    );
    expect(Log.withTick).toHaveBeenCalledWith(
      `Shareable link to the build: ${getBuildLogsUrl(mockBuild)}`
    );
  });

  it('passes projectIdOverride as undefined when --project-id is omitted', async () => {
    const { command, getContextAsync } = createCommand([
      '--platform',
      'android',
      '--build-path',
      apkPath,
      '--non-interactive',
    ]);

    await command.runAsync();

    expect(getContextAsync).toHaveBeenCalledWith(
      BuildUpload,
      expect.objectContaining({
        nonInteractive: true,
        projectIdOverride: undefined,
      })
    );
    expect(mockCreateLocalBuildAsync).toHaveBeenCalledWith(
      graphqlClient,
      defaultProjectId,
      expect.any(Object),
      expect.any(Object),
      expect.any(Object)
    );
  });

  it.each(['', '   '])(
    'rejects explicitly empty or whitespace-only --project-id (%j) before resolving context or uploading',
    async emptyProjectId => {
      const { command, getContextAsync } = createCommand([
        `--project-id=${emptyProjectId}`,
        '--platform',
        'android',
        '--build-path',
        apkPath,
        '--non-interactive',
      ]);

      await expect(command.runAsync()).rejects.toThrow('--project-id cannot be empty.');
      expect(getContextAsync).not.toHaveBeenCalled();
      expect(mockCreateFingerprintAsync).not.toHaveBeenCalled();
      expect(mockUploadFileAtPathToGCSAsync).not.toHaveBeenCalled();
      expect(mockCreateLocalBuildAsync).not.toHaveBeenCalled();
    }
  );

  it('outputs JSON with shareable URL when --json and --project-id are passed', async () => {
    const { command, getContextAsync } = createCommand([
      '--project-id',
      overrideProjectId,
      '--platform',
      'android',
      '--build-path',
      apkPath,
      '--json',
    ]);

    await command.runAsync();

    expect(getContextAsync).toHaveBeenCalledWith(
      BuildUpload,
      expect.objectContaining({
        nonInteractive: true,
        projectIdOverride: overrideProjectId,
      })
    );
    expect(mockEnableJsonOutput).toHaveBeenCalled();
    expect(mockPrintJsonOnlyOutput).toHaveBeenCalledWith({
      url: getBuildLogsUrl(mockBuild),
    });
  });

  it('uploads an iOS .ipa from a directory without a project config when --project-id is provided', async () => {
    const originalCwd = process.cwd();
    const emptyDir = await fs.mkdtemp(path.join(os.tmpdir(), 'eas-upload-empty-'));

    try {
      process.chdir(emptyDir);
      const command = new BuildUpload(
        [
          '--project-id',
          overrideProjectId,
          '--platform',
          'ios',
          '--build-path',
          ipaPath,
          '--non-interactive',
        ],
        mockConfig
      );
      // Stub EasCommand internals so runAsync() exercises the real getContextAsync() +
      // ProjectIdContextField short-circuit without hitting auth or telemetry.
      (command as any).sessionManagerInternal = {
        ensureLoggedInAsync: jest.fn().mockResolvedValue({
          actor: { featureGates: {} },
          authenticationInfo: { accessToken: 'test-token', sessionSecret: null },
        }),
        getGraphqlClient: jest.fn().mockReturnValue(graphqlClient),
      };
      (command as any).analyticsInternal = {};

      await command.runAsync();

      expect(mockFindProjectDirAndVerifyProjectSetupAsync).not.toHaveBeenCalled();
      expect(mockCreateLocalBuildAsync).toHaveBeenCalledWith(
        graphqlClient,
        overrideProjectId,
        { platform: AppPlatform.Ios, simulator: true },
        { type: LocalBuildArchiveSourceType.Gcs, bucketKey: 'mock-bucket-key' },
        expect.objectContaining({
          distribution: DistributionType.Internal,
        })
      );
    } finally {
      process.chdir(originalCwd);
      await fs.remove(emptyDir);
    }
  });
});
