import { Args, Flags } from '@oclif/core';
import { validate as isUuid } from 'uuid';

import EasCommand from '../../../commandUtils/EasCommand';
import { EasCommandError } from '../../../commandUtils/errors';
import {
  EasNonInteractiveAndJsonFlags,
  EasProjectIdFlag,
  resolveNonInteractiveAndJsonFlags,
} from '../../../commandUtils/flags';
import { AppObserveFeedbackReportStatus } from '../../../graphql/generated';
import { ObserveFeedbackMutation } from '../../../graphql/mutations/ObserveFeedbackMutation';
import Log from '../../../log';
import {
  MAX_FEEDBACK_STATUS_NOTES_LENGTH,
  allowedFeedbackStatusFlagValues,
  feedbackStatusFromFlag,
} from '../../../observe/feedbackFilters';
import {
  buildObserveFeedbackReportDetail,
  buildObserveFeedbackReportJson,
} from '../../../observe/formatFeedback';
import { withObservePlanGateHandlingAsync } from '../../../observe/planGating';
import { enableJsonOutput, printJsonOnlyOutput } from '../../../utils/json';

export default class ObserveFeedbackSetStatus extends EasCommand {
  static override description =
    'set the status of a feedback report: new (nobody acted on it), reviewed (seen, work remains), or done (no more work is necessary). reviewed and done record who set them, when, and the notes';

  static override examples = [
    '$ eas observe:feedback:set-status 123e4567-e89b-42d3-a456-426614174000 done --notes "Fixed in 1.2.0"',
    '$ eas observe:feedback:set-status 123e4567-e89b-42d3-a456-426614174000 reviewed  \t # Keeps the notes the report already has for reviewed',
    '$ eas observe:feedback:set-status 123e4567-e89b-42d3-a456-426614174000 new  \t # Clears who reviewed or finished the report, when, and the notes',
  ];

  static override args = {
    reportId: Args.string({
      description: 'ID of the report, from the report list of `eas observe:feedback`',
      required: true,
    }),
    status: Args.string({
      description: 'The new status',
      options: allowedFeedbackStatusFlagValues,
      required: true,
    }),
  };

  static override flags = {
    notes: Flags.string({
      description: `Notes for a reviewed or done status, at most ${MAX_FEEDBACK_STATUS_NOTES_LENGTH} characters. Pass "" to remove the saved notes; leave out to keep them`,
    }),
    ...EasProjectIdFlag,
    ...EasNonInteractiveAndJsonFlags,
  };

  static override contextDefinition = {
    ...this.ContextOptions.ProjectId,
    ...this.ContextOptions.LoggedIn,
  };

  async runAsync(): Promise<void> {
    const { flags, args } = await this.parse(ObserveFeedbackSetStatus);
    const { json, nonInteractive } = resolveNonInteractiveAndJsonFlags(flags);

    if (!isUuid(args.reportId)) {
      throw new EasCommandError(
        `"${args.reportId}" is not a valid feedback report ID. IDs come from the report list of \`eas observe:feedback\`.`
      );
    }
    const status = feedbackStatusFromFlag(args.status);
    if (flags.notes !== undefined) {
      if (status === AppObserveFeedbackReportStatus.New) {
        throw new EasCommandError(
          '--notes cannot be used with the new status, which clears who reviewed or finished the report, when, and the notes.'
        );
      }
      if (flags.notes.length > MAX_FEEDBACK_STATUS_NOTES_LENGTH) {
        throw new EasCommandError(
          `--notes can be at most ${MAX_FEEDBACK_STATUS_NOTES_LENGTH} characters, but got ${flags.notes.length}.`
        );
      }
    }

    const {
      projectId,
      loggedIn: { graphqlClient },
    } = await this.getContextAsync(ObserveFeedbackSetStatus, {
      nonInteractive,
      projectIdOverride: flags['project-id'],
    });

    if (json) {
      enableJsonOutput();
    }

    const report = await withObservePlanGateHandlingAsync(() =>
      ObserveFeedbackMutation.setReportStatusAsync(graphqlClient, {
        appId: projectId,
        reportId: args.reportId,
        status,
        ...(flags.notes !== undefined && { notes: flags.notes }),
      })
    );

    if (json) {
      printJsonOnlyOutput({ report: buildObserveFeedbackReportJson(report) });
    } else {
      Log.addNewLineIfNone();
      Log.log(buildObserveFeedbackReportDetail(report));
    }
  }
}
