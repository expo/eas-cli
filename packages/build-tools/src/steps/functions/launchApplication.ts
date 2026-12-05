import {
  ANDROID_AM_START_OPTION_ARITIES,
  UserError,
  quoteAndroidShellCommand,
  validateAndroidLaunchOptions,
} from '@expo/eas-build-job';
import { bunyan } from '@expo/logger';
import {
  BuildFunction,
  BuildRuntimePlatform,
  BuildStepEnv,
  BuildStepInput,
  BuildStepInputValueTypeName,
} from '@expo/steps';
import spawn, { SpawnResult } from '@expo/turtle-spawn';

import {
  isAndroidLauncherActivityAsync,
  resolveAndroidLauncherActivityAsync,
} from '../utils/android/launcherActivity';
import { classifySimctlOpenUrlError, getSpawnOutputDetail } from '../utils/simctlErrors';

const IOS_URL_SCHEME_APPROVAL_DOMAIN = 'com.apple.launchservices.schemeapproval';
const IOS_URL_SCHEME_APPROVAL_KEY_PREFIX = 'com.apple.CoreSimulator.CoreSimulatorBridge-->';
const ANDROID_MAIN_ACTION = 'android.intent.action.MAIN';
// Match recognizable diagnostic/exception lines only so echoed `Starting: Intent { ... }` output
// containing exception-like action names or extra values cannot trigger misclassification.
const ANDROID_AM_START_INTENT_ECHO_PATTERN = /^\s*Starting: Intent \{/m;
const ANDROID_AM_START_INVALID_INPUT_LINE_PATTERN =
  /^(?:(?:[\w.$]*\.)?(?:IllegalArgumentException|NumberFormatException)(?::|$|\s)|(?:Error:\s*)?(?:Unknown option:|Invalid argument\b|Missing argument\b|Argument expected after\b|Can't start (?:activity|service) with user\b))/i;
const ANDROID_AM_START_UNRESOLVED_INTENT_LINE_PATTERN =
  /^(?:Error:\s*|[\w.$]+Exception:\s*)(?:Activity not started,\s*)?(?:unable to resolve Intent|No Activity found to handle Intent)\b/i;
const ANDROID_AM_START_LAUNCH_FAILURE_LINE_PATTERN =
  /^Error:\s*(?:Activity class\b|Activity not started,\s*|Not allowed to start background user activity\b)/i;
// `am start -W` prints a trailing WaitResult block ending in `Complete` when the activity launches.
// Matching the complete trailing block avoids letting a decoded multiline URI line like
// `Status: ok` inside Android 11's `Starting: Intent` echo mask a real launch failure.
const ANDROID_AM_START_WAIT_COMPLETE_BLOCK_PATTERN =
  /(?:^|\r?\n)Status:\s*(?:ok|timeout)(?:\r?\nLaunchState:\s*[^\r\n]+)?(?:\r?\nActivity:\s*[^\r\n]+)?(?:\r?\nThisTime:\s*\d+)?(?:\r?\nTotalTime:\s*\d+)?\r?\nWaitTime:\s*\d+\r?\nComplete$/;

export function createLaunchApplicationFunction(): BuildFunction {
  return new BuildFunction({
    namespace: 'eas',
    id: 'launch_application',
    name: 'Launch application',
    __metricsId: 'eas/launch_application',
    inputProviders: [
      BuildStepInput.createProvider({
        id: 'application_identifier',
        required: true,
        allowedValueTypeName: BuildStepInputValueTypeName.STRING,
      }),
      BuildStepInput.createProvider({
        id: 'activity_name',
        required: false,
        allowedValueTypeName: BuildStepInputValueTypeName.STRING,
      }),
      BuildStepInput.createProvider({
        id: 'launch_args',
        required: false,
        allowedValueTypeName: BuildStepInputValueTypeName.JSON,
      }),
      BuildStepInput.createProvider({
        id: 'open_url',
        required: false,
        allowedValueTypeName: BuildStepInputValueTypeName.STRING,
      }),
    ],
    fn: async ({ global, logger }, { inputs, env }) => {
      const applicationIdentifier = parseNonEmptyStringInput(
        inputs.application_identifier.value,
        'application_identifier'
      );
      // `${ steps.install.activity_name }` interpolates to an empty string when `eas/install_build`
      // found no launcher. Treat it like an omitted `activity_name`, so the launcher is resolved
      // here with a clear error when there is none.
      const activityName =
        inputs.activity_name.value === undefined || inputs.activity_name.value === ''
          ? undefined
          : parseNonEmptyStringInput(inputs.activity_name.value, 'activity_name');
      const launchArgs = parseLaunchArgsInput(inputs.launch_args.value);
      const openUrl =
        inputs.open_url.value === undefined ? undefined : parseOpenUrlInput(inputs.open_url.value);
      await launchApplicationAsync({
        applicationIdentifier,
        activityName,
        launchArgs,
        openUrl,
        runtimePlatform: global.runtimePlatform,
        env,
        logger,
      });
    },
  });
}

export async function launchApplicationAsync({
  applicationIdentifier,
  activityName,
  isLauncherActivity = false,
  launchArgs = [],
  openUrl,
  runtimePlatform,
  env,
  logger,
}: {
  applicationIdentifier: string;
  /**
   * Android activity to launch. When omitted, the launcher activity is resolved with the package
   * manager of the emulator.
   */
  activityName?: string;
  /**
   * Whether `activityName` is known to be a launcher activity, for example because
   * `installBuildAsync` resolved it. When false, the package manager is asked.
   */
  isLauncherActivity?: boolean;
  launchArgs?: string[];
  openUrl?: string;
  runtimePlatform: BuildRuntimePlatform;
  env: BuildStepEnv;
  logger: bunyan;
}): Promise<void> {
  if (runtimePlatform === BuildRuntimePlatform.DARWIN) {
    logApplicationLaunch(logger, applicationIdentifier, launchArgs);
    await spawn('xcrun', ['simctl', 'launch', 'booted', applicationIdentifier, ...launchArgs], {
      env,
      logger,
    });
    if (openUrl) {
      await preapproveIosUrlSchemeAsync({ applicationIdentifier, openUrl, env, logger });
      logger.info(`Opening ${openUrl} in ${applicationIdentifier}.`);
      try {
        await spawn('xcrun', ['simctl', 'openurl', 'booted', openUrl], { env, logger });
      } catch (error) {
        throw classifySimctlOpenUrlError(getSpawnOutputDetail(error), error) ?? error;
      }
    }
    return;
  }

  validateAndroidLaunchOptions({ launchArgs, openUrl });
  const user = getAndroidLaunchOptionValue(launchArgs, '--user');
  // The MAIN action matches the launcher intent filter only when `launch_args` does not set its own
  // action, data URI, MIME type, or category. Otherwise, the intent from `launch_args` is kept.
  const setsIntentFilterFields = ['-a', '-d', '-t', '-c'].some(option =>
    hasAndroidLaunchOption(launchArgs, option)
  );

  let launchActivityName = activityName;
  let launchesLauncherActivity = isLauncherActivity;
  if (launchActivityName && !launchesLauncherActivity && !setsIntentFilterFields) {
    // `activity_name` may come from the `activity_name` output of `eas/install_build`. A launcher
    // activity gets the MAIN action like a resolved one. Any other activity is launched without an
    // action, because it may have no MAIN intent filter.
    launchesLauncherActivity = await isAndroidLauncherActivityAsync({
      applicationIdentifier,
      activityName: launchActivityName,
      user,
      env,
    }).catch(err => {
      logger.warn(
        { err },
        `Could not check whether ${launchActivityName} is a launcher activity. Launching it without an action.`
      );
      return false;
    });
  }
  if (!launchActivityName) {
    launchActivityName = await resolveAndroidLauncherActivityAsync({
      applicationIdentifier,
      user,
      env,
      logger,
    });
    launchesLauncherActivity = true;
  }
  if (!launchActivityName) {
    throw new UserError(
      'EAS_LAUNCH_APPLICATION_MISSING_ACTIVITY',
      `${applicationIdentifier} has no launcher activity that adb can start on the Android Emulator. Add an intent filter with the "android.intent.action.MAIN" action and the "android.intent.category.LAUNCHER" (or, for Android TV, "android.intent.category.LEANBACK_LAUNCHER") category to an enabled activity with android:exported="true" in AndroidManifest.xml. Do not protect that activity with an android:permission that the adb shell does not hold. With eas/launch_application, you can also set "activity_name".`
    );
  }

  logApplicationLaunch(logger, applicationIdentifier, launchArgs);
  // Android does not support process arguments like iOS. Pass raw `am start` Intent
  // arguments instead, such as `--es key value` or `--ez key true`.
  // Launcher activities get the MAIN action unless `launch_args` sets an action, data URI, MIME
  // type, or category.
  // Apps that opt in to `enforceIntentFilter` (Android 16) reject intents without an action.
  // An explicit `activity_name` that is not a launcher keeps the intent without an action, because
  // that activity may not have a MAIN intent filter.
  const defaultActionArgs =
    launchesLauncherActivity && !setsIntentFilterFields ? ['-a', ANDROID_MAIN_ACTION] : [];
  let launchResult: SpawnResult;
  try {
    launchResult = await spawnAndroidShellCommandAsync(
      [
        'am',
        'start',
        ...defaultActionArgs,
        ...launchArgs,
        '-n',
        `${applicationIdentifier}/${launchActivityName}`,
      ],
      { env, logger }
    );
  } catch (err) {
    if (err instanceof UserError) {
      throw err;
    }
    const streams = getSpawnStreams(err);
    const detail =
      findMatchingOutputLine(streams.stderr, ANDROID_AM_START_INVALID_INPUT_LINE_PATTERN) ??
      (streams.stderr.trim().length === 0 &&
      !ANDROID_AM_START_INTENT_ECHO_PATTERN.test(streams.stdout)
        ? findMatchingOutputLine(streams.stdout, ANDROID_AM_START_INVALID_INPUT_LINE_PATTERN)
        : undefined);
    if (detail) {
      throw createAndroidInvalidLaunchInputError(applicationIdentifier, launchArgs, detail, err);
    }
    throw err;
  }

  // Older Android images (such as API 30 / Android 11) print `am start` launch errors (e.g.
  // missing activity class) to stderr (or stdout when `-W` is passed) and still exit with status 0.
  const launchStreams = getSpawnStreams(launchResult);
  const checkMainStdout =
    hasAndroidLaunchOption(launchArgs, '-W') &&
    !ANDROID_AM_START_WAIT_COMPLETE_BLOCK_PATTERN.test(launchStreams.stdout.trimEnd());
  const launchInvalidInputDetail =
    findMatchingOutputLine(launchStreams.stderr, ANDROID_AM_START_INVALID_INPUT_LINE_PATTERN) ??
    (checkMainStdout && !ANDROID_AM_START_INTENT_ECHO_PATTERN.test(launchStreams.stdout)
      ? findMatchingOutputLine(launchStreams.stdout, ANDROID_AM_START_INVALID_INPUT_LINE_PATTERN)
      : undefined);
  if (launchInvalidInputDetail) {
    throw createAndroidInvalidLaunchInputError(
      applicationIdentifier,
      launchArgs,
      launchInvalidInputDetail
    );
  }
  const launchFailureDetail =
    findMatchingOutputLine(launchStreams.stderr, ANDROID_AM_START_LAUNCH_FAILURE_LINE_PATTERN) ??
    (checkMainStdout
      ? findMatchingOutputLine(launchStreams.stdout, ANDROID_AM_START_LAUNCH_FAILURE_LINE_PATTERN)
      : undefined);
  if (launchFailureDetail) {
    throw new UserError(
      'EAS_LAUNCH_APPLICATION_FAILED',
      `Launching ${applicationIdentifier} failed because Android "am start" reported an error (${launchFailureDetail}).`
    );
  }

  if (openUrl) {
    logger.info(`Opening ${openUrl} in ${applicationIdentifier}.`);
    let openUrlResult: SpawnResult;
    try {
      openUrlResult = await spawnAndroidShellCommandAsync(
        [
          'am',
          'start',
          ...(user !== undefined ? ['--user', user] : []),
          '-a',
          'android.intent.action.VIEW',
          '-d',
          openUrl,
        ],
        { env, logger }
      );
    } catch (err) {
      if (err instanceof UserError) {
        throw err;
      }
      const streams = getSpawnStreams(err);
      if (
        findMatchingOutputLine(streams.stderr, ANDROID_AM_START_UNRESOLVED_INTENT_LINE_PATTERN) ??
        (streams.stderr.trim().length === 0
          ? findMatchingOutputLine(streams.stdout, ANDROID_AM_START_UNRESOLVED_INTENT_LINE_PATTERN)
          : undefined)
      ) {
        throw createUnregisteredUrlSchemeError(openUrl, err);
      }
      throw err;
    }
    // Older Android images (including API 30 and Android 14) print the unresolved-Intent error
    // for `am start` without `-W` to stderr while exiting with status 0. Inspect stderr only so
    // decoded custom-scheme URI data in Android 11's `Starting: Intent` stdout echo cannot trigger
    // a false failure on a successful deep link.
    if (
      findMatchingOutputLine(
        getSpawnStreams(openUrlResult).stderr,
        ANDROID_AM_START_UNRESOLVED_INTENT_LINE_PATTERN
      )
    ) {
      throw createUnregisteredUrlSchemeError(openUrl);
    }
  }
}

async function spawnAndroidShellCommandAsync(
  command: string[],
  { env, logger }: { env: BuildStepEnv; logger: bunyan }
): Promise<SpawnResult> {
  return await spawn('adb', ['shell', ...quoteAndroidShellCommand(command)], { env, logger });
}

function createAndroidInvalidLaunchInputError(
  applicationIdentifier: string,
  launchArgs: string[],
  detail: string,
  cause?: unknown
): UserError {
  const subject = launchArgs.length > 0 ? '"launch_args"' : 'the launch arguments';
  return new UserError(
    'EAS_LAUNCH_APPLICATION_INVALID_INPUT',
    `Launching ${applicationIdentifier} failed because Android "am start" rejected ${subject} (${detail}). Android expects "am start" Intent options (for example, ["--es", "key", "value"] or ["--ez", "isTest", "true"]), not iOS launch flags.`,
    cause !== undefined ? { cause } : undefined
  );
}

function createUnregisteredUrlSchemeError(openUrl: string, cause?: unknown): UserError {
  const urlScheme = getUrlScheme(openUrl);
  const targetDescription = urlScheme
    ? `the "${urlScheme}://" URL from "open_url"`
    : 'the "open_url" VIEW intent';
  return new UserError(
    'EAS_LAUNCH_APPLICATION_UNREGISTERED_URL_SCHEME',
    `No installed activity on the Android Emulator matched the VIEW intent for ${targetDescription}. Ensure the app's AndroidManifest.xml registers an intent filter matching the URL's scheme, host, and path, or update "open_url".`,
    cause !== undefined ? { cause } : undefined
  );
}

function getSpawnStreams(source: unknown): { stdout: string; stderr: string } {
  if (typeof source !== 'object' || source === null) {
    return { stdout: '', stderr: '' };
  }
  const { stdout, stderr } = source as { stdout?: unknown; stderr?: unknown };
  return {
    stdout: typeof stdout === 'string' ? stdout : '',
    stderr: typeof stderr === 'string' ? stderr : '',
  };
}

function findMatchingOutputLine(stream: string, pattern: RegExp): string | undefined {
  for (const rawLine of stream.split(/\r?\n/)) {
    const entry = rawLine.trim();
    if (pattern.test(entry)) {
      return entry.length > 200 ? `${entry.slice(0, 197)}...` : entry;
    }
  }
  return undefined;
}

function hasAndroidLaunchOption(launchArgs: readonly string[], option: string): boolean {
  return findLastAndroidLaunchOptionIndex(launchArgs, option) !== undefined;
}

/**
 * Returns the value of a one-argument `am start` option in validated `launch_args`, for example
 * `--user`. When the option is repeated, returns the last value, because `am start` uses it.
 */
export function getAndroidLaunchOptionValue(
  launchArgs: readonly string[],
  option: string
): string | undefined {
  const index = findLastAndroidLaunchOptionIndex(launchArgs, option);
  return index === undefined ? undefined : launchArgs[index + 1];
}

function findLastAndroidLaunchOptionIndex(
  launchArgs: readonly string[],
  option: string
): number | undefined {
  let lastIndex: number | undefined;
  let index = 0;
  while (index < launchArgs.length) {
    const token = launchArgs[index];
    if (token === option) {
      lastIndex = index;
    }
    const arity = ANDROID_AM_START_OPTION_ARITIES.get(token);
    if (arity === undefined) {
      break;
    }
    index += 1 + arity;
  }
  return lastIndex;
}

function getUrlScheme(url: string): string | undefined {
  if (!URL.canParse(url)) {
    return undefined;
  }
  const scheme = new URL(url).protocol.slice(0, -1);
  return scheme.length > 0 ? scheme : undefined;
}

async function preapproveIosUrlSchemeAsync({
  applicationIdentifier,
  openUrl,
  env,
  logger,
}: {
  applicationIdentifier: string;
  openUrl: string;
  env: BuildStepEnv;
  logger: bunyan;
}): Promise<void> {
  const urlScheme = new URL(openUrl).protocol.slice(0, -1);
  if (urlScheme === 'http' || urlScheme === 'https') {
    return;
  }

  try {
    await spawn(
      'xcrun',
      [
        'simctl',
        'spawn',
        'booted',
        'defaults',
        'write',
        IOS_URL_SCHEME_APPROVAL_DOMAIN,
        `${IOS_URL_SCHEME_APPROVAL_KEY_PREFIX}${urlScheme}`,
        '-string',
        applicationIdentifier,
      ],
      { env, logger }
    );
  } catch (error) {
    logger.warn(
      { err: error },
      `Could not preapprove the ${urlScheme} URL scheme for ${applicationIdentifier}. Opening the URL anyway; the Simulator might require manual confirmation.`
    );
  }
}

function logApplicationLaunch(
  logger: bunyan,
  applicationIdentifier: string,
  launchArgs: string[]
): void {
  const argumentsDescription =
    launchArgs.length > 0 ? ` with arguments ${JSON.stringify(launchArgs)}` : '';
  logger.info(`Launching ${applicationIdentifier}${argumentsDescription}.`);
}

export function parseNonEmptyStringInput(value: unknown, inputName: string): string {
  if (typeof value !== 'string' || value.length === 0) {
    throw new UserError(
      'EAS_LAUNCH_APPLICATION_INVALID_INPUT',
      `Input "${inputName}" must be a non-empty string. Pass the "${inputName}" output from eas/install_build.`
    );
  }
  return value;
}

export function parseLaunchArgsInput(value: unknown): string[] {
  if (value === undefined) {
    return [];
  }
  if (!Array.isArray(value) || !value.every(argument => typeof argument === 'string')) {
    throw new UserError(
      'EAS_LAUNCH_APPLICATION_INVALID_INPUT',
      'Input "launch_args" must be an array of strings.'
    );
  }
  return value;
}

export function parseOpenUrlInput(value: unknown): string {
  const openUrl = parseNonEmptyStringInput(value, 'open_url');
  if (!URL.canParse(openUrl)) {
    throw new UserError(
      'EAS_LAUNCH_APPLICATION_INVALID_INPUT',
      'Input "open_url" must be a valid URL.'
    );
  }
  return openUrl;
}
