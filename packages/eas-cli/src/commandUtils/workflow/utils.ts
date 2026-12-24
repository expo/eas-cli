import chalk from 'chalk';
import * as fs from 'node:fs';

import { fetchAndProcessLogsFromJobAsync, logSourceForWorkflowJob } from './logs';
import { WorkflowJobResult, WorkflowRunResult, WorkflowTriggerType } from './types';
import { getWorkflowRunUrl } from '../../build/utils/url';
import {
  WorkflowJobStatus,
  WorkflowRunByIdQuery,
  WorkflowRunByIdWithJobsQuery,
  WorkflowRunFragment,
  WorkflowRunStatus,
  WorkflowRunTriggerEventType,
} from '../../graphql/generated';
import { choicesFromJobLogs, stepLogTail } from '../logs/format';
import { JobLogs } from '../logs/types';
import { LogsWatcher } from '../logs/watcher';
import { WorkflowRunQuery } from '../../graphql/queries/WorkflowRunQuery';
import Log, { link } from '../../log';
import { ora, updateSpinnerText } from '../../ora';
import { Choice } from '../../prompts';
import formatFields from '../../utils/formatFields';
import { createRealtimeLogsClient } from '../../utils/centrifuge';
import { sleepAsync } from '../../utils/promise';
import { ExpoGraphqlClient } from '../context/contextUtils/createGraphqlClient';
import nullthrows from 'nullthrows';

// A missing label makes the actor the trigger. An empty label leaves the trigger empty.
const triggerTypeByEventType: Record<
  WorkflowRunTriggerEventType,
  { triggerType: WorkflowTriggerType; label?: string }
> = {
  [WorkflowRunTriggerEventType.Manual]: { triggerType: WorkflowTriggerType.MANUAL },
  [WorkflowRunTriggerEventType.Schedule]: { triggerType: WorkflowTriggerType.SCHEDULED },
  [WorkflowRunTriggerEventType.GithubIssueCommentCreated]: {
    triggerType: WorkflowTriggerType.GITHUB,
    label: 'Issue comment created',
  },
  [WorkflowRunTriggerEventType.GithubIssueCommentDeleted]: {
    triggerType: WorkflowTriggerType.GITHUB,
    label: 'Issue comment deleted',
  },
  [WorkflowRunTriggerEventType.GithubIssueCommentEdited]: {
    triggerType: WorkflowTriggerType.GITHUB,
    label: 'Issue comment edited',
  },
  [WorkflowRunTriggerEventType.GithubPullRequestBaseRefChanged]: {
    triggerType: WorkflowTriggerType.GITHUB,
    label: 'PR base ref changed',
  },
  [WorkflowRunTriggerEventType.GithubPullRequestCommentCreated]: {
    triggerType: WorkflowTriggerType.GITHUB,
    label: 'PR comment created',
  },
  [WorkflowRunTriggerEventType.GithubPullRequestCommentDeleted]: {
    triggerType: WorkflowTriggerType.GITHUB,
    label: 'PR comment deleted',
  },
  [WorkflowRunTriggerEventType.GithubPullRequestCommentEdited]: {
    triggerType: WorkflowTriggerType.GITHUB,
    label: 'PR comment edited',
  },
  [WorkflowRunTriggerEventType.GithubPullRequestEdited]: {
    triggerType: WorkflowTriggerType.GITHUB,
    label: 'PR edited',
  },
  [WorkflowRunTriggerEventType.GithubPullRequestLabeled]: {
    triggerType: WorkflowTriggerType.GITHUB,
    label: 'PR labeled',
  },
  [WorkflowRunTriggerEventType.GithubPullRequestOpened]: {
    triggerType: WorkflowTriggerType.GITHUB,
    label: 'PR opened',
  },
  [WorkflowRunTriggerEventType.GithubPullRequestReadyForReview]: {
    triggerType: WorkflowTriggerType.GITHUB,
    label: 'PR ready for review',
  },
  [WorkflowRunTriggerEventType.GithubPullRequestReopened]: {
    triggerType: WorkflowTriggerType.GITHUB,
    label: 'PR reopened',
  },
  [WorkflowRunTriggerEventType.GithubPullRequestSynchronize]: {
    triggerType: WorkflowTriggerType.GITHUB,
    label: 'PR synchronized',
  },
  [WorkflowRunTriggerEventType.GithubPush]: {
    triggerType: WorkflowTriggerType.GITHUB,
    label: 'Push',
  },
  [WorkflowRunTriggerEventType.GithubRefDelete]: {
    triggerType: WorkflowTriggerType.GITHUB,
    label: 'Ref deleted',
  },
  [WorkflowRunTriggerEventType.ExpoLaunch]: { triggerType: WorkflowTriggerType.EXPO },
  [WorkflowRunTriggerEventType.RepackExpoGo]: {
    triggerType: WorkflowTriggerType.EXPO,
    label: 'EAS Go',
  },
  [WorkflowRunTriggerEventType.EasSubmit]: {
    triggerType: WorkflowTriggerType.EAS_SUBMIT,
    label: '',
  },
  [WorkflowRunTriggerEventType.AppStoreConnectAppVersionStateChanged]: {
    triggerType: WorkflowTriggerType.APP_STORE_CONNECT,
    label: 'App version change',
  },
  [WorkflowRunTriggerEventType.AppStoreConnectBetaFeedbackSubmitted]: {
    triggerType: WorkflowTriggerType.APP_STORE_CONNECT,
    label: 'Beta feedback submitted',
  },
  [WorkflowRunTriggerEventType.AppStoreConnectBuildUploadStateChanged]: {
    triggerType: WorkflowTriggerType.APP_STORE_CONNECT,
    label: 'Build upload change',
  },
  [WorkflowRunTriggerEventType.AppStoreConnectExternalBetaStateChanged]: {
    triggerType: WorkflowTriggerType.APP_STORE_CONNECT,
    label: 'External beta change',
  },
  [WorkflowRunTriggerEventType.SentryIssueArchived]: {
    triggerType: WorkflowTriggerType.SENTRY,
    label: 'Issue archived',
  },
  [WorkflowRunTriggerEventType.SentryIssueAssigned]: {
    triggerType: WorkflowTriggerType.SENTRY,
    label: 'Issue assigned',
  },
  [WorkflowRunTriggerEventType.SentryIssueCreated]: {
    triggerType: WorkflowTriggerType.SENTRY,
    label: 'Issue created',
  },
  [WorkflowRunTriggerEventType.SentryIssueResolved]: {
    triggerType: WorkflowTriggerType.SENTRY,
    label: 'Issue resolved',
  },
  [WorkflowRunTriggerEventType.SentryIssueUnresolved]: {
    triggerType: WorkflowTriggerType.SENTRY,
    label: 'Issue unresolved',
  },
  [WorkflowRunTriggerEventType.ObserveNewError]: {
    triggerType: WorkflowTriggerType.OBSERVE,
    label: 'New error',
  },
  [WorkflowRunTriggerEventType.ObserveErrorOccurrence]: {
    triggerType: WorkflowTriggerType.OBSERVE,
    label: 'Error occurrence',
  },
};

export function computeTriggerInfoForWorkflowRun(run: WorkflowRunFragment): {
  triggerType: WorkflowTriggerType;
  trigger: string | null;
} {
  const gitRefTrigger = `${run.requestedGitRef ?? ''}@${run.gitCommitHash?.substring(0, 12) ?? ''}`;
  let actorTrigger = '';
  if (run.actor?.__typename === 'Robot') {
    if (run.actor.firstName?.startsWith('GitHub App · ')) {
      actorTrigger = gitRefTrigger;
    }
  } else if (run.actor?.__typename === 'User') {
    actorTrigger = run.actor.username;
  }
  const { triggerType, label } = triggerTypeByEventType[run.triggerEventType] ?? {
    triggerType: WorkflowTriggerType.OTHER,
  };
  if (triggerType === WorkflowTriggerType.SCHEDULED) {
    return { triggerType, trigger: run.triggeringSchedule ?? '' };
  }
  if (label === undefined) {
    return { triggerType, trigger: actorTrigger };
  }
  const triggerParts = [
    label,
    run.pullRequestNumber ? `#${run.pullRequestNumber}` : null,
    run.triggeringLabelName,
  ];
  return { triggerType, trigger: triggerParts.filter(Boolean).join(' ') };
}

export function choiceFromWorkflowRun(run: WorkflowRunResult): Choice {
  const titleArray = [
    run.workflowFileName,
    run.status,
    run.startedAt,
    run.triggerType,
    run.trigger,
  ];
  if (run.gitRef) {
    // A run can have a full commit hash as its git ref.
    const isCommitHash = /^[0-9a-f]{40}$/.test(run.gitRef);
    titleArray.push(isCommitHash ? run.gitRef.substring(0, 12) : run.gitRef);
  }
  return {
    title: titleArray.join(' - '),
    value: run.id,
    description: `ID: ${run.id}, Message: ${run.gitCommitMessage?.split('\n')[0] ?? ''}`,
  };
}

export function choiceFromWorkflowJob(job: WorkflowJobResult, index: number): Choice {
  return {
    title: `${job.name} - ${job.status}`,
    value: index,
    description: `ID: ${job.id}`,
  };
}

export function processWorkflowRuns(runs: WorkflowRunFragment[]): WorkflowRunResult[] {
  return runs.map(run => {
    const finishedAt = isWorkflowRunFinal(run.status) ? (run.finalizedAt ?? null) : null;
    const { triggerType, trigger } = computeTriggerInfoForWorkflowRun(run);
    return {
      id: run.id,
      status: run.status,
      gitCommitMessage: run.gitCommitMessage?.split('\n')[0] ?? null,
      gitCommitHash: run.gitCommitHash ?? null,
      gitRef: run.requestedGitRef ?? null,
      startedAt: run.createdAt,
      finishedAt,
      triggerType,
      trigger,
      workflowId: run.workflow.id,
      workflowName: run.workflow.name ?? null,
      workflowFileName: run.workflow.fileName,
    };
  });
}

function descriptionForJobStatus(status: WorkflowJobStatus): string {
  switch (status) {
    case WorkflowJobStatus.New:
      return 'Waiting for runner';
    case WorkflowJobStatus.InProgress:
      return 'In progress';
    case WorkflowJobStatus.Success:
      return 'Completed successfully';
    case WorkflowJobStatus.Failure:
      return 'Failed';
    case WorkflowJobStatus.Canceled:
      return 'Canceled';
    case WorkflowJobStatus.Skipped:
      return 'Skipped';
    case WorkflowJobStatus.ActionRequired:
      return 'Waiting for action';
    case WorkflowJobStatus.PendingCancel:
      return 'Pending cancel';
  }
}

function isJobCompleted(status: WorkflowJobStatus): boolean {
  switch (status) {
    case WorkflowJobStatus.Success:
    case WorkflowJobStatus.Failure:
    case WorkflowJobStatus.Canceled:
    case WorkflowJobStatus.Skipped:
      return true;
    case WorkflowJobStatus.New:
    case WorkflowJobStatus.InProgress:
    case WorkflowJobStatus.ActionRequired:
    case WorkflowJobStatus.PendingCancel:
      return false;
  }
}

function isWorkflowRunFinal(status: WorkflowRunStatus): boolean {
  switch (status) {
    case WorkflowRunStatus.Success:
    case WorkflowRunStatus.Failure:
    case WorkflowRunStatus.Canceled:
      return true;
    case WorkflowRunStatus.New:
    case WorkflowRunStatus.Waiting:
    case WorkflowRunStatus.InProgress:
    case WorkflowRunStatus.ActionRequired:
      return false;
  }
}

type WorkflowRunWithJobs = WorkflowRunByIdWithJobsQuery['workflowRuns']['byId'];

type JobWithLogs = {
  job: WorkflowRunWithJobs['jobs'][number];
  logs: JobLogs;
};

export async function logsForFailedWorkflowRunAsync(
  graphqlClient: ExpoGraphqlClient,
  workflowRun: WorkflowRunWithJobs
): Promise<JobWithLogs[]> {
  const jobs = workflowRun.jobs.filter(job => job.status === WorkflowJobStatus.Failure);
  return await Promise.all(
    jobs.map(async job => {
      const maybeLogs = await fetchAndProcessLogsFromJobAsync({ graphqlClient }, job);
      return { job, logs: maybeLogs ?? new Map() };
    })
  );
}

export function formatActiveWorkflowRun(
  jobLogs: JobWithLogs[],
  maxLogLines: number = 5 // -1 means no limit
): string {
  const statusValues = [];

  for (const { job, logs } of jobLogs) {
    statusValues.push({ label: '', value: '' });
    statusValues.push({ label: '  Job', value: job.name });
    statusValues.push({ label: '  Status', value: descriptionForJobStatus(job.status) });
    if (job.status !== WorkflowJobStatus.InProgress) {
      continue;
    }
    const steps = choicesFromJobLogs(logs);
    if (steps.length === 0) {
      continue;
    }
    const currentStep = steps[steps.length - 1];
    statusValues.push({ label: '  Current step', value: currentStep.name });
    if (currentStep.logLines?.length) {
      statusValues.push({ label: '  Current logs', value: '' });
      for (const log of stepLogTail(currentStep, maxLogLines)) {
        statusValues.push({ label: '', value: log });
      }
    }
  }

  statusValues.push({ label: '', value: '' });
  return formatFields(statusValues);
}

export function formatFailedWorkflowRun(
  jobLogs: JobWithLogs[],
  maxLogLines: number = -1 // -1 means no limit
): string {
  const statusValues = [];

  for (const { job, logs } of jobLogs) {
    statusValues.push({ label: '', value: '' });
    statusValues.push({ label: '  Failed job', value: job.name });
    const steps = choicesFromJobLogs(logs);
    const failedStep = steps.find(step => step.status === 'fail' || step.status === 'failed');
    if (!failedStep) {
      continue;
    }
    statusValues.push({ label: '  Failed step', value: failedStep.name });
    statusValues.push({ label: '  Logs for failed step', value: '' });
    for (const log of stepLogTail(failedStep, maxLogLines)) {
      statusValues.push({ label: '', value: log });
    }
  }

  statusValues.push({ label: '', value: '' });
  return formatFields(statusValues);
}

export async function fileExistsAsync(filePath: string): Promise<boolean> {
  return await fs.promises
    .access(filePath, fs.constants.F_OK)
    .then(() => true)
    .catch(() => false);
}
export async function maybeReadStdinAsync(): Promise<string | null> {
  // Check if there's data on stdin
  if (process.stdin.isTTY) {
    return null;
  }

  return await new Promise((resolve, reject) => {
    let data = '';

    process.stdin.setEncoding('utf8');

    process.stdin.on('readable', () => {
      let chunk;
      while ((chunk = process.stdin.read()) !== null) {
        data += chunk;
      }
    });

    process.stdin.on('end', () => {
      const trimmedData = data.trim();
      resolve(trimmedData || null);
    });

    process.stdin.on('error', err => {
      reject(err);
    });
  });
}
export async function showWorkflowStatusAsync(
  graphqlClient: ExpoGraphqlClient,
  {
    workflowRunId,
    spinnerUsesStdErr,
    waitForCompletion = true,
  }: { workflowRunId: string; spinnerUsesStdErr: boolean; waitForCompletion?: boolean }
): Promise<WorkflowRunByIdQuery['workflowRuns']['byId']> {
  Log.log('Waiting for workflow run to complete. You can press Ctrl+C to exit.');

  const waitingToStartPrefixText = chalk`{bold.yellow Workflow run is waiting to start:}`;
  const spinner = ora({
    stream: spinnerUsesStdErr ? process.stderr : process.stdout,
    text: '',
  }).start();
  updateSpinnerText(spinner, { prefixText: waitingToStartPrefixText });

  const watcher = new LogsWatcher(
    () => createRealtimeLogsClient(graphqlClient),
    () => {
      renderActiveWorkflowRun();
    }
  );
  let failedFetchesCount = 0;
  let renderActiveWorkflowRun = (): void => {};

  try {
    while (true) {
      try {
        const workflowRun = await WorkflowRunQuery.withJobsByIdAsync(graphqlClient, workflowRunId, {
          useCache: false,
        });

        failedFetchesCount = 0;

        switch (workflowRun.status) {
          case WorkflowRunStatus.New:
            // A queued run returns to NEW once its concurrency group frees up.
            updateSpinnerText(spinner, { prefixText: waitingToStartPrefixText });
            break;
          case WorkflowRunStatus.Waiting: {
            const {
              blockingWorkflowRun,
              workflow: { app },
            } = workflowRun;
            // The blocking run is in the same app: concurrency groups are app-scoped.
            const actionRequiredSuffix =
              blockingWorkflowRun?.status === WorkflowRunStatus.ActionRequired
                ? ` — it needs your action first: ${link(getWorkflowRunUrl(app.ownerAccount.name, app.slug, blockingWorkflowRun.id))}`
                : '';
            const reason = blockingWorkflowRun
              ? `Waiting for ${blockingWorkflowRun.name}${actionRequiredSuffix}`
              : 'Waiting for its concurrency group';
            updateSpinnerText(spinner, {
              prefixText: chalk`{bold.yellow Workflow run is queued:} ${reason}`,
            });
            break;
          }
          case WorkflowRunStatus.InProgress: {
            updateSpinnerText(spinner, {
              prefixText: chalk`{bold.green Workflow run is in progress:}`,
            });
            const logsStates = await watcher.syncAsync(
              workflowRun.jobs.map(job => logSourceForWorkflowJob(graphqlClient, job))
            );
            for (const job of workflowRun.jobs) {
              if (isJobCompleted(job.status)) {
                nullthrows(
                  logsStates.get(job.id),
                  'syncAsync must have been called before markCompleted'
                ).markCompleted();
              }
            }
            renderActiveWorkflowRun = () => {
              const text = formatActiveWorkflowRun(
                workflowRun.jobs.map(job => ({
                  job,
                  logs: nullthrows(
                    logsStates.get(job.id),
                    'syncAsync must have been called before getLogs'
                  ).getLogs(),
                }))
              );
              updateSpinnerText(spinner, { text });
            };
            renderActiveWorkflowRun();
            break;
          }
          case WorkflowRunStatus.ActionRequired:
            updateSpinnerText(spinner, {
              prefixText: chalk`{bold.yellow Workflow run is waiting for action:}`,
            });
            break;

          case WorkflowRunStatus.Canceled:
            updateSpinnerText(spinner, {
              prefixText: chalk`{bold.yellow Workflow has been canceled.}`,
            });
            spinner.stopAndPersist();
            return workflowRun;

          case WorkflowRunStatus.Failure: {
            updateSpinnerText(spinner, {
              prefixText: chalk`{bold.red Workflow has failed.}`,
            });
            const jobLogs = await logsForFailedWorkflowRunAsync(graphqlClient, workflowRun);
            spinner.fail(formatFailedWorkflowRun(jobLogs, 30));
            return workflowRun;
          }
          case WorkflowRunStatus.Success:
            updateSpinnerText(spinner, {
              prefixText: chalk`{bold.green Workflow has completed successfully.}`,
            });
            spinner.succeed('');
            return workflowRun;
        }
        if (!waitForCompletion) {
          if (spinner.isSpinning) {
            spinner.stopAndPersist();
          }
          return workflowRun;
        }
      } catch {
        updateSpinnerText(spinner, {
          text: '⚠ Failed to fetch the workflow run status. Check your network connection.',
        });

        failedFetchesCount += 1;

        if (failedFetchesCount > 6) {
          spinner.fail('Failed to fetch the workflow run status 6 times in a row. Aborting wait.');
          process.exit(workflowRunExitCodes.WAIT_ABORTED);
        }
      }

      await sleepAsync(10 /* seconds */ * 1000 /* milliseconds */);
    }
  } finally {
    watcher.close();
  }
}

export const workflowRunExitCodes = {
  WORKFLOW_FAILED: 11,
  WORKFLOW_CANCELED: 12,
  WAIT_ABORTED: 13,
};
