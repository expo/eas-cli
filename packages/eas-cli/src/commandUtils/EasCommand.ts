import { Command, Errors, Flags, Parser } from '@oclif/core';
import { CombinedError } from '@urql/core';
import nullthrows from 'nullthrows';

import { describeCommandError } from './commandError';
import AnalyticsContextField from './context/AnalyticsContextField';
import ContextField from './context/ContextField';
import DynamicLoggedInContextField from './context/DynamicLoggedInContextField';
import ExperimentationContextField from './context/ExperimentationContextField';
import {
  DynamicPrivateProjectConfigContextField,
  DynamicPublicProjectConfigContextField,
} from './context/DynamicProjectConfigContextField';
import LoggedInContextField from './context/LoggedInContextField';
import MaybeLoggedInContextField from './context/MaybeLoggedInContextField';
import { OptionalPrivateProjectConfigContextField } from './context/OptionalPrivateProjectConfigContextField';
import { PrivateProjectConfigContextField } from './context/PrivateProjectConfigContextField';
import ProjectDirContextField from './context/ProjectDirContextField';
import { ProjectIdContextField } from './context/ProjectIdContextField';
import { ServerSideEnvironmentVariablesContextField } from './context/ServerSideEnvironmentVariablesContextField';
import SessionManagementContextField from './context/SessionManagementContextField';
import VcsClientContextField from './context/VcsClientContextField';
import { EasCommandError } from './errors';
import {
  AnalyticsWithOrchestration,
  CommandEvent,
  NoOpAnalytics,
  createAnalyticsAsync,
} from '../analytics/AnalyticsManager';
import { markAsParentCommand } from '../analytics/parentCommand';
import Log from '../log';
import Sentry from '../sentry';
import SessionManager from '../user/SessionManager';
import { Actor, getActorDisplayName } from '../user/User';
import { enableJsonOutput, flushJsonOutputAsync, printJsonErrorOutput } from '../utils/json';
import { Client } from '../vcs/vcs';

export type ContextInput<
  T extends {
    [name: string]: any;
  } = object,
> = {
  [P in keyof T]: ContextField<T[P]>;
};

export type ContextOutput<
  T extends {
    [name: string]: any;
  } = object,
> = {
  [P in keyof T]: T[P];
};

type GetContextType<Type> = {
  [Property in keyof Type]: any;
};

// A nested command (e.g. update:republish inside update:rollback) already reported this failure.
class ReportedJsonError extends Error {}

interface BaseGetContextAsyncArgs {
  nonInteractive: boolean;
  vcsClientOverride?: Client;
  projectIdOverride?: string;
}

interface GetContextAsyncArgsWithRequiredServerSideEnvironmentArgument extends BaseGetContextAsyncArgs {
  withServerSideEnvironment: string | null;
}

interface GetContextAsyncArgsWithoutServerSideEnvironmentArgument extends BaseGetContextAsyncArgs {
  withServerSideEnvironment?: never;
}

export default abstract class EasCommand extends Command {
  protected static readonly ContextOptions = {
    /**
     * Require this command to be run when logged-in. Returns the logged-in actor and a logged-in
     * graphql client in the context.
     */
    LoggedIn: {
      loggedIn: new LoggedInContextField(),
    },
    /**
     * Do not require this command to be run when logged-in, but if it is get the logged-in actor and a
     * maybe-logged-in graphql client.
     */
    MaybeLoggedIn: {
      maybeLoggedIn: new MaybeLoggedInContextField(),
    },
    /**
     * Specify this context if the logged-in requirement is only necessary in a particular execution of the command.
     */
    DynamicLoggedIn: {
      // eslint-disable-next-line async-protect/async-suffix
      getDynamicLoggedInAsync: new DynamicLoggedInContextField(),
    },
    /**
     * Specify this context requirement if the command needs to mutate the user session.
     * @deprecated Should not be used outside of session management commands, which currently only includes `login` and `logout`.
     */
    SessionManagment: {
      sessionManager: new SessionManagementContextField(),
    },
    /**
     * Require the project to be identified and registered on server if this command is being
     * run within a project directory, null otherwise.
     */
    OptionalProjectConfig: {
      optionalPrivateProjectConfig: new OptionalPrivateProjectConfigContextField(),
    },
    /**
     * Require this command to be run in a project directory. Return the project directory in the context.
     */
    ProjectDir: {
      projectDir: new ProjectDirContextField(),
    },
    /**
     * Provides functions to load the project config when dynamic config options are needed (custom Env for example).
     */
    DynamicProjectConfig: {
      // eslint-disable-next-line async-protect/async-suffix
      getDynamicPublicProjectConfigAsync: new DynamicPublicProjectConfigContextField(),
      // eslint-disable-next-line async-protect/async-suffix
      getDynamicPrivateProjectConfigAsync: new DynamicPrivateProjectConfigContextField(),
    },
    /**
     * Require the project to be identified and registered on server. Returns the project config in the context.
     * This also requires the user to be logged in (getProjectIdAsync requires logged in), so also expose that context.
     * Exposing the loggedIn context here helps us guarantee user identification for logging purposes.
     */
    ProjectConfig: {
      loggedIn: new LoggedInContextField(),
      privateProjectConfig: new PrivateProjectConfigContextField(),
    },
    /**
     * Analytics manager. Returns the analytics manager in the context for use by the command.
     */
    Analytics: {
      analytics: new AnalyticsContextField(),
    },
    Vcs: {
      vcsClient: new VcsClientContextField(),
    },
    ServerSideEnvironmentVariables: {
      // eslint-disable-next-line async-protect/async-suffix
      getServerSideEnvironmentVariablesAsync: new ServerSideEnvironmentVariablesContextField(),
    },
    /**
     * Require the project to be identified and registered on server. Returns the project ID evaluated from the app config.
     */
    ProjectId: {
      projectId: new ProjectIdContextField(),
    },
    /**
     * Experimentation client for user, account, and device experiments.
     * Declare a login field first so user experiments see the actor.
     * Account experiments take the account ID from the command.
     */
    Experimentation: {
      experimentation: new ExperimentationContextField(),
    },
  };

  /**
   * Context allows for subclasses (commands) to declare their prerequisites in a type-safe manner.
   * These declarative definitions each output a context property that is the result of the prerequisite being
   * satisfied. These allow a unified common interface to be shared amongst commands in order to provide a more
   * consistent CLI experience.
   *
   * For example, let's say a command needs the EAS project ID to make a GraphQL mutation. It should declare that
   * it requires the `ProjectConfig` context, and then call `getContextAsync` to get the project ID.
   */
  static contextDefinition: ContextInput = {};

  /**
   * When true, skip analytics setup/flushing, Sentry reporting, and the startup
   * `getUserAsync()` network lookup (`runAsync` receives `undefined`), while still
   * setting `__EXPO_PARENT_COMMAND` for child processes. Intended for lightweight
   * wrapper commands such as `simulator:exec`.
   */
  static skipTelemetry = false;

  /**
   * The user session manager. Responsible for coordinating all user session related state.
   * If needed in a subclass, use the SessionManager ContextOption.
   */
  private sessionManagerInternal?: SessionManager;

  /**
   * The analytics manager. Used for logging analytics.
   * It is set up here to ensure a consistent setup.
   */
  private analyticsInternal?: AnalyticsWithOrchestration;
  /**
   * Execute the context in the contextDefinition to satisfy command prerequisites.
   */
  protected async getContextAsync<
    C extends {
      [name: string]: any;
    } = object,
  >(
    commandClass: { contextDefinition: ContextInput<C> },
    {
      nonInteractive,
      vcsClientOverride,
      projectIdOverride,
      // if specified and not null, the env vars from the selected environment will be fetched from the server
      // to resolve dynamic config (if dynamic config context is used) and enable getServerSideEnvironmentVariablesAsync function (if server side environment variables context is used)
      withServerSideEnvironment,
    }: C extends
      | GetContextType<typeof EasCommand.ContextOptions.ProjectConfig>
      | GetContextType<typeof EasCommand.ContextOptions.DynamicProjectConfig>
      | GetContextType<typeof EasCommand.ContextOptions.OptionalProjectConfig>
      | GetContextType<typeof EasCommand.ContextOptions.ServerSideEnvironmentVariables>
      ? GetContextAsyncArgsWithRequiredServerSideEnvironmentArgument
      : GetContextAsyncArgsWithoutServerSideEnvironmentArgument
  ): Promise<ContextOutput<C>> {
    const contextDefinition = commandClass.contextDefinition;

    // do these serially so that they don't do things like ask for login twice in parallel
    const contextValuePairs = [];
    for (const [contextKey, contextField] of Object.entries(contextDefinition)) {
      contextValuePairs.push([
        contextKey,
        await contextField.getValueAsync({
          nonInteractive,
          sessionManager: this.sessionManager,
          analytics: this.analytics,
          vcsClientOverride,
          projectIdOverride,
          withServerSideEnvironment,
        }),
      ]);
    }

    return Object.fromEntries(contextValuePairs);
  }

  private get sessionManager(): SessionManager {
    return nullthrows(this.sessionManagerInternal);
  }

  private get analytics(): AnalyticsWithOrchestration {
    return nullthrows(this.analyticsInternal);
  }

  /** The actor at command startup. A login during runAsync does not update this snapshot. */
  protected abstract runAsync(actor: Actor | undefined): Promise<any>;

  // eslint-disable-next-line async-protect/async-suffix
  async run(): Promise<any> {
    // id is assigned by oclif in constructor based on the filepath:
    // commands/submit === submit, commands/build/list === build:list
    const command = `eas ${this.id}`;
    const { parentCommand, restoreParentCommand } = markAsParentCommand(command);

    try {
      if ((this.constructor as typeof EasCommand).skipTelemetry) {
        this.analyticsInternal = new NoOpAnalytics();
        this.sessionManagerInternal = new SessionManager(this.analytics);
        return await this.runAsync(undefined);
      }

      this.analyticsInternal = await createAnalyticsAsync(parentCommand);
      this.sessionManagerInternal = new SessionManager(this.analytics);

      // getUserAsync identifies the analytics actor before the command action is recorded.
      const actor = await this.sessionManager.getUserAsync();
      if (actor) {
        Sentry.setUser({ id: actor.id, username: getActorDisplayName(actor) });
      }
      this.analytics.logEvent(CommandEvent.ACTION, { action: command });
      return await this.runAsync(actor);
    } finally {
      // Commands can run inside each other, for example `eas open` runs `eas browse`.
      // The outer command is the parent command again after the inner one ends.
      restoreParentCommand();
    }
  }

  private jsonOutputRequested = false;

  // eslint-disable-next-line async-protect/async-suffix
  protected override async init(): Promise<void> {
    this.jsonOutputRequested = await this.isJsonOutputRequestedAsync();
    if (this.jsonOutputRequested) {
      enableJsonOutput();
    }
    await super.init();
  }

  protected async isJsonOutputRequestedAsync(): Promise<boolean> {
    if (!this.ctor.flags?.json) {
      return false;
    }
    // A boolean flag with an attached value can introduce an option separator.
    // Let oclif resolve those invocations along with explicit separators.
    const firstJsonOrSeparator = this.argv.find(
      arg => arg === '--json' || arg === '--' || arg.endsWith('=--')
    );
    if (firstJsonOrSeparator === '--json') {
      return true;
    }
    if (!this.argv.some(arg => arg.includes('--json'))) {
      return false;
    }

    // oclif can split --json=id into a flag and a positional argument, or consume
    // it as another flag's value. Resolve the syntax without running command
    // defaults, custom flag parsers, or stdin readers before authentication.
    const flags: Parser.FlagInput = Object.fromEntries(
      Object.entries(this.ctor.flags).map(([name, flag]) => {
        const { aliases, char, charAliases } = flag;
        const names = { aliases, char, charAliases };
        return [
          name,
          flag.type === 'boolean'
            ? Flags.boolean({ ...names, allowNo: flag.allowNo })
            : Flags.string({ ...names, multiple: true, multipleNonGreedy: true }),
        ];
      })
    );
    const parseJsonFlagAsync = async (argv: string[]): Promise<boolean | undefined> => {
      try {
        return (await Parser.parse(argv, { flags, strict: false })).flags.json === true;
      } catch (error) {
        return (error as { parse?: { output?: { flags: { json?: boolean } } } }).parse?.output
          ?.flags.json;
      }
    };
    const parsed = await parseJsonFlagAsync(this.argv);
    if (parsed !== undefined) {
      return parsed;
    }
    // A later missing option value can abort tokenization before oclif exposes parsed flags.
    for (const [index, arg] of this.argv.entries()) {
      if (
        (arg === '--json' || arg.startsWith('--json=')) &&
        (await parseJsonFlagAsync(this.argv.slice(0, index + 1)))
      ) {
        return true;
      }
    }
    return false;
  }

  // eslint-disable-next-line async-protect/async-suffix
  override async finally(err: Error): Promise<any> {
    await flushJsonOutputAsync();
    await this.analyticsInternal?.flushAsync();
    if (!(this.constructor as typeof EasCommand).skipTelemetry) {
      await Sentry.flush(2000);
    }
    return await super.finally(err);
  }

  protected override catch(err: Error, { json = this.jsonOutputRequested } = {}): Promise<any> {
    if (err instanceof ReportedJsonError) {
      throw err;
    }
    const commandId = this.id ?? 'unknown';
    const { summary: baseMessage, error } = describeCommandError(err, commandId);
    if (
      !(
        err instanceof Errors.ExitError ||
        (err instanceof EasCommandError && err.messageAlreadyPrinted)
      )
    ) {
      Log.errorToStderr(error.message);
    }
    if (json) {
      printJsonErrorOutput(error);
    }
    Log.debug(err);
    if (!(this.constructor as typeof EasCommand).skipTelemetry) {
      Sentry.withScope(scope => {
        scope.setTag('command', commandId);
        scope.setTag('error_name', err.name);
        scope.setExtra('commandId', commandId);
        scope.setExtra('commandMessage', baseMessage);
        scope.setExtra('originalMessage', err.message);
        if (err instanceof CombinedError) {
          scope.setExtra('graphQLErrorCount', err.graphQLErrors.length);
        }
        Sentry.captureException(err);
      });
    }
    const sanitizedError = json ? new ReportedJsonError(baseMessage) : new Error(baseMessage);
    if (err instanceof EasCommandError) {
      Object.assign(sanitizedError, { oclif: err.oclif });
    }
    sanitizedError.stack = err.stack;
    throw sanitizedError;
  }
}
