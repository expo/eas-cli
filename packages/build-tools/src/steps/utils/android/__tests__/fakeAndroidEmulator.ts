import spawn from '@expo/turtle-spawn';

export const LAUNCHER = 'android.intent.category.LAUNCHER';
export const LEANBACK_LAUNCHER = 'android.intent.category.LEANBACK_LAUNCHER';
export const PHONE_FEATURES = [
  'reqGlEsVersion=0x30000',
  'android.hardware.touchscreen',
  'android.hardware.telephony',
  'android.software.home_screen',
];
export const TV_FEATURES = [
  'reqGlEsVersion=0x30000',
  'android.hardware.type.television',
  'android.software.leanback',
  'android.software.leanback_only',
];

export interface FakeActivity {
  name: string;
  categories: string[];
  enabled: boolean;
  /** Defaults to true. */
  exported?: boolean;
  /**
   * `enabled=` that the package manager prints. It comes from the manifest, so an alias that is
   * disabled in the manifest and enabled at runtime prints `enabled=false`. Defaults to `enabled`.
   */
  manifestEnabled?: boolean;
  /** `android:permission` of the activity, if any. */
  permission?: string;
}

export interface FakeAndroidEmulator {
  features: string[];
  /** Application identifier as reported by `aapt2 dump badging`. */
  applicationIdentifier: string;
  /** `launchable-activity` as reported by `aapt2 dump badging`, if any. */
  badgingLaunchableActivity?: string;
  /** Activities and aliases of the installed app, in manifest order. */
  activities: FakeActivity[];
  /** Makes every `cmd package` command fail like a broken `adb` connection. */
  packageManagerFails?: boolean;
  /** Makes `adb shell cmd` print `cmd: not found` and exit with status 0, like Android 6. */
  cmdNotFound?: boolean;
  /** Makes `adb shell cmd` exit with status 0 when the command throws, like Android 7.0 and 7.1. */
  cmdExitsZeroOnException?: boolean;
  /** Install permissions granted to the adb shell. Defaults to a subset of the real ones. */
  shellPermissions?: string[];
  /** Makes `dumpsys` fail and exit with status 0, like Android does. */
  dumpsysFailure?: 'timeout' | 'android7Timeout' | 'missingService';
}

// What `dumpsys package com.android.shell` prints, with exit status 0, for each failure.
const DUMPSYS_FAILURE_OUTPUTS = {
  timeout: {
    stdout:
      "Packages:\n  Package [com.android.shell] (2a4c3f1):\n*** SERVICE 'package' DUMP TIMEOUT (10000ms) EXPIRED ***\n",
    stderr: '',
  },
  android7Timeout: {
    stdout:
      'Packages:\n  Package [com.android.shell] (2a4c3f1):\n*** SERVICE DUMP TIMEOUT EXPIRED ***\n',
    stderr: '',
  },
  missingService: { stdout: '', stderr: "Can't find service: package\n" },
};

const DEFAULT_SHELL_PERMISSIONS = ['android.permission.INTERNET', 'android.permission.DUMP'];

/**
 * Makes the mocked `spawn` behave like `aapt2` and `adb` against a booted Android Emulator.
 * `cmd package query-activities` returns only enabled activities, as Android's package manager
 * does, in the full output format of Android 7 to Android 17.
 */
export function mockAndroidEmulator(
  mockedSpawn: jest.MockedFunction<typeof spawn>,
  emulator: FakeAndroidEmulator
): void {
  mockedSpawn.mockImplementation((async (command: string, args: string[]) => {
    if (command === 'aapt2') {
      return {
        stdout: [
          `package: name='${emulator.applicationIdentifier}' versionCode='1' versionName='1.0'`,
          "sdkVersion:'24'",
          ...(emulator.badgingLaunchableActivity
            ? [
                `launchable-activity: name='${emulator.badgingLaunchableActivity}'  label='Example' icon=''`,
              ]
            : []),
          'supports-screens:',
          '',
        ].join('\n'),
        stderr: '',
      };
    }
    if (command !== 'adb') {
      throw new Error(`Unexpected command ${command}`);
    }
    if (args[0] === 'install') {
      return { stdout: 'Performing Streamed Install\nSuccess\n', stderr: '' };
    }
    if (args[0] === 'shell' && args[1] === 'cmd' && emulator.cmdNotFound) {
      return { stdout: '/system/bin/sh: cmd: not found\n', stderr: '' };
    }
    if (args[0] === 'shell' && args[1] === 'cmd' && args[2] === 'package') {
      if (emulator.packageManagerFails) {
        throw Object.assign(new Error('adb: device offline'), { stdout: '', stderr: '' });
      }
      if (args[3] === 'list' && args[4] === 'features') {
        return {
          stdout: emulator.features.map(feature => `feature:${feature}\n`).join(''),
          stderr: '',
        };
      }
      if (args[3] === 'query-activities') {
        try {
          return { stdout: queryActivities(emulator, args.slice(4)), stderr: '' };
        } catch (err: any) {
          if (emulator.cmdExitsZeroOnException && typeof err.stderr === 'string') {
            return { stdout: '', stderr: err.stderr };
          }
          throw err;
        }
      }
    }
    if (args.join(' ') === 'shell dumpsys package com.android.shell' && emulator.dumpsysFailure) {
      return DUMPSYS_FAILURE_OUTPUTS[emulator.dumpsysFailure];
    }
    if (args.join(' ') === 'shell dumpsys package com.android.shell') {
      // Shortened copy of the output of an Android 17 emulator.
      return {
        stdout: [
          'Packages:',
          '  Package [com.android.shell] (2a4c3f1):',
          '    requested permissions:',
          '      android.permission.INTERNET',
          '      com.example.app.REQUESTED_ONLY',
          '    install permissions:',
          ...(emulator.shellPermissions ?? DEFAULT_SHELL_PERMISSIONS).map(
            permission => `      ${permission}: granted=true`
          ),
          '      com.example.app.DENIED: granted=false',
          '    User 0: ceDataInode=557208 installed=true hidden=false suspended=false',
          '      gids=[3003]',
          '      runtime permissions:',
          '        android.permission.READ_PHONE_STATE: granted=true, flags=[ GRANTED_BY_DEFAULT ]',
          '        android.permission.CAMERA: granted=false, flags=[ USER_SET ]',
          '    User 10: ceDataInode=0 installed=true hidden=false suspended=false',
          '      runtime permissions:',
          '        android.permission.CAMERA: granted=true, flags=[ USER_SET ]',
          '',
        ].join('\n'),
        stderr: '',
      };
    }
    if (args[0] === 'shell' && args[1] === 'am' && args[2] === 'start') {
      return { stdout: 'Starting: Intent { cmp=example }\n', stderr: '' };
    }
    throw new Error(`Unexpected adb command: ${args.join(' ')}`);
  }) as any);
}

function queryActivities(emulator: FakeAndroidEmulator, args: string[]): string {
  const options = new Map<string, string>();
  for (let index = 0; index < args.length; index += 2) {
    // Rejects other options, such as `--brief` or `--query-flags` with MATCH_DISABLED_COMPONENTS.
    if (!['--user', '-a', '-c', '-p'].includes(args[index]) || index + 1 >= args.length) {
      throw new Error(`Unexpected query-activities arguments: ${args.join(' ')}`);
    }
    options.set(args[index], args[index + 1]);
  }
  const user = options.get('--user');
  if (user !== undefined) {
    // Matches UserHandle.parseUserArg and the package manager on Android 17.
    if (user === 'all' || Number(user) === -1) {
      throwShellException('Call does not support special user #-1');
    }
    if (!['current', 'cur'].includes(user) && !/^[+-]?\d+$/.test(user)) {
      throwShellException(`Bad user number: ${user}`);
    }
  }
  const category = options.get('-c');
  const packageName = options.get('-p');
  if (options.get('-a') !== 'android.intent.action.MAIN' || !category || !packageName) {
    throw new Error(`Unexpected query-activities arguments: ${args.join(' ')}`);
  }
  const matches =
    packageName === emulator.applicationIdentifier
      ? emulator.activities.filter(
          activity => activity.enabled && activity.categories.includes(category)
        )
      : [];
  if (matches.length === 0) {
    return 'No activities found\n';
  }
  // Shortened copy of the output of an Android 17 emulator.
  return [
    `${matches.length} activities found:`,
    ...matches.flatMap((activity, index) => [
      `  Activity #${index}:`,
      '    priority=0 preferredOrder=0 match=0x108000 specificIndex=-1 isDefault=false',
      '    ActivityInfo:',
      `      name=${activity.name}`,
      `      packageName=${packageName}`,
      '      labelRes=0x0 nonLocalizedLabel=null icon=0x0 banner=0x0',
      `      enabled=${activity.manifestEnabled ?? activity.enabled} exported=${activity.exported ?? true} directBootAware=false`,
      ...(activity.permission ? [`      permission=${activity.permission}`] : []),
      `      taskAffinity=${packageName} targetActivity=null persistableMode=PERSIST_ROOT_ONLY`,
      '      ApplicationInfo:',
      `        name=${packageName}.MainApplication`,
      `        packageName=${packageName}`,
      `        className=${packageName}.MainApplication`,
      '        enabled=true minSdkVersion=24 targetSdkVersion=36 versionCode=1 targetSandboxVersion=1',
    ]),
    '',
  ].join('\n');
}

function throwShellException(message: string): never {
  throw Object.assign(new Error('adb shell cmd package exited with non-zero code: 255'), {
    stdout: '',
    stderr: `\nException occurred while executing 'query-activities':\njava.lang.IllegalArgumentException: ${message}\n\tat android.os.UserHandle.parseUserArg(UserHandle.java:607)\n`,
  });
}

/** Returns the `adb shell` commands that the mocked `spawn` received, joined with spaces. */
export function getAdbShellCommands(mockedSpawn: jest.MockedFunction<typeof spawn>): string[] {
  return mockedSpawn.mock.calls
    .filter(([command, args]) => command === 'adb' && (args as string[])[0] === 'shell')
    .map(([, args]) => (args as string[]).slice(1).join(' '));
}
