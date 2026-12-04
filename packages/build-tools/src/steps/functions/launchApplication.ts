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

const IOS_URL_SCHEME_APPROVAL_DOMAIN = 'com.apple.launchservices.schemeapproval';
const IOS_URL_SCHEME_APPROVAL_KEY_PREFIX = 'com.apple.CoreSimulator.CoreSimulatorBridge-->';
// Match recognizable diagnostic/exception lines only so echoed `Starting: Intent { ... }` output
// containing exception-like action names or extra values cannot trigger misclassification.
const ANDROID_AM_START_INTENT_ECHO_PATTERN = /^\s*Starting: Intent \{/m;
const ANDROID_AM_START_INVALID_INPUT_LINE_PATTERN =
  /^(?:(?:[\w.$]*\.)?(?:IllegalArgumentException|NumberFormatException)(?::|$|\s)|(?:Error:\s*)?(?:Unknown option:|Invalid argument\b|Missing argument\b|Argument expected after\b|Can't start (?:activity|service) with user\b))/i;
const ANDROID_AM_START_UNRESOLVED_INTENT_LINE_PATTERN =
  /^(?:Error:\s*|[\w.$]+Exception:\s*)(?:Activity not started,\s*)?(?:unable to resolve Intent|No Activity found to handle Intent)\b/i;
const ANDROID_AM_START_LAUNCH_FAILURE_LINE_PATTERN =
  /^Error:\s*(?:Activity class\b|Activity not started,\s*|Not allowed to start background user activity\b)/i;
const ANDROID_AM_START_ACTIVITY_CLASS_ERROR_PAIR_PATTERN =
  /(?:^|\r?\n)\s*Error type 3\r?\n\s*(Error:\s*Activity class\b[^\r\n]*)/gi;
// `am start -W` prints a trailing WaitResult block ending in `Complete` when the activity launches.
// Matching the complete trailing block (and one per `-R` attempt) avoids letting a decoded
// multiline URI line like `Status: ok` inside Android 11's `Starting: Intent` echo (or a failed
// earlier `-R` attempt) mask a real launch failure.
const ANDROID_AM_START_WAIT_COMPLETE_BLOCK_SOURCE =
  '(?:^|\\r?\\n)Status:\\s*(?:ok|timeout)(?:\\r?\\nLaunchState:\\s*[^\\r\\n]+)?(?:\\r?\\nActivity:\\s*[^\\r\\n]+)?(?:\\r?\\nThisTime:\\s*\\d+)?(?:\\r?\\nTotalTime:\\s*\\d+)?\\r?\\nWaitTime:\\s*\\d+\\r?\\nComplete';
const ANDROID_AM_START_WAIT_COMPLETE_BLOCK_END_PATTERN = new RegExp(
  `${ANDROID_AM_START_WAIT_COMPLETE_BLOCK_SOURCE}$`
);
const ANDROID_AM_START_WAIT_COMPLETE_BLOCK_GLOBAL_PATTERN = new RegExp(
  `${ANDROID_AM_START_WAIT_COMPLETE_BLOCK_SOURCE}(?=\\r?\\n|$)`,
  'g'
);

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

  if (!activityName) {
    throw new UserError(
      'EAS_LAUNCH_APPLICATION_MISSING_ACTIVITY',
      'Launching an Android application requires activity_name.'
    );
  }

  validateAndroidLaunchOptions({ launchArgs, openUrl });

  logApplicationLaunch(logger, applicationIdentifier, launchArgs);
  // Android does not support process arguments like iOS. Pass raw `am start` Intent
  // arguments instead, such as `--es key value` or `--ez key true`.
  let launchResult: SpawnResult;
  try {
    launchResult = await spawnAndroidShellCommandAsync(
      ['am', 'start', ...launchArgs, '-n', `${applicationIdentifier}/${activityName}`],
      { env, logger }
    );
  } catch (err) {
    if (err instanceof UserError) {
      throw err;
    }
    const streams = getSpawnStreams(err);
    const detail =
      findMatchingOutputLine(streams.stderr, ANDROID_AM_START_INVALID_INPUT_LINE_PATTERN) ??
      (streams.stderr.trim().length === 0
        ? findMatchingOutputLine(
            getStdoutBeforeIntentEcho(streams.stdout),
            ANDROID_AM_START_INVALID_INPUT_LINE_PATTERN
          )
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
    !hasCompletedAndroidWaitResult(launchStreams.stdout, getAndroidLaunchRepeatCount(launchArgs));
  const launchInvalidInputDetail =
    findMatchingOutputLine(launchStreams.stderr, ANDROID_AM_START_INVALID_INPUT_LINE_PATTERN) ??
    (checkMainStdout && launchStreams.stderr.trim().length === 0
      ? findMatchingOutputLine(
          getStdoutBeforeIntentEcho(launchStreams.stdout),
          ANDROID_AM_START_INVALID_INPUT_LINE_PATTERN
        )
      : undefined);
  if (launchInvalidInputDetail) {
    throw createAndroidInvalidLaunchInputError(
      applicationIdentifier,
      launchArgs,
      launchInvalidInputDetail
    );
  }
  const launchFailureDetail =
    findAndroidLaunchFailureLine(launchStreams.stderr) ??
    (checkMainStdout ? findAndroidLaunchFailureLine(launchStreams.stdout) : undefined);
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

function truncateDiagnosticLine(line: string): string {
  return line.length > 200 ? `${line.slice(0, 197)}...` : line;
}

function findMatchingOutputLine(stream: string, pattern: RegExp): string | undefined {
  for (const rawLine of stream.split(/\r?\n/)) {
    const entry = rawLine.trim();
    if (pattern.test(entry)) {
      return truncateDiagnosticLine(entry);
    }
  }
  return undefined;
}

function findLastMatchingOutputLine(stream: string, pattern: RegExp): string | undefined {
  let match: string | undefined;
  for (const rawLine of stream.split(/\r?\n/)) {
    const entry = rawLine.trim();
    if (pattern.test(entry)) {
      match = truncateDiagnosticLine(entry);
    }
  }
  return match;
}

function findAndroidLaunchFailureLine(stream: string): string | undefined {
  const activityClassMatches = [
    ...stream.matchAll(ANDROID_AM_START_ACTIVITY_CLASS_ERROR_PAIR_PATTERN),
  ];
  const lastActivityClassMatch = activityClassMatches.at(-1)?.[1]?.trim();
  if (lastActivityClassMatch) {
    return truncateDiagnosticLine(lastActivityClassMatch);
  }
  return findLastMatchingOutputLine(stream, ANDROID_AM_START_LAUNCH_FAILURE_LINE_PATTERN);
}

function getStdoutBeforeIntentEcho(stdout: string): string {
  const match = ANDROID_AM_START_INTENT_ECHO_PATTERN.exec(stdout);
  if (!match) {
    return stdout;
  }
  return stdout.slice(0, match.index);
}

function hasCompletedAndroidWaitResult(stdout: string, expectedCompletions: number): boolean {
  const trimmedStdout = stdout.trimEnd();
  if (!ANDROID_AM_START_WAIT_COMPLETE_BLOCK_END_PATTERN.test(trimmedStdout)) {
    return false;
  }
  if (expectedCompletions <= 1) {
    return true;
  }
  const completedCount = [
    ...trimmedStdout.matchAll(ANDROID_AM_START_WAIT_COMPLETE_BLOCK_GLOBAL_PATTERN),
  ].length;
  return completedCount >= expectedCompletions;
}

function getAndroidLaunchRepeatCount(launchArgs: readonly string[]): number {
  let repeatCount = 1;
  let index = 0;
  while (index < launchArgs.length) {
    const token = launchArgs[index];
    const arity = ANDROID_AM_START_OPTION_ARITIES.get(token);
    if (arity === undefined) {
      break;
    }
    if (token === '-R' && index + 1 < launchArgs.length) {
      const value = launchArgs[index + 1];
      const parsed = Number.parseInt(value, 10);
      repeatCount = /^[+-]?\d+$/.test(value) && parsed >= 1 ? parsed : 1;
    }
    index += 1 + arity;
  }
  return repeatCount;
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
