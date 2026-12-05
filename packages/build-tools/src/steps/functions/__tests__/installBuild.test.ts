import { UserError } from '@expo/eas-build-job';
import { BuildRuntimePlatform } from '@expo/steps';
import spawn from '@expo/turtle-spawn';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

import { createGlobalContextMock } from '../../../__tests__/utils/context';
import { createMockLogger } from '../../../__tests__/utils/logger';
import { createInstallBuildFunction, installBuildAsync } from '../installBuild';

jest.mock('@expo/turtle-spawn', () => ({
  __esModule: true,
  default: jest.fn(),
}));

const mockedSpawn = jest.mocked(spawn);
const temporaryDirectories: string[] = [];

async function makeTemporaryDirectoryAsync(): Promise<string> {
  const temporaryDirectory = await fs.promises.mkdtemp(
    path.join(os.tmpdir(), 'install-build-test-')
  );
  temporaryDirectories.push(temporaryDirectory);
  return temporaryDirectory;
}

describe(installBuildAsync, () => {
  beforeEach(() => {
    jest.clearAllMocks();
    mockedSpawn.mockResolvedValue({ stdout: '', stderr: '' } as any);
  });

  afterAll(async () => {
    await Promise.all(
      temporaryDirectories.map(temporaryDirectory =>
        fs.promises.rm(temporaryDirectory, { recursive: true, force: true })
      )
    );
  });

  it('installs an iOS Simulator .app', async () => {
    const temporaryDirectory = await makeTemporaryDirectoryAsync();
    const artifactPath = path.join(temporaryDirectory, 'Example.app');
    await fs.promises.mkdir(artifactPath);
    const logger = createMockLogger();
    mockedSpawn.mockResolvedValueOnce({ stdout: 'com.example.app\n', stderr: '' } as any);

    const result = await installBuildAsync({
      artifactPath,
      runtimePlatform: BuildRuntimePlatform.DARWIN,
      env: {},
      logger,
    });

    expect(result).toEqual({ applicationIdentifier: 'com.example.app' });
    expect(mockedSpawn.mock.calls).toEqual([
      [
        'plutil',
        ['-extract', 'CFBundleIdentifier', 'raw', '-o', '-', path.join(artifactPath, 'Info.plist')],
        { stdio: 'pipe', env: {} },
      ],
      ['xcrun', ['simctl', 'install', 'booted', artifactPath], { env: {}, logger }],
    ]);
  });

  it('installs an Android Emulator .apk', async () => {
    const temporaryDirectory = await makeTemporaryDirectoryAsync();
    const artifactPath = path.join(temporaryDirectory, 'example.apk');
    await fs.promises.writeFile(artifactPath, 'apk');
    const logger = createMockLogger();
    mockedSpawn.mockResolvedValueOnce({
      stdout:
        "package: name='com.example.app'\nlaunchable-activity: name='com.example.app.MainActivity'\n",
      stderr: '',
    } as any);

    const result = await installBuildAsync({
      artifactPath,
      runtimePlatform: BuildRuntimePlatform.LINUX,
      env: {},
      logger,
    });

    expect(result).toEqual({
      applicationIdentifier: 'com.example.app',
      activityName: 'com.example.app.MainActivity',
    });
    expect(mockedSpawn.mock.calls).toEqual([
      ['aapt2', ['dump', 'badging', artifactPath], { stdio: 'pipe', env: {} }],
      ['adb', ['install', '-r', artifactPath], { env: {}, logger }],
    ]);
  });

  it('installs an Android Emulator .apk with an uppercase .APK extension', async () => {
    const temporaryDirectory = await makeTemporaryDirectoryAsync();
    const artifactPath = path.join(temporaryDirectory, 'release.APK');
    await fs.promises.writeFile(artifactPath, 'apk');
    const logger = createMockLogger();
    mockedSpawn.mockResolvedValueOnce({
      stdout:
        "package: name='com.example.app'\nlaunchable-activity: name='com.example.app.MainActivity'\n",
      stderr: '',
    } as any);

    const result = await installBuildAsync({
      artifactPath,
      runtimePlatform: BuildRuntimePlatform.LINUX,
      env: {},
      logger,
    });

    expect(result).toEqual({
      applicationIdentifier: 'com.example.app',
      activityName: 'com.example.app.MainActivity',
    });
    expect(mockedSpawn.mock.calls).toEqual([
      ['aapt2', ['dump', 'badging', artifactPath], { stdio: 'pipe', env: {} }],
      ['adb', ['install', '-r', artifactPath], { env: {}, logger }],
    ]);
  });

  it.each(['cdn.zip', 'release.aab'])(
    'installs a valid Android APK with a misleading %s suffix via a temporary .apk path',
    async filename => {
      const temporaryDirectory = await makeTemporaryDirectoryAsync();
      const artifactPath = path.join(temporaryDirectory, filename);
      await fs.promises.writeFile(artifactPath, 'apk-bytes');
      const logger = createMockLogger();
      let installedPathDuringAdb: string | undefined;
      let contentDuringAdb: string | undefined;

      mockedSpawn
        .mockResolvedValueOnce({
          stdout:
            "package: name='com.example.app'\nlaunchable-activity: name='com.example.app.MainActivity'\n",
          stderr: '',
        } as any)
        .mockImplementationOnce((async (_command: string, args: string[]) => {
          installedPathDuringAdb = args[2];
          contentDuringAdb = await fs.promises.readFile(installedPathDuringAdb, 'utf8');
          return { stdout: '', stderr: '' };
        }) as any);

      const result = await installBuildAsync({
        artifactPath,
        runtimePlatform: BuildRuntimePlatform.LINUX,
        env: {},
        logger,
      });

      expect(result).toEqual({
        applicationIdentifier: 'com.example.app',
        activityName: 'com.example.app.MainActivity',
      });
      expect(mockedSpawn.mock.calls[0]).toEqual([
        'aapt2',
        ['dump', 'badging', artifactPath],
        { stdio: 'pipe', env: {} },
      ]);
      expect(installedPathDuringAdb).toBeDefined();
      expect(path.basename(installedPathDuringAdb!)).toBe('application.apk');
      expect(contentDuringAdb).toBe('apk-bytes');
      await expect(fs.promises.stat(path.dirname(installedPathDuringAdb!))).rejects.toMatchObject({
        code: 'ENOENT',
      });
    }
  );

  it('handles a 255-byte misleading filename and falls back to copyFile when symlink fails', async () => {
    const temporaryDirectory = await makeTemporaryDirectoryAsync();
    const longFilename = `${'a'.repeat(251)}.zip`;
    const artifactPath = path.join(temporaryDirectory, longFilename);
    await fs.promises.writeFile(artifactPath, 'long-apk-bytes');
    const logger = createMockLogger();
    const symlinkSpy = jest
      .spyOn(fs.promises, 'symlink')
      .mockRejectedValueOnce(Object.assign(new Error('EPERM: symlink'), { code: 'EPERM' }));
    let installedPathDuringAdb: string | undefined;
    let contentDuringAdb: string | undefined;

    mockedSpawn
      .mockResolvedValueOnce({
        stdout: "package: name='com.example.app'\n",
        stderr: '',
      } as any)
      .mockImplementationOnce((async (_command: string, args: string[]) => {
        installedPathDuringAdb = args[2];
        contentDuringAdb = await fs.promises.readFile(installedPathDuringAdb, 'utf8');
        return { stdout: '', stderr: '' };
      }) as any);

    try {
      const result = await installBuildAsync({
        artifactPath,
        runtimePlatform: BuildRuntimePlatform.LINUX,
        env: {},
        logger,
      });

      expect(result).toEqual({ applicationIdentifier: 'com.example.app' });
      expect(installedPathDuringAdb).toBeDefined();
      expect(path.basename(installedPathDuringAdb!)).toBe('application.apk');
      expect(contentDuringAdb).toBe('long-apk-bytes');
      await expect(fs.promises.stat(path.dirname(installedPathDuringAdb!))).rejects.toMatchObject({
        code: 'ENOENT',
      });
    } finally {
      symlinkSpy.mockRestore();
    }
  });

  it('cleans up the temporary .apk directory when adb install rejects', async () => {
    const temporaryDirectory = await makeTemporaryDirectoryAsync();
    const artifactPath = path.join(temporaryDirectory, 'cdn.zip');
    await fs.promises.writeFile(artifactPath, 'apk-bytes');
    const adbError = new Error('adb install failed');
    let installedPathDuringAdb: string | undefined;

    mockedSpawn
      .mockResolvedValueOnce({
        stdout: "package: name='com.example.app'\n",
        stderr: '',
      } as any)
      .mockImplementationOnce((async (_command: string, args: string[]) => {
        installedPathDuringAdb = args[2];
        throw adbError;
      }) as any);

    await expect(
      installBuildAsync({
        artifactPath,
        runtimePlatform: BuildRuntimePlatform.LINUX,
        env: {},
        logger: createMockLogger(),
      })
    ).rejects.toBe(adbError);

    expect(installedPathDuringAdb).toBeDefined();
    await expect(fs.promises.stat(path.dirname(installedPathDuringAdb!))).rejects.toMatchObject({
      code: 'ENOENT',
    });
  });

  it('rejects an incompatible iOS artifact before invoking plutil', async () => {
    const temporaryDirectory = await makeTemporaryDirectoryAsync();
    const artifactPath = path.join(temporaryDirectory, 'example.ipa');
    await fs.promises.writeFile(artifactPath, 'artifact');

    await expect(
      installBuildAsync({
        artifactPath,
        runtimePlatform: BuildRuntimePlatform.DARWIN,
        env: {},
        logger: createMockLogger(),
      })
    ).rejects.toMatchObject({ errorCode: 'EAS_INSTALL_BUILD_INVALID_ARTIFACT' });

    expect(mockedSpawn).not.toHaveBeenCalled();
  });

  it('rejects a directory artifact on Android before invoking aapt2', async () => {
    const temporaryDirectory = await makeTemporaryDirectoryAsync();
    const artifactPath = path.join(temporaryDirectory, 'Example.app');
    await fs.promises.mkdir(artifactPath);

    await expect(
      installBuildAsync({
        artifactPath,
        runtimePlatform: BuildRuntimePlatform.LINUX,
        env: {},
        logger: createMockLogger(),
      })
    ).rejects.toMatchObject({ errorCode: 'EAS_INSTALL_BUILD_INVALID_ARTIFACT' });

    expect(mockedSpawn).not.toHaveBeenCalled();
  });

  it('throws EAS_INSTALL_BUILD_INVALID_ARTIFACT when the artifact path does not exist', async () => {
    const temporaryDirectory = await makeTemporaryDirectoryAsync();
    const missingPath = path.join(temporaryDirectory, 'missing.apk');

    await expect(
      installBuildAsync({
        artifactPath: missingPath,
        runtimePlatform: BuildRuntimePlatform.LINUX,
        env: {},
        logger: createMockLogger(),
      })
    ).rejects.toMatchObject({ errorCode: 'EAS_INSTALL_BUILD_INVALID_ARTIFACT' });

    expect(mockedSpawn).not.toHaveBeenCalled();
  });

  it.each([
    ['EIO', Object.assign(new Error('EIO: i/o error, stat'), { code: 'EIO' })],
    ['EACCES', Object.assign(new Error('EACCES: permission denied, stat'), { code: 'EACCES' })],
  ])(
    'rethrows local filesystem stat() %s errors without classifying as UserError',
    async (_code, statError) => {
      const statSpy = jest.spyOn(fs.promises, 'stat').mockRejectedValueOnce(statError);

      try {
        const error = await installBuildAsync({
          artifactPath: '/tmp/example.apk',
          runtimePlatform: BuildRuntimePlatform.LINUX,
          env: {},
          logger: createMockLogger(),
        }).catch(err => err);

        expect(error).toBe(statError);
        expect(error).not.toBeInstanceOf(UserError);
        expect(mockedSpawn).not.toHaveBeenCalled();
      } finally {
        statSpy.mockRestore();
      }
    }
  );

  it('installs an Android artifact without a launchable activity', async () => {
    const temporaryDirectory = await makeTemporaryDirectoryAsync();
    const artifactPath = path.join(temporaryDirectory, 'example.apk');
    await fs.promises.writeFile(artifactPath, 'apk');
    const logger = createMockLogger();
    mockedSpawn.mockResolvedValue({
      stdout: "package: name='com.example.app'\n",
      stderr: '',
    } as any);

    const result = await installBuildAsync({
      artifactPath,
      runtimePlatform: BuildRuntimePlatform.LINUX,
      env: {},
      logger,
    });

    expect(result).toEqual({ applicationIdentifier: 'com.example.app' });
    expect(mockedSpawn.mock.calls).toEqual([
      ['aapt2', ['dump', 'badging', artifactPath], { stdio: 'pipe', env: {} }],
      ['adb', ['install', '-r', artifactPath], { env: {}, logger }],
    ]);
  });

  it.each([
    [
      'EAS_INSTALL_APPLICATION_REQUIRES_NEWER_IOS',
      [
        'An error was encountered processing the command (domain=IXUserPresentableErrorDomain, code=16):',
        'App installation failed: “Example” Requires a Newer Version of iOS',
        'You need to update this iPhone to iOS 99.0 to install this app.',
      ].join('\n'),
    ],
    [
      'EAS_INSTALL_APPLICATION_INCOMPATIBLE_ARCH',
      [
        'An error was encountered processing the command (domain=IXUserPresentableErrorDomain, code=4):',
        'App installation failed: “Example” Needs to Be Updated',
        'This app needs to be updated by the developer to work on this version of iOS.',
        'Failed to find matching arch for input file: /tmp/Example.app/Example',
      ].join('\n'),
    ],
    [
      'EAS_INSTALL_APPLICATION_INCOMPATIBLE_DEVICE_FAMILY',
      [
        'An error was encountered processing the command (domain=IXUserPresentableErrorDomain, code=6):',
        'App installation failed: Unable to Install “Example”',
        'This app is not made for this device.',
        'This app was not built to support this device family; app is compatible with (\n    3\n) but this device supports (\n    1\n)',
      ].join('\n'),
    ],
  ])('classifies iOS simctl install error as %s', async (expectedErrorCode, stderr) => {
    const temporaryDirectory = await makeTemporaryDirectoryAsync();
    const artifactPath = path.join(temporaryDirectory, 'Example.app');
    await fs.promises.mkdir(artifactPath);
    const installError = Object.assign(
      new Error('xcrun simctl install booted exited with non-zero code: 4'),
      { stderr, stdout: '' }
    );
    mockedSpawn
      .mockResolvedValueOnce({ stdout: 'com.example.app\n', stderr: '' } as any)
      .mockRejectedValueOnce(installError);

    const error = await installBuildAsync({
      artifactPath,
      runtimePlatform: BuildRuntimePlatform.DARWIN,
      env: {},
      logger: createMockLogger(),
    }).catch(err => err);

    expect(error).toBeInstanceOf(UserError);
    expect(error).toMatchObject({
      errorCode: expectedErrorCode,
    });
    expect(error.cause).toBe(installError);
  });

  it('rethrows unrelated iOS simctl install failures unchanged', async () => {
    const temporaryDirectory = await makeTemporaryDirectoryAsync();
    const artifactPath = path.join(temporaryDirectory, 'Requires a Newer Version of iOS.app');
    await fs.promises.mkdir(artifactPath);
    const installError = Object.assign(
      new Error(`xcrun simctl install booted ${artifactPath} exited with non-zero code: 1`),
      {
        stderr:
          'An error was encountered processing the command (domain=IXUserPresentableErrorDomain):\nThis app could not be installed at this time.',
        stdout: '',
      }
    );
    mockedSpawn
      .mockResolvedValueOnce({ stdout: 'com.example.app\n', stderr: '' } as any)
      .mockRejectedValueOnce(installError);

    await expect(
      installBuildAsync({
        artifactPath,
        runtimePlatform: BuildRuntimePlatform.DARWIN,
        env: {},
        logger: createMockLogger(),
      })
    ).rejects.toBe(installError);
  });

  it('exposes the installed application identifier and activity as step outputs', async () => {
    const temporaryDirectory = await makeTemporaryDirectoryAsync();
    const artifactPath = path.join(temporaryDirectory, 'example.apk');
    await fs.promises.writeFile(artifactPath, 'apk');
    mockedSpawn.mockResolvedValueOnce({
      stdout:
        "package: name='com.example.app'\nlaunchable-activity: name='com.example.app.MainActivity'\n",
      stderr: '',
    } as any);

    const installBuild = createInstallBuildFunction();
    const buildStep = installBuild.createBuildStepFromFunctionCall(
      createGlobalContextMock({ runtimePlatform: BuildRuntimePlatform.LINUX }),
      { callInputs: { artifact_path: artifactPath } }
    );
    await buildStep.executeAsync();

    expect(buildStep.outputById.application_identifier.value).toBe('com.example.app');
    expect(buildStep.outputById.activity_name.value).toBe('com.example.app.MainActivity');
  });

  // Verified with `aapt2 dump badging` from Android Build Tools 35.0.0 and 37.0.0 (exit code 1).
  it.each([
    ['ZIP without a root manifest', 'no-manifest.apk', 'failed to find AndroidManifest.xml'],
    [
      'ZIP with duplicate entries',
      'duplicate-entries.apk',
      'failed opening zip: Duplicate entries in archive',
    ],
    [
      'proto APK with a corrupt manifest',
      'bad-proto-manifest.apk',
      'failed to read proto AndroidManifest.xml',
    ],
    [
      'proto APK with a corrupt resource table',
      'bad-resources-pb.apk',
      'failed to read resources.pb',
    ],
  ])(
    'classifies the malformed APK diagnostic (%s) as an invalid artifact UserError',
    async (_label, filename, diagnostic) => {
      const temporaryDirectory = await makeTemporaryDirectoryAsync();
      const artifactPath = path.join(temporaryDirectory, filename);
      await fs.promises.writeFile(artifactPath, 'not-an-apk');
      const aapt2Error = Object.assign(
        new Error(`aapt2 dump badging ${artifactPath} exited with non-zero code: 1`),
        { status: 1, signal: null, stdout: '', stderr: `${artifactPath}: error: ${diagnostic}.\n` }
      );
      mockedSpawn.mockRejectedValueOnce(aapt2Error);

      const error = await installBuildAsync({
        artifactPath,
        runtimePlatform: BuildRuntimePlatform.LINUX,
        env: {},
        logger: createMockLogger(),
      }).catch(err => err);

      expect(error).toBeInstanceOf(UserError);
      expect(error).toMatchObject({
        errorCode: 'EAS_INSTALL_BUILD_INVALID_ARTIFACT',
        cause: aapt2Error,
      });
      expect(error.message).toContain(diagnostic);
      expect(mockedSpawn).not.toHaveBeenCalledWith('adb', expect.anything(), expect.anything());
    }
  );

  it.each([
    [
      'HTML or truncated ZIP (failed opening zip: Invalid file)',
      '2123268320665243870.apk',
      'error: failed opening zip: Invalid file.',
    ],
    [
      'AAB-shaped ZIP or malformed manifest (could not identify format of APK)',
      'store-build.aab',
      'error: could not identify format of APK.',
    ],
    [
      'plain-text manifest in ZIP (failed to deserialize proto AndroidManifest.xml)',
      'bad-manifest.apk',
      'error: failed to deserialize proto AndroidManifest.xml.',
    ],
    [
      'malformed resource table (corrupt resources.arsc)',
      'bad-resources.apk',
      'error: corrupt resources.arsc.',
    ],
  ])(
    'classifies aapt2 dump badging format failure (%s) as invalid artifact UserError',
    async (_label, filename, stderrLine) => {
      const temporaryDirectory = await makeTemporaryDirectoryAsync();
      const artifactPath = path.join(temporaryDirectory, filename);
      await fs.promises.writeFile(artifactPath, 'not-an-apk');
      const aapt2Error = Object.assign(
        new Error(`aapt2 dump badging ${artifactPath} exited with non-zero code: 1`),
        {
          status: 1,
          signal: null,
          stdout: '',
          stderr: `W/ziparchive: Unable to open '${artifactPath}': Invalid file\n${stderrLine}\n`,
        }
      );
      mockedSpawn.mockRejectedValueOnce(aapt2Error);

      const error = await installBuildAsync({
        artifactPath,
        runtimePlatform: BuildRuntimePlatform.LINUX,
        env: {},
        logger: createMockLogger(),
      }).catch(err => err);

      expect(error).toBeInstanceOf(UserError);
      expect(error).toMatchObject({
        errorCode: 'EAS_INSTALL_BUILD_INVALID_ARTIFACT',
        cause: aapt2Error,
      });
      expect(error.message).toContain(filename);
      expect(error.message).toContain(
        'Android Emulator sessions require a valid .apk build artifact'
      );
      expect(error.message).toContain('not an .aab, HTML page, or archive download');
      expect(error.message).toContain('aapt2 stderr:');
      expect(error.message).toContain(stderrLine);
      expect(mockedSpawn).toHaveBeenCalledTimes(1);
    }
  );

  it('truncates long aapt2 stderr while preserving the trailing error details', async () => {
    const temporaryDirectory = await makeTemporaryDirectoryAsync();
    const artifactPath = path.join(temporaryDirectory, 'corrupt.apk');
    await fs.promises.writeFile(artifactPath, 'corrupt');
    const longWarnings = 'W/ziparchive: noisy warning line\n'.repeat(40);
    const trailingError = 'error: failed to parse binary AndroidManifest.xml.';
    mockedSpawn.mockRejectedValueOnce(
      Object.assign(new Error('aapt2 exited with non-zero code: 1'), {
        status: 1,
        signal: null,
        stdout: '',
        stderr: `${longWarnings}${trailingError}\n`,
      })
    );

    const error = await installBuildAsync({
      artifactPath,
      runtimePlatform: BuildRuntimePlatform.LINUX,
      env: {},
      logger: createMockLogger(),
    }).catch(err => err);

    expect(error).toBeInstanceOf(UserError);
    expect(error).toMatchObject({ errorCode: 'EAS_INSTALL_BUILD_INVALID_ARTIFACT' });
    const stderrSection = error.message.split('aapt2 stderr: ')[1];
    expect(stderrSection).toBeDefined();
    expect(stderrSection.length).toBeLessThanOrEqual(500);
    expect(stderrSection.startsWith('…')).toBe(true);
    expect(stderrSection).toContain(trailingError);
  });

  it.each([
    [
      'I/O error reading file (failed opening zip: I/O error)',
      Object.assign(new Error('aapt2 dump badging exited with non-zero code: 1'), {
        status: 1,
        signal: null,
        stdout: '',
        stderr:
          "W/ziparchive: Unable to open '/tmp/example.apk': Permission denied\n/tmp/example.apk: error: failed opening zip: I/O error.\n",
      }),
    ],
    [
      'mmap failure (failed opening zip: Mmap failed)',
      Object.assign(new Error('aapt2 dump badging exited with non-zero code: 1'), {
        status: 1,
        signal: null,
        stdout: '',
        stderr: '/tmp/example.apk: error: failed opening zip: Mmap failed.\n',
      }),
    ],
    [
      'empty stderr on non-zero exit',
      Object.assign(new Error('aapt2 exited with non-zero code: 1'), {
        status: 1,
        signal: null,
        stdout: '',
        stderr: '   \n',
      }),
    ],
    [
      'ENOENT (missing aapt2 binary)',
      Object.assign(new Error('spawn aapt2 ENOENT'), {
        code: 'ENOENT',
        status: null,
        signal: null,
        stderr: '',
      }),
    ],
    [
      'EACCES (unexecutable aapt2 binary)',
      Object.assign(new Error('spawn aapt2 EACCES'), {
        code: 'EACCES',
        status: null,
        signal: null,
        stderr: '',
      }),
    ],
    [
      'signal termination (SIGKILL)',
      Object.assign(new Error('aapt2 exited with signal: SIGKILL'), {
        status: null,
        signal: 'SIGKILL',
        stderr: '',
      }),
    ],
    [
      'exec/shared-library exit code 127',
      Object.assign(new Error('aapt2 exited with non-zero code: 127'), {
        status: 127,
        signal: null,
        stderr: 'aapt2: error while loading shared libraries',
      }),
    ],
  ])('rethrows %s without classifying as UserError', async (_label, spawnError) => {
    const temporaryDirectory = await makeTemporaryDirectoryAsync();
    const artifactPath = path.join(temporaryDirectory, 'example.apk');
    await fs.promises.writeFile(artifactPath, 'apk');
    mockedSpawn.mockRejectedValueOnce(spawnError);

    const error = await installBuildAsync({
      artifactPath,
      runtimePlatform: BuildRuntimePlatform.LINUX,
      env: {},
      logger: createMockLogger(),
    }).catch(err => err);

    expect(error).toBe(spawnError);
    expect(error).not.toBeInstanceOf(UserError);
    expect(mockedSpawn).toHaveBeenCalledTimes(1);
  });
});
