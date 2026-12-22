import {
  getMockWorkflowRunFragment,
  getMockWorkflowRunWithJobsFragment,
} from '../../../__tests__/commands/utils';
import {
  WorkflowJobStatus,
  WorkflowRunStatus,
  WorkflowRunTriggerEventType,
} from '../../../graphql/generated';
import { groupLogLinesIntoSteps, parseLogLines } from '../../logs/parseLogs';
import { JobLogs, RawLogLine } from '../../logs/types';
import {
  choiceFromWorkflowRun,
  computeTriggerInfoForWorkflowRun,
  formatActiveWorkflowRun,
  formatFailedWorkflowRun,
  processWorkflowRuns,
} from '../utils';

function jobWithLogs(
  logLines: RawLogLine[],
  status: WorkflowJobStatus = WorkflowJobStatus.InProgress
): {
  job: ReturnType<typeof getMockWorkflowRunWithJobsFragment>['jobs'][number];
  logs: JobLogs;
} {
  return {
    job: { ...getMockWorkflowRunWithJobsFragment().jobs[0], status },
    logs: groupLogLinesIntoSteps(logLines),
  };
}

function stepLines(buildStepId: string, count: number): RawLogLine[] {
  return Array.from({ length: count }, (_, index) => ({ buildStepId, msg: `line${index}` }));
}

describe(formatActiveWorkflowRun, () => {
  test('shows the display name for the current step while keying logs by step id', () => {
    const output = formatActiveWorkflowRun([
      jobWithLogs(
        parseLogLines(
          [
            '{"buildStepId":"step-id-1","buildStepDisplayName":"Install dependencies","time":"2022-01-01T00:00:00.000Z","msg":"npm ci"}',
            '{"buildStepId":"step-id-1","buildStepDisplayName":"Install dependencies","marker":"end-step","result":"success","time":"2022-01-01T00:00:01.000Z","msg":"done"}',
          ].join('\n')
        ).logLines
      ),
    ]);

    expect(output).toContain('Current step');
    expect(output).toContain('Install dependencies');
    expect(output).not.toContain('step-id-1');
  });

  test('shows exactly maxLogLines trailing lines of the current step', () => {
    const output = formatActiveWorkflowRun([jobWithLogs(stepLines('step-id-1', 10))], 5);

    expect(output).toContain('line5');
    expect(output).toContain('line9');
    expect(output).not.toContain('line4');
  });

  test('keeps five trailing lines by default', () => {
    const output = formatActiveWorkflowRun([jobWithLogs(stepLines('step-id-1', 10))]);

    expect(output).toContain('line5');
    expect(output).toContain('line9');
    expect(output).not.toContain('line4');
  });

  test('reports the last step as the current one', () => {
    const output = formatActiveWorkflowRun([
      jobWithLogs([
        { buildStepId: 'install', buildStepDisplayName: 'Install', msg: 'installing' },
        { buildStepId: 'build', buildStepDisplayName: 'Build', msg: 'compiling' },
      ]),
    ]);

    expect(output).toContain('Build');
    expect(output).not.toContain('Install');
  });

  test('passes over a trailing skipped step', () => {
    const output = formatActiveWorkflowRun([
      jobWithLogs([
        { buildStepId: 'install', buildStepDisplayName: 'Install', msg: 'installing' },
        {
          buildStepId: 'build',
          buildStepDisplayName: 'Build',
          msg: 'skipping',
          marker: 'end-step',
          result: 'skipped',
        },
      ]),
    ]);

    expect(output).toContain('Install');
    expect(output).not.toContain('Build');
  });

  test('reports a step that has not ended yet', () => {
    const output = formatActiveWorkflowRun([
      jobWithLogs([
        {
          buildStepId: 'install',
          buildStepDisplayName: 'Install',
          msg: 'installed',
          marker: 'end-step',
          result: 'success',
        },
        { buildStepId: 'build', buildStepDisplayName: 'Build', msg: 'compiling' },
      ]),
    ]);

    expect(output).toContain('Build');
  });

  test('omits the current step when the job has no steps yet', () => {
    const output = formatActiveWorkflowRun([jobWithLogs([])]);

    expect(output).not.toContain('Current step');
    expect(output).not.toContain('Current logs');
  });

  test('omits the current step for a job that is not in progress', () => {
    const output = formatActiveWorkflowRun([
      jobWithLogs(stepLines('step-id-1', 3), WorkflowJobStatus.Success),
    ]);

    expect(output).not.toContain('Current step');
    expect(output).not.toContain('line0');
  });
});

describe(formatFailedWorkflowRun, () => {
  test('prints every line of the failed step when there is no limit', () => {
    const output = formatFailedWorkflowRun([
      jobWithLogs(
        [
          ...stepLines('build', 8),
          { buildStepId: 'build', msg: 'it failed', marker: 'end-step', result: 'fail' },
        ],
        WorkflowJobStatus.Failure
      ),
    ]);

    expect(output).toContain('line0');
    expect(output).toContain('line7');
  });
});

describe(processWorkflowRuns, () => {
  test.each([WorkflowRunStatus.Success, WorkflowRunStatus.Failure, WorkflowRunStatus.Canceled])(
    'reports finalizedAt as finishedAt for final status %s',
    status => {
      const [run] = processWorkflowRuns([
        getMockWorkflowRunFragment(status, { finalizedAt: '2022-01-01T12:00:00.000Z' }),
      ]);
      expect(run.finishedAt).toBe('2022-01-01T12:00:00.000Z');
    }
  );

  test('reports no finishedAt for a final run predating finalizedAt', () => {
    const [run] = processWorkflowRuns([getMockWorkflowRunFragment(WorkflowRunStatus.Success)]);
    expect(run.finishedAt).toBeNull();
  });

  test.each([
    WorkflowRunStatus.New,
    WorkflowRunStatus.Waiting,
    WorkflowRunStatus.InProgress,
    WorkflowRunStatus.ActionRequired,
  ])('reports no finishedAt for non-final status %s even with a lingering finalizedAt', status => {
    const [run] = processWorkflowRuns([
      getMockWorkflowRunFragment(status, { finalizedAt: '2022-01-01T12:00:00.000Z' }),
    ]);
    expect(run.finishedAt).toBeNull();
  });
});

describe(computeTriggerInfoForWorkflowRun, () => {
  test.each([
    [WorkflowRunTriggerEventType.GithubPullRequestCommentCreated, 12, 'PR comment created #12'],
    [WorkflowRunTriggerEventType.GithubPullRequestReadyForReview, 12, 'PR ready for review #12'],
    [WorkflowRunTriggerEventType.GithubIssueCommentCreated, null, 'Issue comment created'],
    [WorkflowRunTriggerEventType.GithubPush, null, 'Push'],
  ])(
    'reports %s as a GitHub trigger with the event and pull request number',
    (triggerEventType, pullRequestNumber, trigger) => {
      const run = getMockWorkflowRunFragment(WorkflowRunStatus.Success, {
        triggerEventType,
        pullRequestNumber,
        requestedGitRef: 'refs/heads/main',
        actor: { __typename: 'Robot', id: 'robot-id', firstName: 'GitHub App · example' },
      });
      expect(computeTriggerInfoForWorkflowRun(run)).toEqual({ triggerType: 'GitHub', trigger });
    }
  );

  test('reports the label name after the pull request number for a labeled pull request', () => {
    const run = getMockWorkflowRunFragment(WorkflowRunStatus.Success, {
      triggerEventType: WorkflowRunTriggerEventType.GithubPullRequestLabeled,
      pullRequestNumber: 12,
      triggeringLabelName: 'example-label',
    });
    expect(computeTriggerInfoForWorkflowRun(run)).toEqual({
      triggerType: 'GitHub',
      trigger: 'PR labeled #12 example-label',
    });
  });

  test('reports the git ref of a run as gitRef', () => {
    const [run] = processWorkflowRuns([
      getMockWorkflowRunFragment(WorkflowRunStatus.Success, { requestedGitRef: 'refs/heads/main' }),
    ]);
    expect(run.gitRef).toBe('refs/heads/main');
  });

  test('reports the username for a manual run', () => {
    const run = getMockWorkflowRunFragment(WorkflowRunStatus.Success, {
      actor: { __typename: 'User', id: 'user-id', username: 'example-user' },
    });
    expect(computeTriggerInfoForWorkflowRun(run)).toEqual({
      triggerType: 'Manual',
      trigger: 'example-user',
    });
  });

  test('reports the cron expression for a scheduled run', () => {
    const run = getMockWorkflowRunFragment(WorkflowRunStatus.Success, {
      triggerEventType: WorkflowRunTriggerEventType.Schedule,
      triggeringSchedule: '0 0 * * *',
    });
    expect(computeTriggerInfoForWorkflowRun(run)).toEqual({
      triggerType: 'Scheduled',
      trigger: '0 0 * * *',
    });
  });

  test.each([
    [WorkflowRunTriggerEventType.RepackExpoGo, 'Expo', 'EAS Go'],
    [WorkflowRunTriggerEventType.EasSubmit, 'EAS Submit', ''],
    [
      WorkflowRunTriggerEventType.AppStoreConnectBuildUploadStateChanged,
      'App Store Connect',
      'Build upload change',
    ],
    [WorkflowRunTriggerEventType.SentryIssueCreated, 'Sentry', 'Issue created'],
    [WorkflowRunTriggerEventType.ObserveNewError, 'Observe', 'New error'],
    [WorkflowRunTriggerEventType.ObserveErrorOccurrence, 'Observe', 'Error occurrence'],
  ])(
    'reports %s as %s with the event as the trigger regardless of the actor',
    (triggerEventType, triggerType, trigger) => {
      const run = getMockWorkflowRunFragment(WorkflowRunStatus.Success, {
        triggerEventType,
        actor: { __typename: 'User', id: 'user-id', username: 'example-user' },
      });
      expect(computeTriggerInfoForWorkflowRun(run)).toEqual({ triggerType, trigger });
    }
  );

  test('reports the username for an Expo Launch run', () => {
    const run = getMockWorkflowRunFragment(WorkflowRunStatus.Success, {
      triggerEventType: WorkflowRunTriggerEventType.ExpoLaunch,
      actor: { __typename: 'User', id: 'user-id', username: 'example-user' },
    });
    expect(computeTriggerInfoForWorkflowRun(run)).toEqual({
      triggerType: 'Expo',
      trigger: 'example-user',
    });
  });

  test('reports a trigger event type unknown to this CLI version as Other', () => {
    const run = getMockWorkflowRunFragment(WorkflowRunStatus.Success, {
      triggerEventType: 'SOME_FUTURE_EVENT' as WorkflowRunTriggerEventType,
    });
    expect(computeTriggerInfoForWorkflowRun(run)).toEqual({ triggerType: 'Other', trigger: '' });
  });
});

describe(choiceFromWorkflowRun, () => {
  test('ends the title with the git ref', () => {
    const [run] = processWorkflowRuns([
      getMockWorkflowRunFragment(WorkflowRunStatus.Success, {
        triggerEventType: WorkflowRunTriggerEventType.GithubPush,
        requestedGitRef: 'refs/heads/main',
      }),
    ]);
    expect(choiceFromWorkflowRun(run).title).toBe(
      'build.yml - SUCCESS - 2022-01-01T00:00:00.000Z - GitHub - Push - refs/heads/main'
    );
  });

  test('shortens a git ref that is a full commit hash to 12 characters', () => {
    const [run] = processWorkflowRuns([
      getMockWorkflowRunFragment(WorkflowRunStatus.Success, {
        requestedGitRef: '7a59b801b2c28b2ab1446b5f25b03e8823fc8d16',
        actor: { __typename: 'User', id: 'user-id', username: 'example-user' },
      }),
    ]);
    expect(choiceFromWorkflowRun(run).title).toBe(
      'build.yml - SUCCESS - 2022-01-01T00:00:00.000Z - Manual - example-user - 7a59b801b2c2'
    );
  });

  test('leaves the git ref out of the title for a run without one', () => {
    const [run] = processWorkflowRuns([
      getMockWorkflowRunFragment(WorkflowRunStatus.Success, {
        triggerEventType: WorkflowRunTriggerEventType.GithubPush,
      }),
    ]);
    expect(choiceFromWorkflowRun(run).title).toBe(
      'build.yml - SUCCESS - 2022-01-01T00:00:00.000Z - GitHub - Push'
    );
  });
});
