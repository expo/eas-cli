import fs from 'node:fs';
import path from 'node:path';

import { toAgentDeviceErrorCodeTag } from './agentDeviceTrace';
import type { DeviceRunSessionHealthEventType } from './commandMetrics';
import type { DeviceRunSessionHealthEventInput } from './deviceRunSessionEvents';
import { createNdjsonTailCursor, readNdjsonTailAsync } from './ndjsonTail';

const WARM_LOG_WINDOW_BYTES = 2 * 1024 * 1024;

const shutdownPhases = new Set([
  'daemon_shutdown_requests_abandoned',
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
]);

function record(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function parseDiagnostic(
  line: string,
  claimedAtMs?: number
): DeviceRunSessionHealthEventInput | undefined {
  let input: unknown;
  try {
    input = JSON.parse(line);
  } catch {
    return;
  }
  if (!record(input) || typeof input.phase !== 'string') {
    return;
  }
  const time = typeof input.ts === 'string' ? Date.parse(input.ts) : NaN;
  if (claimedAtMs !== undefined && !(time >= claimedAtMs)) {
    return;
  }
  const phase = input.phase;
  const data = record(input.data) ? input.data : {};
  const fields: Record<string, string | number> = { tool: 'agent-device', diagnosticPhase: phase };
  let type: DeviceRunSessionHealthEventType;
  let summary: string;
  switch (phase) {
    case 'daemon_fatal':
      type = 'agent_device.daemon_fatal';
      summary = 'The agent-device daemon encountered a fatal error.';
      break;
    case 'daemon_rpc_request_flow_failed':
      type = 'agent_device.rpc_flow_failed';
      summary = 'An agent-device RPC request failed outside request handling.';
      fields.errorCode = toAgentDeviceErrorCodeTag(data.code);
      break;
    case 'daemon_metadata_lost':
      type = 'agent_device.metadata_lost';
      summary = 'The agent-device daemon lost its registration metadata.';
      fields.lossState =
        data.state === 'replaced' || data.state === 'absent' ? data.state : 'unknown';
      break;
    case 'png_worker_unavailable':
      type = 'agent_device.png_worker_unavailable';
      summary = 'The agent-device PNG worker became unavailable.';
      fields.reason =
        typeof data.reason === 'string' &&
        ['entry-not-found', 'spawn-failed', 'worker-error', 'worker-exited'].includes(data.reason)
          ? data.reason
          : 'other';
      break;
    default:
      if (!shutdownPhases.has(phase)) {
        return;
      }
      type = 'agent_device.shutdown_issue';
      summary = 'The agent-device daemon reported a shutdown issue.';
      if (
        phase === 'daemon_shutdown_requests_abandoned' &&
        typeof data.abandoned === 'number' &&
        Number.isSafeInteger(data.abandoned) &&
        data.abandoned >= 0
      ) {
        fields.abandonedRequests = data.abandoned;
      }
  }
  return {
    type,
    summary,
    data: fields,
    observedAt: Number.isFinite(time) ? new Date(time) : undefined,
  };
}

export async function startDaemonDiagnosticsAsync({
  stateDir,
  claimedAtMs,
  writeHealthEvent,
  reportMetric,
}: {
  stateDir: string;
  claimedAtMs?: number;
  writeHealthEvent: (event: DeviceRunSessionHealthEventInput) => void;
  reportMetric: (type: DeviceRunSessionHealthEventType, count: number) => void;
}) {
  const startedAt = claimedAtMs ?? Date.now();
  const reportPath = path.join(stateDir, 'daemon-shutdown.json');
  const baseline = await fs.promises
    .stat(reportPath)
    .catch((err: NodeJS.ErrnoException) => (err.code === 'ENOENT' ? undefined : null));
  let cursor = createNdjsonTailCursor();
  const logPath = path.join(stateDir, 'daemon.log');
  let skipPartialLine = false;
  if (claimedAtMs !== undefined) {
    const stat = await fs.promises.stat(logPath).catch(() => undefined);
    if (stat && stat.size > WARM_LOG_WINDOW_BYTES) {
      cursor = { ino: stat.ino, offset: stat.size - WARM_LOG_WINDOW_BYTES };
      skipPartialLine = true;
    }
  }
  async function readAsync(emit: typeof writeHealthEvent) {
    const tail = await readNdjsonTailAsync({
      filePath: logPath,
      cursor,
    }).catch(() => undefined);
    if (!tail) {
      return;
    }
    cursor = tail.cursor;
    if (skipPartialLine) {
      if (tail.rotated || tail.truncated) {
        skipPartialLine = false;
      } else if (tail.lines.length) {
        tail.lines.shift();
        skipPartialLine = false;
      }
    }
    for (const line of tail.lines) {
      const event = parseDiagnostic(line, claimedAtMs);
      if (event) {
        emit(event);
      }
    }
  }
  let pending: Promise<void> | undefined;
  let timer: NodeJS.Timeout | undefined;
  return {
    startLivePolling() {
      timer ??= setInterval(() => {
        pending ??= readAsync(writeHealthEvent).finally(() => {
          pending = undefined;
        });
      }, 1000);
    },
    async stopPollingAsync() {
      clearInterval(timer);
      await pending;
    },
    async drainAsync() {
      // Normal completion awaits this before flushing metrics. External abort can flush first.
      await readAsync(event => reportMetric(event.type, 1));
      if (baseline === null) {
        return;
      }
      const handle = await fs.promises.open(reportPath, 'r').catch(() => undefined);
      if (!handle) {
        return;
      }
      try {
        const stat = await handle.stat();
        if (
          stat.mtimeMs < startedAt ||
          (baseline &&
            baseline.ino === stat.ino &&
            baseline.size === stat.size &&
            baseline.mtimeMs === stat.mtimeMs)
        ) {
          return;
        }
        const report: unknown = JSON.parse(await handle.readFile('utf8'));
        if (!record(report) || !record(report.claims) || !record(report.providerReleases)) {
          return;
        }
        const { orphaned, unattributable } = report.claims;
        const { pending } = report.providerReleases;
        if (!Array.isArray(orphaned) || !Array.isArray(unattributable) || !Array.isArray(pending)) {
          return;
        }
        if (orphaned.length) {
          reportMetric('agent_device.shutdown_orphaned_claims', orphaned.length);
        }
        if (unattributable.length) {
          reportMetric('agent_device.shutdown_unattributable_claims', unattributable.length);
        }
        if (pending.length) {
          reportMetric('agent_device.shutdown_pending_releases', pending.length);
        }
      } catch {
        // Older daemons and interrupted shutdowns may leave an unreadable report.
      } finally {
        await handle.close();
      }
    },
  };
}
