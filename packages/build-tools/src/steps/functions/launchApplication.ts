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

import { classifySimctlOpenUrlError, getSpawnOutputDetail } from '../utils/simctlErrors';

import { resolveAndroidLauncherActivityAsync } from '../utils/android/launcherActivity';

const IOS_URL_SCHEME_APPROVAL_DOMAIN = 'com.apple.launchservices.schemeapproval';
const IOS_URL_SCHEME_APPROVAL_KEY_PREFIX = 'com.apple.CoreSimulator.CoreSimulatorBridge-->';
const ANDROID_MAIN_ACTION = 'android.intent.action.MAIN';
const ANDROID_TWO_ARG_LONG_INTENT_FLAGS = new Set([
  '--es',
  '--ez',
  '--ei',
  '--el',
  '--ef',
  '--ed',
  '--eu',
  '--ecn',
  '--eia',
  '--eial',
  '--ela',
  '--elal',
  '--efa',
  '--efal',
  '--eda',
  '--edal',
  '--esa',
  '--esal',
]);
const ANDROID_ONE_ARG_LONG_INTENT_FLAGS = new Set([
  '--esn',
  '--start-profiler',
  '--profiler-output-version',
  '--sampling',
  '--attach-agent',
  '--attach-agent-bind',
  '--receiver-permission',
  '--display',
  '--windowingMode',
  '--activityType',
  '--task',
  '--task-display-area-feature-id',
  '--splash-screen-style',
  '--clock-type',
  '--allow-fgs-start-reason',
  '--abi',
]);
const ANDROID_ONE_ARG_SHORT_INTENT_FLAGS = new Set([
  '-t',
  '-c',
  '-n',
  '-p',
  '-f',
  '-i',
  '-P',
  '-R',
]);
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
      const activityName =
        inputs.activity_name.value === undefined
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
  launchArgs = [],
  openUrl,
  runtimePlatform,
  env,
  logger,
}: {
  applicationIdentifier: string;
  activityName?: string;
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

  const parsedLaunchArgs = parseAndroidLaunchArgs(launchArgs);
  let resolvedActivityName = activityName;
  if (!resolvedActivityName) {
    resolvedActivityName = await resolveAndroidLauncherActivityAsync({
      applicationIdentifier,
      user: parsedLaunchArgs.user,
      env,
    });
  }
  if (!resolvedActivityName) {
    throw new UserError(
      'EAS_LAUNCH_APPLICATION_MISSING_ACTIVITY',
      `Could not find a launchable Android activity for "${applicationIdentifier}". Pass "activity_name" explicitly or ensure the app declares a launcher activity in AndroidManifest.xml.`
    );
  }

  validateAndroidLaunchOptions({ launchArgs, openUrl });

  logApplicationLaunch(logger, applicationIdentifier, launchArgs);
  // Android does not support process arguments like iOS. Pass raw `am start` Intent
  // arguments instead, such as `--es key value` or `--ez key true`.
  // Include ACTION_MAIN unless the caller specified an action, data URI, selector, or
  // positional target, so API 36 activities enforcing intent filters without
  // allowNullAction still launch while preserving Android's inferred action/category.
  const defaultActionArgs = parsedLaunchArgs.shouldSkipDefaultMainAction
    ? []
    : ['-a', ANDROID_MAIN_ACTION];
  const optionLaunchArgs = launchArgs.slice(0, parsedLaunchArgs.componentInsertIndex);
  const trailingLaunchArgs = launchArgs.slice(parsedLaunchArgs.componentInsertIndex);
  let launchResult: SpawnResult;
  try {
    launchResult = await spawnAndroidShellCommandAsync(
      [
        'am',
        'start',
        ...defaultActionArgs,
        ...optionLaunchArgs,
        '-n',
        `${applicationIdentifier}/${resolvedActivityName}`,
        ...trailingLaunchArgs,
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
        ['am', 'start', '-a', 'android.intent.action.VIEW', '-d', openUrl],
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
  let index = 0;
  while (index < launchArgs.length) {
    const token = launchArgs[index];
    if (token === option) {
      return true;
    }
    const arity = ANDROID_AM_START_OPTION_ARITIES.get(token);
    if (arity === undefined) {
      return false;
    }
    index += 1 + arity;
  }
  return false;
}

function getUrlScheme(url: string): string | undefined {
  if (!URL.canParse(url)) {
    return undefined;
  }
  const scheme = new URL(url).protocol.slice(0, -1);
  return scheme.length > 0 ? scheme : undefined;
}

export function parseAndroidLaunchArgs(launchArgs: string[]): {
  shouldSkipDefaultMainAction: boolean;
  componentInsertIndex: number;
  user?: string;
} {
  let shouldSkipDefaultMainAction = false;
  let componentInsertIndex = launchArgs.length;
  let user: string | undefined;
  let inSelector = false;

  for (let i = 0; i < launchArgs.length; i++) {
    const arg = launchArgs[i];
    if (arg === '--') {
      if (componentInsertIndex === launchArgs.length) {
        componentInsertIndex = i;
      }
      const positionalArg = launchArgs[i + 1];
      if (positionalArg !== undefined && positionalArg.length > 0) {
        shouldSkipDefaultMainAction = true;
      }
      break;
    }

    if (!arg.startsWith('-') || arg === '-') {
      if (componentInsertIndex === launchArgs.length) {
        componentInsertIndex = i;
      }
      if (arg.length > 0) {
        shouldSkipDefaultMainAction = true;
      }
      break;
    }

    if (arg.startsWith('--')) {
      if (arg === '--selector') {
        if (componentInsertIndex === launchArgs.length) {
          componentInsertIndex = i;
        }
        shouldSkipDefaultMainAction = true;
        inSelector = true;
        continue;
      }
      if (arg === '--user') {
        if (i + 1 < launchArgs.length) {
          user = launchArgs[i + 1];
          i += 1;
        }
        continue;
      }
      if (ANDROID_TWO_ARG_LONG_INTENT_FLAGS.has(arg)) {
        i += 2;
        continue;
      }
      if (ANDROID_ONE_ARG_LONG_INTENT_FLAGS.has(arg)) {
        i += 1;
      }
      continue;
    }

    const shortFlag = arg.slice(0, 2);
    const hasAttachedValue = arg.length > 2;
    if (shortFlag === '-a' || shortFlag === '-d') {
      if (!inSelector) {
        shouldSkipDefaultMainAction = true;
      }
      if (!hasAttachedValue) {
        i += 1;
      }
      continue;
    }
    if (shortFlag === '-e') {
      i += hasAttachedValue ? 1 : 2;
      continue;
    }
    if (ANDROID_ONE_ARG_SHORT_INTENT_FLAGS.has(shortFlag)) {
      if (!hasAttachedValue) {
        i += 1;
      }
    }
  }

  return { shouldSkipDefaultMainAction, componentInsertIndex, user };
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
