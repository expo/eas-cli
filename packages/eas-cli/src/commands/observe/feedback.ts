import { Args, Flags } from '@oclif/core';
import { validate as isUuid } from 'uuid';

import EasCommand from '../../commandUtils/EasCommand';
import { EasCommandError } from '../../commandUtils/errors';
import {
  EasNonInteractiveAndJsonFlags,
  EasProjectIdFlag,
  resolveNonInteractiveAndJsonFlags,
} from '../../commandUtils/flags';
import { getLimitFlagWithCustomValues } from '../../commandUtils/pagination';
import { ObserveQuery } from '../../graphql/queries/ObserveQuery';
import Log from '../../log';
import {
  MAX_OBSERVE_ATTRIBUTE_FILTERS,
  assertValidObserveAttributeFilters,
} from '../../observe/attributeFilters';
import {
  FEEDBACK_RATING_MAX,
  FEEDBACK_RATING_MIN,
  allowedFeedbackStatusFlagValues,
  assertFeedbackRatingInScale,
  feedbackStatusFromFlag,
  parseFeedbackRatingScale,
} from '../../observe/feedbackFilters';
import {
  fetchObserveFeedbackReportsAsync,
  fetchObserveFeedbackSummaryAsync,
} from '../../observe/fetchFeedback';
import {
  ObserveAfterFlag,
  ObserveAppVersionFlag,
  ObserveBuildNumberFlag,
  ObserveEnvironmentFlag,
  ObservePlatformFlag,
  ObserveTimeRangeFlags,
  ObserveUpdateIdFlag,
  observeAttributeFlag,
} from '../../observe/flags';
import {
  buildObserveFeedbackReportDetail,
  buildObserveFeedbackReportJson,
  buildObserveFeedbackReportsJson,
  buildObserveFeedbackReportsTable,
  buildObserveFeedbackSummaryJson,
  buildObserveFeedbackSummaryTable,
} from '../../observe/formatFeedback';
import { withObservePlanGateHandlingAsync } from '../../observe/planGating';
import { observePlatformsFromFlag } from '../../observe/platforms';
import { resolveTimeRange } from '../../observe/startAndEndTime';
import { enableJsonOutput, printJsonOnlyOutput } from '../../utils/json';

const DEFAULT_REPORTS_LIMIT = 20;

// Flags that narrow the summary or the report list, so they mean nothing with a report ID.
const LIST_AND_SUMMARY_FLAGS = [
  'platform',
  'after',
  'limit',
  'start',
  'end',
  'days',
  'app-version',
  'build-number',
  'update-id',
  'environment',
  'feedback-id',
  'has-message',
  'has-rating',
  'rating',
  'rating-scale',
  'status',
  'session-id',
  'attribute',
  'all-reports',
] as const;

export default class ObserveFeedback extends EasCommand {
  static override description =
    'display feedback that app users sent with `Observe.reportFeedback`. With no report filters, a summary per feedback ID with report counts and average ratings is returned. Pass --all-reports or a report filter (--feedback-id, --has-message, --has-rating, --rating, --rating-scale, --status, --session-id, --attribute) to list individual reports, or a report ID to show one report';

  static override examples = [
    '$ eas observe:feedback --days 7  \t # Summary per feedback ID for the last 7 days',
    '$ eas observe:feedback --feedback-id checkout  \t # Reports collected under one feedback ID',
    '$ eas observe:feedback --all-reports --status new  \t # Reports nobody has acted on',
    '$ eas observe:feedback --rating 1 --rating-scale 1-5  \t # Reports rated 1 on a 1 to 5 scale',
    '$ eas observe:feedback 123e4567-e89b-42d3-a456-426614174000  \t # One report with its full message',
  ];

  static override args = {
    reportId: Args.string({
      description:
        'ID of a single report to show. IDs are in the report list, and in its output with --json',
      required: false,
    }),
  };

  static override flags = {
    ...ObservePlatformFlag,
    ...ObserveAfterFlag,
    limit: getLimitFlagWithCustomValues({
      defaultTo: DEFAULT_REPORTS_LIMIT,
      limit: 100,
    }),
    ...ObserveTimeRangeFlags,
    ...ObserveAppVersionFlag,
    ...ObserveBuildNumberFlag,
    ...ObserveUpdateIdFlag,
    ...ObserveEnvironmentFlag,
    'feedback-id': Flags.string({
      description:
        'Only reports collected under this feedback ID (the ID the app passed to Observe.reportFeedback)',
    }),
    'has-message': Flags.boolean({
      description:
        'Only reports with a message. --no-has-message: only reports with a rating and no message',
      allowNo: true,
    }),
    'has-rating': Flags.boolean({
      description: 'Only reports with a rating. --no-has-rating: only reports without one',
      allowNo: true,
    }),
    rating: Flags.integer({
      description:
        'Only reports with this rating. Matches every scale unless --rating-scale is set',
      min: FEEDBACK_RATING_MIN,
      max: FEEDBACK_RATING_MAX,
    }),
    'rating-scale': Flags.string({
      description: 'Only reports rated on this scale, as min-max, such as 1-5 or 0-1',
    }),
    status: Flags.option({
      description: 'Only reports with this status',
      options: allowedFeedbackStatusFlagValues,
    })(),
    'session-id': Flags.string({
      description: 'Only reports sent in this session',
    }),
    attribute: observeAttributeFlag({
      subject: 'an attribute the app attached to the report',
      details: 'With --feedback-id, up to 4 times.',
    }),
    'all-reports': Flags.boolean({
      description:
        'List individual reports instead of the summary per feedback ID, even with no report filter',
      default: false,
    }),
    ...EasProjectIdFlag,
    ...EasNonInteractiveAndJsonFlags,
  };

  static override contextDefinition = {
    ...this.ContextOptions.ProjectId,
    ...this.ContextOptions.LoggedIn,
  };

  async runAsync(): Promise<void> {
    const { flags, args } = await this.parse(ObserveFeedback);
    const { json, nonInteractive } = resolveNonInteractiveAndJsonFlags(flags);

    if (args.reportId !== undefined) {
      const conflictingFlag = LIST_AND_SUMMARY_FLAGS.find(name =>
        name === 'all-reports' ? flags['all-reports'] : flags[name] !== undefined
      );
      if (conflictingFlag) {
        throw new EasCommandError(
          `--${conflictingFlag} cannot be combined with a report ID. Pass a report ID alone to show one report, or leave it out to list reports.`
        );
      }
      if (!isUuid(args.reportId)) {
        throw new EasCommandError(
          `"${args.reportId}" is not a valid feedback report ID. IDs come from the report list of \`eas observe:feedback\`.`
        );
      }
    }

    assertValidObserveAttributeFilters(flags.attribute, '--attribute');
    // The API counts --feedback-id as one of its attribute filters.
    if (flags['feedback-id'] && (flags.attribute?.length ?? 0) >= MAX_OBSERVE_ATTRIBUTE_FILTERS) {
      throw new EasCommandError(
        `--attribute can be used up to ${MAX_OBSERVE_ATTRIBUTE_FILTERS - 1} times with --feedback-id, but got ${flags.attribute?.length}.`
      );
    }

    for (const name of ['feedback-id', 'session-id'] as const) {
      if (flags[name] !== undefined && !flags[name].trim()) {
        throw new EasCommandError(`--${name} cannot be empty.`);
      }
    }

    const ratingScale =
      flags['rating-scale'] !== undefined
        ? parseFeedbackRatingScale(flags['rating-scale'])
        : undefined;
    if (flags.rating !== undefined && ratingScale) {
      assertFeedbackRatingInScale(flags.rating, ratingScale);
    }

    const {
      projectId,
      loggedIn: { graphqlClient },
    } = await this.getContextAsync(ObserveFeedback, {
      nonInteractive,
      projectIdOverride: flags['project-id'],
    });

    if (json) {
      enableJsonOutput();
    }

    if (args.reportId !== undefined) {
      const reportId = args.reportId;
      const report = await withObservePlanGateHandlingAsync(() =>
        ObserveQuery.feedbackReportByIdAsync(graphqlClient, { appId: projectId, id: reportId })
      );
      if (!report) {
        throw new EasCommandError(
          `No feedback report found with ID "${reportId}". IDs come from the report list of \`eas observe:feedback\`, and reports age out of retention.`
        );
      }
      if (json) {
        printJsonOnlyOutput({ report: buildObserveFeedbackReportJson(report) });
      } else {
        Log.addNewLineIfNone();
        Log.log(buildObserveFeedbackReportDetail(report));
      }
      return;
    }

    const { daysBack, startTime, endTime } = resolveTimeRange(flags);
    const sharedOptions = {
      startTime,
      endTime,
      platforms: observePlatformsFromFlag(flags.platform),
      appVersion: flags['app-version'],
      buildNumber: flags['build-number'],
      updateId: flags['update-id'],
      environment: flags.environment,
    };

    const hasReportFilter =
      flags['feedback-id'] !== undefined ||
      flags['has-message'] !== undefined ||
      flags['has-rating'] !== undefined ||
      flags.rating !== undefined ||
      ratingScale !== undefined ||
      flags.status !== undefined ||
      flags['session-id'] !== undefined ||
      (flags.attribute?.length ?? 0) > 0;

    const listReports = hasReportFilter || flags['all-reports'];
    if (!listReports && (flags.after || flags.limit !== undefined)) {
      throw new EasCommandError(
        '--after or --limit can only be used with --all-reports or a report filter.'
      );
    }

    if (!listReports) {
      const summary = await withObservePlanGateHandlingAsync(() =>
        fetchObserveFeedbackSummaryAsync(graphqlClient, projectId, sharedOptions)
      );

      if (json) {
        printJsonOnlyOutput(buildObserveFeedbackSummaryJson(summary));
      } else {
        Log.addNewLineIfNone();
        Log.log(buildObserveFeedbackSummaryTable(summary, { daysBack, startTime, endTime }));
      }
      return;
    }

    const { reports, pageInfo } = await withObservePlanGateHandlingAsync(() =>
      fetchObserveFeedbackReportsAsync(graphqlClient, projectId, {
        ...sharedOptions,
        limit: flags.limit ?? DEFAULT_REPORTS_LIMIT,
        ...(flags.after && { after: flags.after }),
        feedbackId: flags['feedback-id'],
        hasMessage: flags['has-message'],
        hasRating: flags['has-rating'],
        rating: flags.rating,
        ratingScale,
        status: flags.status ? feedbackStatusFromFlag(flags.status) : undefined,
        sessionId: flags['session-id'],
        attributeFilters: flags.attribute,
      })
    );

    if (json) {
      printJsonOnlyOutput(buildObserveFeedbackReportsJson(reports, pageInfo));
    } else {
      Log.addNewLineIfNone();
      Log.log(
        buildObserveFeedbackReportsTable(reports, pageInfo, {
          daysBack,
          startTime,
          endTime,
          feedbackId: flags['feedback-id'],
        })
      );
    }
  }
}
