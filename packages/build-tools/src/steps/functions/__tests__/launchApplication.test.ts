import { SystemError, UserError } from '@expo/eas-build-job';
import { BuildRuntimePlatform } from '@expo/steps';
import spawn from '@expo/turtle-spawn';
import { spawnSync } from 'node:child_process';

import { createGlobalContextMock } from '../../../__tests__/utils/context';
import { createMockLogger } from '../../../__tests__/utils/logger';
import {
  LAUNCHER,
  LEANBACK_LAUNCHER,
  PHONE_FEATURES,
  TV_FEATURES,
  getAdbShellCommands,
  mockAndroidEmulator,
} from '../../utils/android/__tests__/fakeAndroidEmulator';
import * as launcherActivity from '../../utils/android/launcherActivity';
import { createLaunchApplicationFunction, launchApplicationAsync } from '../launchApplication';

jest.mock('@expo/turtle-spawn', () => ({
  __esModule: true,
  default: jest.fn(),
}));

const mockedSpawn = jest.mocked(spawn);

describe(launchApplicationAsync, () => {
  beforeEach(() => {
    jest.restoreAllMocks();
    jest.clearAllMocks();
    mockedSpawn.mockResolvedValue({ stdout: '', stderr: '' } as any);
    // Most tests launch an explicit activity_name and check the `am start` calls. They treat it as
    // an activity that is not a launcher. The tests under "when activity_name is set on Android"
    // use the real package manager lookup.
    jest.spyOn(launcherActivity, 'isAndroidLauncherActivityAsync').mockResolvedValue(false);
  });

  it('launches an iOS Simulator application by bundle identifier', async () => {
    const logger = createMockLogger();

    await launchApplicationAsync({
      applicationIdentifier: 'com.example.app',
      runtimePlatform: BuildRuntimePlatform.DARWIN,
      env: {},
      logger,
    });

    expect(mockedSpawn).toHaveBeenCalledWith(
      'xcrun',
      ['simctl', 'launch', 'booted', 'com.example.app'],
      { env: {}, logger }
    );
  });

  it('passes launch arguments and opens a URL on iOS', async () => {
    const logger = createMockLogger();

    await launchApplicationAsync({
      applicationIdentifier: 'host.exp.Exponent',
      launchArgs: ['--uitesting', 'true'],
      openUrl: 'exp://example.test',
      runtimePlatform: BuildRuntimePlatform.DARWIN,
      env: {},
      logger,
    });

    expect(mockedSpawn).toHaveBeenNthCalledWith(
      1,
      'xcrun',
      ['simctl', 'launch', 'booted', 'host.exp.Exponent', '--uitesting', 'true'],
      { env: {}, logger }
    );
    expect(mockedSpawn).toHaveBeenNthCalledWith(
      2,
      'xcrun',
      [
        'simctl',
        'spawn',
        'booted',
        'defaults',
        'write',
        'com.apple.launchservices.schemeapproval',
        'com.apple.CoreSimulator.CoreSimulatorBridge-->exp',
        '-string',
        'host.exp.Exponent',
      ],
      { env: {}, logger }
    );
    expect(mockedSpawn).toHaveBeenNthCalledWith(
      3,
      'xcrun',
      ['simctl', 'openurl', 'booted', 'exp://example.test'],
      { env: {}, logger }
    );
  });

  it('opens a web URL on iOS without preapproving its scheme', async () => {
    const logger = createMockLogger();

    await launchApplicationAsync({
      applicationIdentifier: 'com.example.app',
      openUrl: 'https://example.test',
      runtimePlatform: BuildRuntimePlatform.DARWIN,
      env: {},
      logger,
    });

    expect(mockedSpawn).toHaveBeenNthCalledWith(
      1,
      'xcrun',
      ['simctl', 'launch', 'booted', 'com.example.app'],
      { env: {}, logger }
    );
    expect(mockedSpawn).toHaveBeenNthCalledWith(
      2,
      'xcrun',
      ['simctl', 'openurl', 'booted', 'https://example.test'],
      { env: {}, logger }
    );
    expect(mockedSpawn).toHaveBeenCalledTimes(2);
  });

  it('opens a custom URL on iOS when scheme preapproval fails', async () => {
    const logger = createMockLogger();
    const approvalError = new Error('Scheme approval is unavailable.');
    mockedSpawn
      .mockResolvedValueOnce({ stdout: '', stderr: '' } as any)
      .mockRejectedValueOnce(approvalError);

    await launchApplicationAsync({
      applicationIdentifier: 'host.exp.Exponent',
      openUrl: 'exp://example.test',
      runtimePlatform: BuildRuntimePlatform.DARWIN,
      env: {},
      logger,
    });

    expect(mockedSpawn).toHaveBeenNthCalledWith(
      3,
      'xcrun',
      ['simctl', 'openurl', 'booted', 'exp://example.test'],
      { env: {}, logger }
    );
    expect(logger.warn).toHaveBeenCalledWith(
      { err: approvalError },
      'Could not preapprove the exp URL scheme for host.exp.Exponent. Opening the URL anyway; the Simulator might require manual confirmation.'
    );
  });

  it('classifies an unregistered URL scheme from iOS simctl openurl as a user error', async () => {
    const openUrlError = Object.assign(
      new Error(
        'xcrun simctl openurl booted exp+my-app://expo-development-client/ exited with non-zero code: 115'
      ),
      {
        stderr: [
          'An error was encountered processing the command (domain=LSApplicationWorkspaceErrorDomain, code=115):',
          'Simulator device failed to open exp+my-app://expo-development-client/?url=https%3A%2F%2Fexample.test',
          'Underlying error (domain=LSApplicationWorkspaceErrorDomain, code=115):',
          '    The operation couldn’t be completed. (LSApplicationWorkspaceErrorDomain error 115.)',
        ].join('\n'),
        stdout: '',
      }
    );
    mockedSpawn
      .mockResolvedValueOnce({ stdout: '', stderr: '' } as any)
      .mockResolvedValueOnce({ stdout: '', stderr: '' } as any)
      .mockRejectedValueOnce(openUrlError);

    const error = await launchApplicationAsync({
      applicationIdentifier: 'com.example.app',
      openUrl: 'exp+my-app://expo-development-client/?url=https%3A%2F%2Fexample.test',
      runtimePlatform: BuildRuntimePlatform.DARWIN,
      env: {},
      logger: createMockLogger(),
    }).catch(err => err);

    expect(error).toBeInstanceOf(UserError);
    expect(error).toMatchObject({
      errorCode: 'EAS_LAUNCH_APPLICATION_UNREGISTERED_URL_SCHEME',
      message: expect.stringContaining('registers the URL scheme specified in open_url'),
    });
    expect(error.cause).toBe(openUrlError);
  });

  it('preserves a code 114 failure when the echoed URL contains a code 115 marker', async () => {
    const openUrl = 'myapp://home?message=domain=LSApplicationWorkspaceErrorDomain, code=115';
    const openUrlError = Object.assign(
      new Error(`xcrun simctl openurl booted ${openUrl} exited with non-zero code: 114`),
      {
        stderr: [
          'An error was encountered processing the command (domain=LSApplicationWorkspaceErrorDomain, code=114):',
          `Simulator device failed to open ${openUrl}`,
          'Underlying error (domain=LSApplicationWorkspaceErrorDomain, code=114):',
          '    The operation couldn’t be completed. (LSApplicationWorkspaceErrorDomain error 114.)',
        ].join('\n'),
        stdout: '',
      }
    );
    mockedSpawn
      .mockResolvedValueOnce({ stdout: '', stderr: '' } as any)
      .mockResolvedValueOnce({ stdout: '', stderr: '' } as any)
      .mockRejectedValueOnce(openUrlError);

    await expect(
      launchApplicationAsync({
        applicationIdentifier: 'com.example.app',
        openUrl,
        runtimePlatform: BuildRuntimePlatform.DARWIN,
        env: {},
        logger: createMockLogger(),
      })
    ).rejects.toBe(openUrlError);
  });

  it('launches an Android Emulator application by package and activity', async () => {
    const logger = createMockLogger();

    await launchApplicationAsync({
      applicationIdentifier: 'com.example.app',
      activityName: 'com.example.app.MainActivity',
      runtimePlatform: BuildRuntimePlatform.LINUX,
      env: {},
      logger,
    });

    expect(mockedSpawn).toHaveBeenCalledWith(
      'adb',
      ['shell', 'am', 'start', '-n', 'com.example.app/com.example.app.MainActivity'],
      { env: {}, logger }
    );
  });

  it.each([
    ['myapp://?__expo_url=https%3A%2F%2Fexample.test', 'com.example.app.MainActivity'],
    ['myapp://expo-development-client/?url=https%3A%2F%2Fexample.test', undefined],
  ] as const)(
    'cold-starts the installed Android URL handler in one intent (%s)',
    async (openUrl, activityName) => {
      const logger = createMockLogger();
      await launchApplicationAsync({
        applicationIdentifier: 'com.example.app',
        activityName,
        openUrl,
        runtimePlatform: BuildRuntimePlatform.LINUX,
        env: {},
        logger,
      });
      expect(mockedSpawn.mock.calls).toEqual([
        [
          'adb',
          [
            'shell',
            'am',
            'start',
            '-a',
            'android.intent.action.VIEW',
            '-d',
            `'${openUrl}'`,
            '-p',
            'com.example.app',
          ],
          { env: {}, logger },
        ],
      ]);
    }
  );

  it.each([
    [
      'Error: Not allowed to start background user activity',
      'EAS_LAUNCH_APPLICATION_FAILED',
      'background user',
    ],
    [
      'Error: Activity not started, unable to resolve Intent',
      'EAS_LAUNCH_APPLICATION_UNREGISTERED_URL_SCHEME',
      'com.example.app',
    ],
  ])('reports a failed development-client launch: %s', async (stderr, errorCode, detail) => {
    mockedSpawn.mockResolvedValueOnce({ stderr, stdout: '', status: 0 } as any);
    await expect(
      launchApplicationAsync({
        applicationIdentifier: 'com.example.app',
        openUrl: 'myapp://?__expo_url=https%3A%2F%2Fexample.test',
        runtimePlatform: BuildRuntimePlatform.LINUX,
        env: {},
        logger: createMockLogger(),
      })
    ).rejects.toMatchObject({ errorCode, message: expect.stringContaining(detail) });
    expect(mockedSpawn).toHaveBeenCalledTimes(1);
  });

  it.each([
    ['https://example.test/help', 'https://example.test/help'],
    ['https://example.test/help?__expo_url=docs', "'https://example.test/help?__expo_url=docs'"],
    ['http://expo-development-client/?url=docs', "'http://expo-development-client/?url=docs'"],
  ])(
    'lets Android resolve %s after launching the requested activity',
    async (openUrl, shellUrl) => {
      const logger = createMockLogger();
      await launchApplicationAsync({
        applicationIdentifier: 'com.example.app',
        activityName: '.MainActivity',
        openUrl,
        runtimePlatform: BuildRuntimePlatform.LINUX,
        env: {},
        logger,
      });
      expect(mockedSpawn.mock.calls.map(([, args]) => args)).toEqual([
        ['shell', 'am', 'start', '-n', 'com.example.app/.MainActivity'],
        ['shell', 'am', 'start', '-a', 'android.intent.action.VIEW', '-d', shellUrl],
      ]);
    }
  );

  it('passes launch arguments and opens a URL on Android', async () => {
    const logger = createMockLogger();

    await launchApplicationAsync({
      applicationIdentifier: 'host.exp.exponent',
      activityName: 'host.exp.exponent.MainActivity',
      launchArgs: ['--ez', 'isTest', 'true'],
      openUrl: 'exp://example.test',
      runtimePlatform: BuildRuntimePlatform.LINUX,
      env: {},
      logger,
    });

    expect(mockedSpawn).toHaveBeenNthCalledWith(
      1,
      'adb',
      [
        'shell',
        'am',
        'start',
        '--ez',
        'isTest',
        'true',
        '-n',
        'host.exp.exponent/host.exp.exponent.MainActivity',
      ],
      { env: {}, logger }
    );
    expect(mockedSpawn).toHaveBeenNthCalledWith(
      2,
      'adb',
      ['shell', 'am', 'start', '-a', 'android.intent.action.VIEW', '-d', 'exp://example.test'],
      { env: {}, logger }
    );
    expect(logger.info).toHaveBeenNthCalledWith(
      1,
      'Launching host.exp.exponent with arguments ["--ez","isTest","true"].'
    );
  });

  describe('when activity_name is omitted on Android', () => {
    const phoneAndTvActivities = [
      { name: 'com.example.app.MainActivity', categories: [LAUNCHER], enabled: true },
      { name: 'com.example.app.TvActivity', categories: [LEANBACK_LAUNCHER], enabled: true },
    ];

    it.each([
      ['a phone', PHONE_FEATURES, 'com.example.app.MainActivity'],
      ['an Android TV', TV_FEATURES, 'com.example.app.TvActivity'],
    ])(
      'launches the preferred launcher activity on %s with the MAIN action',
      async (_device, features, expectedActivityName) => {
        mockAndroidEmulator(mockedSpawn, {
          features,
          applicationIdentifier: 'com.example.app',
          activities: phoneAndTvActivities,
        });

        await launchApplicationAsync({
          applicationIdentifier: 'com.example.app',
          runtimePlatform: BuildRuntimePlatform.LINUX,
          env: {},
          logger: createMockLogger(),
        });

        expect(
          getAdbShellCommands(mockedSpawn).filter(command => command.startsWith('am'))
        ).toEqual([
          `am start -a android.intent.action.MAIN -n com.example.app/${expectedActivityName}`,
        ]);
      }
    );

    it('launches the enabled launcher alias when the main launcher is disabled', async () => {
      mockAndroidEmulator(mockedSpawn, {
        features: PHONE_FEATURES,
        applicationIdentifier: 'com.example.app',
        badgingLaunchableActivity: 'com.example.app.MainActivity',
        activities: [
          { name: 'com.example.app.MainActivity', categories: [LAUNCHER], enabled: false },
          { name: 'com.example.app.AlternateIconAlias', categories: [LAUNCHER], enabled: true },
        ],
      });

      await launchApplicationAsync({
        applicationIdentifier: 'com.example.app',
        runtimePlatform: BuildRuntimePlatform.LINUX,
        env: {},
        logger: createMockLogger(),
      });

      expect(getAdbShellCommands(mockedSpawn)).toContain(
        'am start -a android.intent.action.MAIN -n com.example.app/com.example.app.AlternateIconAlias'
      );
    });

    it.each([
      [['-a', 'com.example.RUN'], 'am start -a com.example.RUN -n'],
      [['-d', 'example://home'], 'am start -d example://home -n'],
      [['--es', 'note', '-a'], 'am start -a android.intent.action.MAIN --es note -a -n'],
    ])(
      'adds MAIN only when launch_args %j sets no action or data URI',
      async (launchArgs, expectedCommandPrefix) => {
        mockAndroidEmulator(mockedSpawn, {
          features: PHONE_FEATURES,
          applicationIdentifier: 'com.example.app',
          activities: phoneAndTvActivities,
        });

        await launchApplicationAsync({
          applicationIdentifier: 'com.example.app',
          launchArgs,
          runtimePlatform: BuildRuntimePlatform.LINUX,
          env: {},
          logger: createMockLogger(),
        });

        expect(getAdbShellCommands(mockedSpawn)).toContain(
          `${expectedCommandPrefix} com.example.app/com.example.app.MainActivity`
        );
      }
    );

    it('resolves the launcher and opens the URL for the Android user from launch_args', async () => {
      mockAndroidEmulator(mockedSpawn, {
        features: PHONE_FEATURES,
        applicationIdentifier: 'com.example.app',
        activities: phoneAndTvActivities,
      });

      await launchApplicationAsync({
        applicationIdentifier: 'com.example.app',
        launchArgs: ['--user', '10'],
        openUrl: 'example://orders',
        runtimePlatform: BuildRuntimePlatform.LINUX,
        env: {},
        logger: createMockLogger(),
      });

      expect(getAdbShellCommands(mockedSpawn)).toEqual([
        'cmd package list features',
        `cmd package query-activities --user 10 -a android.intent.action.MAIN -c ${LAUNCHER} -p com.example.app`,
        'am start -a android.intent.action.MAIN --user 10 -n com.example.app/com.example.app.MainActivity',
        'am start --user 10 -a android.intent.action.VIEW -d example://orders',
      ]);
    });

    it('fails with EAS_LAUNCH_APPLICATION_MISSING_ACTIVITY when the app has no enabled launcher', async () => {
      mockAndroidEmulator(mockedSpawn, {
        features: TV_FEATURES,
        applicationIdentifier: 'com.example.app',
        activities: [
          { name: 'com.example.app.MainActivity', categories: [LAUNCHER], enabled: false },
          { name: 'com.example.app.TvActivity', categories: [LEANBACK_LAUNCHER], enabled: false },
        ],
      });

      const error = await launchApplicationAsync({
        applicationIdentifier: 'com.example.app',
        runtimePlatform: BuildRuntimePlatform.LINUX,
        env: {},
        logger: createMockLogger(),
      }).catch(err => err);

      expect(error).toBeInstanceOf(UserError);
      expect(error).toMatchObject({ errorCode: 'EAS_LAUNCH_APPLICATION_MISSING_ACTIVITY' });
      expect(error.message).toBe(
        'com.example.app has no launcher activity that adb can start on the Android Emulator. Add an intent filter with the "android.intent.action.MAIN" action and the "android.intent.category.LAUNCHER" (or, for Android TV, "android.intent.category.LEANBACK_LAUNCHER") category to an enabled activity with android:exported="true" in AndroidManifest.xml. Do not protect that activity with an android:permission that the adb shell does not hold. With eas/launch_application, you can also set "activity_name".'
      );
      expect(getAdbShellCommands(mockedSpawn).some(command => command.startsWith('am'))).toBe(
        false
      );
    });

    it('fails with a SystemError when the package manager lookup fails', async () => {
      mockAndroidEmulator(mockedSpawn, {
        features: PHONE_FEATURES,
        applicationIdentifier: 'com.example.app',
        activities: phoneAndTvActivities,
        packageManagerFails: true,
      });

      await expect(
        launchApplicationAsync({
          applicationIdentifier: 'com.example.app',
          runtimePlatform: BuildRuntimePlatform.LINUX,
          env: {},
          logger: createMockLogger(),
        })
      ).rejects.toBeInstanceOf(SystemError);
      expect(getAdbShellCommands(mockedSpawn).some(command => command.startsWith('am'))).toBe(
        false
      );
    });

    it('rejects invalid launch_args before it queries the package manager', async () => {
      await expect(
        launchApplicationAsync({
          applicationIdentifier: 'com.example.app',
          launchArgs: ['-themeMode', 'dark'],
          runtimePlatform: BuildRuntimePlatform.LINUX,
          env: {},
          logger: createMockLogger(),
        })
      ).rejects.toMatchObject({ errorCode: 'EAS_LAUNCH_APPLICATION_INVALID_INPUT' });
      expect(mockedSpawn).not.toHaveBeenCalled();
    });

    it('resolves the launcher in the build step', async () => {
      mockAndroidEmulator(mockedSpawn, {
        features: PHONE_FEATURES,
        applicationIdentifier: 'com.example.app',
        activities: phoneAndTvActivities,
      });
      const buildStep = createLaunchApplicationFunction().createBuildStepFromFunctionCall(
        createGlobalContextMock({ runtimePlatform: BuildRuntimePlatform.LINUX }),
        { callInputs: { application_identifier: 'com.example.app' } }
      );

      await buildStep.executeAsync();

      expect(getAdbShellCommands(mockedSpawn)).toContain(
        'am start -a android.intent.action.MAIN -n com.example.app/com.example.app.MainActivity'
      );
    });
  });

  describe('when activity_name is set on Android', () => {
    beforeEach(() => {
      jest.restoreAllMocks();
    });

    const launcherAndEntryActivities = [
      { name: 'com.example.app.MainActivity', categories: [LAUNCHER], enabled: true },
      { name: 'com.example.app.TestEntryActivity', categories: [], enabled: true },
    ];

    it.each([
      ['a fully qualified', 'com.example.app.MainActivity'],
      ['a relative', '.MainActivity'],
    ])('adds the MAIN action to %s launcher activity name', async (_, activityName) => {
      mockAndroidEmulator(mockedSpawn, {
        features: PHONE_FEATURES,
        applicationIdentifier: 'com.example.app',
        activities: launcherAndEntryActivities,
      });

      await launchApplicationAsync({
        applicationIdentifier: 'com.example.app',
        activityName,
        launchArgs: ['--ez', 'isTest', 'true'],
        runtimePlatform: BuildRuntimePlatform.LINUX,
        env: {},
        logger: createMockLogger(),
      });

      expect(getAdbShellCommands(mockedSpawn)).toEqual([
        `cmd package query-activities -a android.intent.action.MAIN -c ${LAUNCHER} -p com.example.app`,
        `am start -a android.intent.action.MAIN --ez isTest true -n com.example.app/${activityName}`,
      ]);
    });

    it('launches an activity that is not a launcher without adding an action', async () => {
      mockAndroidEmulator(mockedSpawn, {
        features: PHONE_FEATURES,
        applicationIdentifier: 'com.example.app',
        activities: launcherAndEntryActivities,
      });

      await launchApplicationAsync({
        applicationIdentifier: 'com.example.app',
        activityName: 'com.example.app.TestEntryActivity',
        runtimePlatform: BuildRuntimePlatform.LINUX,
        env: {},
        logger: createMockLogger(),
      });

      expect(getAdbShellCommands(mockedSpawn)).toEqual([
        `cmd package query-activities -a android.intent.action.MAIN -c ${LAUNCHER} -p com.example.app`,
        `cmd package query-activities -a android.intent.action.MAIN -c ${LEANBACK_LAUNCHER} -p com.example.app`,
        'am start -n com.example.app/com.example.app.TestEntryActivity',
      ]);
    });

    it('launches activity_name without an action when the launcher check fails', async () => {
      const logger = createMockLogger();
      mockAndroidEmulator(mockedSpawn, {
        features: PHONE_FEATURES,
        applicationIdentifier: 'com.example.app',
        activities: launcherAndEntryActivities,
        packageManagerFails: true,
      });

      await launchApplicationAsync({
        applicationIdentifier: 'com.example.app',
        activityName: 'com.example.app.MainActivity',
        runtimePlatform: BuildRuntimePlatform.LINUX,
        env: {},
        logger,
      });

      expect(getAdbShellCommands(mockedSpawn).filter(command => command.startsWith('am'))).toEqual([
        'am start -n com.example.app/com.example.app.MainActivity',
      ]);
      expect(logger.warn).toHaveBeenCalledWith(
        { err: expect.any(SystemError) },
        'Could not check whether com.example.app.MainActivity is a launcher activity. Launching it without an action.'
      );
    });

    it('skips the launcher check when launch_args sets an action', async () => {
      mockAndroidEmulator(mockedSpawn, {
        features: PHONE_FEATURES,
        applicationIdentifier: 'com.example.app',
        activities: launcherAndEntryActivities,
      });

      await launchApplicationAsync({
        applicationIdentifier: 'com.example.app',
        activityName: 'com.example.app.MainActivity',
        launchArgs: ['-a', 'com.example.RUN'],
        runtimePlatform: BuildRuntimePlatform.LINUX,
        env: {},
        logger: createMockLogger(),
      });

      expect(getAdbShellCommands(mockedSpawn)).toEqual([
        'am start -a com.example.RUN -n com.example.app/com.example.app.MainActivity',
      ]);
    });

    it('adds the MAIN action without a lookup when the caller knows activity_name is a launcher', async () => {
      const logger = createMockLogger();

      await launchApplicationAsync({
        applicationIdentifier: 'com.example.app',
        activityName: 'com.example.app.MainActivity',
        isLauncherActivity: true,
        launchArgs: ['--ez', 'isTest', 'true'],
        runtimePlatform: BuildRuntimePlatform.LINUX,
        env: {},
        logger,
      });

      expect(mockedSpawn.mock.calls).toEqual([
        [
          'adb',
          [
            'shell',
            'am',
            'start',
            '-a',
            'android.intent.action.MAIN',
            '--ez',
            'isTest',
            'true',
            '-n',
            'com.example.app/com.example.app.MainActivity',
          ],
          { env: {}, logger },
        ],
      ]);
    });
  });

  it('uses the last --user from launch_args for the lookup, the launch, and open_url', async () => {
    mockAndroidEmulator(mockedSpawn, {
      features: PHONE_FEATURES,
      applicationIdentifier: 'com.example.app',
      activities: [{ name: 'com.example.app.MainActivity', categories: [LAUNCHER], enabled: true }],
    });

    await launchApplicationAsync({
      applicationIdentifier: 'com.example.app',
      launchArgs: ['--user', '0', '--user', '10'],
      openUrl: 'example://orders',
      runtimePlatform: BuildRuntimePlatform.LINUX,
      env: {},
      logger: createMockLogger(),
    });

    expect(getAdbShellCommands(mockedSpawn)).toEqual([
      'cmd package list features',
      `cmd package query-activities --user 10 -a android.intent.action.MAIN -c ${LAUNCHER} -p com.example.app`,
      'am start -a android.intent.action.MAIN --user 0 --user 10 -n com.example.app/com.example.app.MainActivity',
      'am start --user 10 -a android.intent.action.VIEW -d example://orders',
    ]);
  });

  it('fails with EAS_LAUNCH_APPLICATION_INVALID_INPUT when Android rejects the --user value', async () => {
    mockAndroidEmulator(mockedSpawn, {
      features: PHONE_FEATURES,
      applicationIdentifier: 'com.example.app',
      activities: [{ name: 'com.example.app.MainActivity', categories: [LAUNCHER], enabled: true }],
    });

    const error = await launchApplicationAsync({
      applicationIdentifier: 'com.example.app',
      launchArgs: ['--user', 'banana'],
      runtimePlatform: BuildRuntimePlatform.LINUX,
      env: {},
      logger: createMockLogger(),
    }).catch(err => err);

    expect(error).toBeInstanceOf(UserError);
    expect(error).toMatchObject({ errorCode: 'EAS_LAUNCH_APPLICATION_INVALID_INPUT' });
    expect(getAdbShellCommands(mockedSpawn).some(command => command.startsWith('am'))).toBe(false);
  });

  it.each([
    ['a MIME type', ['-t', 'text/plain']],
    ['a category', ['-c', 'com.example.category.TEST']],
  ])('keeps the intent from launch_args without MAIN when it sets %s', async (_, launchArgs) => {
    // Use the real launcher check, so the explicit activity_name is a known launcher.
    jest.restoreAllMocks();
    mockAndroidEmulator(mockedSpawn, {
      features: PHONE_FEATURES,
      applicationIdentifier: 'com.example.app',
      activities: [{ name: 'com.example.app.MainActivity', categories: [LAUNCHER], enabled: true }],
    });

    await launchApplicationAsync({
      applicationIdentifier: 'com.example.app',
      activityName: 'com.example.app.MainActivity',
      launchArgs,
      runtimePlatform: BuildRuntimePlatform.LINUX,
      env: {},
      logger: createMockLogger(),
    });
    await launchApplicationAsync({
      applicationIdentifier: 'com.example.app',
      launchArgs,
      runtimePlatform: BuildRuntimePlatform.LINUX,
      env: {},
      logger: createMockLogger(),
    });

    expect(getAdbShellCommands(mockedSpawn).filter(command => command.startsWith('am'))).toEqual([
      `am start ${launchArgs.join(' ')} -n com.example.app/com.example.app.MainActivity`,
      `am start ${launchArgs.join(' ')} -n com.example.app/com.example.app.MainActivity`,
    ]);
  });

  it('quotes Android launch arguments and URLs for the device shell', async () => {
    const logger = createMockLogger();

    await launchApplicationAsync({
      applicationIdentifier: 'dev.example.app',
      activityName: 'dev.example.app.MainActivity',
      launchArgs: ['-d', 'euxy://tempo', '--es', 'probe', 'hello world', '--es', 'quote', "it's"],
      openUrl: 'exp://example.test/path?a=1&b=2',
      runtimePlatform: BuildRuntimePlatform.LINUX,
      env: {},
      logger,
    });

    expect(mockedSpawn).toHaveBeenNthCalledWith(
      1,
      'adb',
      [
        'shell',
        'am',
        'start',
        '-d',
        'euxy://tempo',
        '--es',
        'probe',
        "'hello world'",
        '--es',
        'quote',
        "'it'\\''s'",
        '-n',
        'dev.example.app/dev.example.app.MainActivity',
      ],
      { env: {}, logger }
    );
    expect(mockedSpawn).toHaveBeenNthCalledWith(
      2,
      'adb',
      [
        'shell',
        'am',
        'start',
        '-a',
        'android.intent.action.VIEW',
        '-d',
        "'exp://example.test/path?a=1&b=2'",
      ],
      { env: {}, logger }
    );
    expect(logger.info).toHaveBeenNthCalledWith(
      1,
      `Launching dev.example.app with arguments ${JSON.stringify(['-d', 'euxy://tempo', '--es', 'probe', 'hello world', '--es', 'quote', "it's"])}.`
    );
  });

  it('passes iOS launch arguments with spaces unquoted', async () => {
    await launchApplicationAsync({
      applicationIdentifier: 'com.example.app',
      launchArgs: ['-name', 'hello world'],
      runtimePlatform: BuildRuntimePlatform.DARWIN,
      env: {},
      logger: createMockLogger(),
    });

    expect(mockedSpawn).toHaveBeenCalledWith(
      'xcrun',
      ['simctl', 'launch', 'booted', 'com.example.app', '-name', 'hello world'],
      expect.any(Object)
    );
  });

  it('round-trips quoted Android arguments through a POSIX shell', async () => {
    const component = 'dev.example.app/dev.example.app.MainActivity$Inner';
    const launchArgs = [
      '--es',
      'text',
      'hello world',
      '--es',
      'json',
      '{"a":1,"b":2}',
      '--es',
      'shell',
      '$(printf injected) `printf injected` $HOME ; & | < >',
      '--es',
      'glob',
      '*',
      '--es',
      'home',
      '~',
      '--esa',
      'list',
      'a\\,b,c',
      '--es',
      'whitespace',
      'one\ntwo\tthree',
      '--es',
      'unicode',
      'héllo 🌍',
      '--es',
      'empty',
      '',
    ];
    const openUrl = 'exp://example.test/path?a=1&b=2#fragment';

    await launchApplicationAsync({
      applicationIdentifier: 'dev.example.app',
      activityName: 'dev.example.app.MainActivity$Inner',
      launchArgs,
      openUrl,
      runtimePlatform: BuildRuntimePlatform.LINUX,
      env: {},
      logger: createMockLogger(),
    });

    // adb joins the words after `shell` with spaces and the device shell parses the result.
    const parsedCommands = mockedSpawn.mock.calls.map(([, args]) => {
      const { stdout } = spawnSync(
        '/bin/sh',
        ['-c', `am() { printf '%s\\0' "$@"; }; ${(args as string[]).slice(1).join(' ')}`],
        { encoding: 'utf8' }
      );
      return stdout.split('\0').slice(0, -1);
    });
    expect(parsedCommands).toEqual([
      ['start', ...launchArgs, '-n', component],
      ['start', '-a', 'android.intent.action.VIEW', '-d', openUrl],
    ]);
  });

  it.each([[['--es', 'key', '']], [['-e', 'key', '']], [['-d', '']]])(
    'passes empty Android option values as empty arguments (%j)',
    async launchArgs => {
      await launchApplicationAsync({
        applicationIdentifier: 'com.example.app',
        activityName: 'com.example.app.MainActivity',
        launchArgs,
        runtimePlatform: BuildRuntimePlatform.LINUX,
        env: {},
        logger: createMockLogger(),
      });

      expect(mockedSpawn).toHaveBeenCalledWith(
        'adb',
        [
          'shell',
          'am',
          'start',
          ...launchArgs.map(argument => (argument === '' ? "''" : argument)),
          '-n',
          'com.example.app/com.example.app.MainActivity',
        ],
        expect.any(Object)
      );
    }
  );

  it('rejects a trailing empty Android launch argument before spawning adb', async () => {
    await expect(
      launchApplicationAsync({
        applicationIdentifier: 'com.example.app',
        activityName: 'com.example.app.MainActivity',
        launchArgs: ['--ez', 'isTest', 'true', ''],
        runtimePlatform: BuildRuntimePlatform.LINUX,
        env: {},
        logger: createMockLogger(),
      })
    ).rejects.toMatchObject({
      errorCode: 'EAS_LAUNCH_APPLICATION_INVALID_INPUT',
      message: expect.stringContaining('empty argument at position 4'),
    });
    expect(mockedSpawn).not.toHaveBeenCalled();
  });

  it.each([
    ['iOS-style flag', ['-EXDevMenuIsOnboardingFinished', 'YES']],
    ['bare positional argument', ['exampleArg']],
    ['missing extra value', ['--es', 'key']],
    ['component option -n', ['-n', 'com.example.app/.OtherActivity']],
    ['selector option', ['--selector']],
  ])('rejects invalid Android launch_args (%s) before spawning adb', async (_name, launchArgs) => {
    await expect(
      launchApplicationAsync({
        applicationIdentifier: 'com.example.app',
        activityName: 'com.example.app.MainActivity',
        launchArgs,
        runtimePlatform: BuildRuntimePlatform.LINUX,
        env: {},
        logger: createMockLogger(),
      })
    ).rejects.toMatchObject({
      errorCode: 'EAS_LAUNCH_APPLICATION_INVALID_INPUT',
    });
    expect(mockedSpawn).not.toHaveBeenCalled();
  });

  it.each([
    [
      'Unknown option on stderr',
      {
        stderr:
          'java.lang.IllegalArgumentException: Unknown option: -E\n\tat android.content.Intent.parseCommandArgs',
        stdout: '',
      },
      'Unknown option: -E',
    ],
    [
      'IllegalArgumentException for invalid boolean on stderr',
      { stderr: 'java.lang.IllegalArgumentException: Invalid boolean value: maybe', stdout: '' },
      'Invalid boolean value: maybe',
    ],
    [
      'NumberFormatException for invalid int on stderr',
      { stderr: 'java.lang.NumberFormatException: For input string: "abc"', stdout: '' },
      'NumberFormatException',
    ],
    [
      'Invalid argument on stdout',
      { stderr: '', stdout: 'Error: Invalid argument for --ei' },
      'Invalid argument for --ei',
    ],
    [
      'Missing argument on stderr',
      { stderr: 'Error: Missing argument for --es', stdout: '' },
      'Missing argument for --es',
    ],
    [
      'unsupported --user all (activity wording) on stderr',
      { stderr: "Error: Can't start activity with user 'all'", stdout: '' },
      "Can't start activity with user 'all'",
      ['--user', 'all'],
    ],
    [
      'unsupported --user all (service wording on Android 14) on stderr',
      { stderr: "Error: Can't start service with user 'all'", stdout: '' },
      "Can't start service with user 'all'",
      ['--user', 'all'],
    ],
  ])(
    'classifies Android am start launch failure (%s) as EAS_LAUNCH_APPLICATION_INVALID_INPUT',
    async (_name, output, expectedDetail, launchArgs = ['--ez', 'isTest', 'maybe']) => {
      const launchError = Object.assign(
        new Error('adb shell am start exited with non-zero code: 255'),
        output
      );
      mockedSpawn.mockRejectedValueOnce(launchError);

      await expect(
        launchApplicationAsync({
          applicationIdentifier: 'com.example.app',
          activityName: 'com.example.app.MainActivity',
          launchArgs,
          runtimePlatform: BuildRuntimePlatform.LINUX,
          env: {},
          logger: createMockLogger(),
        })
      ).rejects.toMatchObject({
        errorCode: 'EAS_LAUNCH_APPLICATION_INVALID_INPUT',
        message: expect.stringContaining(expectedDetail),
        cause: launchError,
      });
    }
  );

  it('rethrows an unrelated Android launch failure unchanged', async () => {
    const launchError = Object.assign(
      new Error('adb shell am start exited with non-zero code: 1'),
      {
        stderr: 'adb: device offline',
        stdout: '',
      }
    );
    mockedSpawn.mockRejectedValueOnce(launchError);

    await expect(
      launchApplicationAsync({
        applicationIdentifier: 'com.example.app',
        activityName: 'com.example.app.MainActivity',
        launchArgs: ['--ez', 'isTest', 'true'],
        runtimePlatform: BuildRuntimePlatform.LINUX,
        env: {},
        logger: createMockLogger(),
      })
    ).rejects.toBe(launchError);
  });

  it('does not misclassify a missing-activity error when echoed intent data contains an exception name', async () => {
    const launchError = Object.assign(
      new Error('adb shell am start exited with non-zero code: 1'),
      {
        stdout:
          'Starting: Intent { act=com.example.IllegalArgumentException cmp=com.example.app/.MissingActivity }',
        stderr:
          'Error type 3\nError: Activity class {com.example.app/com.example.app.MissingActivity} does not exist.',
      }
    );
    mockedSpawn.mockRejectedValueOnce(launchError);

    await expect(
      launchApplicationAsync({
        applicationIdentifier: 'com.example.app',
        activityName: 'com.example.app.MissingActivity',
        launchArgs: ['-a', 'com.example.IllegalArgumentException'],
        runtimePlatform: BuildRuntimePlatform.LINUX,
        env: {},
        logger: createMockLogger(),
      })
    ).rejects.toBe(launchError);
  });

  it('does not misclassify a non-zero missing-activity error when -S prints Stopping before the -W intent echo', async () => {
    const launchError = Object.assign(
      new Error('adb shell am start exited with non-zero code: 1'),
      {
        stdout:
          'Stopping: com.example.app\nStarting: Intent { act=com.example.action\nUnknown option: -x cmp=com.example.app/.MissingActivity }\nError type 3\nError: Activity class {com.example.app/com.example.app.MissingActivity} does not exist.\n',
        stderr: '',
      }
    );
    mockedSpawn.mockRejectedValueOnce(launchError);

    await expect(
      launchApplicationAsync({
        applicationIdentifier: 'com.example.app',
        activityName: 'com.example.app.MissingActivity',
        launchArgs: ['-S', '-W', '-a', 'com.example.action\nUnknown option: -x'],
        runtimePlatform: BuildRuntimePlatform.LINUX,
        env: {},
        logger: createMockLogger(),
      })
    ).rejects.toBe(launchError);
  });

  it.each([
    [
      'unable to resolve Intent on stderr',
      {
        stderr:
          'Starting: Intent { act=android.intent.action.VIEW dat=exp+example-app://... }\nError: Activity not started, unable to resolve Intent { act=android.intent.action.VIEW dat=exp+example-app://... flg=0x10000000 }',
        stdout: '',
      },
    ],
    [
      'case-insensitive unable to resolve Intent on stdout',
      {
        stderr: '',
        stdout:
          'Error: Activity not started, Unable To Resolve Intent { act=android.intent.action.VIEW }',
      },
    ],
    [
      'No Activity found to handle Intent on stderr',
      {
        stderr:
          'android.content.ActivityNotFoundException: No Activity found to handle Intent { act=android.intent.action.VIEW dat=exp+example-app://home }',
        stdout: '',
      },
    ],
  ])(
    'classifies Android open_url rejection (%s) as EAS_LAUNCH_APPLICATION_UNREGISTERED_URL_SCHEME',
    async (_name, output) => {
      const openUrlError = Object.assign(
        new Error(
          'adb shell am start -a android.intent.action.VIEW -d exp+example-app://home exited with non-zero code: 1'
        ),
        output
      );
      mockedSpawn
        .mockResolvedValueOnce({ stdout: '', stderr: '' } as any)
        .mockRejectedValueOnce(openUrlError);

      await expect(
        launchApplicationAsync({
          applicationIdentifier: 'com.example.app',
          activityName: 'com.example.app.MainActivity',
          openUrl: 'exp+example-app://home?token=example',
          runtimePlatform: BuildRuntimePlatform.LINUX,
          env: {},
          logger: createMockLogger(),
        })
      ).rejects.toMatchObject({
        errorCode: 'EAS_LAUNCH_APPLICATION_UNREGISTERED_URL_SCHEME',
        message: expect.stringContaining('"exp+example-app://"'),
        cause: openUrlError,
      });
    }
  );

  it('fails with EAS_LAUNCH_APPLICATION_FAILED on an exit-0 Android 11 missing-activity error and skips open_url', async () => {
    mockedSpawn.mockResolvedValueOnce({
      stdout: 'Starting: Intent { cmp=com.example.app/.MissingActivity }\n',
      stderr:
        'Error type 3\nError: Activity class {com.example.app/com.example.app.MissingActivity} does not exist.\n',
      status: 0,
    } as any);

    await expect(
      launchApplicationAsync({
        applicationIdentifier: 'com.example.app',
        activityName: 'com.example.app.MissingActivity',
        openUrl: 'exp+example-app://home',
        runtimePlatform: BuildRuntimePlatform.LINUX,
        env: {},
        logger: createMockLogger(),
      })
    ).rejects.toMatchObject({
      errorCode: 'EAS_LAUNCH_APPLICATION_FAILED',
      message: expect.stringContaining('Activity class'),
    });
    expect(mockedSpawn).toHaveBeenCalledTimes(1);
  });

  it('fails with EAS_LAUNCH_APPLICATION_FAILED when -S -W reports an exit-0 missing-activity error on stdout', async () => {
    mockedSpawn.mockResolvedValueOnce({
      stdout:
        'Stopping: com.example.app\nStarting: Intent { act=com.example.action\nUnknown option: text cmp=com.example.app/.MissingActivity }\nError type 3\nError: Activity class {com.example.app/com.example.app.MissingActivity} does not exist.\n',
      stderr: '',
      status: 0,
    } as any);

    await expect(
      launchApplicationAsync({
        applicationIdentifier: 'com.example.app',
        activityName: 'com.example.app.MissingActivity',
        launchArgs: [
          '--es',
          'label',
          'value',
          '-S',
          '-W',
          '-a',
          'com.example.action\nUnknown option: text',
        ],
        runtimePlatform: BuildRuntimePlatform.LINUX,
        env: {},
        logger: createMockLogger(),
      })
    ).rejects.toMatchObject({
      errorCode: 'EAS_LAUNCH_APPLICATION_FAILED',
      message: expect.stringContaining('Activity class'),
    });
  });

  it('fails with EAS_LAUNCH_APPLICATION_FAILED and skips open_url when -W -R 2 fails on the first attempt and succeeds on the second', async () => {
    mockedSpawn.mockResolvedValueOnce({
      stdout: [
        'Starting: Intent { cmp=com.example.app/.MissingActivity }',
        'Error type 3',
        'Error: Activity class {com.example.app/com.example.app.MissingActivity} does not exist.',
        'Starting: Intent { cmp=com.example.app/.MissingActivity }',
        'Status: ok',
        'LaunchState: COLD',
        'Activity: com.example.app/.MissingActivity',
        'TotalTime: 120',
        'WaitTime: 130',
        'Complete',
      ].join('\n'),
      stderr: '',
      status: 0,
    } as any);

    await expect(
      launchApplicationAsync({
        applicationIdentifier: 'com.example.app',
        activityName: 'com.example.app.MissingActivity',
        launchArgs: ['-W', '-R', '2'],
        openUrl: 'exp+example-app://home',
        runtimePlatform: BuildRuntimePlatform.LINUX,
        env: {},
        logger: createMockLogger(),
      })
    ).rejects.toMatchObject({
      errorCode: 'EAS_LAUNCH_APPLICATION_FAILED',
      message: expect.stringContaining('Activity class'),
    });
    expect(mockedSpawn).toHaveBeenCalledTimes(1);
  });

  it('fails with EAS_LAUNCH_APPLICATION_FAILED and skips open_url when -W -R 2 fails on attempt 1 even if the echo contains a completion-shaped block', async () => {
    mockedSpawn.mockResolvedValueOnce({
      stdout: [
        'Starting: Intent { dat=example://open?msg=hi',
        'Status: ok',
        'LaunchState: COLD',
        'WaitTime: 1',
        'Complete',
        'cmp=com.example.app/.MissingActivity }',
        'Error type 3',
        'Error: Activity class {com.example.app/com.example.app.MissingActivity} does not exist.',
        'Starting: Intent { dat=example://open?msg=hi',
        'Status: ok',
        'LaunchState: COLD',
        'WaitTime: 1',
        'Complete',
        'cmp=com.example.app/.MissingActivity }',
        'Status: ok',
        'LaunchState: COLD',
        'Activity: com.example.app/.MissingActivity',
        'TotalTime: 120',
        'WaitTime: 130',
        'Complete',
      ].join('\n'),
      stderr: '',
      status: 0,
    } as any);

    await expect(
      launchApplicationAsync({
        applicationIdentifier: 'com.example.app',
        activityName: 'com.example.app.MissingActivity',
        launchArgs: [
          '-W',
          '-R',
          '2',
          '-d',
          'example://open?msg=hi%0AStatus:%20ok%0ALaunchState:%20COLD%0AWaitTime:%201%0AComplete',
        ],
        openUrl: 'exp+example-app://home',
        runtimePlatform: BuildRuntimePlatform.LINUX,
        env: {},
        logger: createMockLogger(),
      })
    ).rejects.toMatchObject({
      errorCode: 'EAS_LAUNCH_APPLICATION_FAILED',
      message: expect.stringContaining('Activity class'),
    });
    expect(mockedSpawn).toHaveBeenCalledTimes(1);
  });

  it('fails with EAS_LAUNCH_APPLICATION_FAILED and skips open_url when -W -R uses a Unicode decimal digit and attempt 1 fails', async () => {
    mockedSpawn.mockResolvedValueOnce({
      stdout: [
        'Starting: Intent { cmp=com.example.app/.MissingActivity }',
        'Error type 3',
        'Error: Activity class {com.example.app/com.example.app.MissingActivity} does not exist.',
        'Starting: Intent { cmp=com.example.app/.MissingActivity }',
        'Status: ok',
        'LaunchState: COLD',
        'Activity: com.example.app/.MissingActivity',
        'TotalTime: 120',
        'WaitTime: 130',
        'Complete',
      ].join('\n'),
      stderr: '',
      status: 0,
    } as any);

    await expect(
      launchApplicationAsync({
        applicationIdentifier: 'com.example.app',
        activityName: 'com.example.app.MissingActivity',
        launchArgs: ['-W', '-R', '２'],
        openUrl: 'exp+example-app://home',
        runtimePlatform: BuildRuntimePlatform.LINUX,
        env: {},
        logger: createMockLogger(),
      })
    ).rejects.toMatchObject({
      errorCode: 'EAS_LAUNCH_APPLICATION_FAILED',
      message: expect.stringContaining('Activity class'),
    });
    expect(mockedSpawn).toHaveBeenCalledTimes(1);
  });

  it('preserves the primary stderr failure reason when Android 11 renders a multiline Intent inside the diagnostic', async () => {
    mockedSpawn.mockResolvedValueOnce({
      stdout: '',
      stderr: [
        'Error: Activity not started, unable to resolve Intent { act=android.intent.action.VIEW dat=example://open?msg=hi',
        'Error: Activity class {com.example.app/.Echoed} does not exist. flg=0x10000000 }',
      ].join('\n'),
      status: 0,
    } as any);

    await expect(
      launchApplicationAsync({
        applicationIdentifier: 'com.example.app',
        activityName: 'com.example.app.MainActivity',
        launchArgs: [
          '-d',
          'example://open?msg=hi%0AError:%20Activity%20class%20%7Bcom.example.app/.Echoed%7D%20does%20not%20exist.',
        ],
        openUrl: 'exp+example-app://home',
        runtimePlatform: BuildRuntimePlatform.LINUX,
        env: {},
        logger: createMockLogger(),
      })
    ).rejects.toMatchObject({
      errorCode: 'EAS_LAUNCH_APPLICATION_FAILED',
      message: expect.stringContaining('unable to resolve Intent'),
    });
    expect(mockedSpawn).toHaveBeenCalledTimes(1);
  });

  it.each([
    [
      'custom-scheme URI with embedded Error before Starting: Intent',
      [
        '-S',
        '-W',
        '-R',
        '2',
        '-d',
        'example://open?msg=hi%0AError:%20Activity%20not%20started,%20echoed%20input%0AStarting:%20Intent%20%7B%20embedded',
      ],
      [
        'Starting: Intent { dat=example://open?msg=hi',
        'Error: Activity not started, echoed input',
        'Starting: Intent { embedded cmp=com.example.app/.MainActivity }',
      ].join('\n'),
    ],
    [
      'custom-scheme URI with invalid UTF-8 byte (%FF%0A) decoded with replacement character',
      [
        '-S',
        '-W',
        '-R',
        '2',
        '-d',
        'example://open?msg=hi%FF%0AError:%20Activity%20not%20started,%20echoed%20input%0AStarting:%20Intent%20%7B%20embedded',
      ],
      [
        'Starting: Intent { dat=example://open?msg=hi\uFFFD',
        'Error: Activity not started, echoed input',
        'Starting: Intent { embedded cmp=com.example.app/.MainActivity }',
      ].join('\n'),
    ],
    [
      'custom-scheme URI with UTF-8 BOM (%EF%BB%BF%0A) preserved',
      [
        '-S',
        '-W',
        '-R',
        '2',
        '-d',
        'example://open?msg=%EF%BB%BF%0AError:%20Activity%20not%20started,%20echoed%20input%0AStarting:%20Intent%20%7B%20embedded',
      ],
      [
        'Starting: Intent { dat=example://open?msg=\uFEFF',
        'Error: Activity not started, echoed input',
        'Starting: Intent { embedded cmp=com.example.app/.MainActivity }',
      ].join('\n'),
    ],
    [
      'custom-scheme URI with truncated trailing escape (%1)',
      [
        '-S',
        '-W',
        '-R',
        '2',
        '-d',
        'example://open?msg=hi%0AError:%20Activity%20not%20started,%20echoed%20input%0AStarting:%20Intent%20%7B%20embedded%1',
      ],
      [
        'Starting: Intent { dat=example://open?msg=hi',
        'Error: Activity not started, echoed input',
        'Starting: Intent { embedded\uFFFD cmp=com.example.app/.MainActivity }',
      ].join('\n'),
    ],
    [
      'multiline -i identifier rendered as id=',
      [
        '-S',
        '-W',
        '-R',
        '2',
        '-i',
        'launch-1\nError: Activity not started, echoed input\nStarting: Intent { embedded',
      ],
      [
        'Starting: Intent { id=launch-1',
        'Error: Activity not started, echoed input',
        'Starting: Intent { embedded cmp=com.example.app/.MainActivity }',
      ].join('\n'),
    ],
  ])(
    'succeeds and runs open_url when -S -W -R 2 completes all requested attempts (%s)',
    async (_case, launchArgs, startingEcho) => {
      mockedSpawn
        .mockResolvedValueOnce({
          stdout: [
            'Stopping: com.example.app',
            startingEcho,
            'Status: ok',
            'LaunchState: COLD',
            'Activity: com.example.app/.MainActivity',
            'TotalTime: 412',
            'WaitTime: 420',
            'Complete',
            'Stopping: com.example.app',
            startingEcho,
            'Status: ok',
            'LaunchState: COLD',
            'Activity: com.example.app/.MainActivity',
            'TotalTime: 310',
            'WaitTime: 320',
            'Complete',
          ].join('\n'),
          stderr: '',
          status: 0,
        } as any)
        .mockResolvedValueOnce({ stdout: '', stderr: '', status: 0 } as any);

      await expect(
        launchApplicationAsync({
          applicationIdentifier: 'com.example.app',
          activityName: 'com.example.app.MainActivity',
          launchArgs,
          openUrl: 'exp+example-app://home',
          runtimePlatform: BuildRuntimePlatform.LINUX,
          env: {},
          logger: createMockLogger(),
        })
      ).resolves.toBeUndefined();
      expect(mockedSpawn).toHaveBeenCalledTimes(2);
    }
  );

  it('prefers the terminal launch error over an earlier echoed Error type 3 Activity class pair', async () => {
    mockedSpawn.mockResolvedValueOnce({
      stdout: [
        'Starting: Intent { dat=example://open?msg=hi',
        'Error type 3',
        'Error: Activity class {com.example.app/.Echoed} does not exist. cmp=com.example.app/.MainActivity }',
        'Error: Activity not started, you do not have permission to access it.',
      ].join('\n'),
      stderr: '',
      status: 0,
    } as any);

    await expect(
      launchApplicationAsync({
        applicationIdentifier: 'com.example.app',
        activityName: 'com.example.app.MainActivity',
        launchArgs: [
          '-W',
          '-d',
          'example://open?msg=hi%0AError%20type%203%0AError:%20Activity%20class%20%7Bcom.example.app/.Echoed%7D%20does%20not%20exist.',
        ],
        runtimePlatform: BuildRuntimePlatform.LINUX,
        env: {},
        logger: createMockLogger(),
      })
    ).rejects.toMatchObject({
      errorCode: 'EAS_LAUNCH_APPLICATION_FAILED',
      message: expect.stringContaining(
        'Error: Activity not started, you do not have permission to access it.'
      ),
    });
  });

  it('does not misclassify a non-zero --debug-link -W failure when the debug preamble echoes Unknown option:', async () => {
    const launchError = Object.assign(
      new Error('adb shell am start exited with non-zero code: 1'),
      {
        stdout: [
          '--- App Link Resolution Debug ---',
          'Target URI: https://example.test/open?msg=hi',
          'Unknown option: -x',
          '---------------------------------',
          'Starting: Intent { act=android.intent.action.VIEW dat=https://example.test/open }',
          'Error type 3',
          'Error: Activity class {com.example.app/com.example.app.MissingActivity} does not exist.',
        ].join('\n'),
        stderr: '',
      }
    );
    mockedSpawn.mockRejectedValueOnce(launchError);

    await expect(
      launchApplicationAsync({
        applicationIdentifier: 'com.example.app',
        activityName: 'com.example.app.MissingActivity',
        launchArgs: [
          '--debug-link',
          '-W',
          '-d',
          'https://example.test/open?msg=hi%0AUnknown%20option:%20-x',
        ],
        runtimePlatform: BuildRuntimePlatform.LINUX,
        env: {},
        logger: createMockLogger(),
      })
    ).rejects.toBe(launchError);
  });

  it('prefers the terminal Error type 3 Activity class message over an echoed Error line inside Starting', async () => {
    mockedSpawn.mockResolvedValueOnce({
      stdout: [
        'Starting: Intent { dat=example://open?msg=hi',
        'Error: Activity not started, echoed input cmp=com.example.app/.MissingActivity }',
        'Error type 3',
        'Error: Activity class {com.example.app/com.example.app.MissingActivity} does not exist.',
      ].join('\n'),
      stderr: '',
      status: 0,
    } as any);

    await expect(
      launchApplicationAsync({
        applicationIdentifier: 'com.example.app',
        activityName: 'com.example.app.MissingActivity',
        launchArgs: [
          '-W',
          '-d',
          'example://open?msg=hi%0AError:%20Activity%20not%20started,%20echoed%20input',
        ],
        runtimePlatform: BuildRuntimePlatform.LINUX,
        env: {},
        logger: createMockLogger(),
      })
    ).rejects.toMatchObject({
      errorCode: 'EAS_LAUNCH_APPLICATION_FAILED',
      message: expect.stringContaining(
        'Error: Activity class {com.example.app/com.example.app.MissingActivity} does not exist.'
      ),
    });
  });

  it('fails with EAS_LAUNCH_APPLICATION_FAILED and skips open_url when -W stdout echoes Status: ok inside Starting before Error type 3', async () => {
    mockedSpawn.mockResolvedValueOnce({
      stdout:
        'Starting: Intent { dat=example://open?msg=hi\nStatus: ok cmp=com.example.app/.MissingActivity }\nError type 3\nError: Activity class {com.example.app/com.example.app.MissingActivity} does not exist.\n',
      stderr: '',
      status: 0,
    } as any);

    await expect(
      launchApplicationAsync({
        applicationIdentifier: 'com.example.app',
        activityName: 'com.example.app.MissingActivity',
        launchArgs: ['-W', '-d', 'example://open?msg=hi%0AStatus:%20ok'],
        openUrl: 'exp+example-app://home',
        runtimePlatform: BuildRuntimePlatform.LINUX,
        env: {},
        logger: createMockLogger(),
      })
    ).rejects.toMatchObject({
      errorCode: 'EAS_LAUNCH_APPLICATION_FAILED',
      message: expect.stringContaining('Activity class'),
    });
    expect(mockedSpawn).toHaveBeenCalledTimes(1);
  });

  it.each([
    ['Android 9', 'Activity: com.example.app/.MainActivity\nThisTime: 412\n'],
    ['Android 11', 'LaunchState: COLD\nActivity: com.example.app/.MainActivity\n'],
  ])(
    'succeeds when %s prints a complete -W result after an error-like Starting echo',
    async (_label, waitDetails) => {
      mockedSpawn.mockResolvedValueOnce({
        stdout: `Starting: Intent { dat=example://open?msg=hi\nError: Activity not started, bogus cmp=com.example.app/.MainActivity }\nStatus: ok\n${waitDetails}TotalTime: 412\nWaitTime: 420\nComplete\n`,
        stderr: '',
        status: 0,
      } as any);

      await expect(
        launchApplicationAsync({
          applicationIdentifier: 'com.example.app',
          activityName: 'com.example.app.MainActivity',
          launchArgs: [
            '-W',
            '-d',
            'example://open?msg=hi%0AError:%20Activity%20not%20started,%20bogus',
          ],
          runtimePlatform: BuildRuntimePlatform.LINUX,
          env: {},
          logger: createMockLogger(),
        })
      ).resolves.toBeUndefined();
    }
  );

  it('treats -W in an extra value as data when reading a successful launch', async () => {
    const action = 'com.example.action\nError: Activity not started, echoed text';
    mockedSpawn.mockResolvedValueOnce({
      stdout: `Starting: Intent { act=${action} cmp=com.example.app/.MainActivity (has extras) }\n`,
      stderr: '',
      status: 0,
    } as any);

    await expect(
      launchApplicationAsync({
        applicationIdentifier: 'com.example.app',
        activityName: 'com.example.app.MainActivity',
        launchArgs: ['-a', action, '--es', 'label', '-W'],
        runtimePlatform: BuildRuntimePlatform.LINUX,
        env: {},
        logger: createMockLogger(),
      })
    ).resolves.toBeUndefined();
  });

  it('does not treat a Warning line on exit-0 main launch as a failure', async () => {
    mockedSpawn.mockResolvedValueOnce({
      stdout: 'Starting: Intent { cmp=com.example.app/.MainActivity }\n',
      stderr: 'Warning: Activity not started, its current task has been brought to the front\n',
      status: 0,
    } as any);

    await expect(
      launchApplicationAsync({
        applicationIdentifier: 'com.example.app',
        activityName: 'com.example.app.MainActivity',
        runtimePlatform: BuildRuntimePlatform.LINUX,
        env: {},
        logger: createMockLogger(),
      })
    ).resolves.toBeUndefined();
  });

  it.each([
    [
      'standard single-line Starting echo',
      {
        stdout: 'Starting: Intent { act=android.intent.action.VIEW dat=exp+example-app://home }\n',
        stderr:
          'Error: Activity not started, unable to resolve Intent { act=android.intent.action.VIEW dat=exp+example-app://home flg=0x10000000 }\n',
        status: 0,
      },
      'exp+example-app://home',
    ],
    [
      'unterminated or multiline Starting echo on stdout with diagnostic on stderr',
      {
        stdout:
          'Starting: Intent { act=android.intent.action.VIEW dat=exp+example-app://share?message=first\nsecond',
        stderr:
          'Error: Activity not started, unable to resolve Intent { act=android.intent.action.VIEW dat=exp+example-app://share?message=first\nsecond flg=0x10000000 }\n',
        status: 0,
      },
      'exp+example-app://share?message=first%0Asecond',
    ],
  ])(
    'classifies Android open_url exit-0 unresolved Intent on stderr (%s) as EAS_LAUNCH_APPLICATION_UNREGISTERED_URL_SCHEME',
    async (_case, result, openUrl) => {
      mockedSpawn
        .mockResolvedValueOnce({ stdout: '', stderr: '', status: 0 } as any)
        .mockResolvedValueOnce(result as any);

      await expect(
        launchApplicationAsync({
          applicationIdentifier: 'com.example.app',
          activityName: 'com.example.app.MainActivity',
          openUrl,
          runtimePlatform: BuildRuntimePlatform.LINUX,
          env: {},
          logger: createMockLogger(),
        })
      ).rejects.toMatchObject({
        errorCode: 'EAS_LAUNCH_APPLICATION_UNREGISTERED_URL_SCHEME',
        message: expect.stringContaining('scheme, host, and path'),
      });
    }
  );

  it.each([
    [
      'single-line Starting echo',
      'Starting: Intent { act=android.intent.action.VIEW dat=https://example.test/unable to resolve Intent }\n',
      'https://example.test/unable%20to%20resolve%20Intent',
    ],
    [
      'Android 11 multiline Starting echo with bare text',
      'Starting: Intent { act=android.intent.action.VIEW dat=example://share?message=Please check\nUnable to resolve Intent }\n',
      'example://share?message=Please%20check%0AUnable%20to%20resolve%20Intent',
    ],
    [
      'Android 11 multiline Starting echo with Error-prefixed line',
      'Starting: Intent { act=android.intent.action.VIEW dat=example://share?message=Please check\nError: Activity not started, unable to resolve Intent }\n',
      'example://share?message=Please%20check%0AError:%20Activity%20not%20started,%20unable%20to%20resolve%20Intent',
    ],
    [
      'Android 11 multiline Starting echo with closing brace before newline',
      'Starting: Intent { act=android.intent.action.VIEW dat=example://share?payload={ok}\nError: Activity not started, unable to resolve Intent }\n',
      'example://share?payload=%7Bok%7D%0AError:%20Activity%20not%20started,%20unable%20to%20resolve%20Intent',
    ],
  ])(
    'does not misclassify a successful open_url whose echoed Starting output contains diagnostic text (%s)',
    async (_name, stdout, openUrl) => {
      mockedSpawn
        .mockResolvedValueOnce({ stdout: '', stderr: '', status: 0 } as any)
        .mockResolvedValueOnce({
          stdout,
          stderr: '',
          status: 0,
        } as any);

      await expect(
        launchApplicationAsync({
          applicationIdentifier: 'com.example.app',
          activityName: 'com.example.app.MainActivity',
          openUrl,
          runtimePlatform: BuildRuntimePlatform.LINUX,
          env: {},
          logger: createMockLogger(),
        })
      ).resolves.toBeUndefined();
    }
  );

  it('rethrows an unrelated Android open_url failure unchanged', async () => {
    const openUrlError = Object.assign(
      new Error(
        'adb shell am start -a android.intent.action.VIEW -d exp://example.test exited with non-zero code: 1'
      ),
      { stderr: 'adb: device offline', stdout: '' }
    );
    mockedSpawn
      .mockResolvedValueOnce({ stdout: '', stderr: '' } as any)
      .mockRejectedValueOnce(openUrlError);

    await expect(
      launchApplicationAsync({
        applicationIdentifier: 'com.example.app',
        activityName: 'com.example.app.MainActivity',
        openUrl: 'exp://example.test',
        runtimePlatform: BuildRuntimePlatform.LINUX,
        env: {},
        logger: createMockLogger(),
      })
    ).rejects.toBe(openUrlError);
  });

  it.each([
    { launchArgs: ['--es', 'key', 'a\0b'] },
    { launchArgs: [], openUrl: 'exp://example.test/a\0b' },
  ])('rejects NUL characters on Android (%j)', async ({ launchArgs, openUrl }) => {
    await expect(
      launchApplicationAsync({
        applicationIdentifier: 'com.example.app',
        activityName: 'com.example.app.MainActivity',
        launchArgs,
        openUrl,
        runtimePlatform: BuildRuntimePlatform.LINUX,
        env: {},
        logger: createMockLogger(),
      })
    ).rejects.toMatchObject({ errorCode: 'EAS_LAUNCH_APPLICATION_INVALID_INPUT' });
    expect(mockedSpawn).not.toHaveBeenCalledWith(
      'adb',
      expect.arrayContaining([expect.stringContaining('\0')]),
      expect.any(Object)
    );
  });

  it('accepts an Android launch command of exactly 65,000 bytes', async () => {
    const fixedLength = 'am start --es key  -n com.example.app/com.example.app.MainActivity'.length;

    await launchApplicationAsync({
      applicationIdentifier: 'com.example.app',
      activityName: 'com.example.app.MainActivity',
      launchArgs: ['--es', 'key', 'a'.repeat(65_000 - fixedLength)],
      runtimePlatform: BuildRuntimePlatform.LINUX,
      env: {},
      logger: createMockLogger(),
    });

    expect(mockedSpawn).toHaveBeenCalledTimes(1);
  });

  it('rejects an Android URL command of 65,001 bytes', async () => {
    const fixedLength = 'am start -a android.intent.action.VIEW -d exp://example.test/'.length;

    await expect(
      launchApplicationAsync({
        applicationIdentifier: 'com.example.app',
        activityName: 'com.example.app.MainActivity',
        openUrl: `exp://example.test/${'a'.repeat(65_001 - fixedLength)}`,
        runtimePlatform: BuildRuntimePlatform.LINUX,
        env: {},
        logger: createMockLogger(),
      })
    ).rejects.toMatchObject({ errorCode: 'EAS_LAUNCH_APPLICATION_INVALID_INPUT' });
    expect(mockedSpawn).not.toHaveBeenCalled();
  });

  it('rejects an Android launch command that is too long after quoting', async () => {
    await expect(
      launchApplicationAsync({
        applicationIdentifier: 'com.example.app',
        activityName: 'com.example.app.MainActivity',
        launchArgs: ['--es', 'quotes', "'".repeat(20_000)],
        runtimePlatform: BuildRuntimePlatform.LINUX,
        env: {},
        logger: createMockLogger(),
      })
    ).rejects.toMatchObject({ errorCode: 'EAS_LAUNCH_APPLICATION_INVALID_INPUT' });
    expect(mockedSpawn).not.toHaveBeenCalled();
  });

  it('launches using application metadata passed to the build step', async () => {
    const launchApplication = createLaunchApplicationFunction();
    const buildStep = launchApplication.createBuildStepFromFunctionCall(
      createGlobalContextMock({ runtimePlatform: BuildRuntimePlatform.LINUX }),
      {
        callInputs: {
          application_identifier: 'com.example.app',
          activity_name: 'com.example.app.MainActivity',
          launch_args: ['--ez', 'isTest', 'true'],
          open_url: 'exp://example.test',
        },
      }
    );
    await buildStep.executeAsync();

    expect(mockedSpawn).toHaveBeenCalledWith(
      'adb',
      [
        'shell',
        'am',
        'start',
        '--ez',
        'isTest',
        'true',
        '-n',
        'com.example.app/com.example.app.MainActivity',
      ],
      expect.any(Object)
    );
    expect(mockedSpawn).toHaveBeenCalledWith(
      'adb',
      ['shell', 'am', 'start', '-a', 'android.intent.action.VIEW', '-d', 'exp://example.test'],
      expect.any(Object)
    );
  });

  it('quotes Android launch arguments passed to the build step', async () => {
    const launchApplication = createLaunchApplicationFunction();
    const buildStep = launchApplication.createBuildStepFromFunctionCall(
      createGlobalContextMock({ runtimePlatform: BuildRuntimePlatform.LINUX }),
      {
        callInputs: {
          application_identifier: 'com.example.app',
          activity_name: 'com.example.app.MainActivity',
          launch_args: ['--es', 'probe', 'hello world'],
        },
      }
    );
    await buildStep.executeAsync();

    expect(mockedSpawn).toHaveBeenCalledWith(
      'adb',
      [
        'shell',
        'am',
        'start',
        '--es',
        'probe',
        "'hello world'",
        '-n',
        'com.example.app/com.example.app.MainActivity',
      ],
      expect.any(Object)
    );
  });

  it.each([{}, ['valid', 42]])('rejects invalid launch arguments (%j)', async launchArgs => {
    const launchApplication = createLaunchApplicationFunction();
    const buildStep = launchApplication.createBuildStepFromFunctionCall(
      createGlobalContextMock({ runtimePlatform: BuildRuntimePlatform.DARWIN }),
      {
        callInputs: {
          application_identifier: 'com.example.app',
          launch_args: launchArgs,
        },
      }
    );

    await expect(buildStep.executeAsync()).rejects.toMatchObject({
      errorCode: 'EAS_LAUNCH_APPLICATION_INVALID_INPUT',
      message: 'Input "launch_args" must be an array of strings.',
    });
    expect(mockedSpawn).not.toHaveBeenCalled();
  });

  it('rejects an invalid URL to open', async () => {
    const launchApplication = createLaunchApplicationFunction();
    const buildStep = launchApplication.createBuildStepFromFunctionCall(
      createGlobalContextMock({ runtimePlatform: BuildRuntimePlatform.DARWIN }),
      {
        callInputs: {
          application_identifier: 'com.example.app',
          open_url: 'not a URL',
        },
      }
    );

    await expect(buildStep.executeAsync()).rejects.toMatchObject({
      errorCode: 'EAS_LAUNCH_APPLICATION_INVALID_INPUT',
      message: 'Input "open_url" must be a valid URL.',
    });
    expect(mockedSpawn).not.toHaveBeenCalled();
  });

  it('reports an empty application_identifier input as a user error', async () => {
    const launchApplication = createLaunchApplicationFunction();
    const buildStep = launchApplication.createBuildStepFromFunctionCall(
      createGlobalContextMock({ runtimePlatform: BuildRuntimePlatform.LINUX }),
      {
        callInputs: {
          application_identifier: '',
          activity_name: 'com.example.app.MainActivity',
        },
      }
    );

    await expect(buildStep.executeAsync()).rejects.toMatchObject({
      errorCode: 'EAS_LAUNCH_APPLICATION_INVALID_INPUT',
      message:
        'Input "application_identifier" must be a non-empty string. Pass the "application_identifier" output from eas/install_build.',
    });
    expect(mockedSpawn).not.toHaveBeenCalled();
  });

  it('resolves the launcher when activity_name is an empty string', async () => {
    mockAndroidEmulator(mockedSpawn, {
      features: PHONE_FEATURES,
      applicationIdentifier: 'com.example.app',
      activities: [{ name: 'com.example.app.MainActivity', categories: [LAUNCHER], enabled: true }],
    });
    const buildStep = createLaunchApplicationFunction().createBuildStepFromFunctionCall(
      createGlobalContextMock({ runtimePlatform: BuildRuntimePlatform.LINUX }),
      { callInputs: { application_identifier: 'com.example.app', activity_name: '' } }
    );

    await buildStep.executeAsync();

    expect(getAdbShellCommands(mockedSpawn)).toContain(
      'am start -a android.intent.action.MAIN -n com.example.app/com.example.app.MainActivity'
    );
  });
});
