import { type bunyan } from '@expo/logger';

import { Datadog } from '../../../datadog';
import { type AgentDeviceErrorCodeTag, type AgentDeviceFailingPhaseTag } from '../agentDeviceTrace';
import { reportCommandMetrics } from '../commandMetrics';
import { type DeviceRunSessionEvent } from '../deviceRunSessionEvents';

const logger = { warn: jest.fn() } as unknown as bunyan;

function createEvent(overrides: Partial<DeviceRunSessionEvent> = {}): DeviceRunSessionEvent {
  return {
    v: 1,
    eventId: 'agent-device:session-id:default:1',
    ts: '2026-07-10T12:00:00.000Z',
    producer: 'agent-device',
    type: 'operation.completed',
    outcome: 'failure',
    durationMs: 12,
    summary: 'Finished tap',
    ...overrides,
  };
}

function commandCalls(distribution: jest.SpyInstance): unknown[][] {
  return distribution.mock.calls.filter(([name]) =>
    String(name).startsWith('eas.device_run_session.command.')
  );
}

describe(reportCommandMetrics, () => {
  let distribution: jest.SpyInstance;

  beforeEach(() => {
    distribution = jest.spyOn(Datadog, 'distribution').mockImplementation(() => {});
  });

  afterEach(() => {
    jest.restoreAllMocks();
  });

  it('tags both samples with the out-of-band pair, not with data.trace', () => {
    reportCommandMetrics({
      event: createEvent({
        data: { trace: { errorCode: 'COMMAND_FAILED', failingPhase: 'snapshot_capture' } },
      }),
      platform: 'ios',
      logger,
      failureTags: { errorCode: 'DEVICE_IN_USE', failingPhase: 'retry' },
    });

    const tags = {
      producer: 'agent-device',
      platform: 'ios',
      outcome: 'failure',
      error_code: 'DEVICE_IN_USE',
      failing_phase: 'retry',
    };
    expect(commandCalls(distribution)).toEqual([
      ['eas.device_run_session.command.observed', 1, tags],
      ['eas.device_run_session.command.duration_ms', 12, tags],
    ]);
  });

  it('adds no failure tags without the pair, even when data.trace holds a valid pair', () => {
    reportCommandMetrics({
      event: createEvent({
        data: { trace: { errorCode: 'DEVICE_IN_USE', failingPhase: 'retry' } },
      }),
      platform: 'ios',
      logger,
    });

    const tags = { producer: 'agent-device', platform: 'ios', outcome: 'failure' };
    expect(commandCalls(distribution)).toEqual([
      ['eas.device_run_session.command.observed', 1, tags],
      ['eas.device_run_session.command.duration_ms', 12, tags],
    ]);
  });

  it('checks the pair again against the allowlists', () => {
    reportCommandMetrics({
      event: createEvent(),
      platform: 'android',
      logger,
      failureTags: {
        errorCode: 'MARKER_CODE' as AgentDeviceErrorCodeTag,
        failingPhase: 'MARKER_PHASE' as AgentDeviceFailingPhaseTag,
      },
    });

    expect(JSON.stringify(distribution.mock.calls)).not.toContain('MARKER');
    expect(commandCalls(distribution).map(([, , tags]) => tags)).toEqual([
      expect.objectContaining({ error_code: 'other', failing_phase: 'other' }),
      expect.objectContaining({ error_code: 'other', failing_phase: 'other' }),
    ]);
  });

  it('keeps the Slice 1 tags for successes and other producers, even with a pair', () => {
    const failureTags = { errorCode: 'DEVICE_IN_USE', failingPhase: 'retry' } as const;
    reportCommandMetrics({
      event: createEvent({ outcome: 'success' }),
      platform: 'ios',
      logger,
      failureTags,
    });
    reportCommandMetrics({
      event: createEvent({ producer: 'argent' }),
      platform: 'ios',
      logger,
      failureTags,
    });
    reportCommandMetrics({
      event: createEvent({ producer: 'appium', outcome: undefined }),
      platform: 'ios',
      logger,
    });

    expect(commandCalls(distribution)).toEqual([
      [
        'eas.device_run_session.command.observed',
        1,
        { producer: 'agent-device', platform: 'ios', outcome: 'success' },
      ],
      [
        'eas.device_run_session.command.duration_ms',
        12,
        { producer: 'agent-device', platform: 'ios', outcome: 'success' },
      ],
      [
        'eas.device_run_session.command.observed',
        1,
        { producer: 'argent', platform: 'ios', outcome: 'failure' },
      ],
      [
        'eas.device_run_session.command.duration_ms',
        12,
        { producer: 'argent', platform: 'ios', outcome: 'failure' },
      ],
      [
        'eas.device_run_session.command.observed',
        1,
        { producer: 'appium', platform: 'ios', outcome: 'unknown' },
      ],
      [
        'eas.device_run_session.command.duration_ms',
        12,
        { producer: 'appium', platform: 'ios', outcome: 'unknown' },
      ],
    ]);
  });
});
