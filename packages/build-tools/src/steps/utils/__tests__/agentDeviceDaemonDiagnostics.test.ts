import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

import { Sentry } from '../../../sentry';
import { startDaemonDiagnosticsAsync } from '../agentDeviceDaemonDiagnostics';

jest.unmock('node:fs');
jest.mock('../../../sentry');

let stateDir: string;
const claimedAtMs = Date.parse('2025-01-01');
const ts = new Date(claimedAtMs).toISOString();
const writeHealthEvent = jest.fn();
const reportMetric = jest.fn();
const markers = {
  leaseId: 'private-lease',
  deviceKey: 'private-key',
  session: 'private-session',
  deviceId: 'private-device',
};
beforeEach(async () => {
  jest.clearAllMocks();
  stateDir = await fs.promises.mkdtemp(path.join(os.tmpdir(), 'daemon-diagnostics-'));
});
afterEach(async () => {
  jest.useRealTimers();
  await fs.promises.rm(stateDir, { recursive: true, force: true });
});

function startAsync() {
  return startDaemonDiagnosticsAsync({ stateDir, claimedAtMs, writeHealthEvent, reportMetric });
}

it('emits only allowlisted phases and fields since the warm claim, resetting on truncation', async () => {
  jest.useFakeTimers({ doNotFake: ['nextTick', 'setImmediate'] });
  const special = [
    ['daemon_fatal', 'daemon_fatal', {}, {}],
    [
      'daemon_rpc_request_flow_failed',
      'rpc_flow_failed',
      { code: 'INTERNAL_ERROR' },
      { errorCode: 'INTERNAL_ERROR' },
    ],
    [
      'daemon_rpc_request_flow_failed',
      'rpc_flow_failed',
      { code: markers.session },
      { errorCode: 'other' },
    ],
    ['daemon_metadata_lost', 'metadata_lost', { state: 'absent' }, { lossState: 'absent' }],
    [
      'daemon_metadata_lost',
      'metadata_lost',
      { state: markers.deviceId },
      { lossState: 'unknown' },
    ],
    [
      'png_worker_unavailable',
      'png_worker_unavailable',
      { reason: 'spawn-failed' },
      { reason: 'spawn-failed' },
    ],
    [
      'png_worker_unavailable',
      'png_worker_unavailable',
      { reason: markers.leaseId },
      { reason: 'other' },
    ],
    [
      'daemon_shutdown_requests_abandoned',
      'shutdown_issue',
      { abandoned: 3 },
      { abandonedRequests: 3 },
    ],
  ] as const;
  const shutdown = [
    'daemon_shutdown_platform_owner_failed',
    'daemon_shutdown_device_claim_release_failed',
    'daemon_shutdown_android_snapshot_helper_cleanup_failed',
    'daemon_shutdown_record_failed',
    'daemon_shutdown_lease_release_failed',
    'daemon_shutdown_lease_release_timed_out',
    'daemon_info_removal_declined',
    'daemon_registration_finish_failed',
    'daemon_registration_release_failed',
    'daemon_retirement_release_failed',
  ].map(phase => [phase, 'shutdown_issue', {}, {}] as const);
  const cases = [...special, ...shutdown];
  const log = path.join(stateDir, 'daemon.log');
  const diagnostics = await startAsync();
  const lines = cases.map(([phase, , data]) =>
    JSON.stringify({ ts, phase, ...markers, data: { ...data, ...markers } })
  );
  await fs.promises.writeFile(
    log,
    [
      'raw output',
      'null',
      '[]',
      JSON.stringify({ ts, phase: 'unknown' }),
      JSON.stringify({ ts: '2024-01-01', phase: 'daemon_fatal' }),
      ...lines,
      '',
    ].join('\n')
  );
  diagnostics.startLivePolling();
  jest.advanceTimersByTime(1000);
  await diagnostics.stopPollingAsync();
  expect(writeHealthEvent.mock.calls.map(([event]) => [event.type, event.data])).toEqual(
    cases.map(([phase, type, , data]) => [
      'agent_device.' + type,
      { tool: 'agent-device', diagnosticPhase: phase, ...data },
    ])
  );
  for (const marker of Object.values(markers)) {
    expect(JSON.stringify(writeHealthEvent.mock.calls)).not.toContain(marker);
  }
  await fs.promises.writeFile(log, JSON.stringify({ ts, phase: 'daemon_fatal' }) + '\n');
  await diagnostics.drainAsync();
  expect(reportMetric.mock.calls).toEqual([['agent_device.daemon_fatal', 1]]);
  expect(Sentry.capture).not.toHaveBeenCalled();
});

it('bounds the initial warm read and ignores a JSON-shaped suffix of a partial line', async () => {
  const windowBytes = 2 * 1024 * 1024;
  const line = JSON.stringify({ ts, phase: 'daemon_fatal' }) + '\n';
  const suffix = line + 'x'.repeat(windowBytes - 2 * line.length - 1) + '\n' + line;
  const history = 'x'.repeat(windowBytes * 2);
  await fs.promises.writeFile(path.join(stateDir, 'daemon.log'), history + suffix);
  const allocations = jest.spyOn(Buffer, 'alloc');
  try {
    const diagnostics = await startAsync();
    await diagnostics.stopPollingAsync();
    await diagnostics.drainAsync();
    expect(reportMetric.mock.calls).toEqual([['agent_device.daemon_fatal', 1]]);
    expect(Math.max(...allocations.mock.calls.map(([bytes]) => bytes))).toBeLessThanOrEqual(
      windowBytes
    );
  } finally {
    allocations.mockRestore();
  }
});

const report = {
  claims: { orphaned: [markers], unattributable: [markers, markers] },
  providerReleases: { pending: [markers, markers, markers] },
};
it.each(['unchanged', 'replaced', 'old mtime', 'zero', 'missing', 'malformed'])(
  'handles a %s shutdown report',
  async mode => {
    const file = path.join(stateDir, 'daemon-shutdown.json');
    if (mode !== 'missing') {
      await fs.promises.writeFile(file, JSON.stringify(report));
    }
    const diagnostics = await startAsync();
    await diagnostics.stopPollingAsync();
    if (mode === 'replaced' || mode === 'old mtime') {
      await fs.promises.writeFile(file + '.new', JSON.stringify(report));
      await fs.promises.rename(file + '.new', file);
      if (mode === 'old mtime') {
        await fs.promises.utimes(file, 1, 1);
      }
    } else if (mode === 'zero') {
      await fs.promises.writeFile(
        file,
        JSON.stringify({
          claims: { orphaned: [], unattributable: [] },
          providerReleases: { pending: [] },
        })
      );
    } else if (mode === 'malformed') {
      await fs.promises.writeFile(file, '{');
    }
    await diagnostics.drainAsync();
    expect(reportMetric.mock.calls).toEqual(
      mode === 'replaced'
        ? [
            ['agent_device.shutdown_orphaned_claims', 1],
            ['agent_device.shutdown_unattributable_claims', 2],
            ['agent_device.shutdown_pending_releases', 3],
          ]
        : []
    );
    expect(writeHealthEvent).not.toHaveBeenCalled();
    expect(Sentry.capture).not.toHaveBeenCalled();
  }
);
