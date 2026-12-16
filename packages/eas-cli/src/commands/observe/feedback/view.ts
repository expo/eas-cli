import { Args } from '@oclif/core';
import { validate as isUuid } from 'uuid';

import EasCommand from '../../../commandUtils/EasCommand';
import { EasCommandError } from '../../../commandUtils/errors';
import {
  EasNonInteractiveAndJsonFlags,
  EasProjectIdFlag,
  resolveNonInteractiveAndJsonFlags,
} from '../../../commandUtils/flags';
import { ObserveQuery } from '../../../graphql/queries/ObserveQuery';
import Log from '../../../log';
import {
  buildObserveFeedbackReportDetail,
  buildObserveFeedbackReportJson,
} from '../../../observe/formatFeedback';
import { withObservePlanGateHandlingAsync } from '../../../observe/planGating';
import { enableJsonOutput, printJsonOnlyOutput } from '../../../utils/json';

export default class ObserveFeedbackView extends EasCommand {
  static override description =
    'display a single feedback report by its ID, with its full message, status, notes, and properties. Report IDs are shown by `eas observe:feedback`';

  static override examples = ['$ eas observe:feedback:view 123e4567-e89b-42d3-a456-426614174000'];

  static override args = {
    reportId: Args.string({
      description: 'ID of the report, from the report list of `eas observe:feedback`',
      required: true,
    }),
  };

  static override flags = {
    ...EasProjectIdFlag,
    ...EasNonInteractiveAndJsonFlags,
  };

  static override contextDefinition = {
    ...this.ContextOptions.ProjectId,
    ...this.ContextOptions.LoggedIn,
  };

  async runAsync(): Promise<void> {
    const { flags, args } = await this.parse(ObserveFeedbackView);
    const { json, nonInteractive } = resolveNonInteractiveAndJsonFlags(flags);

    const reportId = args.reportId;
    if (!isUuid(reportId)) {
      throw new EasCommandError(
        `"${reportId}" is not a valid feedback report ID. IDs come from the report list of \`eas observe:feedback\`.`
      );
    }

    const {
      projectId,
      loggedIn: { graphqlClient },
    } = await this.getContextAsync(ObserveFeedbackView, {
      nonInteractive,
      projectIdOverride: flags['project-id'],
    });

    if (json) {
      enableJsonOutput();
    }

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
  }
}
