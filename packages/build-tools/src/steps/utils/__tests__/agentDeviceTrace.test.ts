import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

import {
  AGENT_DEVICE_TRACE_MAX_BYTES,
  isSafeAgentDeviceRequestId,
  parseAgentDeviceRequestTrace,
  readAgentDeviceRequestTraceAsync,
} from '../agentDeviceTrace';

// Real files: symbolic links and positioned reads behave as on a worker.
jest.unmock('fs');
jest.unmock('node:fs');
jest.unmock('fs/promises');
jest.unmock('node:fs/promises');

/** A failed iOS tap: two runner round trips around one retry, a canceled drain, then a timeout. */
const IOS_TRACE = [
  {
    ts: '2026-07-10T12:00:00.000Z',
    level: 'info',
    phase: 'request_start',
    session: 'default',
    requestId: 'request-1',
    command: 'tap',
    data: { platform: 'ios' },
  },
  { level: 'debug', phase: 'resolve_target_device', durationMs: 12 },
  { level: 'info', phase: 'ios_runner_readiness_preflight', durationMs: 80 },
  { level: 'info', phase: 'ios_runner_command_send', durationMs: 180, data: { command: 'tap' } },
  { level: 'warn', phase: 'retry', data: { attempt: 1, message: 'Runner busy, retrying' } },
  { level: 'info', phase: 'ios_runner_command_send', durationMs: 200 },
  { level: 'warn', phase: 'ios_runner_canceled_command_drain', durationMs: 5 },
  {
    level: 'error',
    phase: 'ios_runner_command_send',
    durationMs: 30_000,
    data: { code: 'COMMAND_FAILED', message: 'The runner did not answer in time' },
  },
  {
    level: 'error',
    phase: 'request_failed',
    data: { code: 'COMMAND_FAILED', message: 'The runner did not answer in time' },
  },
];

/** A failed Android snapshot: a thrown error, so the final request_failed line has no code. */
const ANDROID_TRACE = [
  { level: 'info', phase: 'request_start', command: 'snapshot' },
  { level: 'debug', phase: 'prepare_resolve_device', durationMs: 40 },
  { level: 'info', phase: 'android_snapshot_helper_install', durationMs: 900 },
  {
    level: 'warn',
    phase: 'android_snapshot_helper_capture',
    durationMs: 5_000,
    data: { message: 'Capture was slow' },
  },
  { level: 'info', phase: 'android_new_upstream_phase', durationMs: 7 },
  { level: 'info', phase: 'another_new_upstream_phase', durationMs: 3 },
  {
    level: 'error',
    phase: 'android_snapshot_helper_failed',
    data: { code: 'INTERNAL_ERROR', error: 'The helper exited' },
  },
  { level: 'error', phase: 'request_failed', data: { error: 'The helper exited' } },
];

function toNdjson(lines: unknown[]): string {
  return lines.map(line => `${JSON.stringify(line)}\n`).join('');
}

describe(parseAgentDeviceRequestTrace, () => {
  it('summarizes a realistic iOS trace', () => {
    expect(parseAgentDeviceRequestTrace(toNdjson(IOS_TRACE))).toEqual({
      errorCode: 'COMMAND_FAILED',
      failingPhase: 'ios_runner_command_send',
      phaseDurationsMs: {
        resolve_target_device: 12,
        ios_runner_readiness_preflight: 80,
        ios_runner_command_send: 30_380,
        ios_runner_canceled_command_drain: 5,
      },
      retryAttempts: 1,
      hasRetry: true,
      canceledDrain: true,
      runnerRoundTrips: 3,
      traceTruncated: false,
    });
  });

  it('summarizes a realistic Android trace and sums unknown phases under other', () => {
    expect(parseAgentDeviceRequestTrace(toNdjson(ANDROID_TRACE))).toEqual({
      errorCode: 'INTERNAL_ERROR',
      failingPhase: 'android_snapshot_helper_failed',
      phaseDurationsMs: {
        prepare_resolve_device: 40,
        android_snapshot_helper_install: 900,
        android_snapshot_helper_capture: 5_000,
        other: 10,
      },
      retryAttempts: 0,
      hasRetry: false,
      canceledDrain: false,
      runnerRoundTrips: 0,
      traceTruncated: false,
    });
  });

  it('maps an unknown code and an unknown failing phase to other', () => {
    const trace = parseAgentDeviceRequestTrace(
      toNdjson([
        { level: 'info', phase: 'request_start' },
        { level: 'error', phase: 'brand_new_phase', data: { code: 'BRAND_NEW_CODE' } },
        { level: 'error', phase: 'request_failed', data: { code: 'BRAND_NEW_CODE' } },
      ])
    );

    expect(trace.errorCode).toBe('other');
    expect(trace.failingPhase).toBe('other');
  });

  it.each(['INTERNAL_ERROR', 'NO_ACTIVE_SESSION'])('keeps the noncanonical code %s', code => {
    const trace = parseAgentDeviceRequestTrace(
      toNdjson([{ level: 'error', phase: 'request_failed', data: { code } }])
    );

    expect(trace.errorCode).toBe(code);
    expect(trace.failingPhase).toBe('request_failed');
  });

  it('prefers the code of the request.finished record over the code in the trace', () => {
    expect(
      parseAgentDeviceRequestTrace(toNdjson(IOS_TRACE), { eventErrorCode: 'DEVICE_IN_USE' })
        .errorCode
    ).toBe('DEVICE_IN_USE');
    expect(
      parseAgentDeviceRequestTrace(toNdjson(IOS_TRACE), { eventErrorCode: 'NEW_CODE' }).errorCode
    ).toBe('other');
  });

  it('falls back to the last warning, then the last timed phase', () => {
    expect(
      parseAgentDeviceRequestTrace(
        toNdjson([
          { level: 'warn', phase: 'snapshot_capture' },
          { level: 'info', phase: 'open_timing', durationMs: 4 },
          { level: 'error', phase: 'request_failed' },
        ])
      ).failingPhase
    ).toBe('snapshot_capture');
    expect(
      parseAgentDeviceRequestTrace(
        toNdjson([
          { level: 'info', phase: 'prepare_admit_runtime', durationMs: 4 },
          { level: 'info', phase: 'request_start' },
          { level: 'error', phase: 'request_failed' },
        ])
      ).failingPhase
    ).toBe('prepare_admit_runtime');
  });

  it('skips lines that are not JSON objects and ignores invalid durations', () => {
    const trace = parseAgentDeviceRequestTrace(
      [
        'not json',
        '[1,2]',
        'null',
        JSON.stringify({ level: 'info', phase: 'snapshot_capture', durationMs: -5 }),
        JSON.stringify({ level: 'info', phase: 'open_timing', durationMs: 'slow' }),
        JSON.stringify({ level: 'error', phase: 'retry', durationMs: 3 }),
      ].join('\n')
    );

    expect(trace.phaseDurationsMs).toEqual({ retry: 3 });
    expect(trace.failingPhase).toBe('retry');
  });

  it('gives none for an empty trace', () => {
    expect(parseAgentDeviceRequestTrace('').failingPhase).toBe('none');
  });
});

describe(readAgentDeviceRequestTraceAsync, () => {
  let sessionDirectory: string;
  let requestsDirectory: string;

  beforeEach(async () => {
    sessionDirectory = await fs.promises.mkdtemp(path.join(os.tmpdir(), 'agent-device-trace-'));
    requestsDirectory = path.join(sessionDirectory, 'requests');
    await fs.promises.mkdir(requestsDirectory);
  });

  afterEach(async () => {
    jest.restoreAllMocks();
    await fs.promises.rm(sessionDirectory, { recursive: true, force: true });
  });

  it('reads the trace of the request', async () => {
    await fs.promises.writeFile(
      path.join(requestsDirectory, 'request-1.ndjson'),
      toNdjson(IOS_TRACE)
    );

    await expect(
      readAgentDeviceRequestTraceAsync({ sessionDirectory, requestId: 'request-1' })
    ).resolves.toMatchObject({
      errorCode: 'COMMAND_FAILED',
      failingPhase: 'ios_runner_command_send',
      traceTruncated: false,
    });
  });

  it('gives none, with the code of the record, when the trace does not exist', async () => {
    await expect(
      readAgentDeviceRequestTraceAsync({
        sessionDirectory,
        requestId: 'missing-request',
        eventErrorCode: 'APP_NOT_INSTALLED',
      })
    ).resolves.toEqual({
      errorCode: 'APP_NOT_INSTALLED',
      failingPhase: 'none',
      phaseDurationsMs: {},
      retryAttempts: 0,
      hasRetry: false,
      canceledDrain: false,
      runnerRoundTrips: 0,
      traceTruncated: false,
    });
  });

  it.each([
    ['a parent directory', '../outside'],
    ['a nested path', 'nested/request'],
    ['a backslash', 'nested\\request'],
    ['two dots', '..'],
    ['one dot', '.'],
    ['an empty string', ''],
    ['a NUL character', 'request\0'],
    ['a number', 7],
    ['no value', undefined],
  ])('reads nothing for a request ID with %s', async (_, requestId) => {
    // A file that a traversal would reach. Reading it would give a failing phase.
    await fs.promises.writeFile(path.join(sessionDirectory, 'outside.ndjson'), toNdjson(IOS_TRACE));
    await fs.promises.mkdir(path.join(requestsDirectory, 'nested'));
    await fs.promises.writeFile(
      path.join(requestsDirectory, 'nested', 'request.ndjson'),
      toNdjson(IOS_TRACE)
    );
    const open = jest.spyOn(fs.promises, 'open');

    const trace = await readAgentDeviceRequestTraceAsync({ sessionDirectory, requestId });

    expect(trace.failingPhase).toBe('none');
    expect(open).not.toHaveBeenCalled();
  });

  it('does not follow a symbolic link', async () => {
    const outside = path.join(sessionDirectory, 'outside.ndjson');
    await fs.promises.writeFile(outside, toNdjson(IOS_TRACE));
    await fs.promises.symlink(outside, path.join(requestsDirectory, 'linked.ndjson'));

    const trace = await readAgentDeviceRequestTraceAsync({ sessionDirectory, requestId: 'linked' });

    expect(trace.failingPhase).toBe('none');
  });

  it('reads at most the last 256 KiB of a large trace, with positioned reads', async () => {
    const filler = JSON.stringify({
      level: 'info',
      phase: 'exec_command',
      durationMs: 1,
      data: { message: 'x'.repeat(300) },
    });
    const head = `${filler}\n`.repeat(Math.ceil((320 * 1024) / (filler.length + 1)));
    const tail = toNdjson([
      { level: 'error', phase: 'ios_runner_readiness_preflight', data: { code: 'TOOL_MISSING' } },
      { level: 'error', phase: 'request_failed', data: { code: 'TOOL_MISSING' } },
    ]);
    const content = Buffer.from(`${head}${tail}`);
    expect(content.length).toBeGreaterThan(300 * 1024);
    // The tail starts inside a line, so the first line of the tail is partial.
    expect(content[content.length - AGENT_DEVICE_TRACE_MAX_BYTES - 1]).not.toBe(0x0a);
    const traceFile = path.join(requestsDirectory, 'large-request.ndjson');
    await fs.promises.writeFile(traceFile, content);

    const reads: { length: number; position: number | null | undefined; bytesRead: number }[] = [];
    const readFile = jest.spyOn(fs.promises, 'readFile');
    const readFileSync = jest.spyOn(fs, 'readFileSync');
    const handleReadFiles: jest.SpyInstance[] = [];
    const realOpen = fs.promises.open.bind(fs.promises);
    jest.spyOn(fs.promises, 'open').mockImplementation(async (...args) => {
      const handle = await realOpen(...args);
      const realRead = handle.read.bind(handle) as (
        buffer: Uint8Array,
        offset: number,
        length: number,
        position: number
      ) => Promise<fs.promises.FileReadResult<Uint8Array>>;
      jest.spyOn(handle, 'read').mockImplementation((async (
        buffer: Uint8Array,
        offset: number,
        length: number,
        position: number
      ) => {
        const result = await realRead(buffer, offset, length, position);
        reads.push({ length, position, bytesRead: result.bytesRead });
        return result;
      }) as never);
      handleReadFiles.push(jest.spyOn(handle, 'readFile'));
      return handle;
    });

    const trace = await readAgentDeviceRequestTraceAsync({
      sessionDirectory,
      requestId: 'large-request',
    });

    expect(trace).toMatchObject({
      errorCode: 'TOOL_MISSING',
      failingPhase: 'ios_runner_readiness_preflight',
      traceTruncated: true,
    });
    expect(reads.length).toBeGreaterThan(0);
    const requested = reads.reduce((sum, read) => sum + read.length, 0);
    const read = reads.reduce((sum, read) => sum + read.bytesRead, 0);
    expect(requested).toBeLessThanOrEqual(AGENT_DEVICE_TRACE_MAX_BYTES);
    expect(read).toBeLessThanOrEqual(AGENT_DEVICE_TRACE_MAX_BYTES);
    for (const { length, position } of reads) {
      expect(length).toBeLessThan(content.length);
      expect(position).toBeGreaterThanOrEqual(content.length - AGENT_DEVICE_TRACE_MAX_BYTES);
    }
    expect(readFile).not.toHaveBeenCalled();
    expect(readFileSync).not.toHaveBeenCalled();
    for (const handleReadFile of handleReadFiles) {
      expect(handleReadFile).not.toHaveBeenCalled();
    }
  });
});

describe(isSafeAgentDeviceRequestId, () => {
  it('accepts a request ID that stays a file name', () => {
    expect(isSafeAgentDeviceRequestId('req_1.a-B')).toBe(true);
    expect(isSafeAgentDeviceRequestId('a..b')).toBe(false);
    expect(isSafeAgentDeviceRequestId('x'.repeat(201))).toBe(false);
  });
});
