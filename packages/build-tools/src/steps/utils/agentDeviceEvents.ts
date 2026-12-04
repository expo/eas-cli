import { type bunyan } from '@expo/logger';
import fs from 'node:fs';
import path from 'node:path';
import { z } from 'zod';

import { type CustomBuildContext } from '../../customBuildContext';
import { readAgentDeviceRequestTraceAsync } from './agentDeviceTrace';
import {
  type DeviceRunSessionEvent,
  type DeviceRunSessionEventCollection,
  type DeviceRunSessionEventParseFailure,
  type DeviceRunSessionEventParseResult,
  startDeviceRunSessionEventCollectionAsync,
} from './deviceRunSessionEvents';

const AGENT_DEVICE_PRODUCER = 'agent-device';

const AGENT_DEVICE_EVENT_KIND_TO_TYPE: Record<string, string> = {
  'request.started': 'operation.started',
  'request.finished': 'operation.completed',
  'action.recorded': 'interaction.recorded',
};

const AgentDeviceEventSchema = z
  .object({
    version: z.number(),
    ts: z.string(),
    session: z.string(),
    kind: z.string(),
    requestId: z.string().optional().catch(undefined),
    command: z.string().optional().catch(undefined),
    status: z.string().optional().catch(undefined),
    summary: z.string().optional().catch(undefined),
    details: z.record(z.string(), z.unknown()).optional().catch(undefined),
  })
  .passthrough();

type AgentDeviceEvent = z.infer<typeof AgentDeviceEventSchema>;

export async function startAgentDeviceEventCollectionAsync({
  ctx,
  deviceRunSessionId,
  sessionStartedAtMs,
  stateDir,
  logger,
  pollIntervalMs,
}: {
  ctx: CustomBuildContext;
  deviceRunSessionId: string;
  sessionStartedAtMs?: number;
  stateDir: string;
  logger: bunyan;
  pollIntervalMs?: number;
}): Promise<DeviceRunSessionEventCollection> {
  return startDeviceRunSessionEventCollectionAsync({
    ctx,
    deviceRunSessionId,
    sessionStartedAtMs,
    logger,
    pollIntervalMs,
    source: {
      producer: AGENT_DEVICE_PRODUCER,
      findEventFilesAsync: () => findAgentDeviceEventFilesAsync(stateDir),
      sourceKeyForFile: eventFile => path.basename(path.dirname(eventFile)),
      // agent-device rotates `events.ndjson` by renaming it to `events.ndjson.1`.
      rotatedFileForEventFile: eventFile => `${eventFile}.1`,
      parseLine: async ({ line, eventFile, sourceKey, sequenceNumber, deviceRunSessionId }) => {
        const { event, failure } = parseAgentDeviceEvent(line);
        if (!event) {
          return { failure };
        }
        const normalizedEvent = normalizeAgentDeviceEvent({
          event,
          sequenceNumber,
          sourceSessionDirectory: sourceKey,
          deviceRunSessionId,
        });
        if (event.kind !== 'request.finished' || event.status !== 'error') {
          return { event: normalizedEvent };
        }
        return await addRequestTraceAsync({
          event,
          normalizedEvent,
          sessionDirectory: path.dirname(eventFile),
        });
      },
    },
  });
}

/**
 * Adds the typed trace summary of a failed request as `data.trace`. Every other field stays as
 * normalized. `data.trace` is set after the upstream `details`, so it replaces an upstream
 * `details.trace` and nothing else. The metric tags go out of band, so a metric never reads them
 * from `data`.
 */
async function addRequestTraceAsync({
  event,
  normalizedEvent,
  sessionDirectory,
}: {
  event: AgentDeviceEvent;
  normalizedEvent: DeviceRunSessionEvent;
  sessionDirectory: string;
}): Promise<DeviceRunSessionEventParseResult> {
  const trace = await readAgentDeviceRequestTraceAsync({
    sessionDirectory,
    requestId: event.requestId,
    eventErrorCode: event.details?.code,
  });
  return {
    event: { ...normalizedEvent, data: { ...normalizedEvent.data, trace } },
    commandMetricTags: { errorCode: trace.errorCode, failingPhase: trace.failingPhase },
  };
}

async function findAgentDeviceEventFilesAsync(stateDir: string): Promise<string[]> {
  const sessionsDir = path.join(stateDir, 'sessions');
  let entries: fs.Dirent[];
  try {
    entries = await fs.promises.readdir(sessionsDir, { withFileTypes: true });
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code === 'ENOENT') {
      return [];
    }
    throw err;
  }

  return entries
    .filter(entry => entry.isDirectory())
    .map(entry => path.join(sessionsDir, entry.name, 'events.ndjson'));
}

type ParsedAgentDeviceEvent = {
  event?: AgentDeviceEvent;
  failure?: DeviceRunSessionEventParseFailure;
};

function parseAgentDeviceEvent(line: string): ParsedAgentDeviceEvent {
  if (!line.trim()) {
    return {};
  }
  try {
    const result = AgentDeviceEventSchema.safeParse(JSON.parse(line));
    return result.success ? { event: result.data } : { failure: 'invalid-event' };
  } catch {
    return { failure: 'invalid-json' };
  }
}

function normalizeAgentDeviceEvent({
  event,
  sequenceNumber,
  sourceSessionDirectory,
  deviceRunSessionId,
}: {
  event: AgentDeviceEvent;
  sequenceNumber: number;
  sourceSessionDirectory: string;
  deviceRunSessionId: string;
}): DeviceRunSessionEvent {
  const type = AGENT_DEVICE_EVENT_KIND_TO_TYPE[event.kind] ?? event.kind;
  const durationMs = event.details?.durationMs;
  const outcome =
    event.status === 'ok' ? 'success' : event.status === 'error' ? 'failure' : undefined;
  const summary =
    event.summary ??
    (event.kind === 'request.started'
      ? `Started ${event.command ?? 'activity'}`
      : event.kind === 'request.finished'
        ? `Finished ${event.command ?? 'activity'}`
        : event.kind === 'action.recorded'
          ? `Recorded ${event.command ?? 'activity'}`
          : `${event.kind}${event.command ? `: ${event.command}` : ''}`);

  return {
    v: 1,
    // Consumers use eventId to deduplicate events across polls. Keep the per-file sequence
    // monotonic across source-file truncations so an ID is never reused during collection.
    eventId: `agent-device:${deviceRunSessionId}:${sourceSessionDirectory}:${sequenceNumber}`,
    ts: event.ts,
    producer: 'agent-device',
    type,
    ...(event.requestId ? { operationId: event.requestId } : {}),
    ...(outcome ? { outcome } : {}),
    ...(typeof durationMs === 'number' ? { durationMs } : {}),
    summary,
    data: {
      ...event.details,
      session: event.session,
      sourceVersion: event.version,
      ...(event.status ? { sourceStatus: event.status } : {}),
    },
  };
}
