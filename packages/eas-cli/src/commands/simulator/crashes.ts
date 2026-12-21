import { Flags } from '@oclif/core';
import chalk from 'chalk';
import { z } from 'zod';

import EasCommand from '../../commandUtils/EasCommand';
import {
  EasNonInteractiveAndJsonFlags,
  resolveNonInteractiveAndJsonFlags,
} from '../../commandUtils/flags';
import { AppPlatform } from '../../graphql/generated';
import { DeviceRunSessionQuery } from '../../graphql/queries/DeviceRunSessionQuery';
import Log from '../../log';
import { downloadSimulatorArtifactAsync, hasSimulatorArtifacts } from '../../simulator/artifacts';
import {
  getSimulatorCommandAliases,
  getSimulatorCommandHiddenAliases,
} from '../../simulator/commandAliases';
import {
  EAS_SIMULATOR_SESSION_ID,
  SIMULATOR_DOTENV_FILE_NAME,
  loadSimulatorEnvAsync,
} from '../../simulator/env';
import {
  fetchSimulatorPreviewJsonAsync,
  resolveSimulatorPreviewAsync,
} from '../../simulator/preview';
import { formatLogLine, stripTerminalControlCharacters } from '../../simulator/utils';
import { enableJsonOutput, printJsonOnlyOutput } from '../../utils/json';

const crashSummarySchema = z.looseObject({
  id: z.string(),
  appName: z.string().nullable(),
  procName: z.string().nullable(),
  capturedAt: z.string().nullable(),
  exceptionType: z.string().nullable(),
  signal: z.string().nullable(),
  count: z.number(),
});

const crashesSnapshotSchema = z.looseObject({
  meta: z.looseObject({
    status: z.enum(['idle', 'watching', 'unavailable']),
    statusError: z.string().nullish(),
  }),
  crashes: z.array(crashSummarySchema),
});

const crashDetailSchema = z.looseObject({
  record: crashSummarySchema,
  occurrence: z.looseObject({ logTail: z.array(z.string()) }),
  report: z.string().nullable(),
  reportError: z.string().nullable(),
});

type SimulatorCrashSummary = z.infer<typeof crashSummarySchema>;

export default class SimulatorCrashes extends EasCommand {
  static override aliases = getSimulatorCommandAliases('crashes');
  static override hiddenAliases = getSimulatorCommandHiddenAliases('crashes');
  static override description =
    'show crash reports from a remote iOS simulator session\n\n' +
    'For logs during a crash reproduction, run `eas simulator:logs --follow --scope all` first.';

  static override examples = [
    '<%= config.bin %> simulator:crashes --json',
    '<%= config.bin %> simulator:crashes --id <session-id> --artifact 1 --output crash.ips',
    '<%= config.bin %> simulator:crashes --report-id <report-id>',
  ];

  static override flags = {
    id: Flags.string({
      description: `Simulator session ID. Defaults to ${SIMULATOR_DOTENV_FILE_NAME}.`,
    }),
    artifact: Flags.integer({
      min: 1,
      description: 'Artifact index to download from a stopped session (1-based).',
    }),
    output: Flags.string({
      char: 'o',
      description: 'Save one stopped session IPS crash report to this path.',
    }),
    'report-id': Flags.string({
      description: 'Show the newest occurrence of a crash. Use an ID from the crash list.',
    }),
    timestamp: Flags.boolean({
      description: 'Show timestamps in live human-readable crash summaries.',
    }),
    ...EasNonInteractiveAndJsonFlags,
  };

  static override contextDefinition = {
    ...this.ContextOptions.LoggedIn,
    ...this.ContextOptions.ProjectDir,
  };

  async runAsync(): Promise<void> {
    // Before parsing, so only the JSON result reaches stdout.
    if (this.argv.includes('--json')) {
      enableJsonOutput();
    }
    const { flags } = await this.parse(SimulatorCrashes);
    const { json: jsonFlag, nonInteractive } = resolveNonInteractiveAndJsonFlags(flags);
    const reportId = flags['report-id'];
    if (reportId?.trim() === '') {
      throw new Error('Pass a report ID from `eas simulator:crashes`.');
    }

    const {
      projectDir,
      loggedIn: { graphqlClient },
    } = await this.getContextAsync(SimulatorCrashes, { nonInteractive });
    await loadSimulatorEnvAsync(projectDir);
    const deviceRunSessionId = flags.id ?? process.env[EAS_SIMULATOR_SESSION_ID];
    if (!deviceRunSessionId) {
      throw new Error(
        `No simulator session ID provided. Pass --id, or run \`eas simulator:start\` first to write ${SIMULATOR_DOTENV_FILE_NAME}.`
      );
    }
    const session = await DeviceRunSessionQuery.byIdAsync(graphqlClient, deviceRunSessionId);
    if (hasSimulatorArtifacts(session)) {
      if (reportId) {
        throw new Error(
          'The session has stopped. --report-id is only available while it runs. Use --output <path> to download its crash artifact.'
        );
      }
      await downloadSimulatorArtifactAsync(session, 'simulator-crash', {
        artifact: flags.artifact,
        output: flags.output,
        nonInteractive,
        json: jsonFlag,
      });
      return;
    }
    if (session.platform === AppPlatform.Android) {
      throw new Error(
        'Crash reports are only available for iOS simulator sessions. Start an iOS session with `eas simulator:start --platform ios`.'
      );
    }
    if (reportId === '.' || reportId === '..') {
      throw new Error('Pass a report ID from `eas simulator:crashes`.');
    }
    const preview = await resolveSimulatorPreviewAsync(session);
    if (flags.artifact !== undefined || flags.output !== undefined) {
      throw new Error(
        '--artifact and --output are only available for stopped sessions. Use --report-id to inspect a live crash report.'
      );
    }
    // Read the list even with --report-id, because only the list route starts the crash watcher.
    const snapshot = parseCrashResponse(
      crashesSnapshotSchema,
      await fetchSimulatorPreviewJsonAsync(preview, '/crashes')
    );
    const watcherUnavailable = snapshot.meta.status === 'unavailable';
    if (!jsonFlag) {
      if (snapshot.meta.statusError) {
        Log.warn(stripTerminalControlCharacters(snapshot.meta.statusError));
      } else if (watcherUnavailable) {
        Log.warn('The crash watcher is unavailable. The session may not record new crash reports.');
      }
    }

    if (reportId) {
      const detail = parseCrashResponse(
        crashDetailSchema,
        await fetchSimulatorPreviewJsonAsync(preview, `/crashes/${encodeURIComponent(reportId)}`, {
          notFoundMessage:
            'The crash report was not found. The ID does not match a report in this session. Run `eas simulator:crashes` to see current report IDs.',
        })
      );
      if (jsonFlag) {
        printJsonOnlyOutput(
          { deviceRunSessionId: preview.deviceRunSessionId, ...detail },
          { preserveNulls: true }
        );
        return;
      }
      Log.log(formatCrashSummary(detail.record, flags.timestamp));
      const { logTail } = detail.occurrence;
      if (detail.report !== null) {
        Log.log(stripTerminalControlCharacters(detail.report, { keepNewlinesAndTabs: true }));
        if (logTail.length > 0) {
          Log.newLine();
          Log.log(chalk.bold('App logs recorded with the crash:'));
        }
      } else {
        Log.warn(
          detail.reportError
            ? stripTerminalControlCharacters(detail.reportError)
            : 'The crash report is unavailable. The session recorded the crash but did not return its report. ' +
                (logTail.length > 0
                  ? 'The log lines recorded with the crash follow.'
                  : 'To collect logs, run `eas simulator:logs --follow --scope all` while you reproduce the crash.')
        );
      }
      for (const line of logTail) {
        Log.log(formatLogLine(line, flags.timestamp, { fallbackTimestamp: false }));
      }
      return;
    }

    if (watcherUnavailable && snapshot.crashes.length === 0) {
      process.exitCode = 1;
    }
    if (jsonFlag) {
      printJsonOnlyOutput(
        { deviceRunSessionId: preview.deviceRunSessionId, ...snapshot },
        { preserveNulls: true }
      );
      return;
    }
    if (snapshot.crashes.length === 0) {
      if (!watcherUnavailable && !snapshot.meta.statusError) {
        Log.log('No crash reports have been recorded. Reports can take a few seconds to appear.');
      }
      return;
    }
    for (const crash of snapshot.crashes) {
      Log.log(formatCrashSummary(crash, flags.timestamp));
    }
  }
}

function parseCrashResponse<T>(schema: z.ZodType<T>, response: unknown): T {
  const result = schema.safeParse(response);
  if (!result.success) {
    throw new Error('Could not read crash data. The response was not in the expected format.');
  }
  return result.data;
}

function formatCrashSummary(crash: SimulatorCrashSummary, timestamp = false): string {
  const prefix = timestamp
    ? `${chalk.dim(stripTerminalControlCharacters(crash.capturedAt ?? 'Unknown time'))}  `
    : '';
  const appName = chalk.bold(
    stripTerminalControlCharacters(crash.appName ?? crash.procName ?? 'Unknown app')
  );
  const exception = chalk.red.bold(
    stripTerminalControlCharacters(crash.exceptionType ?? crash.signal ?? 'Unknown exception')
  );
  const count = chalk.dim(`(${crash.count} occurrence${crash.count === 1 ? '' : 's'})`);
  return `${prefix}${appName}  ${exception}  ${count}  ${chalk.dim(stripTerminalControlCharacters(crash.id))}`;
}
