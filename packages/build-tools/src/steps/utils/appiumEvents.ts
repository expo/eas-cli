import { type bunyan } from '@expo/logger';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { setTimeout as setTimeoutAsync } from 'node:timers/promises';
import { z } from 'zod';

import { type CustomBuildContext } from '../../customBuildContext';
import { turtleFetch } from '../../utils/turtleFetch';
import { humanizeAppiumCommand } from './appiumCommandSummary';
import {
  type DeviceRunSessionEventCollection,
  type DeviceRunSessionEventSource,
  startDeviceRunSessionEventCollectionAsync,
} from './deviceRunSessionEvents';

const APPIUM_REQUEST_TIMEOUT_MS = 10_000;
const POLL_INTERVAL_MS = 1_000;
const GET_LOG_EVENTS_COMMAND = 'getLogEvents';

const AppiumSessionsResponseSchema = z.object({
  value: z.array(z.object({ id: z.string() }).passthrough()),
});

const AppiumCommandSchema = z.object({
  appiumSessionId: z.string(),
  cmd: z.string(),
  startTime: z.number(),
  endTime: z.number(),
});

// Besides `commands`, Appium Event Timings hold driver events, such as XCUITest's `simStarted` and
// `wdaStarted`, each mapped to the times it was logged.
const AppiumEventsResponseSchema = z.object({
  value: z
    .object({
      commands: z.array(AppiumCommandSchema.omit({ appiumSessionId: true })),
    })
    .catchall(z.unknown()),
});

const DriverEventTimestampsSchema = z.array(z.number());

const AppiumStartupRecordSchema = z.object({
  kind: z.literal('startup'),
  appiumSessionId: z.string(),
  steps: z.array(z.object({ name: z.string(), timestamp: z.number() })).min(1),
});

type AppiumCommand = z.infer<typeof AppiumCommandSchema>;
type AppiumStartupRecord = z.infer<typeof AppiumStartupRecordSchema>;

export async function startAppiumEventCollectionAsync({
  ctx,
  deviceRunSessionId,
  appiumUrl,
  logger,
  pollIntervalMs = POLL_INTERVAL_MS,
}: {
  ctx: CustomBuildContext;
  deviceRunSessionId: string;
  appiumUrl: string;
  logger: bunyan;
  pollIntervalMs?: number;
}): Promise<DeviceRunSessionEventCollection> {
  const eventDirectory = await fs.promises.mkdtemp(path.join(os.tmpdir(), 'eas-appium-events-'));
  const eventFile = path.join(eventDirectory, 'commands.ndjson');
  await fs.promises.writeFile(eventFile, '');

  let eventCollection: DeviceRunSessionEventCollection;
  try {
    eventCollection = await startDeviceRunSessionEventCollectionAsync({
      ctx,
      deviceRunSessionId,
      logger,
      pollIntervalMs,
      source: createAppiumEventSource(eventFile),
    });
  } catch (error) {
    await fs.promises.rm(eventDirectory, { recursive: true, force: true });
    throw error;
  }

  const observedCommandKeys = new Set<string>();
  const reportedStartupSessionIds = new Set<string>();
  const controller = new AbortController();
  let didReportCollectionFailure = false;
  const collectSafelyAsync = async (): Promise<void> => {
    try {
      await collectAppiumCommandsAsync({
        appiumUrl,
        eventFile,
        observedCommandKeys,
        reportedStartupSessionIds,
        logger,
      });
      didReportCollectionFailure = false;
    } catch (error) {
      if (!didReportCollectionFailure) {
        didReportCollectionFailure = true;
        logger.warn({ err: error }, 'Could not collect Appium events.');
      }
    }
  };
  const pollingPromise = (async () => {
    while (!controller.signal.aborted) {
      await collectSafelyAsync();
      try {
        await setTimeoutAsync(pollIntervalMs, undefined, { signal: controller.signal });
      } catch (error) {
        if (!controller.signal.aborted) {
          throw error;
        }
      }
    }
  })().catch(error => {
    logger.warn({ err: error }, 'Appium event collection poller failed.');
  });

  return {
    getLastEventObservedAt: eventCollection.getLastEventObservedAt,
    stopAsync: async () => {
      controller.abort();
      await pollingPromise;
      await collectSafelyAsync();
      try {
        await eventCollection.stopAsync();
      } finally {
        await fs.promises.rm(eventDirectory, { recursive: true, force: true });
      }
    },
  };
}

function createAppiumEventSource(eventFile: string): DeviceRunSessionEventSource {
  return {
    producer: 'appium',
    findEventFilesAsync: async () => [eventFile],
    sourceKeyForFile: file => path.basename(file, path.extname(file)),
    parseLine: ({ line, sourceKey, sequenceNumber, deviceRunSessionId }) => {
      if (!line.trim()) {
        return {};
      }
      let parsed: unknown;
      try {
        parsed = JSON.parse(line);
      } catch {
        return { failure: 'invalid-json' };
      }
      const operationId = `${sourceKey}:${sequenceNumber}`;
      const startup = AppiumStartupRecordSchema.safeParse(parsed);
      if (startup.success) {
        const { appiumSessionId, steps } = startup.data;
        const firstTimestamp = steps[0].timestamp;
        const lastTimestamp = steps[steps.length - 1].timestamp;
        return {
          event: {
            v: 1,
            eventId: `appium:${deviceRunSessionId}:${operationId}`,
            ts: new Date(lastTimestamp).toISOString(),
            producer: 'appium',
            type: 'operation.completed',
            operationId,
            durationMs: Math.max(0, lastTimestamp - firstTimestamp),
            summary: 'Prepared the session',
            data: {
              appiumSessionId,
              // Milliseconds from the first driver event, so slow session startup steps show.
              startupSteps: steps.map(({ name, timestamp }) => ({
                name,
                elapsedMs: timestamp - firstTimestamp,
              })),
            },
          },
        };
      }
      const result = AppiumCommandSchema.safeParse(parsed);
      if (!result.success) {
        return { failure: 'invalid-event' };
      }
      const command = result.data;
      return {
        event: {
          v: 1,
          eventId: `appium:${deviceRunSessionId}:${operationId}`,
          ts: new Date(command.endTime).toISOString(),
          producer: 'appium',
          type: 'operation.completed',
          operationId,
          durationMs: Math.max(0, command.endTime - command.startTime),
          summary: humanizeAppiumCommand(command.cmd),
          data: {
            command: command.cmd,
            appiumSessionId: command.appiumSessionId,
          },
        },
      };
    },
  };
}

async function collectAppiumCommandsAsync({
  appiumUrl,
  eventFile,
  observedCommandKeys,
  reportedStartupSessionIds,
  logger,
}: {
  appiumUrl: string;
  eventFile: string;
  observedCommandKeys: Set<string>;
  reportedStartupSessionIds: Set<string>;
  logger: bunyan;
}): Promise<void> {
  const response = await turtleFetch(new URL('appium/sessions', appiumUrl).toString(), 'GET', {
    timeout: APPIUM_REQUEST_TIMEOUT_MS,
    retries: 0,
    logger,
  });
  const sessions = AppiumSessionsResponseSchema.parse(await response.json()).value;
  const newCommands: { key: string; command: AppiumCommand }[] = [];
  const newStartupRecords: AppiumStartupRecord[] = [];
  const pendingCommandKeys = new Set<string>();

  for (const { id: appiumSessionId } of sessions) {
    const eventsResponse = await turtleFetch(
      new URL(`session/${encodeURIComponent(appiumSessionId)}/appium/events`, appiumUrl).toString(),
      'POST',
      {
        json: {},
        timeout: APPIUM_REQUEST_TIMEOUT_MS,
        retries: 0,
        logger,
      }
    );
    const { commands, ...driverEvents } = AppiumEventsResponseSchema.parse(
      await eventsResponse.json()
    ).value;
    // Appium lists a session only after it is created, so its startup events are complete here.
    if (!reportedStartupSessionIds.has(appiumSessionId)) {
      const startupRecord = createStartupRecord(appiumSessionId, driverEvents);
      if (startupRecord) {
        newStartupRecords.push(startupRecord);
      }
    }
    for (const command of commands) {
      const key = [appiumSessionId, command.cmd, command.startTime, command.endTime].join(':');
      if (
        command.cmd === GET_LOG_EVENTS_COMMAND ||
        observedCommandKeys.has(key) ||
        pendingCommandKeys.has(key)
      ) {
        continue;
      }
      pendingCommandKeys.add(key);
      newCommands.push({ key, command: { appiumSessionId, ...command } });
    }
  }

  if (newCommands.length === 0 && newStartupRecords.length === 0) {
    return;
  }
  const records = [...newStartupRecords, ...newCommands.map(({ command }) => command)];
  await fs.promises.appendFile(
    eventFile,
    `${records.map(record => JSON.stringify(record)).join('\n')}\n`
  );
  for (const { key } of newCommands) {
    observedCommandKeys.add(key);
  }
  for (const { appiumSessionId } of newStartupRecords) {
    reportedStartupSessionIds.add(appiumSessionId);
  }
}

function createStartupRecord(
  appiumSessionId: string,
  driverEvents: Record<string, unknown>
): AppiumStartupRecord | undefined {
  const steps: AppiumStartupRecord['steps'] = [];
  for (const [name, value] of Object.entries(driverEvents)) {
    const timestamps = DriverEventTimestampsSchema.safeParse(value);
    if (timestamps.success) {
      for (const timestamp of timestamps.data) {
        steps.push({ name, timestamp });
      }
    }
  }
  if (steps.length === 0) {
    return undefined;
  }
  steps.sort((a, b) => a.timestamp - b.timestamp);
  return { kind: 'startup', appiumSessionId, steps };
}
