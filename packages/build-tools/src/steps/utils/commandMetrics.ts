import { type bunyan } from '@expo/logger';
import { BuildRuntimePlatform } from '@expo/steps';

import { type CustomBuildContext } from '../../customBuildContext';
import { Datadog } from '../../datadog';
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

export type DeviceRunSessionMetricPlatform = 'ios' | 'android' | 'unknown';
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
 */
export function reportCommandMetrics({
  event,
  platform,
  logger,
}: {
  event: DeviceRunSessionEvent;
  platform: DeviceRunSessionMetricPlatform;
  logger: bunyan;
}): void {
  if (event.type !== 'operation.completed' || !COMMAND_PRODUCERS.has(event.producer)) {
    return;
  }
  const tags = {
    producer: event.producer,
    platform,
    outcome: toCommandOutcome(event.outcome),
  };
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
 * event stands for, so an aggregate of 10 connection errors adds 10.
 */
export function reportHealthEventMetric({
  type,
  count,
  platform,
  logger,
}: {
  type: string;
  count: number;
  platform: DeviceRunSessionMetricPlatform;
  logger: bunyan;
}): void {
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
