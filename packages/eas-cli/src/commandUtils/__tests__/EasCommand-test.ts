import { Config, Errors, Flags } from '@oclif/core';
import { v4 as uuidv4 } from 'uuid';

import { AnalyticsWithOrchestration } from '../../analytics/AnalyticsManager';
import { enableJsonOutput, printJsonErrorOutput } from '../../utils/json';

jest.mock('../../user/User');
jest.mock('../../user/SessionManager');
jest.mock('../../sentry', () => ({
  __esModule: true,
  default: {
    init: jest.fn(),
    setTag: jest.fn(),
    setUser: jest.fn(),
    withScope: jest.fn(),
    captureException: jest.fn(),
    flush: jest.fn(async (): Promise<void> => {}),
  },
}));
jest.mock('../../analytics/AnalyticsManager', () => {
  const { CommandEvent, NoOpAnalytics } = jest.requireActual('../../analytics/AnalyticsManager');
  return {
    CommandEvent,
    NoOpAnalytics,
    createAnalyticsAsync: jest.fn(),
  };
});
jest.mock('../../log');
jest.mock('../../utils/json');

const mockRequestId = uuidv4();

/**
 * A Config that is never loaded. Letting oclif load one discovers and requires
 * every command in the package, which takes seconds under coverage with a cold
 * transform cache and has timed out on slow CI runners. Nothing here needs the
 * command table or hooks.
 */
function getMockOclifConfig(): Config {
  const config = new Config({ root: __dirname });
  config.runHook = async () => ({
    failures: [],
    successes: [],
  });
  return config;
}

let mockConfig: Config;

const analytics: AnalyticsWithOrchestration = {
  logEvent: jest.fn((): void => {}),
  setActor: jest.fn((): void => {}),
  flushAsync: jest.fn(async (): Promise<void> => {}),
  getDeviceId: jest.fn((): string | null => null),
};

beforeEach(() => {
  jest.resetAllMocks();
  mockConfig = getMockOclifConfig();
});

/**
 * The config oclif handed to the most recently run command. Command.run returns
 * a pre-built Config untouched only when it was created by the same @oclif/core
 * copy the command extends; otherwise it silently builds and fully loads a new
 * one, bringing back the command discovery this suite avoids.
 */
let lastCommandConfig: Config | undefined;

const jsonFlags = { json: Flags.boolean() };

const createTestEasCommand = (flags = {}): any => {
  const { createAnalyticsAsync } = jest.requireMock('../../analytics/AnalyticsManager');
  createAnalyticsAsync.mockResolvedValue(analytics);
  const EasCommand = require('../EasCommand').default;

  class TestEasCommand extends EasCommand {
    async runAsync(): Promise<void> {
      lastCommandConfig = this.config;
    }
  }

  TestEasCommand.flags = flags;
  TestEasCommand.id = 'testEasCommand'; // normally oclif will assign ids, but b/c this is located outside the commands folder it will not
  return TestEasCommand;
};

// These tests go through the static Command.run rather than constructing an
// instance and calling run() like other command tests, because they cover
// oclif's catch and finally wiring, which only runs inside the static path.
describe('EasCommand', () => {
  describe('parent command', () => {
    const originalParentCommand = process.env.__EXPO_PARENT_COMMAND;

    afterEach(() => {
      if (originalParentCommand === undefined) {
        delete process.env.__EXPO_PARENT_COMMAND;
      } else {
        process.env.__EXPO_PARENT_COMMAND = originalParentCommand;
      }
    });

    it('is the parent of a command that it runs, then restores the inherited parent', async () => {
      process.env.__EXPO_PARENT_COMMAND = 'expo run:ios';
      const ParentCommand = createTestEasCommand();
      const ChildCommand = createTestEasCommand();
      ParentCommand.id = 'build';
      ChildCommand.id = 'update:configure';
      jest.spyOn(ParentCommand.prototype, 'runAsync').mockImplementation(async () => {
        expect(process.env.__EXPO_PARENT_COMMAND).toBe('eas build');
        await ChildCommand.run([], mockConfig);
        expect(process.env.__EXPO_PARENT_COMMAND).toBe('eas build');
      });

      await ParentCommand.run([], mockConfig);

      const { createAnalyticsAsync } = jest.requireMock('../../analytics/AnalyticsManager');
      expect(createAnalyticsAsync).toHaveBeenNthCalledWith(1, 'expo run:ios');
      expect(createAnalyticsAsync).toHaveBeenNthCalledWith(2, 'eas build');
      expect(process.env.__EXPO_PARENT_COMMAND).toBe('expo run:ios');
    });

    it('restores the inherited parent after the command fails', async () => {
      process.env.__EXPO_PARENT_COMMAND = 'expo run:ios';
      const TestEasCommand = createTestEasCommand();
      jest
        .spyOn(TestEasCommand.prototype, 'runAsync')
        .mockRejectedValue(new Error('Command failed'));

      await expect(TestEasCommand.run([], mockConfig)).rejects.toThrow(
        'testEasCommand command failed.'
      );

      expect(process.env.__EXPO_PARENT_COMMAND).toBe('expo run:ios');
    });
  });

  describe('skipTelemetry', () => {
    const originalParentCommand = process.env.__EXPO_PARENT_COMMAND;

    afterEach(() => {
      if (originalParentCommand === undefined) {
        delete process.env.__EXPO_PARENT_COMMAND;
      } else {
        process.env.__EXPO_PARENT_COMMAND = originalParentCommand;
      }
    });

    it('skips analytics, user lookup, and Sentry flushing while preserving parent command', async () => {
      process.env.__EXPO_PARENT_COMMAND = 'expo run:ios';
      const TestEasCommand = createTestEasCommand();
      TestEasCommand.skipTelemetry = true;
      let observedParentDuringRun: string | undefined;
      const runAsyncSpy = jest
        .spyOn(TestEasCommand.prototype, 'runAsync')
        .mockImplementation(async () => {
          observedParentDuringRun = process.env.__EXPO_PARENT_COMMAND;
        });

      await TestEasCommand.run([], mockConfig);

      const { createAnalyticsAsync } = jest.requireMock('../../analytics/AnalyticsManager');
      const SessionManager = jest.requireMock('../../user/SessionManager').default;
      const Sentry = jest.requireMock('../../sentry').default;

      expect(runAsyncSpy).toHaveBeenCalledWith(undefined);
      expect(observedParentDuringRun).toBe('eas testEasCommand');
      expect(process.env.__EXPO_PARENT_COMMAND).toBe('expo run:ios');
      expect(createAnalyticsAsync).not.toHaveBeenCalled();
      expect(SessionManager.prototype.getUserAsync).not.toHaveBeenCalled();
      expect(analytics.logEvent).not.toHaveBeenCalled();
      expect(analytics.flushAsync).not.toHaveBeenCalled();
      expect(Sentry.setUser).not.toHaveBeenCalled();
      expect(Sentry.flush).not.toHaveBeenCalled();
    });

    it('skips Sentry error reporting when skipTelemetry is true and runAsync throws', async () => {
      const TestEasCommand = createTestEasCommand();
      TestEasCommand.skipTelemetry = true;
      jest.spyOn(TestEasCommand.prototype, 'runAsync').mockRejectedValue(new Error('Boom'));

      await expect(TestEasCommand.run([], mockConfig)).rejects.toThrow(
        'testEasCommand command failed.'
      );

      const Sentry = jest.requireMock('../../sentry').default;
      expect(Sentry.withScope).not.toHaveBeenCalled();
      expect(Sentry.captureException).not.toHaveBeenCalled();
      expect(Sentry.flush).not.toHaveBeenCalled();
    });
  });

  describe('without exceptions', () => {
    it('ensures the user data is read', async () => {
      const TestEasCommand = createTestEasCommand();
      await TestEasCommand.run([], mockConfig);

      const SessionManager = jest.requireMock('../../user/SessionManager').default;
      const sessionManagerSpy = jest.spyOn(SessionManager.prototype, 'getUserAsync');
      expect(sessionManagerSpy).toBeCalledTimes(1);
    });

    it('runs with the unloaded config instead of loading one', async () => {
      const TestEasCommand = createTestEasCommand();
      await TestEasCommand.run([], mockConfig);

      expect(lastCommandConfig).toBe(mockConfig);
      expect(mockConfig.plugins.size).toBe(0);
    });

    it('initializes analytics', async () => {
      const TestEasCommand = createTestEasCommand();
      await TestEasCommand.run([], mockConfig);

      const { createAnalyticsAsync } = jest.requireMock('../../analytics/AnalyticsManager');
      expect(createAnalyticsAsync).toHaveBeenCalled();
    });

    it('flushes analytics', async () => {
      const TestEasCommand = createTestEasCommand();
      await TestEasCommand.run([], mockConfig);

      expect(analytics.flushAsync).toHaveBeenCalled();
    });

    it('flushes Sentry', async () => {
      const TestEasCommand = createTestEasCommand();
      await TestEasCommand.run([], mockConfig);

      const Sentry = jest.requireMock('../../sentry').default;
      expect(Sentry.flush).toHaveBeenCalled();
    });

    it('logs events', async () => {
      const TestEasCommand = createTestEasCommand();
      await TestEasCommand.run([], mockConfig);

      expect(analytics.logEvent).toHaveBeenCalledWith('action', {
        action: `eas ${TestEasCommand.id}`,
      });
    });
  });

  describe('after exceptions', () => {
    it('flushes analytics', async () => {
      const TestEasCommand = createTestEasCommand();
      try {
        await TestEasCommand.run([], mockConfig).then(() => {
          throw new Error('foo');
        });
      } catch {}

      expect(analytics.flushAsync).toHaveBeenCalled();
    });

    describe('catch', () => {
      it('captures unexpected errors', async () => {
        const TestEasCommand = createTestEasCommand();
        const runAsyncMock = jest.spyOn(TestEasCommand.prototype, 'runAsync');
        const error = new Error('Unexpected, internal error message');
        const sentryScope = {
          setTag: jest.fn(),
          setExtra: jest.fn(),
        };
        const Sentry = jest.requireMock('../../sentry').default;
        Sentry.withScope.mockImplementation((cb: (scope: typeof sentryScope) => void) => {
          cb(sentryScope);
        });
        runAsyncMock.mockImplementation(() => {
          throw error;
        });

        try {
          await TestEasCommand.run([], mockConfig);
        } catch {}

        expect(sentryScope.setTag).toHaveBeenCalledWith('command', TestEasCommand.id);
        expect(sentryScope.setTag).toHaveBeenCalledWith('error_name', error.name);
        expect(sentryScope.setExtra).toHaveBeenCalledWith('commandId', TestEasCommand.id);
        expect(sentryScope.setExtra).toHaveBeenCalledWith(
          'commandMessage',
          `${TestEasCommand.id} command failed.`
        );
        expect(sentryScope.setExtra).toHaveBeenCalledWith('originalMessage', error.message);
        expect(Sentry.captureException).toHaveBeenCalledWith(error);
      });

      it('captures expected command errors', async () => {
        const TestEasCommand = createTestEasCommand();
        const runAsyncMock = jest.spyOn(TestEasCommand.prototype, 'runAsync');
        const { EasCommandError } = require('../errors');
        const Sentry = jest.requireMock('../../sentry').default;
        Sentry.withScope.mockImplementation((cb: (scope: any) => void) => {
          cb({ setTag: jest.fn(), setExtra: jest.fn() });
        });
        runAsyncMock.mockImplementation(() => {
          throw new EasCommandError('Expected user-facing error');
        });

        try {
          await TestEasCommand.run([], mockConfig);
        } catch {}

        expect(Sentry.captureException).toHaveBeenCalledTimes(1);
      });

      it('logs the message', async () => {
        const TestEasCommand = createTestEasCommand();
        const Log = jest.requireMock('../../log').default;
        const logErrorSpy = jest.spyOn(Log, 'errorToStderr');
        const logDebugSpy = jest.spyOn(Log, 'debug');
        const runAsyncMock = jest.spyOn(TestEasCommand.prototype, 'runAsync');
        const error = new Error('Unexpected, internal error message');
        runAsyncMock.mockImplementation(() => {
          throw error;
        });
        try {
          await TestEasCommand.run([], mockConfig);
        } catch {}

        expect(logErrorSpy).toBeCalledWith('Unexpected, internal error message');
        expect(logDebugSpy).toBeCalledWith(error);
      });

      it('skips the message when the command already printed it', async () => {
        const TestEasCommand = createTestEasCommand();
        const Log = jest.requireMock('../../log').default;
        const logErrorSpy = jest.spyOn(Log, 'errorToStderr');
        const logDebugSpy = jest.spyOn(Log, 'debug');
        const { EasCommandError } = require('../errors');
        const Sentry = jest.requireMock('../../sentry').default;
        Sentry.withScope.mockImplementation((cb: (scope: any) => void) => {
          cb({ setTag: jest.fn(), setExtra: jest.fn() });
        });
        const runAsyncMock = jest.spyOn(TestEasCommand.prototype, 'runAsync');
        const error = new EasCommandError('Already printed', { messageAlreadyPrinted: true });
        runAsyncMock.mockImplementation(() => {
          throw error;
        });
        try {
          await TestEasCommand.run([], mockConfig);
        } catch {}

        expect(logErrorSpy).not.toHaveBeenCalled();
        expect(logDebugSpy).toBeCalledWith(error);
        expect(Sentry.captureException).toHaveBeenCalledWith(error);
      });

      it('logs the cleaned message if needed', async () => {
        const TestEasCommand = createTestEasCommand();
        const Log = jest.requireMock('../../log').default;
        const logErrorSpy = jest.spyOn(Log, 'errorToStderr');
        const logDebugSpy = jest.spyOn(Log, 'debug');
        const runAsyncMock = jest.spyOn(TestEasCommand.prototype, 'runAsync');
        const { CombinedError } = require('@urql/core');
        const graphQLErrors = ['Unexpected GraphQL error message'];
        const error = new CombinedError({ graphQLErrors });
        runAsyncMock.mockImplementation(() => {
          throw error;
        });
        try {
          await TestEasCommand.run([], mockConfig);
        } catch {}

        expect(logErrorSpy).toBeCalledWith('Unexpected GraphQL error message');
        expect(logDebugSpy).toBeCalledWith(error);
      });

      it('logs the cleaned message with request ID if present', async () => {
        const TestEasCommand = createTestEasCommand(jsonFlags);
        const Log = jest.requireMock('../../log').default;
        const logErrorSpy = jest.spyOn(Log, 'errorToStderr');
        const logDebugSpy = jest.spyOn(Log, 'debug');
        const runAsyncMock = jest.spyOn(TestEasCommand.prototype, 'runAsync');
        const { CombinedError } = require('@urql/core');
        const { GraphQLError } = require('graphql/error');
        const graphQLError = new GraphQLError(
          'Unexpected GraphQL error message',
          null,
          null,
          null,
          null,
          null,
          {
            errorCode: 'UNKNOWN_GRAPHQL_ERROR',
            requestId: mockRequestId,
          }
        );
        const graphQLErrors = [graphQLError];
        const error = new CombinedError({ graphQLErrors });
        runAsyncMock.mockImplementation(() => {
          throw error;
        });
        await expect(TestEasCommand.run(['--json'], mockConfig)).rejects.toThrow();
        expect(printJsonErrorOutput).toHaveBeenCalledWith({
          message: `Unexpected GraphQL error message\nRequest ID: ${mockRequestId}`,
          requestId: mockRequestId,
        });

        expect(logErrorSpy).toBeCalledWith(
          `Unexpected GraphQL error message\nRequest ID: ${mockRequestId}`
        );
        expect(logDebugSpy).toBeCalledWith(error);
      });

      it('logs the cleaned messages with request IDs if multiple GraphQL errors present', async () => {
        const TestEasCommand = createTestEasCommand();
        const Log = jest.requireMock('../../log').default;
        const logErrorSpy = jest.spyOn(Log, 'errorToStderr');
        const logDebugSpy = jest.spyOn(Log, 'debug');
        const runAsyncMock = jest.spyOn(TestEasCommand.prototype, 'runAsync');
        const { CombinedError } = require('@urql/core');
        const { GraphQLError } = require('graphql/error');
        const graphQLErrors = [
          new GraphQLError('Unexpected GraphQL error message', null, null, null, null, null, {
            errorCode: 'UNKNOWN_GRAPHQL_ERROR',
            requestId: mockRequestId,
          }),
          new GraphQLError('Other GraphQL error message', null, null, null, null, null, {
            errorCode: 'OTHER_GRAPHQL_ERROR',
            requestId: mockRequestId,
          }),
          new GraphQLError('Yet another GraphQL error message', null, null, null, null, null, {
            errorCode: 'YET_ANOTHER_GRAPHQL_ERROR',
            requestId: mockRequestId,
          }),
        ];
        const error = new CombinedError({ graphQLErrors });
        runAsyncMock.mockImplementation(() => {
          throw error;
        });
        try {
          await TestEasCommand.run([], mockConfig);
        } catch {}

        expect(logErrorSpy).toBeCalledWith(
          'Unexpected GraphQL error message\n' +
            `Request ID: ${mockRequestId}\n` +
            'Other GraphQL error message\n' +
            `Request ID: ${mockRequestId}\n` +
            'Yet another GraphQL error message\n' +
            `Request ID: ${mockRequestId}`
        );
        expect(logDebugSpy).toBeCalledWith(error);
      });

      it.each([
        { codes: ['UNAUTHORIZED_ERROR'], expected: 'EAS_PERMISSION_DENIED' },
        { codes: ['UNAUTHORIZED'], expected: 'EAS_PERMISSION_DENIED' },
        { codes: ['AUTHENTICATION_ERROR'], expected: undefined },
        { codes: ['UNAUTHORIZED_ERROR', 'OTHER_ERROR'], expected: undefined },
        { codes: ['UNAUTHORIZED_ERROR'], networkError: new Error('offline'), expected: undefined },
      ])(
        'classifies GraphQL failures with $codes and network error $networkError',
        async ({ codes, expected, networkError }) => {
          const TestEasCommand = createTestEasCommand(jsonFlags);
          const { CombinedError } = require('@urql/core');
          const graphQLErrors = codes.map(errorCode => ({
            message: 'Request failed',
            extensions: { errorCode },
          }));
          jest
            .spyOn(TestEasCommand.prototype, 'runAsync')
            .mockRejectedValue(new CombinedError({ graphQLErrors, networkError }));

          await expect(TestEasCommand.run(['--json'], mockConfig)).rejects.toThrow();
          expect(printJsonErrorOutput).toHaveBeenCalledWith(
            expect.objectContaining({ errorCode: expected })
          );
        }
      );

      it.each([
        { argv: ['--json'] },
        { argv: ['--json=', '--channel'] },
        { argv: ['--json=fixture', '--channel', '--', '--json=literal'] },
        { argv: ['--channel', '--', '--json=some-id'] },
        { argv: ['--json=some-id'] },
        { argv: ['--json=--channel', 'canary'] },
      ])('enables JSON before authentication for $argv', async ({ argv }) => {
        const TestEasCommand = createTestEasCommand({ ...jsonFlags, channel: Flags.string() });
        const SessionManager = jest.requireMock('../../user/SessionManager').default;
        SessionManager.prototype.getUserAsync.mockImplementationOnce(() => {
          expect(enableJsonOutput).toHaveBeenCalled();
          Errors.error('Log in first.', { code: 'EAS_LOGIN_REQUIRED' });
        });

        await expect(TestEasCommand.run(argv, mockConfig)).rejects.toThrow();
        expect(printJsonErrorOutput).toHaveBeenCalledWith(
          expect.objectContaining({ message: 'Log in first.', errorCode: 'EAS_LOGIN_REQUIRED' })
        );
      });

      it('keeps human output for a positional --json after an attached separator', async () => {
        const TestEasCommand = createTestEasCommand({ ...jsonFlags, wait: Flags.boolean() });
        jest
          .spyOn(TestEasCommand.prototype, 'runAsync')
          .mockImplementation(async function (this: InstanceType<typeof TestEasCommand>) {
            await this.parse(TestEasCommand);
          });
        await expect(TestEasCommand.run(['--wait=--', '--json'], mockConfig)).rejects.toThrow();
        expect(enableJsonOutput).not.toHaveBeenCalled();
        expect(printJsonErrorOutput).not.toHaveBeenCalled();
      });

      it('keeps human output when oclif consumes --json=value as an option value', async () => {
        const TestEasCommand = createTestEasCommand({ ...jsonFlags, channel: Flags.string() });
        let parsedFlags;
        jest
          .spyOn(TestEasCommand.prototype, 'runAsync')
          .mockImplementation(async function (this: InstanceType<typeof TestEasCommand>) {
            parsedFlags = (await this.parse(TestEasCommand)).flags;
            throw new Error('test failure');
          });

        await expect(
          TestEasCommand.run(['--channel', '--json=canary'], mockConfig)
        ).rejects.toThrow();
        expect(parsedFlags).toEqual({ channel: '--json=canary' });
        expect(enableJsonOutput).not.toHaveBeenCalled();
        expect(printJsonErrorOutput).not.toHaveBeenCalled();
      });

      it('preserves the exit status and JSON diagnostic for an aborted workflow wait', async () => {
        const TestEasCommand = createTestEasCommand(jsonFlags);
        const { EasCommandError } = require('../errors');
        const message = 'Aborting wait.';
        jest
          .spyOn(TestEasCommand.prototype, 'runAsync')
          .mockRejectedValue(
            new EasCommandError(message, { messageAlreadyPrinted: true, exitCode: 13 })
          );

        await expect(TestEasCommand.run(['--json'], mockConfig)).rejects.toMatchObject({
          oclif: { exit: 13 },
        });
        expect(printJsonErrorOutput).toHaveBeenCalledWith(expect.objectContaining({ message }));
      });

      it('reports a nested JSON command failure once, with its original reason', async () => {
        const Parent = createTestEasCommand(jsonFlags);
        const Child = createTestEasCommand(jsonFlags);
        const { CombinedError } = require('@urql/core');
        jest
          .spyOn(Parent.prototype, 'runAsync')
          .mockImplementation(() => Child.run(['--json'], mockConfig));
        jest
          .spyOn(Child.prototype, 'runAsync')
          .mockRejectedValue(new CombinedError({ networkError: new Error('offline') }));

        await expect(Parent.run(['--json'], mockConfig)).rejects.toThrow('GraphQL request failed.');
        expect(printJsonErrorOutput).toHaveBeenCalledTimes(1);
        expect(printJsonErrorOutput).toHaveBeenCalledWith(
          expect.objectContaining({ message: 'offline' })
        );
      });

      it('reports the command name when it exits without a reason', async () => {
        const TestEasCommand = createTestEasCommand(jsonFlags);
        jest.spyOn(TestEasCommand.prototype, 'runAsync').mockImplementation(() => Errors.exit(1));

        await expect(TestEasCommand.run(['--json'], mockConfig)).rejects.toThrow();
        expect(printJsonErrorOutput).toHaveBeenCalledWith(
          expect.objectContaining({ message: 'testEasCommand command failed.' })
        );
      });

      it.each([
        { name: 'forwarded', flags: jsonFlags, argv: ['--', '--json'] },
        { name: 'unsupported', flags: {}, argv: ['--json'] },
      ])('ignores --json when it is $name', async ({ flags, argv }) => {
        const TestEasCommand = createTestEasCommand(flags);
        jest.spyOn(TestEasCommand.prototype, 'runAsync').mockRejectedValue(new Error('failed'));

        await expect(TestEasCommand.run(argv, mockConfig)).rejects.toThrow();
        expect(enableJsonOutput).not.toHaveBeenCalled();
        expect(printJsonErrorOutput).not.toHaveBeenCalled();
      });

      it('re-throws the error with default base message', async () => {
        const TestEasCommand = createTestEasCommand();
        const runAsyncMock = jest.spyOn(TestEasCommand.prototype, 'runAsync');
        runAsyncMock.mockImplementation(() => {
          throw new Error('Error message');
        });
        try {
          await TestEasCommand.run([], mockConfig);
        } catch (caughtError) {
          expect(caughtError).toBeInstanceOf(Error);
          expect((caughtError as Error).message).toEqual('testEasCommand command failed.');
        }
      });

      it('re-throws the error with a different default base message in case of CombinedError', async () => {
        const TestEasCommand = createTestEasCommand();
        const runAsyncMock = jest.spyOn(TestEasCommand.prototype, 'runAsync');
        const { CombinedError } = require('@urql/core');
        runAsyncMock.mockImplementation(() => {
          const graphQLErrors = ['Unexpected GraphQL error message'];
          throw new CombinedError({ graphQLErrors });
        });
        try {
          await TestEasCommand.run([], mockConfig);
        } catch (caughtError) {
          expect(caughtError).toBeInstanceOf(Error);
          expect((caughtError as Error).message).toEqual('GraphQL request failed.');
        }
      });

      it('re-throws the error with a different default base message in case of CombinedError with multiple GraphQLErrors', async () => {
        const TestEasCommand = createTestEasCommand();
        const runAsyncMock = jest.spyOn(TestEasCommand.prototype, 'runAsync');
        const { CombinedError } = require('@urql/core');
        const { GraphQLError } = require('graphql/error');
        runAsyncMock.mockImplementation(() => {
          const graphQLErrors = [
            new GraphQLError('Unexpected GraphQL error message', null, null, null, null, null, {
              errorCode: 'UNEXPECTED_GRAPHQL_ERROR',
              requestId: mockRequestId,
            }),
            new GraphQLError('Other GraphQL error message', null, null, null, null, null, {
              errorCode: 'OTHER_GRAPHQL_ERROR',
              requestId: mockRequestId,
            }),
            new GraphQLError('Yet another GraphQL error message', null, null, null, null, null, {
              errorCode: 'YET_ANOTHER_GRAPHQL_ERROR',
              requestId: mockRequestId,
            }),
          ];
          throw new CombinedError({ graphQLErrors });
        });
        try {
          await TestEasCommand.run([], mockConfig);
        } catch (caughtError) {
          expect(caughtError).toBeInstanceOf(Error);
          expect((caughtError as Error).message).toEqual('GraphQL request failed.');
        }
      });
    });
  });
});
