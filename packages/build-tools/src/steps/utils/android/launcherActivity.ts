import { SystemError, quoteAndroidShellCommand } from '@expo/eas-build-job';
import { bunyan } from '@expo/logger';
import { BuildStepEnv } from '@expo/steps';
import spawn from '@expo/turtle-spawn';

const MAIN_ACTION = 'android.intent.action.MAIN';
const LAUNCHER_CATEGORY = 'android.intent.category.LAUNCHER';
const LEANBACK_LAUNCHER_CATEGORY = 'android.intent.category.LEANBACK_LAUNCHER';
// Android TV devices declare this feature. Android uses it to show the Leanback launcher.
const LEANBACK_FEATURE = 'android.software.leanback';

/**
 * Resolves the launcher activity of an installed Android package with the package manager of the
 * booted emulator. The package manager returns only enabled activities and aliases, so a launcher
 * that the app disabled at runtime (for example, an alternate app icon) is never selected.
 *
 * Android TV devices prefer `LEANBACK_LAUNCHER` and fall back to `LAUNCHER`. Other devices prefer
 * `LAUNCHER` and fall back to `LEANBACK_LAUNCHER`. When a category has more than one enabled
 * activity, the first one that the package manager returns is used.
 *
 * Returns `undefined` when the package has no enabled launcher activity.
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
  for (const category of categories) {
    const activityNames = await queryEnabledActivitiesAsync({
      applicationIdentifier,
      category,
      user,
      env,
    });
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
}): Promise<string[]> {
  const stdout = await runPackageManagerCommandAsync(
    [
      'query-activities',
      '--brief',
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
  try {
    const { stdout } = await spawn(
      'adb',
      ['shell', ...quoteAndroidShellCommand(['cmd', 'package', ...args])],
      { stdio: 'pipe', env }
    );
    return stdout;
  } catch (err) {
    throw new SystemError(`Android package manager failed to ${description}.`, { cause: err });
  }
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
 * Parses the `<package>/<activity>` component lines of `cmd package query-activities --brief`
 * output, in the order that the package manager returns them. Keeps only components of
 * `applicationIdentifier` and expands relative `.Activity` names against it.
 */
export function parseQueryActivitiesOutput(
  stdout: string,
  applicationIdentifier: string
): string[] {
  const activityNames: string[] = [];
  for (const rawLine of stdout.split(/\r?\n/)) {
    const match = rawLine.trim().match(/^([\w.]+)\/([\w.$]+)$/);
    if (!match || match[1] !== applicationIdentifier || match[2] === '.') {
      continue;
    }
    const activityName = match[2].startsWith('.')
      ? `${applicationIdentifier}${match[2]}`
      : match[2];
    if (!activityNames.includes(activityName)) {
      activityNames.push(activityName);
    }
  }
  return activityNames;
}
