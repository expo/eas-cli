import fs from 'node:fs';
import path from 'node:path';

/**
 * Typed summary of the per-request diagnostics trace that agent-device writes for a failed request
 * (`<session directory>/requests/<request ID>.ndjson`).
 *
 * Privacy: trace lines can carry free-form text (messages, stderr, paths, session names, device
 * IDs). Only `level`, `phase`, `durationMs` and `data.code` are read, and only through closed
 * allowlists, so the summary holds enums, numbers and booleans only. Never copy any other trace
 * field.
 */

/** Reads at most this many bytes of a trace: the whole file, or its last 256 KiB. */
export const AGENT_DEVICE_TRACE_MAX_BYTES = 256 * 1024;

/**
 * agent-device `AppError` codes that may become a Datadog tag: the 16 canonical codes and the two
 * noncanonical codes the daemon throws. Any other code becomes `other`.
 */
export const AGENT_DEVICE_ERROR_CODES = [
  'INVALID_ARGS',
  'DEVICE_NOT_FOUND',
  'DEVICE_IN_USE',
  'TOOL_MISSING',
  'APP_NOT_INSTALLED',
  'UNSUPPORTED_PLATFORM',
  'UNSUPPORTED_OPERATION',
  'NOT_IMPLEMENTED',
  'COMMAND_FAILED',
  'SESSION_NOT_FOUND',
  'UNAUTHORIZED',
  'AMBIGUOUS_MATCH',
  'REPLAY_DIVERGENCE',
  'REPAIR_SESSION_EXPIRED',
  'REPAIR_COMMIT_FAILED',
  'UNKNOWN',
  'INTERNAL_ERROR',
  'NO_ACTIVE_SESSION',
] as const;

/** Trace phases that may become a Datadog tag or a key of `phaseDurationsMs`. */
export const AGENT_DEVICE_TRACE_PHASES = [
  // Request and generic phases
  'request_start',
  'request_failed',
  'request_binding_cleanup_failed',
  'retry',
  'exec_command',
  'resolve_target_device',
  'open_timing',
  'prepare_resolve_device',
  'prepare_admit_runtime',
  'prepare_apple_runner',
  'snapshot_capture',
  // iOS runner and Apple phases
  'ios_runner_command_send',
  'ios_runner_readiness_preflight',
  'ios_runner_canceled_command_drain',
  'ios_runner_session_startup',
  'ios_runner_command_status_recovery_failed',
  'ios_runner_detached_start_failed',
  'ios_runner_output_failed',
  'ios_runner_session_invalidated',
  'ios_runner_recycle_budget_exhausted',
  'ios.snapshot-source.acquire',
  'ios.snapshot-source.prepare',
  'ios.snapshot-source.present',
  'ios_launch_confirmation_unanswered',
  // Android helper and runtime phases
  'android_snapshot_helper_session_capture',
  'android_snapshot_helper_capture',
  'android_snapshot_helper_install',
  'android_snapshot_helper_failed',
  'android_snapshot_helper_unavailable',
  'android_snapshot_helper_session_start_failed',
  'android_touch_helper_gesture',
  'android_fill_verification_unconfirmed',
  // Claim and teardown phases
  'device_claim_conflict',
  'session_close_cleanup_failed',
  'session_teardown_cleanup_failed',
] as const;

export type AgentDeviceErrorCode = (typeof AGENT_DEVICE_ERROR_CODES)[number];
export type AgentDeviceTracePhase = (typeof AGENT_DEVICE_TRACE_PHASES)[number];
export type AgentDeviceErrorCodeTag = AgentDeviceErrorCode | 'other';
/** `none` means that no trace could be read. */
export type AgentDeviceFailingPhaseTag = AgentDeviceTracePhase | 'other' | 'none';
export type AgentDevicePhaseDurationKey = AgentDeviceTracePhase | 'other';

export type AgentDeviceRequestTrace = {
  errorCode: AgentDeviceErrorCodeTag;
  failingPhase: AgentDeviceFailingPhaseTag;
  /** Summed durations of timed phases. Phases outside the allowlist are summed under `other`. */
  phaseDurationsMs: Partial<Record<AgentDevicePhaseDurationKey, number>>;
  retryAttempts: number;
  hasRetry: boolean;
  canceledDrain: boolean;
  runnerRoundTrips: number;
  traceTruncated: boolean;
};

const ERROR_CODES: ReadonlySet<string> = new Set(AGENT_DEVICE_ERROR_CODES);
const TRACE_PHASES: ReadonlySet<string> = new Set(AGENT_DEVICE_TRACE_PHASES);
/** Phases that wrap or journal a failure. They never name the phase that failed. */
const TERMINAL_WRAPPER_PHASES: ReadonlySet<string> = new Set([
  'request_failed',
  'request_binding_cleanup_failed',
  'session_event_log_write_failed',
]);
const MAX_REQUEST_ID_LENGTH = 200;
const NEWLINE = 0x0a;

export function toAgentDeviceErrorCodeTag(value: unknown): AgentDeviceErrorCodeTag {
  return typeof value === 'string' && ERROR_CODES.has(value)
    ? (value as AgentDeviceErrorCode)
    : 'other';
}

export function toAgentDeviceFailingPhaseTag(value: unknown): AgentDeviceFailingPhaseTag {
  if (value === 'none') {
    return 'none';
  }
  return typeof value === 'string' && TRACE_PHASES.has(value)
    ? (value as AgentDeviceTracePhase)
    : 'other';
}

/**
 * A request ID is used as a file name only when it cannot leave the `requests` directory: not
 * empty, no path separator, no `..` and no NUL character.
 */
export function isSafeAgentDeviceRequestId(requestId: unknown): requestId is string {
  return (
    typeof requestId === 'string' &&
    requestId.length > 0 &&
    requestId.length <= MAX_REQUEST_ID_LENGTH &&
    requestId !== '.' &&
    !requestId.includes('..') &&
    !requestId.includes('/') &&
    !requestId.includes('\\') &&
    !requestId.includes('\0')
  );
}

/**
 * Reads and summarizes the trace of one failed request. It never throws: an unsafe request ID or
 * a trace that cannot be read (missing because of a race or an older agent-device version) gives
 * a summary with `failingPhase: 'none'`.
 *
 * `eventErrorCode` is the `details.code` of the `request.finished` record. It wins over the code
 * in the trace, because a thrown error can write a `request_failed` line without a code.
 */
export async function readAgentDeviceRequestTraceAsync({
  sessionDirectory,
  requestId,
  eventErrorCode,
}: {
  sessionDirectory: string;
  requestId: unknown;
  eventErrorCode?: unknown;
}): Promise<AgentDeviceRequestTrace> {
  if (!isSafeAgentDeviceRequestId(requestId)) {
    return createMissingAgentDeviceRequestTrace(eventErrorCode);
  }
  const requestsDirectory = path.join(sessionDirectory, 'requests');
  const traceFile = path.join(requestsDirectory, `${requestId}.ndjson`);
  if (path.dirname(traceFile) !== requestsDirectory) {
    return createMissingAgentDeviceRequestTrace(eventErrorCode);
  }
  let tail: { text: string; truncated: boolean };
  try {
    tail = await readBoundedTailAsync(traceFile, AGENT_DEVICE_TRACE_MAX_BYTES);
  } catch {
    // Fail open: a missing or unreadable trace is expected for older versions and races.
    return createMissingAgentDeviceRequestTrace(eventErrorCode);
  }
  return parseAgentDeviceRequestTrace(tail.text, { truncated: tail.truncated, eventErrorCode });
}

export function createMissingAgentDeviceRequestTrace(
  eventErrorCode?: unknown
): AgentDeviceRequestTrace {
  return {
    errorCode: toAgentDeviceErrorCodeTag(eventErrorCode),
    failingPhase: 'none',
    phaseDurationsMs: {},
    retryAttempts: 0,
    hasRetry: false,
    canceledDrain: false,
    runnerRoundTrips: 0,
    traceTruncated: false,
  };
}

type TraceLine = {
  level?: string;
  phase?: string;
  durationMs?: number;
  code?: string;
};

/**
 * Summarizes trace text (NDJSON). Lines that are not JSON objects are skipped. The failing phase
 * is the last error line that is not a terminal wrapper, else the last such warning line, else the
 * last such timed line; a trace with only wrapper lines fails in `request_failed`.
 */
export function parseAgentDeviceRequestTrace(
  text: string,
  { truncated = false, eventErrorCode }: { truncated?: boolean; eventErrorCode?: unknown } = {}
): AgentDeviceRequestTrace {
  const lines: TraceLine[] = [];
  for (const rawLine of text.split('\n')) {
    const line = parseTraceLine(rawLine);
    if (line) {
      lines.push(line);
    }
  }
  if (lines.length === 0) {
    return { ...createMissingAgentDeviceRequestTrace(eventErrorCode), traceTruncated: truncated };
  }

  const phaseDurationsMs: Partial<Record<AgentDevicePhaseDurationKey, number>> = {};
  let retryAttempts = 0;
  let canceledDrain = false;
  let runnerRoundTrips = 0;
  let traceErrorCode: string | undefined;
  for (const line of lines) {
    if (line.durationMs !== undefined) {
      const key: AgentDevicePhaseDurationKey =
        line.phase !== undefined && TRACE_PHASES.has(line.phase)
          ? (line.phase as AgentDeviceTracePhase)
          : 'other';
      const sum = (phaseDurationsMs[key] ?? 0) + line.durationMs;
      phaseDurationsMs[key] = Number.isFinite(sum) ? sum : Number.MAX_SAFE_INTEGER;
    }
    if (line.phase === 'retry') {
      retryAttempts += 1;
    } else if (line.phase === 'ios_runner_canceled_command_drain') {
      canceledDrain = true;
    } else if (line.phase === 'ios_runner_command_send') {
      runnerRoundTrips += 1;
    }
    if (line.code !== undefined && (line.level === 'error' || line.phase === 'request_failed')) {
      traceErrorCode = line.code;
    }
  }

  return {
    errorCode: toAgentDeviceErrorCodeTag(
      typeof eventErrorCode === 'string' ? eventErrorCode : traceErrorCode
    ),
    failingPhase: toAgentDeviceFailingPhaseTag(findFailingPhase(lines)),
    phaseDurationsMs,
    retryAttempts,
    hasRetry: retryAttempts > 0,
    canceledDrain,
    runnerRoundTrips,
    traceTruncated: truncated,
  };
}

function findFailingPhase(lines: TraceLine[]): string | undefined {
  const candidates = lines.filter(
    line => line.phase !== undefined && !TERMINAL_WRAPPER_PHASES.has(line.phase)
  );
  const reversed = [...candidates].reverse();
  const pick =
    reversed.find(line => line.level === 'error') ??
    reversed.find(line => line.level === 'warn') ??
    reversed.find(line => line.durationMs !== undefined);
  if (pick) {
    return pick.phase;
  }
  if (lines.some(line => line.phase === 'request_failed')) {
    return 'request_failed';
  }
  // A trace without any usable line still exists, so it is not `none`.
  return 'other';
}

function parseTraceLine(rawLine: string): TraceLine | undefined {
  if (!rawLine.trim()) {
    return undefined;
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(rawLine);
  } catch {
    return undefined;
  }
  if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) {
    return undefined;
  }
  const record = parsed as Record<string, unknown>;
  const data = record.data;
  const code =
    typeof data === 'object' && data !== null && !Array.isArray(data)
      ? (data as Record<string, unknown>).code
      : undefined;
  return {
    ...(typeof record.level === 'string' ? { level: record.level } : {}),
    ...(typeof record.phase === 'string' ? { phase: record.phase } : {}),
    ...(typeof record.durationMs === 'number' &&
    Number.isFinite(record.durationMs) &&
    record.durationMs >= 0
      ? { durationMs: record.durationMs }
      : {}),
    ...(typeof code === 'string' ? { code } : {}),
  };
}

/**
 * Reads the whole file when it is at most `maxBytes`, else only its last `maxBytes` with
 * positioned reads, and drops the first, partial line of a tail. Never reads the whole of a larger
 * file. Symbolic links are not followed.
 */
async function readBoundedTailAsync(
  filePath: string,
  maxBytes: number
): Promise<{ text: string; truncated: boolean }> {
  const handle = await fs.promises.open(
    filePath,
    fs.constants.O_RDONLY | (fs.constants.O_NOFOLLOW ?? 0)
  );
  try {
    const stats = await handle.stat();
    if (!stats.isFile()) {
      throw new Error('The request trace is not a regular file.');
    }
    const start = Math.max(0, stats.size - maxBytes);
    const length = stats.size - start;
    const buffer = Buffer.alloc(length);
    let bytesReadTotal = 0;
    while (bytesReadTotal < length) {
      const { bytesRead } = await handle.read(
        buffer,
        bytesReadTotal,
        length - bytesReadTotal,
        start + bytesReadTotal
      );
      if (bytesRead === 0) {
        break;
      }
      bytesReadTotal += bytesRead;
    }
    let content = buffer.subarray(0, bytesReadTotal);
    const truncated = start > 0;
    if (truncated) {
      const firstNewline = content.indexOf(NEWLINE);
      content =
        firstNewline === -1 ? content.subarray(content.length) : content.subarray(firstNewline + 1);
    }
    return { text: content.toString('utf8'), truncated };
  } finally {
    await handle.close();
  }
}
