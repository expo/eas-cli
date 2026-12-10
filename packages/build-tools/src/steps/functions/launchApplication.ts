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
const ANDROID_AM_START_INVALID_INPUT_LINE_PATTERN =
  /^(?:(?:[\w.$]*\.)?(?:IllegalArgumentException|NumberFormatException)(?::|$|\s)|(?:Error:\s*)?(?:Unknown option:|Invalid argument\b|Missing argument\b|Argument expected after\b|Can't start (?:activity|service) with user\b))/i;
const ANDROID_AM_START_UNRESOLVED_INTENT_LINE_PATTERN =
  /^(?:Error:\s*|[\w.$]+Exception:\s*)(?:Activity not started,\s*)?(?:unable to resolve Intent|No Activity found to handle Intent)\b/i;
const ANDROID_AM_START_LAUNCH_FAILURE_LINE_PATTERN =
  /^Error:\s*(?:Activity class\b|Activity not started,\s*|Not allowed to start background user activity\b)/i;
const ANDROID_AM_START_WAIT_STATUS_PATTERN = /^Status:\s*(?:ok|timeout)$/;
const ANDROID_AM_START_WAIT_LAUNCH_STATE_PATTERN = /^LaunchState:\s*\S/;
const ANDROID_AM_START_WAIT_ACTIVITY_PATTERN = /^Activity:\s*\S/;
const ANDROID_AM_START_WAIT_THIS_TIME_PATTERN = /^ThisTime:\s*\d+$/;
const ANDROID_AM_START_WAIT_TOTAL_TIME_PATTERN = /^TotalTime:\s*\d+$/;
const ANDROID_AM_START_WAIT_TIME_PATTERN = /^WaitTime:\s*\d+$/;
const ANDROID_AM_START_DEBUG_LINK_PREAMBLE = '--- App Link Resolution Debug ---';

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

  validateAndroidLaunchOptions({ launchArgs, openUrl });

  if (openUrl && !launchArgs.length && isDevelopmentClientLaunchUrl(openUrl)) {
    // A separate activity launch can redirect to the dev launcher home while the VIEW intent loads.
    await openAndroidUrlAsync(openUrl, applicationIdentifier, env, logger);
    return;
  }

  if (!activityName) {
    throw new UserError(
      'EAS_LAUNCH_APPLICATION_MISSING_ACTIVITY',
      'Launching an Android application requires activity_name.'
    );
  }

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
        ? findMatchingOutputLineInLines(
            getStdoutLinesBeforeEchoOrDebug(streams.stdout),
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
  const maskedMainStdout = maskAndroidRenderedIntentValues(launchStreams.stdout, launchArgs);
  const maskedMainStderr = maskAndroidRenderedIntentValues(launchStreams.stderr, launchArgs);
  const incompleteMainWaitLines = hasAndroidLaunchOption(launchArgs, '-W')
    ? getIncompleteAndroidWaitLines(maskedMainStdout, getAndroidLaunchRepeatCount(launchArgs))
    : [];
  const launchInvalidInputDetail =
    findMatchingOutputLine(maskedMainStderr, ANDROID_AM_START_INVALID_INPUT_LINE_PATTERN) ??
    (incompleteMainWaitLines.length > 0 && launchStreams.stderr.trim().length === 0
      ? findMatchingOutputLineInLines(
          getStdoutLinesBeforeEchoOrDebug(maskedMainStdout),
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
    findMatchingOutputLine(maskedMainStderr, ANDROID_AM_START_LAUNCH_FAILURE_LINE_PATTERN) ??
    findLastMatchingOutputLine(
      incompleteMainWaitLines,
      ANDROID_AM_START_LAUNCH_FAILURE_LINE_PATTERN
    );
  if (launchFailureDetail) {
    throw new UserError(
      'EAS_LAUNCH_APPLICATION_FAILED',
      `Launching ${applicationIdentifier} failed because Android "am start" reported an error (${launchFailureDetail}).`
    );
  }

  if (openUrl) {
    await openAndroidUrlAsync(openUrl, undefined, env, logger);
  }
}

function isDevelopmentClientLaunchUrl(openUrl: string): boolean {
  if (!URL.canParse(openUrl)) {
    return false;
  }
  const url = new URL(openUrl);
  if (url.protocol === 'http:' || url.protocol === 'https:') {
    return false;
  }
  return Boolean(
    url.searchParams.get('__expo_url') ||
    (url.hostname === 'expo-development-client' && url.searchParams.get('url'))
  );
}

async function openAndroidUrlAsync(
  openUrl: string,
  targetPackage: string | undefined,
  env: BuildStepEnv,
  logger: bunyan
): Promise<void> {
  logger.info(targetPackage ? `Opening ${openUrl} in ${targetPackage}.` : `Opening ${openUrl}.`);
  let openUrlResult: SpawnResult;
  try {
    openUrlResult = await spawnAndroidShellCommandAsync(
      [
        'am',
        'start',
        '-a',
        'android.intent.action.VIEW',
        '-d',
        openUrl,
        ...(targetPackage ? ['-p', targetPackage] : []),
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
      throw createUnregisteredUrlSchemeError(openUrl, targetPackage, err);
    }
    throw err;
  }
  // Older Android images (including API 30 and Android 14) print the unresolved-Intent error
  // for `am start` without `-W` to stderr while exiting with status 0. Inspect stderr only so
  // decoded custom-scheme URI data in Android 11's `Starting: Intent` stdout echo cannot trigger
  // a false failure on a successful deep link.
  const { stderr } = getSpawnStreams(openUrlResult);
  if (findMatchingOutputLine(stderr, ANDROID_AM_START_UNRESOLVED_INTENT_LINE_PATTERN)) {
    throw createUnregisteredUrlSchemeError(openUrl, targetPackage);
  }
  const failure = findMatchingOutputLine(stderr, ANDROID_AM_START_LAUNCH_FAILURE_LINE_PATTERN);
  if (failure) {
    throw new UserError(
      'EAS_LAUNCH_APPLICATION_FAILED',
      `Android failed to open the URL (${failure}).`
    );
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

function createUnregisteredUrlSchemeError(
  openUrl: string,
  targetPackage?: string,
  cause?: unknown
): UserError {
  const urlScheme = getUrlScheme(openUrl);
  const targetDescription = urlScheme
    ? `the "${urlScheme}://" URL from "open_url"`
    : 'the "open_url" VIEW intent';
  return new UserError(
    'EAS_LAUNCH_APPLICATION_UNREGISTERED_URL_SCHEME',
    `No installed activity ${targetPackage ? `in ${targetPackage}` : 'on the Android Emulator'} matched the VIEW intent for ${targetDescription}. Ensure the app's AndroidManifest.xml registers an intent filter matching the URL's scheme, host, and path, or update "open_url".`,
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

function splitTrimmedLines(stream: string): string[] {
  return stream.split(/\r?\n/).map(line => line.trim());
}

function trimTrailingEmptyLines(lines: readonly string[]): string[] {
  let end = lines.length;
  while (end > 0 && lines[end - 1].length === 0) {
    end--;
  }
  return lines.slice(0, end);
}

function truncateDiagnosticLine(line: string): string {
  return line.length > 200 ? `${line.slice(0, 197)}...` : line;
}

function findMatchingOutputLineInLines(
  lines: readonly string[],
  pattern: RegExp
): string | undefined {
  for (const entry of lines) {
    if (pattern.test(entry)) {
      return truncateDiagnosticLine(entry);
    }
  }
  return undefined;
}

function findMatchingOutputLine(stream: string, pattern: RegExp): string | undefined {
  return findMatchingOutputLineInLines(splitTrimmedLines(stream), pattern);
}

function findLastMatchingOutputLine(lines: readonly string[], pattern: RegExp): string | undefined {
  let match: string | undefined;
  for (const entry of lines) {
    if (pattern.test(entry)) {
      match = truncateDiagnosticLine(entry);
    }
  }
  return match;
}

const ANDROID_INTENT_OPTION_RENDER_PREFIXES: ReadonlyMap<string, readonly string[]> = new Map([
  ['-a', ['act=']],
  ['-d', ['dat=']],
  ['-t', ['typ=']],
  ['-i', ['id=']],
  ['-p', ['pkg=']],
  ['-c', ['cat=[', ',']],
]);
const UTF8_LOSSY_DECODER = new TextDecoder('utf-8', { fatal: false, ignoreBOM: true });

function hexCharToValue(codeUnit: number): number {
  if (codeUnit >= 0x30 && codeUnit <= 0x39) {
    return codeUnit - 0x30;
  }
  if (codeUnit >= 0x61 && codeUnit <= 0x66) {
    return 10 + codeUnit - 0x61;
  }
  if (codeUnit >= 0x41 && codeUnit <= 0x46) {
    return 10 + codeUnit - 0x41;
  }
  return -1;
}

/**
 * Port of Android 11's `android.net.UriCodec.appendDecoded(..., convertPlus=false, UTF_8,
 * throwOnFailure=false)` so masked `dat=` values match `Uri.toSafeString()` verbatim, including
 * BOM preservation (`ignoreBOM: true`), UTF-8 replacement (`\uFFFD`), and malformed `%` escapes.
 */
function decodeAndroidUriComponent(value: string): string {
  let result = '';
  const bytes: number[] = [];
  const flushBytes = (): void => {
    if (bytes.length === 0) {
      return;
    }
    result += UTF8_LOSSY_DECODER.decode(Uint8Array.from(bytes));
    bytes.length = 0;
  };

  let index = 0;
  while (index < value.length) {
    const ch = value[index];
    index++;
    if (ch !== '%') {
      flushBytes();
      result += ch;
      continue;
    }
    let hexValue = 0;
    for (let j = 0; j < 2; j++) {
      if (index >= value.length) {
        flushBytes();
        result += '\uFFFD';
        return result;
      }
      const nextCodeUnit = value.charCodeAt(index);
      index++;
      const digit = hexCharToValue(nextCodeUnit);
      if (digit < 0) {
        flushBytes();
        result += '\uFFFD';
        break;
      }
      hexValue = hexValue * 0x10 + digit;
    }
    bytes.push(hexValue);
  }
  flushBytes();
  return result;
}

/**
 * Collapse multiline `Intent` field values (`act=`, `dat=`, `typ=`, `id=`, `pkg=`, `cat=[...`)
 * rendered inside Android's `Intent.toString()` output before splitting `-W -R` attempts or
 * matching diagnostic lines. Only values containing embedded newlines (raw or percent-decoded for
 * `-d`) are masked, and only when preceded by their exact `Intent.toShortString()` field prefix.
 */
function maskAndroidRenderedIntentValues(output: string, launchArgs: readonly string[]): string {
  if (!output) {
    return output;
  }
  const replacements = new Map<string, string>();
  let index = 0;
  while (index < launchArgs.length) {
    const token = launchArgs[index];
    const arity = ANDROID_AM_START_OPTION_ARITIES.get(token);
    if (arity === undefined) {
      break;
    }
    const prefixes = ANDROID_INTENT_OPTION_RENDER_PREFIXES.get(token);
    if (prefixes && index + 1 < launchArgs.length) {
      const rawValue = launchArgs[index + 1];
      const candidates = [rawValue];
      if (token === '-d') {
        const hashIndex = rawValue.indexOf('#');
        const withoutFragment = hashIndex !== -1 ? rawValue.slice(0, hashIndex) : rawValue;
        candidates.push(decodeAndroidUriComponent(rawValue));
        if (withoutFragment !== rawValue) {
          candidates.push(decodeAndroidUriComponent(withoutFragment));
        }
      }
      for (const candidate of candidates) {
        if (!/[\r\n]/.test(candidate)) {
          continue;
        }
        const normalizedCandidate = candidate.replace(/\r\n/g, '\n');
        for (const prefix of prefixes) {
          replacements.set(`${prefix}${candidate}`, `${prefix}REDACTED`);
          if (normalizedCandidate !== candidate) {
            replacements.set(`${prefix}${normalizedCandidate}`, `${prefix}REDACTED`);
          }
        }
      }
    }
    index += 1 + arity;
  }

  if (replacements.size === 0) {
    return output;
  }
  let masked = output.replace(/\r\n/g, '\n');
  const sortedTargets = [...replacements.entries()].sort(([a], [b]) => b.length - a.length);
  for (const [target, replacement] of sortedTargets) {
    masked = masked.replaceAll(target, replacement);
  }
  return masked;
}

function getStdoutLinesBeforeEchoOrDebug(stdout: string): string[] {
  const result: string[] = [];
  for (const entry of splitTrimmedLines(stdout)) {
    if (entry.startsWith('Starting: Intent {') || entry === ANDROID_AM_START_DEBUG_LINK_PREAMBLE) {
      break;
    }
    result.push(entry);
  }
  return result;
}

/**
 * Check whether `lines[0..endIndex]` ends with a complete `am start -W` WaitResult block
 * (`Status:` -> optional `LaunchState:`/`Activity:`/`ThisTime:`/`TotalTime:` -> `WaitTime:` ->
 * `Complete`). Runs in O(1) time (at most 7 lines checked backwards) with no multiline regexes.
 */
function matchAndroidWaitResultBlockEndingAt(
  lines: readonly string[],
  endIndex: number
): number | undefined {
  if (endIndex < 2 || lines[endIndex] !== 'Complete') {
    return undefined;
  }
  if (!ANDROID_AM_START_WAIT_TIME_PATTERN.test(lines[endIndex - 1])) {
    return undefined;
  }
  let cursor = endIndex - 2;
  if (cursor >= 0 && ANDROID_AM_START_WAIT_TOTAL_TIME_PATTERN.test(lines[cursor])) {
    cursor--;
  }
  if (cursor >= 0 && ANDROID_AM_START_WAIT_THIS_TIME_PATTERN.test(lines[cursor])) {
    cursor--;
  }
  if (cursor >= 0 && ANDROID_AM_START_WAIT_ACTIVITY_PATTERN.test(lines[cursor])) {
    cursor--;
  }
  if (cursor >= 0 && ANDROID_AM_START_WAIT_LAUNCH_STATE_PATTERN.test(lines[cursor])) {
    cursor--;
  }
  if (cursor >= 0 && ANDROID_AM_START_WAIT_STATUS_PATTERN.test(lines[cursor])) {
    return cursor;
  }
  return undefined;
}

/**
 * Return the `am start -W` stdout lines that belong to incomplete launch attempts so callers only
 * inspect failure diagnostics from attempts that did not finish with a complete `WaitResult` block.
 * Returns an empty array when every requested attempt (`-R`) completed cleanly.
 */
function getIncompleteAndroidWaitLines(
  stdout: string,
  expectedCompletions: number | undefined
): string[] {
  const lines = trimTrailingEmptyLines(splitTrimmedLines(stdout));
  if (lines.length === 0) {
    return [];
  }
  if (expectedCompletions === undefined) {
    return lines;
  }
  if (expectedCompletions <= 1) {
    return matchAndroidWaitResultBlockEndingAt(lines, lines.length - 1) !== undefined ? [] : lines;
  }

  // Split multi-attempt `-W -R <N>` output into one chunk per `Starting: Intent {` echo, ignoring
  // any leading preamble (`--debug-link` or initial `Stopping:`) and any trailing `Stopping:` line
  // emitted right before the next attempt's `Starting: Intent {`.
  const attemptChunks: string[][] = [];
  let currentChunk: string[] | undefined;
  for (const line of lines) {
    if (line.startsWith('Starting: Intent {')) {
      if (currentChunk) {
        attemptChunks.push(stripTrailingStoppingLines(currentChunk));
      }
      currentChunk = [line];
    } else if (currentChunk) {
      currentChunk.push(line);
    }
  }
  if (currentChunk) {
    attemptChunks.push(stripTrailingStoppingLines(currentChunk));
  }

  if (attemptChunks.length === 0) {
    return lines;
  }

  const incompleteChunks = attemptChunks.filter(
    chunk => matchAndroidWaitResultBlockEndingAt(chunk, chunk.length - 1) === undefined
  );
  if (incompleteChunks.length === 0 && attemptChunks.length >= expectedCompletions) {
    return [];
  }
  return incompleteChunks.length > 0 ? incompleteChunks.flat() : lines;
}

function stripTrailingStoppingLines(chunk: readonly string[]): string[] {
  let end = chunk.length;
  while (end > 0 && (chunk[end - 1].length === 0 || chunk[end - 1].startsWith('Stopping: '))) {
    end--;
  }
  return chunk.slice(0, end);
}

/**
 * Parse a Java `Integer.parseInt` decimal integer, including non-ASCII BMP Unicode decimal digits
 * (`\p{Nd}`, such as full-width digits) and signed 32-bit range bounds.
 */
function parseJavaInt(value: string): number | undefined {
  if (value.length === 0) {
    return undefined;
  }
  let negative = false;
  let index = 0;
  if (value[0] === '-') {
    negative = true;
    index = 1;
  } else if (value[0] === '+') {
    index = 1;
  }
  if (index === value.length) {
    return undefined;
  }
  const limit = negative ? 0x80000000 : 0x7fffffff;
  let result = 0;
  for (; index < value.length; index++) {
    const codeUnit = value.charCodeAt(index);
    let digit: number;
    if (codeUnit >= 0x30 && codeUnit <= 0x39) {
      digit = codeUnit - 0x30;
    } else if (/^\p{Nd}$/u.test(value[index])) {
      let blockStart = codeUnit;
      while (blockStart > 0 && /^\p{Nd}$/u.test(String.fromCharCode(blockStart - 1))) {
        blockStart--;
      }
      digit = (codeUnit - blockStart) % 10;
    } else {
      return undefined;
    }
    result = result * 10 + digit;
    if (result > limit) {
      return undefined;
    }
  }
  return negative ? -result : result;
}

function getAndroidLaunchRepeatCount(launchArgs: readonly string[]): number | undefined {
  let repeatCount: number | undefined = 1;
  let index = 0;
  while (index < launchArgs.length) {
    const token = launchArgs[index];
    const arity = ANDROID_AM_START_OPTION_ARITIES.get(token);
    if (arity === undefined) {
      break;
    }
    if (token === '-R' && index + 1 < launchArgs.length) {
      const parsed = parseJavaInt(launchArgs[index + 1]);
      repeatCount = parsed === undefined ? undefined : Math.max(1, parsed);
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
