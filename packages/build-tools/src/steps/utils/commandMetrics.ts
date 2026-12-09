import { type bunyan } from '@expo/logger';
import { BuildRuntimePlatform } from '@expo/steps';

import { type CustomBuildContext } from '../../customBuildContext';
import { Datadog } from '../../datadog';
import {
  type AgentDeviceErrorCodeTag,
  type AgentDeviceFailingPhaseTag,
  toAgentDeviceErrorCodeTag,
  toAgentDeviceFailingPhaseTag,
} from './agentDeviceTrace';
import { type DeviceRunSessionEvent } from './deviceRunSessionEvents';

/**
 * Fleet metrics from session activity (ENG-25354 Layer A and the health events of Layer B). The
 * worker sends them through www, which adds the `expo.www.` prefix.
 *
 * Privacy: every tag is a fixed enum and every value is a number. Never add command text,
 * summaries, IDs, paths or error messages here.
 */
const METRIC_PREFIX = 'eas.device_run_session';

/** Producers whose `operation.completed` records count as commands. */
const COMMAND_PRODUCERS = new Set(['agent-device', 'argent', 'appium']);

/**
 * Every supported health event type (`producer: 'eas'`). The type of a health event is a Datadog
 * tag, so only these values are allowed. Add a new type here before a producer writes it.
 */
export const DEVICE_RUN_SESSION_HEALTH_EVENT_TYPES = [
  'tool.exited',
  'tool.absent',
  'tunnel.local_unhealthy',
  'tunnel.local_recovered',
  'tunnel.reopened',
  'tunnel.connection_errors',
  /** Records that the health event channel or the tunnel dropped, as one aggregate. */
  'health_events.dropped',
  // agent-device daemon diagnostics (daemon.log).
  'agent_device.daemon_fatal',
  'agent_device.rpc_flow_failed',
  'agent_device.metadata_lost',
  'agent_device.png_worker_unavailable',
  'agent_device.shutdown_issue',
  // agent-device shutdown report counters. The value is the number of entries.
  'agent_device.shutdown_orphaned_claims',
  'agent_device.shutdown_unattributable_claims',
  'agent_device.shutdown_pending_releases',
] as const;

export type DeviceRunSessionHealthEventType =
  (typeof DEVICE_RUN_SESSION_HEALTH_EVENT_TYPES)[number];

const HEALTH_EVENT_TYPES: ReadonlySet<string> = new Set(DEVICE_RUN_SESSION_HEALTH_EVENT_TYPES);

export function isDeviceRunSessionHealthEventType(
  value: unknown
): value is DeviceRunSessionHealthEventType {
  return typeof value === 'string' && HEALTH_EVENT_TYPES.has(value);
}

export type DeviceRunSessionMetricPlatform = 'ios' | 'android' | 'unknown';

/**
 * Failure tags of an agent-device command metric. Only the collector's own read of the request
 * trace gives them, out of band from the event; `event.data` is never read for tags.
 */
export type DeviceRunSessionCommandFailureTags = {
  errorCode: AgentDeviceErrorCodeTag;
  failingPhase: AgentDeviceFailingPhaseTag;
};
export type DeviceRunSessionCommandOutcome = 'success' | 'failure' | 'unknown';

/** Device sessions on macOS run iOS simulators, and sessions on Linux run Android emulators. */
export function getDeviceRunSessionMetricPlatform(
  ctx: CustomBuildContext
): DeviceRunSessionMetricPlatform {
  let runtimePlatform: BuildRuntimePlatform | undefined;
  try {
    runtimePlatform = ctx.runtimePlatform;
  } catch {
    return 'unknown';
  }
  switch (runtimePlatform) {
    case BuildRuntimePlatform.DARWIN:
      return 'ios';
    case BuildRuntimePlatform.LINUX:
      return 'android';
    default:
      return 'unknown';
  }
}

/**
 * Reports one accepted session event as a command metric. Only `operation.completed` records of
 * the three tool producers count. The duration is reported only when it is finite and not negative.
 *
 * `failureTags` adds `error_code` and `failing_phase` to both metrics of a failed agent-device
 * command. They come only from this argument (checked again against the allowlists), never from
 * the event, whose `data` can hold an upstream `trace` object.
 */
export function reportCommandMetrics({
  event,
  platform,
  logger,
  failureTags,
}: {
  event: DeviceRunSessionEvent;
  platform: DeviceRunSessionMetricPlatform;
  logger: bunyan;
  failureTags?: DeviceRunSessionCommandFailureTags;
}): void {
  if (event.type !== 'operation.completed' || !COMMAND_PRODUCERS.has(event.producer)) {
    return;
  }
  const outcome = toCommandOutcome(event.outcome);
  const tags: Record<string, string> = {
    producer: event.producer,
    platform,
    outcome,
  };
  if (failureTags && event.producer === 'agent-device' && outcome === 'failure') {
    tags.error_code = toAgentDeviceErrorCodeTag(failureTags.errorCode);
    tags.failing_phase = toAgentDeviceFailingPhaseTag(failureTags.failingPhase);
  }
  reportMetric(logger, 'command.observed', 1, tags);
  if (
    typeof event.durationMs === 'number' &&
    Number.isFinite(event.durationMs) &&
    event.durationMs >= 0
  ) {
    reportMetric(logger, 'command.duration_ms', event.durationMs, tags);
  }
}

/**
 * Reports one health event (`producer: 'eas'`). The value is the number of occurrences the
 * event stands for, so an aggregate of 10 connection errors adds 10. A type that is not in
 * {@link DEVICE_RUN_SESSION_HEALTH_EVENT_TYPES} (possible only through an unchecked cast) is not
 * reported, so it never becomes a tag.
 */
export function reportHealthEventMetric({
  type,
  count,
  platform,
  logger,
}: {
  type: DeviceRunSessionHealthEventType;
  count: number;
  platform: DeviceRunSessionMetricPlatform;
  logger: bunyan;
}): void {
  if (!isDeviceRunSessionHealthEventType(type)) {
    return;
  }
  reportMetric(logger, 'health_event.count', count, { type, platform });
}

/**
 * Reports whether a session event collector could start. Missing command metrics from a session
 * without a collector must not look like a session without failures.
 */
export function reportEventCollectionAvailability({
  producer,
  platform,
  available,
  logger,
}: {
  producer: string;
  platform: DeviceRunSessionMetricPlatform;
  available: boolean;
  logger: bunyan;
}): void {
  reportMetric(logger, 'event_collection.started', 1, {
    producer: COMMAND_PRODUCERS.has(producer) ? producer : 'other',
    platform,
    status: available ? 'available' : 'unavailable',
  });
}

function toCommandOutcome(
  outcome: DeviceRunSessionEvent['outcome']
): DeviceRunSessionCommandOutcome {
  return outcome === 'success' || outcome === 'failure' ? outcome : 'unknown';
}

function reportMetric(
  logger: bunyan,
  name: string,
  value: number,
  tags: Record<string, string>
): void {
  // A metric must never change session event handling.
  try {
    Datadog.distribution(`${METRIC_PREFIX}.${name}`, value, tags);
  } catch (err) {
    logger.warn({ err }, `Could not report the ${name} metric.`);
  }
}
