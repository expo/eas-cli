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
// `UserHandle.parseUserArg` and the package manager reject the `--user` value with these messages.
// Android prints this line to stderr when a shell command throws.
const SHELL_COMMAND_EXCEPTION_PATTERN = /^Exception occurred while executing\b/m;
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
 * Launchers that `adb shell am start` cannot start are skipped: activities that are not exported,
 * and activities that require a permission (`android:permission`) that the adb shell does not
 * hold. The shell permissions are read only when a launcher requires a permission.
 *
 * Android TV devices prefer `LEANBACK_LAUNCHER` and fall back to `LAUNCHER`. Other devices prefer
 * `LAUNCHER` and fall back to `LEANBACK_LAUNCHER`. When a category has more than one usable
 * activity, the first one that the package manager returns is used.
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
  let shellPermissions: Set<string> | undefined;
  for (const category of categories) {
    const activities = await queryEnabledActivitiesAsync({
      applicationIdentifier,
      category,
      user,
      env,
    });
    const activityNames: string[] = [];
    const skippedActivityDescriptions: string[] = [];
    for (const activity of activities) {
      if (!activity.exported) {
        skippedActivityDescriptions.push(`${activity.name} (not exported)`);
        continue;
      }
      if (activity.permission !== undefined) {
        shellPermissions ??= await listShellPermissionsAsync({ env });
        if (!shellPermissions.has(activity.permission)) {
          skippedActivityDescriptions.push(`${activity.name} (requires ${activity.permission})`);
          continue;
        }
      }
      activityNames.push(activity.name);
    }
    if (skippedActivityDescriptions.length > 0) {
      logger.info(
        `Skipping ${category} activities of ${applicationIdentifier} that adb cannot start: ${skippedActivityDescriptions.join(', ')}.`
      );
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
  return undefined;
}

/**
 * Returns the permissions granted to the adb shell (`com.android.shell`), from the
 * `<permission>: granted=true` lines of `dumpsys package com.android.shell`.
 */
async function listShellPermissionsAsync({ env }: { env: BuildStepEnv }): Promise<Set<string>> {
  const shellCommand = quoteAndroidShellCommand(['dumpsys', 'package', 'com.android.shell']);
  let stdout: string;
  try {
    ({ stdout } = await spawn('adb', ['shell', ...shellCommand], { stdio: 'pipe', env }));
  } catch (err) {
    throw new SystemError(
      'Android package manager failed to list the permissions of the adb shell.',
      {
        cause: err,
      }
    );
  }
  return parseGrantedPermissions(stdout);
}

export function parseGrantedPermissions(stdout: string): Set<string> {
  const permissions = new Set<string>();
  for (const rawLine of stdout.split(/\r?\n/)) {
    const match = rawLine.trim().match(/^([^\s:]+): granted=true\b/);
    if (match) {
      permissions.add(match[1]);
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
  if (failed || SHELL_COMMAND_EXCEPTION_PATTERN.test(stderr)) {
    throw new SystemError(`Android package manager failed to ${description}.`, causeOptions);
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
