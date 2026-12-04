import { SystemError } from '@expo/eas-build-job';
import spawn from '@expo/turtle-spawn';

import { createMockLogger } from '../../../../__tests__/utils/logger';
import {
  parseAndroidFeatures,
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
          { name: `${APP}.AlternateIconAlias`, categories: [LAUNCHER], enabled: true },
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
      `cmd package query-activities --brief --user 10 -a android.intent.action.MAIN -c ${LAUNCHER} -p ${APP}`,
      `cmd package query-activities --brief --user 10 -a android.intent.action.MAIN -c ${LEANBACK_LAUNCHER} -p ${APP}`,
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

describe(parseQueryActivitiesOutput, () => {
  it('keeps the components of the app in order and expands relative names', () => {
    expect(
      parseQueryActivitiesOutput(
        [
          '3 activities found:',
          '  Activity #0:',
          '    priority=0 preferredOrder=0 match=0x108000 specificIndex=-1 isDefault=false',
          `    ${APP}/.MainActivity`,
          '  Activity #1:',
          '    priority=0 preferredOrder=0 match=0x108000 specificIndex=-1 isDefault=false',
          `    ${APP}/com.example.shared.Launcher$Alias`,
          '  Activity #2:',
          '    priority=0 preferredOrder=0 match=0x108000 specificIndex=-1 isDefault=false',
          '    android/com.android.internal.app.ResolverActivity',
        ].join('\r\n'),
        APP
      )
    ).toEqual([`${APP}.MainActivity`, 'com.example.shared.Launcher$Alias']);
  });

  it('returns no components when no activities are found', () => {
    expect(parseQueryActivitiesOutput('No activities found\n', APP)).toEqual([]);
  });
});
