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

  it.each([
    [BuildRuntimePlatform.DARWIN, 'example.ipa'],
    [BuildRuntimePlatform.LINUX, 'example.aab'],
  ])('rejects an incompatible %s artifact', async (runtimePlatform, filename) => {
    const temporaryDirectory = await makeTemporaryDirectoryAsync();
    const artifactPath = path.join(temporaryDirectory, filename);
    await fs.promises.writeFile(artifactPath, 'artifact');

    await expect(
      installBuildAsync({
        artifactPath,
        runtimePlatform,
        env: {},
        logger: createMockLogger(),
      })
    ).rejects.toMatchObject({ errorCode: 'EAS_INSTALL_BUILD_INVALID_ARTIFACT' });

    expect(mockedSpawn).not.toHaveBeenCalled();
  });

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
    { beforeLaunch }: { beforeLaunch: () => void }
  ): Promise<void> {
    const globalContext = createGlobalContextMock({
      runtimePlatform: BuildRuntimePlatform.LINUX,
    });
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

  it('launches the activity_name output of install_build with the MAIN action', async () => {
    const temporaryDirectory = await makeTemporaryDirectoryAsync();
    const artifactPath = path.join(temporaryDirectory, 'example.apk');
    await fs.promises.writeFile(artifactPath, 'apk');
    const emulator = {
      features: PHONE_FEATURES,
      applicationIdentifier: 'com.example.app',
      activities: [{ name: 'com.example.app.MainActivity', categories: [LAUNCHER], enabled: true }],
    };
    mockAndroidEmulator(mockedSpawn, emulator);

    await runInstallAndLaunchStepsAsync(artifactPath, {
      // A new lookup in launch_application would select this alias instead of the output.
      beforeLaunch: () => {
        emulator.activities.unshift({
          name: 'com.example.app.OtherAlias',
          categories: [LAUNCHER],
          enabled: true,
        });
      },
    });

    expect(getAdbShellCommands(mockedSpawn).filter(command => command.startsWith('am'))).toEqual([
      'am start -a android.intent.action.MAIN -n com.example.app/com.example.app.MainActivity',
    ]);
  });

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
});
