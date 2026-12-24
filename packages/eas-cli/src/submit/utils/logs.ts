import chalk from 'chalk';

import { printSubmissionError } from './errors';
import { getSubmissionDetailsUrl } from './urls';
import { ExpoGraphqlClient } from '../../commandUtils/context/contextUtils/createGraphqlClient';
import fetch from '../../fetch';
import { SubmissionFragment, SubmissionStatus } from '../../graphql/generated';
import { SubmissionQuery } from '../../graphql/queries/SubmissionQuery';
import Log, { link } from '../../log';

const LOGS_FETCH_TIMEOUT_MS = 10_000;

export async function displayLogsAsync(
  graphqlClient: ExpoGraphqlClient,
  submission: SubmissionFragment,
  { verbose = false, moreSubmissions = false } = {}
): Promise<void> {
  let printedUnknownError = false;
  if (submission.status === SubmissionStatus.Errored && submission.error) {
    printedUnknownError = printSubmissionError(submission.error);
  } else if (submission.status === SubmissionStatus.Canceled && moreSubmissions) {
    Log.newLine();
    Log.error('Submission has been canceled');
  }
  if (printedUnknownError || verbose) {
    try {
      await downloadAndPrintSubmissionLogsAsync(graphqlClient, submission.id);
    } catch (err: any) {
      // node-fetch's error messages include the signed log URL, so print the code or type instead.
      Log.debug(`Failed to load submission logs: ${err.code ?? err.type ?? err.message}`);
      Log.addNewLineIfNone();
      Log.warn(
        `Could not load the submission logs. View them on the submission page: ${link(
          getSubmissionDetailsUrl(submission)
        )}`
      );
    }
  }
}

async function downloadAndPrintSubmissionLogsAsync(
  graphqlClient: ExpoGraphqlClient,
  submissionId: string
): Promise<void> {
  const logFileUrls = await SubmissionQuery.jobRunLogFileUrlsByIdAsync(graphqlClient, submissionId);
  for (const logFileUrl of logFileUrls) {
    const response = await fetch(logFileUrl, { timeout: LOGS_FETCH_TIMEOUT_MS });
    const logs = parseLogs(await response.text());
    Log.addNewLineIfNone();
    const prefix = chalk.blueBright('[logs] ');
    for (const { level, msg } of logs) {
      const msgWithPrefix = `${prefix}${msg}`;
      if (level === 'error') {
        Log.error(msgWithPrefix);
      } else if (level === 'warn') {
        Log.warn(msgWithPrefix);
      } else {
        Log.log(msgWithPrefix);
      }
    }
  }
}

interface LogLine {
  level: 'error' | 'warn' | 'info';
  msg: string;
}

function parseLogs(logs: string): LogLine[] {
  const lines = logs.split('\n');
  const result: LogLine[] = [];
  for (const line of lines) {
    let parsedLine;
    try {
      parsedLine = JSON.parse(line);
    } catch {
      continue;
    }
    let level: LogLine['level'];
    const { level: levelNumber, msg } = parsedLine;
    if (levelNumber >= 50) {
      level = 'error';
    } else if (levelNumber >= 40) {
      level = 'warn';
    } else {
      level = 'info';
    }
    result.push({ level, msg });
  }
  return result;
}
