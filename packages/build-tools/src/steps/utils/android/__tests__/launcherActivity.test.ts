import { SystemError, UserError } from '@expo/eas-build-job';
import spawn from '@expo/turtle-spawn';

import { createMockLogger } from '../../../../__tests__/utils/logger';
import {
  isAndroidLauncherActivityAsync,
  parseAndroidFeatures,
  parseGrantedPermissions,
  parseQueryActivitiesOutput,
  resolveAndroidLauncherActivityAsync,
} from '../launcherActivity';

import {
  FakeActivity,
  LAUNCHER,
  LEANBACK_LAUNCHER,
  PHONE_FEATURES,
  TV_FEATURES,
  getAdbShellCommands,
  mockAndroidEmulator,
} from './fakeAndroidEmulator';

jest.mock('@expo/turtle-spawn', () => ({
  __esModule: true,
  default: jest.fn(),
}));

const mockedSpawn = jest.mocked(spawn);
const APP = 'com.example.app';

async function resolveOnEmulatorAsync({
  features,
  activities,
  user,
}: {
  features: string[];
  activities: FakeActivity[];
  user?: string;
}): Promise<string | undefined> {
  mockAndroidEmulator(mockedSpawn, { features, applicationIdentifier: APP, activities });
  return await resolveAndroidLauncherActivityAsync({
    applicationIdentifier: APP,
    user,
    env: {},
    logger: createMockLogger(),
  });
}

const phoneActivity = { name: `${APP}.MainActivity`, categories: [LAUNCHER], enabled: true };
const tvActivity = { name: `${APP}.TvActivity`, categories: [LEANBACK_LAUNCHER], enabled: true };

describe(resolveAndroidLauncherActivityAsync, () => {
  it('uses the LAUNCHER activity on a phone when the app also has a Leanback launcher', async () => {
    await expect(
      resolveOnEmulatorAsync({ features: PHONE_FEATURES, activities: [tvActivity, phoneActivity] })
    ).resolves.toBe(`${APP}.MainActivity`);
  });

  it('uses the LEANBACK_LAUNCHER activity on Android TV when the app also has a phone launcher', async () => {
    await expect(
      resolveOnEmulatorAsync({ features: TV_FEATURES, activities: [phoneActivity, tvActivity] })
    ).resolves.toBe(`${APP}.TvActivity`);
  });

  it('falls back to the LAUNCHER activity on Android TV when the app has no Leanback launcher', async () => {
    await expect(
      resolveOnEmulatorAsync({ features: TV_FEATURES, activities: [phoneActivity] })
    ).resolves.toBe(`${APP}.MainActivity`);
  });

  it('falls back to the LEANBACK_LAUNCHER activity on a phone when the app has no phone launcher', async () => {
    await expect(
      resolveOnEmulatorAsync({ features: PHONE_FEATURES, activities: [tvActivity] })
    ).resolves.toBe(`${APP}.TvActivity`);
  });

  it('skips a disabled launcher and uses the enabled launcher alias', async () => {
    await expect(
      resolveOnEmulatorAsync({
        features: PHONE_FEATURES,
        activities: [
          { ...phoneActivity, enabled: false },
          // Disabled in the manifest and enabled at runtime, so Android prints `enabled=false`.
          {
            name: `${APP}.AlternateIconAlias`,
            categories: [LAUNCHER],
            enabled: true,
            manifestEnabled: false,
          },
        ],
      })
    ).resolves.toBe(`${APP}.AlternateIconAlias`);
  });

  it('skips a disabled Leanback launcher on Android TV and uses the enabled phone launcher', async () => {
    await expect(
      resolveOnEmulatorAsync({
        features: TV_FEATURES,
        activities: [{ ...tvActivity, enabled: false }, phoneActivity],
      })
    ).resolves.toBe(`${APP}.MainActivity`);
  });

  it('skips a launcher that is not exported and uses the next exported launcher', async () => {
    await expect(
      resolveOnEmulatorAsync({
        features: PHONE_FEATURES,
        activities: [
          { ...phoneActivity, exported: false },
          { name: `${APP}.PublicAlias`, categories: [LAUNCHER], enabled: true },
        ],
      })
    ).resolves.toBe(`${APP}.PublicAlias`);
  });

  it('falls back to the other launcher category when every preferred launcher is not exported', async () => {
    await expect(
      resolveOnEmulatorAsync({
        features: TV_FEATURES,
        activities: [{ ...tvActivity, exported: false }, phoneActivity],
      })
    ).resolves.toBe(`${APP}.MainActivity`);
  });

  it('skips permission-protected launchers in favor of a launcher in the other category', async () => {
    await expect(
      resolveOnEmulatorAsync({
        features: TV_FEATURES,
        activities: [
          { ...tvActivity, permission: 'com.example.app.PROTECTED' },
          {
            name: `${APP}.ProtectedAlias`,
            categories: [LAUNCHER],
            enabled: true,
            permission: 'com.example.app.PROTECTED',
          },
          phoneActivity,
        ],
      })
    ).resolves.toBe(`${APP}.MainActivity`);
  });

  it('returns undefined when every launcher is private or permission-protected', async () => {
    const logger = createMockLogger();
    mockAndroidEmulator(mockedSpawn, {
      features: PHONE_FEATURES,
      applicationIdentifier: APP,
      activities: [
        { ...phoneActivity, exported: false },
        { ...tvActivity, permission: 'com.example.app.PROTECTED' },
      ],
    });

    await expect(
      resolveAndroidLauncherActivityAsync({ applicationIdentifier: APP, env: {}, logger })
    ).resolves.toBeUndefined();
    expect(logger.info).toHaveBeenCalledWith(
      `Skipping ${LAUNCHER} activities of ${APP} that are not exported: ${APP}.MainActivity.`
    );
    expect(logger.info).toHaveBeenCalledWith(
      `Skipping launcher activities of ${APP} that require a permission the adb shell does not hold: ${APP}.TvActivity (com.example.app.PROTECTED).`
    );
  });

  it('prefers a launcher without a permission to a launcher whose permission the adb shell holds', async () => {
    await expect(
      resolveOnEmulatorAsync({
        features: PHONE_FEATURES,
        activities: [{ ...phoneActivity, permission: 'android.permission.DUMP' }, tvActivity],
      })
    ).resolves.toBe(`${APP}.TvActivity`);
    expect(getAdbShellCommands(mockedSpawn)).not.toContain('dumpsys package com.android.shell');
  });

  it('uses a launcher whose permission the adb shell holds when no other launcher exists', async () => {
    await expect(
      resolveOnEmulatorAsync({
        features: PHONE_FEATURES,
        activities: [
          { ...phoneActivity, permission: 'com.example.app.DENIED' },
          {
            name: `${APP}.ShellAlias`,
            categories: [LAUNCHER],
            enabled: true,
            permission: 'android.permission.DUMP',
          },
        ],
      })
    ).resolves.toBe(`${APP}.ShellAlias`);
    expect(getAdbShellCommands(mockedSpawn)).toEqual([
      'cmd package list features',
      `cmd package query-activities -a android.intent.action.MAIN -c ${LAUNCHER} -p ${APP}`,
      `cmd package query-activities -a android.intent.action.MAIN -c ${LEANBACK_LAUNCHER} -p ${APP}`,
      'dumpsys package com.android.shell',
    ]);
  });

  it.each([
    [
      'a runtime permission of user 0',
      'android.permission.READ_PHONE_STATE',
      `${APP}.MainActivity`,
    ],
    ['a runtime permission of another user only', 'android.permission.CAMERA', undefined],
    ['a requested permission that is not granted', 'com.example.app.REQUESTED_ONLY', undefined],
  ])('checks %s of the adb shell', async (_, permission, expectedActivityName) => {
    await expect(
      resolveOnEmulatorAsync({
        features: PHONE_FEATURES,
        activities: [{ ...phoneActivity, permission }],
      })
    ).resolves.toBe(expectedActivityName);
  });

  it.each([
    ['times out', 'timeout'],
    ['times out on Android 7', 'android7Timeout'],
    ['cannot find the package service', 'missingService'],
  ] as const)(
    'throws a SystemError when the permission dump of the adb shell %s',
    async (_, dumpsysFailure) => {
      mockAndroidEmulator(mockedSpawn, {
        features: PHONE_FEATURES,
        applicationIdentifier: APP,
        activities: [{ ...phoneActivity, permission: 'android.permission.DUMP' }],
        dumpsysFailure,
      });

      await expect(
        resolveAndroidLauncherActivityAsync({
          applicationIdentifier: APP,
          env: {},
          logger: createMockLogger(),
        })
      ).rejects.toBeInstanceOf(SystemError);
    }
  );

  it('uses the first enabled launcher when the app has multiple launchers', async () => {
    const logger = createMockLogger();
    mockAndroidEmulator(mockedSpawn, {
      features: PHONE_FEATURES,
      applicationIdentifier: APP,
      activities: [
        { name: `${APP}.FirstActivity`, categories: [LAUNCHER], enabled: true },
        { name: 'com.example.shared.SecondActivity', categories: [LAUNCHER], enabled: true },
      ],
    });

    await expect(
      resolveAndroidLauncherActivityAsync({ applicationIdentifier: APP, env: {}, logger })
    ).resolves.toBe(`${APP}.FirstActivity`);
    expect(logger.info).toHaveBeenCalledWith(
      `Found 2 enabled ${LAUNCHER} activities for ${APP} (${APP}.FirstActivity, com.example.shared.SecondActivity). Using ${APP}.FirstActivity.`
    );
  });

  it('returns undefined when the app has no enabled launcher', async () => {
    await expect(
      resolveOnEmulatorAsync({
        features: PHONE_FEATURES,
        activities: [
          { ...phoneActivity, enabled: false },
          { ...tvActivity, enabled: false },
          { name: `${APP}.SettingsActivity`, categories: [], enabled: true },
        ],
      })
    ).resolves.toBeUndefined();
  });

  it('queries the package manager for the requested Android user', async () => {
    await resolveOnEmulatorAsync({ features: PHONE_FEATURES, activities: [], user: '10' });

    expect(getAdbShellCommands(mockedSpawn)).toEqual([
      'cmd package list features',
      `cmd package query-activities --user 10 -a android.intent.action.MAIN -c ${LAUNCHER} -p ${APP}`,
      `cmd package query-activities --user 10 -a android.intent.action.MAIN -c ${LEANBACK_LAUNCHER} -p ${APP}`,
    ]);
  });

  it('throws a SystemError when the package manager command fails', async () => {
    mockAndroidEmulator(mockedSpawn, {
      features: PHONE_FEATURES,
      applicationIdentifier: APP,
      activities: [phoneActivity],
      packageManagerFails: true,
    });

    const error = await resolveAndroidLauncherActivityAsync({
      applicationIdentifier: APP,
      env: {},
      logger: createMockLogger(),
    }).catch(err => err);
    expect(error).toBeInstanceOf(SystemError);
    expect(error.message).toBe(
      'Android package manager failed to list the Android Emulator features.'
    );
  });

  it.each(['+0', '-2', 'current'])(
    'passes the Android user %s to the package manager',
    async user => {
      await expect(
        resolveOnEmulatorAsync({ features: PHONE_FEATURES, activities: [phoneActivity], user })
      ).resolves.toBe(`${APP}.MainActivity`);
      expect(getAdbShellCommands(mockedSpawn)).toEqual([
        'cmd package list features',
        `cmd package query-activities --user ${user} -a android.intent.action.MAIN -c ${LAUNCHER} -p ${APP}`,
      ]);
    }
  );

  it.each([
    ['banana', 'Bad user number: banana'],
    ['all', 'Call does not support special user #-1'],
  ])('throws a UserError when Android rejects the user %s', async (user, detail) => {
    const error = await resolveOnEmulatorAsync({
      features: PHONE_FEATURES,
      activities: [phoneActivity],
      user,
    }).catch(err => err);

    expect(error).toBeInstanceOf(UserError);
    expect(error).toMatchObject({ errorCode: 'EAS_LAUNCH_APPLICATION_INVALID_INPUT' });
    expect(error.message).toBe(
      `Android rejected the "--user" value from "launch_args" (IllegalArgumentException: ${detail}). Use a user ID or "current".`
    );
  });

  it('throws a UserError when Android 7 rejects the user and exits with status 0', async () => {
    mockAndroidEmulator(mockedSpawn, {
      features: PHONE_FEATURES,
      applicationIdentifier: APP,
      activities: [phoneActivity],
      cmdExitsZeroOnException: true,
    });

    await expect(
      resolveAndroidLauncherActivityAsync({
        applicationIdentifier: APP,
        user: 'banana',
        env: {},
        logger: createMockLogger(),
      })
    ).rejects.toMatchObject({ errorCode: 'EAS_LAUNCH_APPLICATION_INVALID_INPUT' });
  });

  it.each([
    [
      'a security exception',
      'Security exception: Shell does not have permission to access user 10\n',
    ],
    [
      'an exception',
      'Exception occurred while dumping:\njava.lang.IllegalStateException: Package manager is busy\n',
    ],
  ])('throws a SystemError when Android 7 prints %s and exits with status 0', async (_, stderr) => {
    mockedSpawn.mockImplementation((async (_command: string, args: string[]) =>
      args.includes('features')
        ? { stdout: 'feature:android.hardware.touchscreen\n', stderr: '' }
        : { stdout: '', stderr }) as any);

    const error = await resolveAndroidLauncherActivityAsync({
      applicationIdentifier: APP,
      env: {},
      logger: createMockLogger(),
    }).catch(err => err);
    expect(error).toBeInstanceOf(SystemError);
    expect(error.message).toContain(stderr.split('\n')[0]);
  });

  it('throws a SystemError when the package manager throws and exits with status 0', async () => {
    mockedSpawn.mockImplementation((async (_command: string, args: string[]) =>
      args.includes('features')
        ? { stdout: 'feature:android.hardware.touchscreen\n', stderr: '' }
        : {
            stdout: '',
            stderr:
              "\nException occurred while executing 'query-activities':\njava.lang.SecurityException: Shell does not have permission\n",
          }) as any);

    await expect(
      resolveAndroidLauncherActivityAsync({
        applicationIdentifier: APP,
        env: {},
        logger: createMockLogger(),
      })
    ).rejects.toBeInstanceOf(SystemError);
  });

  it('keeps the UserError for an application identifier that cannot be passed to the shell', async () => {
    mockAndroidEmulator(mockedSpawn, {
      features: PHONE_FEATURES,
      applicationIdentifier: APP,
      activities: [],
    });

    const error = await resolveAndroidLauncherActivityAsync({
      applicationIdentifier: `${APP}\u0000`,
      env: {},
      logger: createMockLogger(),
    }).catch(err => err);
    expect(error).toBeInstanceOf(UserError);
  });

  it('throws a UserError when the Android Emulator has no cmd command', async () => {
    mockAndroidEmulator(mockedSpawn, {
      features: PHONE_FEATURES,
      applicationIdentifier: APP,
      activities: [phoneActivity],
      cmdNotFound: true,
    });

    const error = await resolveAndroidLauncherActivityAsync({
      applicationIdentifier: APP,
      env: {},
      logger: createMockLogger(),
    }).catch(err => err);
    expect(error).toBeInstanceOf(UserError);
    expect(error.errorCode).toBe('EAS_ANDROID_LAUNCHER_ACTIVITY_UNSUPPORTED_SYSTEM_IMAGE');
  });
});

describe(isAndroidLauncherActivityAsync, () => {
  async function isLauncherOnEmulatorAsync(
    activityName: string,
    activities: FakeActivity[]
  ): Promise<boolean> {
    mockAndroidEmulator(mockedSpawn, {
      features: PHONE_FEATURES,
      applicationIdentifier: APP,
      activities,
    });
    return await isAndroidLauncherActivityAsync({
      applicationIdentifier: APP,
      activityName,
      env: {},
    });
  }

  it.each([
    ['a LAUNCHER activity', `${APP}.MainActivity`],
    ['a relative LAUNCHER activity name', '.MainActivity'],
    ['a LEANBACK_LAUNCHER activity', `${APP}.TvActivity`],
  ])('returns true for %s', async (_, activityName) => {
    await expect(
      isLauncherOnEmulatorAsync(activityName, [phoneActivity, tvActivity])
    ).resolves.toBe(true);
  });

  it.each([
    ['an activity without a launcher intent filter', { categories: [] }],
    ['a disabled launcher', { enabled: false }],
    ['a launcher that is not exported', { exported: false }],
  ])('returns false for %s', async (_, override) => {
    await expect(
      isLauncherOnEmulatorAsync(`${APP}.MainActivity`, [{ ...phoneActivity, ...override }])
    ).resolves.toBe(false);
  });
});

describe(parseAndroidFeatures, () => {
  it('parses feature names with and without versions', () => {
    expect(
      parseAndroidFeatures(
        'feature:reqGlEsVersion=0x30000\r\nfeature:android.software.leanback\nfeature:android.hardware.vulkan.level=1\n'
      )
    ).toEqual(
      new Set(['reqGlEsVersion', 'android.software.leanback', 'android.hardware.vulkan.level'])
    );
  });
});

describe(parseGrantedPermissions, () => {
  it('keeps only granted permissions', () => {
    expect(
      parseGrantedPermissions(
        [
          '    requested permissions:',
          '      android.permission.INTERNET',
          '    install permissions:',
          '      android.permission.INTERNET: granted=true',
          '      android.permission.DUMP: granted=true, flags=[ ]',
          '      android.permission.CAMERA: granted=false',
        ].join('\r\n')
      )
    ).toEqual(new Set(['android.permission.INTERNET', 'android.permission.DUMP']));
  });
});

describe(parseQueryActivitiesOutput, () => {
  it('keeps the activities of the app in order with their exported state', () => {
    const activityBlock = (
      index: number,
      name: string,
      packageName: string,
      exported: boolean
    ): string[] => [
      `  Activity #${index}:`,
      '    priority=0 preferredOrder=0 match=0x108000 specificIndex=-1 isDefault=false',
      '    ActivityInfo:',
      `      name=${name}`,
      `      packageName=${packageName}`,
      // An app label cannot change the exported state.
      '      labelRes=0x0 nonLocalizedLabel=Demo exported=true icon=0x0 banner=0x0',
      `      enabled=true exported=${exported} directBootAware=false`,
      ...(name.endsWith('Protected') ? ['      permission=com.example.app.PROTECTED'] : []),
      '      ApplicationInfo:',
      `        name=${packageName}.MainApplication`,
      `        packageName=${packageName}`,
      // An application-wide android:permission does not apply to an alias without its own.
      '        permission=com.example.app.APPLICATION_WIDE',
      '        enabled=true minSdkVersion=24 targetSdkVersion=36 versionCode=1',
    ];
    expect(
      parseQueryActivitiesOutput(
        [
          '5 activities found:',
          ...activityBlock(0, `${APP}.PrivateLauncher`, APP, false),
          ...activityBlock(1, `${APP}.Écran`, APP, true),
          ...activityBlock(2, 'com.example.shared.Launcher$Alias', APP, true),
          ...activityBlock(3, `${APP}.Protected`, APP, true),
          ...activityBlock(4, 'com.android.internal.app.ResolverActivity', 'android', true),
        ].join('\r\n'),
        APP
      )
    ).toEqual([
      { name: `${APP}.PrivateLauncher`, exported: false },
      { name: `${APP}.Écran`, exported: true },
      { name: 'com.example.shared.Launcher$Alias', exported: true },
      { name: `${APP}.Protected`, exported: true, permission: 'com.example.app.PROTECTED' },
    ]);
  });

  it('returns no activities when no activities are found', () => {
    expect(parseQueryActivitiesOutput('No activities found\n', APP)).toEqual([]);
  });
});
