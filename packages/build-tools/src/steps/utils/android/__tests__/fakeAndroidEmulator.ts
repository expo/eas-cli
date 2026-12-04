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
}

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
        return { stdout: queryActivities(emulator, args.slice(4)), stderr: '' };
      }
    }
    if (args[0] === 'shell' && args[1] === 'am' && args[2] === 'start') {
      return { stdout: 'Starting: Intent { cmp=example }\n', stderr: '' };
    }
    throw new Error(`Unexpected adb command: ${args.join(' ')}`);
  }) as any);
}

function queryActivities(emulator: FakeAndroidEmulator, args: string[]): string {
  const action = args[args.indexOf('-a') + 1];
  const category = args[args.indexOf('-c') + 1];
  const packageName = args[args.indexOf('-p') + 1];
  if (args.includes('--brief') || action !== 'android.intent.action.MAIN') {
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
      `      enabled=true exported=${activity.exported ?? true} directBootAware=false`,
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

/** Returns the `adb shell` commands that the mocked `spawn` received, joined with spaces. */
export function getAdbShellCommands(mockedSpawn: jest.MockedFunction<typeof spawn>): string[] {
  return mockedSpawn.mock.calls
    .filter(([command, args]) => command === 'adb' && (args as string[])[0] === 'shell')
    .map(([, args]) => (args as string[]).slice(1).join(' '));
}
