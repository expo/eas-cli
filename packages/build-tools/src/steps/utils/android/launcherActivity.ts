import { SystemError, UserError, quoteAndroidShellCommand } from '@expo/eas-build-job';
import { bunyan } from '@expo/logger';
import { BuildStepEnv } from '@expo/steps';
import spawn from '@expo/turtle-spawn';

const MAIN_ACTION = 'android.intent.action.MAIN';
const LAUNCHER_CATEGORY = 'android.intent.category.LAUNCHER';
const LEANBACK_LAUNCHER_CATEGORY = 'android.intent.category.LEANBACK_LAUNCHER';
// Android TV devices declare this feature. Android uses it to show the Leanback launcher.
const LEANBACK_FEATURE = 'android.software.leanback';
// Android 6 and older have no `cmd` command, and their `adb shell` exits with status 0.
const CMD_NOT_FOUND_PATTERN = /\bcmd: (?:inaccessible or )?not found\b/;
// Android prints one of these lines when a shell command throws. Android 7.0 and 7.1 print
// `Security exception:` or `Exception occurred while dumping:`.
const SHELL_COMMAND_EXCEPTION_PATTERN =
  /^(?:Exception occurred while (?:executing|dumping)\b|Security exception:)/m;
// `dumpsys` prints one of these lines and exits with status 0 when a service dump times out
// (`*** SERVICE 'package' DUMP TIMEOUT ...` on Android 8 and newer, and
// `*** SERVICE DUMP TIMEOUT EXPIRED ***` on Android 7) or when the service is missing.
const DUMPSYS_TIMEOUT_PATTERN = /^\*\*\* SERVICE (?:'[^']*' )?DUMP TIMEOUT\b/m;
const DUMPSYS_MISSING_SERVICE_PATTERN = /^Can't find service: /m;
// `UserHandle.parseUserArg` and the package manager reject the `--user` value with these messages.
const INVALID_USER_PATTERN =
  /IllegalArgumentException: (?:Bad user number: .*|Call does not support special user #-?\d+)/;

export interface AndroidLauncherActivity {
  name: string;
  /** Whether other apps (and `adb shell am start`) can start the activity. */
  exported: boolean;
  /** Permission that the caller must hold to start the activity, if any. */
  permission?: string;
}

/**
 * Resolves the launcher activity of an installed Android package with the package manager of the
 * booted emulator. The package manager returns only enabled activities and aliases, so a launcher
 * that the app disabled at runtime (for example, an alternate app icon) is never selected.
 * Launchers that are not exported are skipped, because `adb shell am start` cannot start them.
 *
 * Android TV devices prefer `LEANBACK_LAUNCHER` and fall back to `LAUNCHER`. Other devices prefer
 * `LAUNCHER` and fall back to `LEANBACK_LAUNCHER`. Launchers without a required permission
 * (`android:permission`) are preferred in both categories. When a category has more than one
 * such launcher, the first one that the package manager returns is used. Only when no such
 * launcher exists, the first launcher whose permission the adb shell holds is used.
 *
 * Returns `undefined` when the package has no launcher activity that the shell can start.
 */
export async function resolveAndroidLauncherActivityAsync({
  applicationIdentifier,
  user,
  env,
  logger,
}: {
  applicationIdentifier: string;
  user?: string;
  env: BuildStepEnv;
  logger: bunyan;
}): Promise<string | undefined> {
  const isTv = await isAndroidTvAsync({ env });
  const categories = isTv
    ? [LEANBACK_LAUNCHER_CATEGORY, LAUNCHER_CATEGORY]
    : [LAUNCHER_CATEGORY, LEANBACK_LAUNCHER_CATEGORY];
  const permissionProtectedLaunchers: {
    category: string;
    activity: AndroidLauncherActivity & { permission: string };
  }[] = [];
  for (const category of categories) {
    const activities = await queryEnabledActivitiesAsync({
      applicationIdentifier,
      category,
      user,
      env,
    });
    const privateActivityNames = activities
      .filter(activity => !activity.exported)
      .map(activity => activity.name);
    if (privateActivityNames.length > 0) {
      logger.info(
        `Skipping ${category} activities of ${applicationIdentifier} that are not exported: ${privateActivityNames.join(', ')}.`
      );
    }
    const activityNames: string[] = [];
    for (const activity of activities) {
      if (!activity.exported) {
        continue;
      }
      if (activity.permission === undefined) {
        activityNames.push(activity.name);
      } else {
        permissionProtectedLaunchers.push({
          category,
          activity: { ...activity, permission: activity.permission },
        });
      }
    }
    const [activityName] = activityNames;
    if (activityName) {
      logger.info(
        activityNames.length > 1
          ? `Found ${activityNames.length} enabled ${category} activities for ${applicationIdentifier} (${activityNames.join(', ')}). Using ${activityName}.`
          : `Using ${category} activity ${activityName} for ${applicationIdentifier}.`
      );
      return activityName;
    }
  }
  if (permissionProtectedLaunchers.length === 0) {
    return undefined;
  }
  const shellPermissions = await listShellPermissionsAsync({ env });
  for (const { category, activity } of permissionProtectedLaunchers) {
    if (shellPermissions.has(activity.permission)) {
      logger.info(
        `Using ${category} activity ${activity.name} for ${applicationIdentifier}. It requires ${activity.permission}, which the adb shell holds.`
      );
      return activity.name;
    }
  }
  logger.info(
    `Skipping launcher activities of ${applicationIdentifier} that require a permission the adb shell does not hold: ${permissionProtectedLaunchers.map(({ activity }) => `${activity.name} (${activity.permission})`).join(', ')}.`
  );
  return undefined;
}

/**
 * Returns the permissions granted to the adb shell (`com.android.shell`, user 0), from the
 * `<permission>: granted=true` lines of `dumpsys package com.android.shell`.
 */
async function listShellPermissionsAsync({ env }: { env: BuildStepEnv }): Promise<Set<string>> {
  const shellCommand = quoteAndroidShellCommand(['dumpsys', 'package', 'com.android.shell']);
  let stdout: string;
  let stderr: string;
  try {
    ({ stdout, stderr } = await spawn('adb', ['shell', ...shellCommand], { stdio: 'pipe', env }));
  } catch (err) {
    throw new SystemError(
      'Android package manager failed to list the permissions of the adb shell.',
      {
        cause: err,
      }
    );
  }
  if (
    DUMPSYS_TIMEOUT_PATTERN.test(stdout) ||
    DUMPSYS_MISSING_SERVICE_PATTERN.test(stdout) ||
    DUMPSYS_MISSING_SERVICE_PATTERN.test(stderr)
  ) {
    throw new SystemError(
      'Android package manager timed out or was not available while it listed the permissions of the adb shell.'
    );
  }
  return parseGrantedPermissions(stdout);
}

/**
 * Parses the grants of `dumpsys package <package>` for user 0, which the adb shell (UID 2000)
 * runs as: the `install permissions:` sections, and the `runtime permissions:` section of
 * `User 0:`. Grants of other users are ignored.
 */
export function parseGrantedPermissions(stdout: string): Set<string> {
  const permissions = new Set<string>();
  let userId: number | undefined;
  let isInGrantSection = false;
  for (const rawLine of stdout.split(/\r?\n/)) {
    const line = rawLine.trim();
    const userMatch = line.match(/^User (\d+):/);
    if (userMatch) {
      userId = Number(userMatch[1]);
      isInGrantSection = false;
      continue;
    }
    if (line === 'install permissions:') {
      isInGrantSection = true;
      continue;
    }
    if (line === 'runtime permissions:') {
      isInGrantSection = userId === 0;
      continue;
    }
    const grantMatch = line.match(/^([^\s:]+): granted=(true|false)\b/);
    if (!grantMatch) {
      isInGrantSection = false;
      continue;
    }
    if (isInGrantSection && grantMatch[2] === 'true') {
      permissions.add(grantMatch[1]);
    }
  }
  return permissions;
}

/**
 * Returns whether `activityName` is an enabled, exported `LAUNCHER` or `LEANBACK_LAUNCHER`
 * activity of the installed package. Relative names (`.MainActivity`) are expanded against
 * `applicationIdentifier`, as `am start -n` does.
 */
export async function isAndroidLauncherActivityAsync({
  applicationIdentifier,
  activityName,
  user,
  env,
}: {
  applicationIdentifier: string;
  activityName: string;
  user?: string;
  env: BuildStepEnv;
}): Promise<boolean> {
  const fullActivityName = activityName.startsWith('.')
    ? `${applicationIdentifier}${activityName}`
    : activityName;
  for (const category of [LAUNCHER_CATEGORY, LEANBACK_LAUNCHER_CATEGORY]) {
    const activities = await queryEnabledActivitiesAsync({
      applicationIdentifier,
      category,
      user,
      env,
    });
    if (activities.some(activity => activity.exported && activity.name === fullActivityName)) {
      return true;
    }
  }
  return false;
}

async function isAndroidTvAsync({ env }: { env: BuildStepEnv }): Promise<boolean> {
  const stdout = await runPackageManagerCommandAsync(['list', 'features'], {
    env,
    description: 'list the Android Emulator features',
  });
  return parseAndroidFeatures(stdout).has(LEANBACK_FEATURE);
}

async function queryEnabledActivitiesAsync({
  applicationIdentifier,
  category,
  user,
  env,
}: {
  applicationIdentifier: string;
  category: string;
  user?: string;
  env: BuildStepEnv;
}): Promise<AndroidLauncherActivity[]> {
  // The full (not `--brief`) output includes whether each activity is exported.
  const stdout = await runPackageManagerCommandAsync(
    [
      'query-activities',
      ...(user !== undefined ? ['--user', user] : []),
      '-a',
      MAIN_ACTION,
      '-c',
      category,
      '-p',
      applicationIdentifier,
    ],
    {
      env,
      description: `list the ${category} activities of ${applicationIdentifier}`,
    }
  );
  return parseQueryActivitiesOutput(stdout, applicationIdentifier);
}

async function runPackageManagerCommandAsync(
  args: string[],
  { env, description }: { env: BuildStepEnv; description: string }
): Promise<string> {
  const shellCommand = quoteAndroidShellCommand(['cmd', 'package', ...args]);
  let output: { stdout?: unknown; stderr?: unknown };
  let failed = false;
  let cause: unknown;
  try {
    output = await spawn('adb', ['shell', ...shellCommand], { stdio: 'pipe', env });
  } catch (err) {
    output = (err ?? {}) as { stdout?: unknown; stderr?: unknown };
    failed = true;
    cause = err;
  }
  const stdout = typeof output.stdout === 'string' ? output.stdout : '';
  const stderr = typeof output.stderr === 'string' ? output.stderr : '';
  const causeOptions = failed ? { cause } : undefined;
  if (isCmdNotFound(stdout, stderr)) {
    throw createUnsupportedAndroidVersionError(causeOptions);
  }
  // Android 7.0 and 7.1 exit with status 0 when the command throws, so check the output too.
  const invalidUserDetail = (stderr.match(INVALID_USER_PATTERN) ??
    stdout.match(INVALID_USER_PATTERN))?.[0];
  if (invalidUserDetail) {
    throw new UserError(
      'EAS_LAUNCH_APPLICATION_INVALID_INPUT',
      `Android rejected the "--user" value from "launch_args" (${invalidUserDetail}). Use a user ID or "current".`,
      causeOptions
    );
  }
  if (failed) {
    throw new SystemError(`Android package manager failed to ${description}.`, causeOptions);
  }
  const exceptionLine = stderr.match(SHELL_COMMAND_EXCEPTION_PATTERN)?.[0];
  if (exceptionLine) {
    const detail = stderr.trim().split(/\r?\n/).slice(0, 2).join(' ').slice(0, 300);
    throw new SystemError(`Android package manager failed to ${description} (${detail}).`);
  }
  return stdout;
}

function isCmdNotFound(...streams: unknown[]): boolean {
  return streams.some(stream => typeof stream === 'string' && CMD_NOT_FOUND_PATTERN.test(stream));
}

function createUnsupportedAndroidVersionError(options?: { cause: unknown }): UserError {
  return new UserError(
    'EAS_ANDROID_LAUNCHER_ACTIVITY_UNSUPPORTED_SYSTEM_IMAGE',
    'Resolving the launcher activity requires an Android Emulator with Android 7.0 (API level 24) or newer, because older versions have no "cmd package" command. Use a newer system image, or set "activity_name".',
    options
  );
}

/**
 * Parses `cmd package list features` output (`feature:<name>` or `feature:<name>=<version>` lines).
 */
export function parseAndroidFeatures(stdout: string): Set<string> {
  const features = new Set<string>();
  for (const rawLine of stdout.split(/\r?\n/)) {
    const match = rawLine.trim().match(/^feature:([^=\s]+)(?:=\S*)?$/);
    if (match) {
      features.add(match[1]);
    }
  }
  return features;
}

/**
 * Parses the full output of `cmd package query-activities`, in the order that the package manager
 * returns the activities. Each `Activity #<n>:` block has an `ActivityInfo:` section with
 * `name=<class>`, `packageName=<package>`, `enabled=<bool> exported=<bool> ...` and, when set,
 * `permission=<permission>` lines. A nested `ApplicationInfo:` section follows with its own
 * `name=`, `packageName=` and `permission=` lines, which are ignored.
 * Keeps only activities of `applicationIdentifier`. An activity counts as exported unless the
 * output says `exported=false`.
 */
export function parseQueryActivitiesOutput(
  stdout: string,
  applicationIdentifier: string
): AndroidLauncherActivity[] {
  const activities: AndroidLauncherActivity[] = [];
  let current:
    | { name?: string; packageName?: string; exported?: boolean; permission?: string }
    | undefined;
  let isInActivityInfo = false;
  const flush = (): void => {
    if (
      current?.name &&
      current.packageName === applicationIdentifier &&
      !activities.some(activity => activity.name === current?.name)
    ) {
      activities.push({
        name: current.name,
        exported: current.exported !== false,
        ...(current.permission !== undefined ? { permission: current.permission } : {}),
      });
    }
  };
  for (const rawLine of stdout.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (/^Activity #\d+:$/.test(line)) {
      flush();
      current = {};
      isInActivityInfo = false;
    } else if (!current) {
      continue;
    } else if (line === 'ActivityInfo:') {
      isInActivityInfo = true;
    } else if (line === 'ApplicationInfo:') {
      // The nested application fields (for example, an application-wide `permission=`) do not
      // describe the activity.
      isInActivityInfo = false;
    } else if (isInActivityInfo) {
      const nameMatch = line.match(/^name=(.+)$/);
      const packageNameMatch = line.match(/^packageName=(.+)$/);
      const exportedMatch = line.match(/^enabled=(?:true|false) exported=(true|false)(?:\s|$)/);
      const permissionMatch = line.match(/^permission=(.+)$/);
      if (nameMatch && current.name === undefined) {
        current.name = nameMatch[1];
      } else if (packageNameMatch && current.packageName === undefined) {
        current.packageName = packageNameMatch[1];
      } else if (exportedMatch && current.exported === undefined) {
        current.exported = exportedMatch[1] === 'true';
      } else if (permissionMatch && current.permission === undefined) {
        current.permission = permissionMatch[1];
      }
    }
  }
  flush();
  return activities;
}
