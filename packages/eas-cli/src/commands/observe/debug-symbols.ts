import EasCommand from '../../commandUtils/EasCommand';
import {
  EasNonInteractiveAndJsonFlags,
  EasProjectIdFlag,
  resolveNonInteractiveAndJsonFlags,
} from '../../commandUtils/flags';
import { getLimitFlagWithCustomValues } from '../../commandUtils/pagination';
import { ObserveQuery } from '../../graphql/queries/ObserveQuery';
import Log from '../../log';
import {
  buildObserveDebugSymbolsUploadsJson,
  buildObserveDebugSymbolsUploadsTable,
} from '../../observe/formatDebugSymbols';
import { enableJsonOutput, printJsonOnlyOutput } from '../../utils/json';

const DEFAULT_UPLOADS_LIMIT = 10;
const MAX_UPLOADS_LIMIT = 50;

export default class ObserveDebugSymbols extends EasCommand {
  static override description =
    'list the newest debug symbols uploads (iOS dSYM files and Android R8 mapping files) that Observe uses to symbolicate stack traces';

  static override examples = [
    '$ eas observe:debug-symbols  \t # The 10 newest uploads',
    '$ eas observe:debug-symbols --limit 50 --json',
  ];

  static override flags = {
    limit: getLimitFlagWithCustomValues({
      defaultTo: DEFAULT_UPLOADS_LIMIT,
      limit: MAX_UPLOADS_LIMIT,
    }),
    ...EasProjectIdFlag,
    ...EasNonInteractiveAndJsonFlags,
  };

  static override contextDefinition = {
    ...this.ContextOptions.ProjectId,
    ...this.ContextOptions.LoggedIn,
  };

  async runAsync(): Promise<void> {
    const { flags } = await this.parse(ObserveDebugSymbols);
    const { json, nonInteractive } = resolveNonInteractiveAndJsonFlags(flags);

    const {
      projectId,
      loggedIn: { graphqlClient },
    } = await this.getContextAsync(ObserveDebugSymbols, {
      nonInteractive,
      projectIdOverride: flags['project-id'],
    });

    if (json) {
      enableJsonOutput();
    }

    const uploads = await ObserveQuery.debugSymbolsUploadsAsync(graphqlClient, {
      appId: projectId,
      first: flags.limit ?? DEFAULT_UPLOADS_LIMIT,
    });

    if (json) {
      printJsonOnlyOutput(buildObserveDebugSymbolsUploadsJson(uploads), { preserveNulls: true });
    } else {
      Log.addNewLineIfNone();
      Log.log(buildObserveDebugSymbolsUploadsTable(uploads));
    }
  }
}
