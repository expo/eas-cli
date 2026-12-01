import { Flags } from '@oclif/core';

import EasCommand from '../../commandUtils/EasCommand';
import {
  EasNonInteractiveAndJsonFlags,
  resolveNonInteractiveAndJsonFlags,
} from '../../commandUtils/flags';
import { DeviceRunSessionClientStopReason } from '../../graphql/generated';
import { DeviceRunSessionMutation } from '../../graphql/mutations/DeviceRunSessionMutation';
import { ora } from '../../ora';
import {
  EAS_SIMULATOR_SESSION_ID,
  SIMULATOR_DOTENV_FILE_NAME,
  loadSimulatorEnvAsync,
  resetSimulatorEnvAsync,
} from '../../simulator/env';
import { findLocalSimulatorSessionAsync } from '../../simulator/local/session';
import { stopLocalSimulatorSessionAsync } from '../../simulator/local/stop';
import { enableJsonOutput, printJsonOnlyOutput } from '../../utils/json';
import {
  getSimulatorCommandAliases,
  getSimulatorCommandHiddenAliases,
} from '../../simulator/commandAliases';

export default class SimulatorStop extends EasCommand {
  static override aliases = getSimulatorCommandAliases('stop');
  static override hiddenAliases = getSimulatorCommandHiddenAliases('stop');
  static override description =
    'stop a remote simulator session on EAS by its simulator session ID, or the local session that `eas simulator:start --local` started';

  static override flags = {
    id: Flags.string({
      description: `Simulator session ID. Defaults to ${SIMULATOR_DOTENV_FILE_NAME}.`,
    }),
    ...EasNonInteractiveAndJsonFlags,
  };

  static override contextDefinition = {
    ...this.ContextOptions.LoggedIn,
    ...this.ContextOptions.ProjectDir,
  };

  /** A local session needs only the project directory, so it stops without a login. */
  private static readonly localContextDefinition = {
    ...this.ContextOptions.ProjectDir,
  };

  async runAsync(): Promise<void> {
    const { flags } = await this.parse(SimulatorStop);
    const { json: jsonFlag, nonInteractive } = resolveNonInteractiveAndJsonFlags(flags);

    if (jsonFlag) {
      enableJsonOutput();
    }

    const { projectDir: localProjectDir } = await this.getContextAsync(
      { contextDefinition: SimulatorStop.localContextDefinition },
      { nonInteractive }
    );
    const localSession = await findLocalSimulatorSessionAsync(localProjectDir, flags.id);
    if (localSession) {
      const localSpinner = ora(`🛑 Stopping local simulator session ${localSession.id}`).start();
      try {
        await stopLocalSimulatorSessionAsync(localProjectDir, localSession);
        localSpinner.succeed(`🎉 Local simulator session ${localSession.id} is stopped`);
      } catch (err) {
        localSpinner.fail(`Failed to stop local simulator session ${localSession.id}`);
        throw err;
      }
      if (jsonFlag) {
        printJsonOnlyOutput({ id: localSession.id, status: 'STOPPED', local: true });
      }
      return;
    }

    const {
      projectDir,
      loggedIn: { graphqlClient },
    } = await this.getContextAsync(SimulatorStop, {
      nonInteractive,
    });

    await loadSimulatorEnvAsync(projectDir);
    const flagId = flags.id || process.env[EAS_SIMULATOR_SESSION_ID];
    if (!flagId) {
      throw new Error(
        `No simulator session ID provided. Pass --id, or run \`eas simulator:start\` first to write ${SIMULATOR_DOTENV_FILE_NAME}.`
      );
    }

    const stopSpinner = ora(`🛑 Stopping simulator session ${flagId}`).start();
    let session;
    try {
      session = await DeviceRunSessionMutation.ensureDeviceRunSessionStoppedAsync(
        graphqlClient,
        flagId,
        DeviceRunSessionClientStopReason.UserStopped
      );
      stopSpinner.succeed(`🎉 Simulator session ${session.id} is ${session.status.toLowerCase()}`);
    } catch (err) {
      stopSpinner.fail(`Failed to stop simulator session ${flagId}`);
      throw err;
    }

    await resetSimulatorEnvAsync(projectDir, flagId);

    if (jsonFlag) {
      printJsonOnlyOutput({ id: session.id, status: session.status });
    }
  }
}
