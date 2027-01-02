import { Flags } from '@oclif/core';

import EasCommand from '../../../commandUtils/EasCommand';
import {
  EasNonInteractiveAndJsonFlags,
  EasProjectIdFlag,
  resolveNonInteractiveAndJsonFlags,
} from '../../../commandUtils/flags';
import Log from '../../../log';
import {
  DEFAULT_DEBUG_SYMBOLS_WAIT_TIMEOUT_MS,
  uploadObserveDebugSymbolsAsync,
} from '../../../observe/debugSymbolsUpload';
import { buildObserveDebugSymbolsUploadJson } from '../../../observe/formatDebugSymbols';
import { enableJsonOutput, printJsonOnlyOutput } from '../../../utils/json';

export default class ObserveDebugSymbolsUpload extends EasCommand {
  static override description =
    'upload debug symbols to Observe: iOS dSYM files (a .zip, a .dSYM or .xcarchive directory, or a directory that contains .dSYM bundles) or an Android R8 mapping file';

  static override examples = [
    '$ eas observe:debug-symbols:upload --path build/MyApp.xcarchive',
    '$ eas observe:debug-symbols:upload --path android/app/build/outputs/mapping/release/mapping.txt',
  ];

  static override flags = {
    path: Flags.string({
      description:
        'Path to a .zip of dSYM files, a .dSYM or .xcarchive directory, a directory that contains .dSYM bundles, or an R8 mapping file',
      required: true,
    }),
    wait: Flags.boolean({
      description: `Wait up to ${DEFAULT_DEBUG_SYMBOLS_WAIT_TIMEOUT_MS / 60_000} minutes for the server to process the upload, and fail if processing fails or does not finish in time. --no-wait: return after the upload is registered`,
      default: true,
      allowNo: true,
    }),
    ...EasProjectIdFlag,
    ...EasNonInteractiveAndJsonFlags,
  };

  static override contextDefinition = {
    ...this.ContextOptions.ProjectId,
    ...this.ContextOptions.LoggedIn,
  };

  async runAsync(): Promise<void> {
    const { flags } = await this.parse(ObserveDebugSymbolsUpload);
    const { json, nonInteractive } = resolveNonInteractiveAndJsonFlags(flags);

    const {
      projectId,
      loggedIn: { graphqlClient },
    } = await this.getContextAsync(ObserveDebugSymbolsUpload, {
      nonInteractive,
      projectIdOverride: flags['project-id'],
    });

    if (json) {
      enableJsonOutput();
    }

    const { upload } = await uploadObserveDebugSymbolsAsync(graphqlClient, {
      appId: projectId,
      path: flags.path,
      wait: flags.wait,
    });

    if (json) {
      printJsonOnlyOutput(buildObserveDebugSymbolsUploadJson(upload), { preserveNulls: true });
      return;
    }

    Log.addNewLineIfNone();
    if (!flags.wait) {
      Log.log(
        `Registered ${upload.filename} (upload ID ${upload.id}). Processing continues on the server.`
      );
    } else {
      Log.log(`Processed ${upload.filename}: ${upload.symbolCount ?? 0} symbols.`);
    }
  }
}
