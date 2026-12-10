import { SystemError, UserError } from '@expo/eas-build-job';
import { BuildRuntimePlatform } from '@expo/steps';
import spawn from '@expo/turtle-spawn';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

import { createGlobalContextMock } from '../../../__tests__/utils/context';
import { createMockLogger } from '../../../__tests__/utils/logger';
import {
  FakeActivity,
  LAUNCHER,
  LEANBACK_LAUNCHER,
  PHONE_FEATURES,
  TV_FEATURES,
  getAdbShellCommands,
  mockAndroidEmulator,
} from '../../utils/android/__tests__/fakeAndroidEmulator';
import { createInstallBuildFunction, installBuildAsync } from '../installBuild';
import { createLaunchApplicationFunction } from '../launchApplication';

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

  it('installs an Android Emulator .apk and resolves its launcher activity after the install', async () => {
    const temporaryDirectory = await makeTemporaryDirectoryAsync();
    const artifactPath = path.join(temporaryDirectory, 'example.apk');
    await fs.promises.writeFile(artifactPath, 'apk');
    const logger = createMockLogger();
    mockAndroidEmulator(mockedSpawn, {
      features: PHONE_FEATURES,
      applicationIdentifier: 'com.example.app',
      badgingLaunchableActivity: 'com.example.app.MainActivity',
      activities: [{ name: 'com.example.app.MainActivity', categories: [LAUNCHER], enabled: true }],
    });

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
    expect(mockedSpawn.mock.calls.slice(0, 2)).toEqual([
      ['aapt2', ['dump', 'badging', artifactPath], { stdio: 'pipe', env: {} }],
      ['adb', ['install', '-r', artifactPath], { env: {}, logger }],
    ]);
    expect(getAdbShellCommands(mockedSpawn)).toEqual([
      'cmd package list features',
      `cmd package query-activities -a android.intent.action.MAIN -c ${LAUNCHER} -p com.example.app`,
    ]);
  });

  it.each([
    ['a phone', PHONE_FEATURES, 'com.example.app.MainActivity'],
    ['an Android TV', TV_FEATURES, 'com.example.app.TvActivity'],
  ])(
    'resolves the preferred launcher of an app with phone and TV launchers on %s',
    async (_device, features, expectedActivityName) => {
      const temporaryDirectory = await makeTemporaryDirectoryAsync();
      const artifactPath = path.join(temporaryDirectory, 'example.apk');
      await fs.promises.writeFile(artifactPath, 'apk');
      mockAndroidEmulator(mockedSpawn, {
        features,
        applicationIdentifier: 'com.example.app',
        badgingLaunchableActivity: 'com.example.app.MainActivity',
        activities: [
          { name: 'com.example.app.MainActivity', categories: [LAUNCHER], enabled: true },
          { name: 'com.example.app.TvActivity', categories: [LEANBACK_LAUNCHER], enabled: true },
        ],
      });

      const result = await installBuildAsync({
        artifactPath,
        runtimePlatform: BuildRuntimePlatform.LINUX,
        env: {},
        logger: createMockLogger(),
      });

      expect(result.activityName).toBe(expectedActivityName);
    }
  );

  it('ignores a launcher from aapt2 that is disabled on the emulator and uses the enabled alternate launcher', async () => {
    const temporaryDirectory = await makeTemporaryDirectoryAsync();
    const artifactPath = path.join(temporaryDirectory, 'example.apk');
    await fs.promises.writeFile(artifactPath, 'apk');
    mockAndroidEmulator(mockedSpawn, {
      features: PHONE_FEATURES,
      applicationIdentifier: 'com.example.app',
      badgingLaunchableActivity: 'com.example.app.MainActivity',
      activities: [
        { name: 'com.example.app.MainActivity', categories: [LAUNCHER], enabled: false },
        { name: 'com.example.app.AlternateIconAlias', categories: [LAUNCHER], enabled: true },
      ],
    });

    const result = await installBuildAsync({
      artifactPath,
      runtimePlatform: BuildRuntimePlatform.LINUX,
      env: {},
      logger: createMockLogger(),
    });

    expect(result).toEqual({
      applicationIdentifier: 'com.example.app',
      activityName: 'com.example.app.AlternateIconAlias',
    });
  });

  it('resolves the launcher for the requested Android user', async () => {
    const temporaryDirectory = await makeTemporaryDirectoryAsync();
    const artifactPath = path.join(temporaryDirectory, 'example.apk');
    await fs.promises.writeFile(artifactPath, 'apk');
    mockAndroidEmulator(mockedSpawn, {
      features: PHONE_FEATURES,
      applicationIdentifier: 'com.example.app',
      activities: [{ name: 'com.example.app.MainActivity', categories: [LAUNCHER], enabled: true }],
    });

    await installBuildAsync({
      artifactPath,
      runtimePlatform: BuildRuntimePlatform.LINUX,
      androidUser: '10',
      env: {},
      logger: createMockLogger(),
    });

    expect(getAdbShellCommands(mockedSpawn)).toContain(
      `cmd package query-activities --user 10 -a android.intent.action.MAIN -c ${LAUNCHER} -p com.example.app`
    );
  });

  it('keeps the Android install successful when the package manager lookup fails', async () => {
    const temporaryDirectory = await makeTemporaryDirectoryAsync();
    const artifactPath = path.join(temporaryDirectory, 'example.apk');
    await fs.promises.writeFile(artifactPath, 'apk');
    const logger = createMockLogger();
    mockAndroidEmulator(mockedSpawn, {
      features: PHONE_FEATURES,
      applicationIdentifier: 'com.example.app',
      badgingLaunchableActivity: 'com.example.app.MainActivity',
      activities: [],
      packageManagerFails: true,
    });

    const result = await installBuildAsync({
      artifactPath,
      runtimePlatform: BuildRuntimePlatform.LINUX,
      env: {},
      logger,
    });

    // The launcher from aapt2 is not used: the emulator may have disabled it.
    expect(result).toEqual({ applicationIdentifier: 'com.example.app' });
    expect(logger.warn).toHaveBeenCalledWith(
      { err: expect.any(SystemError) },
      'Could not resolve the launcher activity of com.example.app.'
    );
  });

  it('keeps the Android install successful on an Android Emulator without the cmd command', async () => {
    const temporaryDirectory = await makeTemporaryDirectoryAsync();
    const artifactPath = path.join(temporaryDirectory, 'example.apk');
    await fs.promises.writeFile(artifactPath, 'apk');
    const logger = createMockLogger();
    mockAndroidEmulator(mockedSpawn, {
      features: PHONE_FEATURES,
      applicationIdentifier: 'com.example.app',
      badgingLaunchableActivity: 'com.example.app.MainActivity',
      activities: [],
      cmdNotFound: true,
    });

    const result = await installBuildAsync({
      artifactPath,
      runtimePlatform: BuildRuntimePlatform.LINUX,
      env: {},
      logger,
    });

    expect(result).toEqual({ applicationIdentifier: 'com.example.app' });
    expect(logger.warn).toHaveBeenCalledWith(
      {
        err: expect.objectContaining({
          errorCode: 'EAS_ANDROID_LAUNCHER_ACTIVITY_UNSUPPORTED_SYSTEM_IMAGE',
        }),
      },
      'Could not resolve the launcher activity of com.example.app.'
    );
  });

  it('installs an Android Emulator .apk with an uppercase .APK extension', async () => {
    const temporaryDirectory = await makeTemporaryDirectoryAsync();
    const artifactPath = path.join(temporaryDirectory, 'release.APK');
    await fs.promises.writeFile(artifactPath, 'apk');
    const logger = createMockLogger();
    mockAndroidEmulator(mockedSpawn, {
      features: PHONE_FEATURES,
      applicationIdentifier: 'com.example.app',
      activities: [{ name: 'com.example.app.MainActivity', categories: [LAUNCHER], enabled: true }],
    });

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
    expect(mockedSpawn.mock.calls.slice(0, 2)).toEqual([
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

      mockAndroidEmulator(mockedSpawn, {
        features: PHONE_FEATURES,
        applicationIdentifier: 'com.example.app',
        activities: [
          { name: 'com.example.app.MainActivity', categories: [LAUNCHER], enabled: true },
        ],
      });
      const emulatorImpl = mockedSpawn.getMockImplementation()!;
      mockedSpawn.mockImplementation((async (command: string, args: string[], options?: any) => {
        if (command === 'adb' && args[0] === 'install') {
          installedPathDuringAdb = args[2];
          contentDuringAdb = await fs.promises.readFile(installedPathDuringAdb, 'utf8');
        }
        return await emulatorImpl(command, args, options);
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

  it('installs an Android artifact without an enabled launcher activity', async () => {
    const temporaryDirectory = await makeTemporaryDirectoryAsync();
    const artifactPath = path.join(temporaryDirectory, 'example.apk');
    await fs.promises.writeFile(artifactPath, 'apk');
    const logger = createMockLogger();
    mockAndroidEmulator(mockedSpawn, {
      features: PHONE_FEATURES,
      applicationIdentifier: 'com.example.app',
      badgingLaunchableActivity: 'com.example.app.MainActivity',
      activities: [
        { name: 'com.example.app.MainActivity', categories: [LAUNCHER], enabled: false },
      ],
    });

    const result = await installBuildAsync({
      artifactPath,
      runtimePlatform: BuildRuntimePlatform.LINUX,
      env: {},
      logger,
    });

    expect(result).toEqual({ applicationIdentifier: 'com.example.app' });
    expect(mockedSpawn).toHaveBeenCalledWith('adb', ['install', '-r', artifactPath], {
      env: {},
      logger,
    });
    expect(logger.warn).toHaveBeenCalledWith(
      'com.example.app has no launcher activity that adb can start.'
    );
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

  it('exposes the installed application identifier and the resolved launcher activity as step outputs', async () => {
    const temporaryDirectory = await makeTemporaryDirectoryAsync();
    const artifactPath = path.join(temporaryDirectory, 'example.apk');
    await fs.promises.writeFile(artifactPath, 'apk');
    mockAndroidEmulator(mockedSpawn, {
      features: PHONE_FEATURES,
      applicationIdentifier: 'com.example.app',
      activities: [
        { name: 'com.example.app.AlternateIconAlias', categories: [LAUNCHER], enabled: true },
      ],
    });

    const installBuild = createInstallBuildFunction();
    const buildStep = installBuild.createBuildStepFromFunctionCall(
      createGlobalContextMock({ runtimePlatform: BuildRuntimePlatform.LINUX }),
      { callInputs: { artifact_path: artifactPath } }
    );
    await buildStep.executeAsync();

    expect(buildStep.outputById.application_identifier.value).toBe('com.example.app');
    expect(buildStep.outputById.activity_name.value).toBe('com.example.app.AlternateIconAlias');
  });

  async function runInstallAndLaunchStepsAsync(
    artifactPath: string,
    { beforeLaunch }: { beforeLaunch: () => void },
    globalContext = createGlobalContextMock({ runtimePlatform: BuildRuntimePlatform.LINUX })
  ): Promise<void> {
    const installStep = createInstallBuildFunction().createBuildStepFromFunctionCall(
      globalContext,
      { id: 'install', callInputs: { artifact_path: artifactPath } }
    );
    const launchStep = createLaunchApplicationFunction().createBuildStepFromFunctionCall(
      globalContext,
      {
        id: 'launch',
        callInputs: {
          application_identifier: '${ steps.install.application_identifier }',
          activity_name: '${ steps.install.activity_name }',
        },
      }
    );
    await installStep.executeAsync();
    beforeLaunch();
    await launchStep.executeAsync();
  }

  it.each([
    [BuildRuntimePlatform.LINUX, {}],
    [
      BuildRuntimePlatform.DARWIN,
      { EAS_AIM_ANDROID_SERIAL: '127.0.0.1:5641', ANDROID_SERIAL: '127.0.0.1:5641' },
    ],
  ] as const)(
    'installs and launches the resolved MAIN activity on Android on %s',
    async (runtimePlatform, env) => {
      const globalContext = createGlobalContextMock({ runtimePlatform });
      globalContext.updateEnv(env);
      const temporaryDirectory = await makeTemporaryDirectoryAsync();
      const artifactPath = path.join(temporaryDirectory, 'example.apk');
      await fs.promises.writeFile(artifactPath, 'apk');
      const emulator = {
        features: PHONE_FEATURES,
        applicationIdentifier: 'com.example.app',
        activities: [
          { name: 'com.example.app.MainActivity', categories: [LAUNCHER], enabled: true },
        ],
      };
      mockAndroidEmulator(mockedSpawn, emulator);

      await runInstallAndLaunchStepsAsync(
        artifactPath,
        {
          // A new lookup in launch_application would select this alias instead of the output.
          beforeLaunch: () => {
            emulator.activities.unshift({
              name: 'com.example.app.OtherAlias',
              categories: [LAUNCHER],
              enabled: true,
            });
          },
        },
        globalContext
      );

      expect(mockedSpawn).toHaveBeenCalledWith(
        'adb',
        ['install', '-r', artifactPath],
        expect.objectContaining({ env: expect.objectContaining(env) })
      );
      for (const [command, , options] of mockedSpawn.mock.calls) {
        if (command === 'adb') {
          expect(options?.env).toMatchObject(env);
        }
      }
      expect(getAdbShellCommands(mockedSpawn).filter(command => command.startsWith('am'))).toEqual([
        'am start -a android.intent.action.MAIN -n com.example.app/com.example.app.MainActivity',
      ]);
    }
  );

  it('resolves the launcher again in launch_application when install_build found none', async () => {
    const temporaryDirectory = await makeTemporaryDirectoryAsync();
    const artifactPath = path.join(temporaryDirectory, 'example.apk');
    await fs.promises.writeFile(artifactPath, 'apk');
    const emulator = {
      features: PHONE_FEATURES,
      applicationIdentifier: 'com.example.app',
      activities: [] as FakeActivity[],
      packageManagerFails: true,
    };
    mockAndroidEmulator(mockedSpawn, emulator);

    await runInstallAndLaunchStepsAsync(artifactPath, {
      // For example, a transient adb failure during install_build.
      beforeLaunch: () => {
        emulator.packageManagerFails = false;
        emulator.activities.push({
          name: 'com.example.app.MainActivity',
          categories: [LAUNCHER],
          enabled: true,
        });
      },
    });

    expect(getAdbShellCommands(mockedSpawn).filter(command => command.startsWith('am'))).toEqual([
      'am start -a android.intent.action.MAIN -n com.example.app/com.example.app.MainActivity',
    ]);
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
