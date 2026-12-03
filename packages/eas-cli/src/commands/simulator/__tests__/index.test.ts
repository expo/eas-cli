import { Config } from '@oclif/core';
import { CombinedError } from '@urql/core';
import * as fs from 'fs-extra';
import { GraphQLError } from 'graphql';

import { SimulatorEvent, isAnalyticsOptedOutAsync } from '../../../analytics/AnalyticsManager';
import { getAgentTelemetryContext } from '../../../analytics/agent';
import { ExpoGraphqlClient } from '../../../commandUtils/context/contextUtils/createGraphqlClient';
import fetch from '../../../fetch';
import {
  AppPlatform,
  CreateDeviceRunSessionMutation,
  DeviceRunSessionByIdQuery,
  DeviceRunSessionEgress,
  DeviceRunSessionRequestOrigin,
  DeviceRunSessionResourceClass,
  DeviceRunSessionStatus,
  DeviceRunSessionType,
  JobRunStatus,
  StatuspageServiceName,
} from '../../../graphql/generated';
import { DeviceRunSessionMutation } from '../../../graphql/mutations/DeviceRunSessionMutation';
import { DeviceRunSessionAvailabilityQuery } from '../../../graphql/queries/DeviceRunSessionAvailabilityQuery';
import { DeviceRunSessionQuery } from '../../../graphql/queries/DeviceRunSessionQuery';
import Log from '../../../log';
import { ora } from '../../../ora';
import { promptAsync } from '../../../prompts';
import { runLocalEgressAsync } from '../../../simulator/egress';
import {
  EAS_SIMULATOR_SESSION_ID,
  SIMULATOR_DOTENV_FILE_HEADER,
  SIMULATOR_DOTENV_FILE_NAME,
  loadSimulatorEnvAsync,
  resetSimulatorEnvAsync,
} from '../../../simulator/env';
import { resolveExpoGoSdkVersionAsync } from '../../../simulator/expoGo';
import { applyStartConfigAsync } from '../../../simulator/startSetup';
import { ControlConfigExecutionError } from '../../../simulator/controlConfig';
import * as promiseUtils from '../../../utils/promise';
import {
  enableJsonOutput,
  printJsonOnlyOutput,
  printJsonOnlyOutputAsync,
} from '../../../utils/json';
import { ignoreOutputErrors, writeToStdoutAsync } from '../../../utils/stdout';
import { maybeWarnAboutEasOutagesAsync } from '../../../utils/statuspageService';
import Simulator from '../index';

jest.mock('fs-extra');
jest.mock('../../../simulator/startSetup');
jest.mock('../../../analytics/AnalyticsManager', () => ({
  ...jest.requireActual('../../../analytics/AnalyticsManager'),
  isAnalyticsOptedOutAsync: jest.fn(),
}));
jest.mock('../../../analytics/agent');
jest.mock('../../../graphql/mutations/DeviceRunSessionMutation');
jest.mock('../../../graphql/queries/DeviceRunSessionAvailabilityQuery');
jest.mock('../../../fetch');
jest.mock('../../../graphql/queries/DeviceRunSessionQuery');
jest.mock('../../../log', () => ({
  __esModule: true,
  default: {
    debug: jest.fn(),
    log: jest.fn(),
    newLine: jest.fn(),
    warn: jest.fn(),
    warnToStderr: jest.fn(),
    error: jest.fn(),
    errorToStderr: jest.fn(),
    succeed: jest.fn(),
    withTick: jest.fn(),
  },
  link: jest.fn((url: string) => url),
  learnMore: jest.fn((url: string) => `Learn more: ${url}`),
}));
jest.mock('../../../simulator/env', () => ({
  ...jest.requireActual('../../../simulator/env'),
  loadSimulatorEnvAsync: jest.fn(),
  resetSimulatorEnvAsync: jest.fn(),
}));
jest.mock('../../../simulator/expoGo');
jest.mock('../../../utils/json');
jest.mock('../../../utils/stdout');
jest.mock('../../../utils/statuspageService');
jest.mock('../../../utils/promise', () => ({
  ...jest.requireActual('../../../utils/promise'),
  sleepAsync: jest.fn().mockResolvedValue(undefined),
}));
jest.mock('../../../prompts');
jest.mock('../../../simulator/egress', () => ({
  ...jest.requireActual('../../../simulator/egress'),
  runLocalEgressAsync: jest.fn(),
}));
jest.mock('../../../ora', () => ({
  ora: jest.fn(() => {
    const spinner = {
      fail: jest.fn(),
      start: jest.fn(),
      stop: jest.fn(),
      succeed: jest.fn(),
    };
    spinner.start.mockReturnValue(spinner);
    return spinner;
  }),
}));

type CreatedDeviceRunSession =
  CreateDeviceRunSessionMutation['deviceRunSession']['createDeviceRunSession'];
type DeviceRunSessionById = DeviceRunSessionByIdQuery['deviceRunSessions']['byId'];

const graphqlClient = {} as ExpoGraphqlClient;
const projectDir = '/test/project';
const simulatorDotenvPath = `${projectDir}/.env.eas-simulator`;
const deviceRunSessionUrl =
  'https://expo.dev/accounts/testuser/projects/testapp/simulator-sessions/session-123';
const deviceRunSessionPreviewUrl = `${deviceRunSessionUrl}/preview`;

const mockCreateDeviceRunSessionAsync = jest.mocked(
  DeviceRunSessionMutation.createDeviceRunSessionAsync
);
const mockEnsureDeviceRunSessionStoppedAsync = jest.mocked(
  DeviceRunSessionMutation.ensureDeviceRunSessionStoppedAsync
);
const mockAvailabilityByAppIdAsync = jest.mocked(DeviceRunSessionAvailabilityQuery.byAppIdAsync);
const mockByIdAsync = jest.mocked(DeviceRunSessionQuery.byIdAsync);
const mockJobRunErrorsByIdAsync = jest.mocked(DeviceRunSessionQuery.jobRunErrorsByIdAsync);
const mockFetch = jest.mocked(fetch);
const mockLoadSimulatorEnvAsync = jest.mocked(loadSimulatorEnvAsync);
const mockLogEvent = jest.fn();
const mockFlushAsync = jest.fn(async () => {});
const mockResetSimulatorEnvAsync = jest.mocked(resetSimulatorEnvAsync);
const mockResolveExpoGoSdkVersionAsync = jest.mocked(resolveExpoGoSdkVersionAsync);
const mockOra = jest.mocked(ora);
const mockPromptAsync = jest.mocked(promptAsync);
const mockGetAgentTelemetryContext = jest.mocked(getAgentTelemetryContext);
const mockIsAnalyticsOptedOutAsync = jest.mocked(isAnalyticsOptedOutAsync);
const mockEnableJsonOutput = jest.mocked(enableJsonOutput);
const mockPrintJsonOnlyOutputAsync = jest.mocked(printJsonOnlyOutputAsync);

function makeCreatedDeviceRunSession(
  overrides: Partial<CreatedDeviceRunSession> = {}
): CreatedDeviceRunSession {
  return {
    id: 'session-123',
    status: DeviceRunSessionStatus.InProgress,
    app: {
      id: 'app-123',
      slug: 'testapp',
      ownerAccount: {
        id: 'account-123',
        name: 'testuser',
      },
    },
    turtleJobRun: {
      id: 'job-123',
    },
    ...overrides,
  };
}

function makeDeviceRunSession(overrides: Partial<DeviceRunSessionById> = {}): DeviceRunSessionById {
  return {
    id: 'session-123',
    name: null,
    tags: [],
    publicPreview: false,
    status: DeviceRunSessionStatus.InProgress,
    type: DeviceRunSessionType.AgentDevice,
    platform: AppPlatform.Ios,
    createdAt: '2025-01-01T00:00:00.000Z',
    startedAt: '2025-01-01T00:00:05.000Z',
    finishedAt: null,
    updatedAt: '2025-01-01T00:01:00.000Z',
    app: {
      id: 'app-123',
      slug: 'testapp',
      ownerAccount: {
        id: 'account-123',
        name: 'testuser',
      },
    },
    artifacts: [],
    remoteConfig: {
      __typename: 'AgentDeviceRunSessionRemoteConfig',
      agentDeviceRemoteSessionUrl: 'https://agent.example.com',
      agentDeviceRemoteSessionToken: 'token-123',
      webPreviewUrl: 'https://preview.example.com',
    },
    turtleJobRun: {
      id: 'job-123',
      status: JobRunStatus.InProgress,
    },
    ...overrides,
  };
}

function getMockOclifConfig(): Config {
  const config = new Config({ root: __dirname });
  config.runHook = async () => ({
    failures: [],
    successes: [],
  });
  return config;
}

describe(Simulator, () => {
  const mockConfig = getMockOclifConfig();
  const previousDeviceRunSessionId = process.env[EAS_SIMULATOR_SESSION_ID];

  beforeEach(() => {
    jest.restoreAllMocks();
    jest.clearAllMocks();
    jest.mocked(ignoreOutputErrors).mockReturnValue(() => {});
    jest.mocked(applyStartConfigAsync).mockReset().mockResolvedValue([]);
    delete process.env[EAS_SIMULATOR_SESSION_ID];
    mockJobRunErrorsByIdAsync.mockResolvedValue(null);
    mockAvailabilityByAppIdAsync.mockResolvedValue({ accountName: 'testuser', available: true });
    mockCreateDeviceRunSessionAsync.mockResolvedValue(makeCreatedDeviceRunSession());
    mockEnsureDeviceRunSessionStoppedAsync.mockResolvedValue({
      id: 'session-123',
      status: DeviceRunSessionStatus.Stopped,
    });
    mockByIdAsync.mockReset().mockResolvedValue(makeDeviceRunSession());
    mockLoadSimulatorEnvAsync.mockResolvedValue();
    mockResetSimulatorEnvAsync.mockResolvedValue();
    mockResolveExpoGoSdkVersionAsync.mockResolvedValue('55.0.0');
    jest.mocked(fs.writeFile).mockResolvedValue(undefined as never);
    mockGetAgentTelemetryContext.mockReturnValue(null);
    mockIsAnalyticsOptedOutAsync.mockResolvedValue(false);
  });

  afterAll(() => {
    if (previousDeviceRunSessionId === undefined) {
      delete process.env[EAS_SIMULATOR_SESSION_ID];
    } else {
      process.env[EAS_SIMULATOR_SESSION_ID] = previousDeviceRunSessionId;
    }
  });

  function createCommand(
    argv: string[],
    { isExpoAdmin = false }: { isExpoAdmin?: boolean } = {}
  ): {
    command: Simulator;
    getContextAsync: jest.SpyInstance;
  } {
    const command = new Simulator(argv, mockConfig);
    // @ts-expect-error getContextAsync is protected
    const getContextAsync = jest.spyOn(command, 'getContextAsync').mockResolvedValue({
      loggedIn: { actor: { isExpoAdmin }, graphqlClient },
      analytics: { logEvent: mockLogEvent, flushAsync: mockFlushAsync, setActor: jest.fn() },
      projectDir,
      projectId: 'project-123',
    });
    return { command, getContextAsync };
  }

  describe('imported session configuration', () => {
    const configPath = '/test/simulator.json';
    const localEgressSession = makeDeviceRunSession({
      remoteConfig: {
        __typename: 'WebPreviewOnlyRunSessionRemoteConfig',
        previewUrl: 'https://expo.dev/preview',
        previewApiUrl: 'https://sim.example.test',
        previewToken: 'private-token',
        egressUrl: 'https://egress.example.com',
        egressToken: 'token',
        egressFingerprint: 'fp',
        egressPort: 8899,
      },
    });
    function config(start: object = { platform: 'ios' }, actions?: object[]): void {
      jest
        .mocked(fs.readJson)
        .mockResolvedValue({ version: 1, start, ...(actions ? { actions } : {}) } as never);
      mockByIdAsync.mockResolvedValue(
        makeDeviceRunSession({
          remoteConfig: {
            __typename: 'WebPreviewOnlyRunSessionRemoteConfig',
            previewUrl: 'https://expo.dev/preview',
            previewApiUrl: 'https://sim.example.test',
            previewToken: 'private-token',
          },
        })
      );
    }

    it('enables JSON output before import preflight can fail', async () => {
      config({ unknown: true });
      const { command, getContextAsync } = createCommand(['--import', configPath, '--json']);
      await expect(command.runAsync()).rejects.toThrow('Unknown or invocation-only');
      expect(mockEnableJsonOutput).toHaveBeenCalledTimes(1);
      expect(mockEnableJsonOutput.mock.invocationCallOrder[0]).toBeLessThan(
        jest.mocked(fs.readJson).mock.invocationCallOrder[0]
      );
      expect(getContextAsync).not.toHaveBeenCalled();
      expect(mockCreateDeviceRunSessionAsync).not.toHaveBeenCalled();
    });

    it('creates from saved flags with explicit CLI overrides and unchanged output without actions', async () => {
      config({
        platform: 'ios',
        name: 'Saved name',
        type: 'web-preview-only',
        device: 'Saved phone',
        tag: ['saved'],
      });
      const { command } = createCommand(['--import', configPath, '--name', 'CLI name', '--json']);
      await command.runAsync();
      expect(mockCreateDeviceRunSessionAsync).toHaveBeenCalledWith(
        graphqlClient,
        expect.objectContaining({
          name: 'CLI name',
          type: DeviceRunSessionType.WebPreviewOnly,
          ios: { deviceIdentifier: 'Saved phone' },
          tags: ['saved'],
        })
      );
      expect(applyStartConfigAsync).not.toHaveBeenCalled();
      expect(mockPrintJsonOnlyOutputAsync).toHaveBeenCalledWith(
        expect.not.objectContaining({ setup: expect.anything() })
      );
    });

    it.each(
      (['ios', 'android'] as const).flatMap(platform =>
        (['attached', 'detached', 'json'] as const).flatMap(mode =>
          (['env', 'dotenv'] as const).flatMap(output =>
            [false, true].map(egress => ({ platform, mode, output, egress }))
          )
        )
      )
    )(
      'preserves ordinary startup with saved settings: $platform/$mode/$output, egress=$egress',
      async ({ platform, mode, output, egress }) => {
        const listeners = process.listeners('SIGINT');
        const start = {
          platform,
          type: 'web-preview-only',
          name: 'Startup regression',
          device: platform === 'ios' ? 'iPhone 17 Pro' : 'pixel_7',
          'out-config-type': output,
          ...(egress ? { egress: 'local' } : {}),
        };
        const ready = makeDeviceRunSession({
          platform: platform === 'ios' ? AppPlatform.Ios : AppPlatform.Android,
          remoteConfig: {
            __typename: 'WebPreviewOnlyRunSessionRemoteConfig',
            previewUrl: 'https://expo.dev/preview',
            previewApiUrl: 'https://sim.example.test',
            previewToken: 'private-token',
            ...(egress
              ? {
                  egressUrl: 'https://egress.example.com',
                  egressToken: 'token',
                  egressFingerprint: 'fp',
                  egressPort: 8899,
                }
              : {}),
          },
        });
        const runAsync = async (saved: boolean): Promise<object> => {
          jest.clearAllMocks();
          jest.mocked(fs.readJson).mockResolvedValue({ version: 1, start } as never);
          mockByIdAsync
            .mockReset()
            .mockResolvedValueOnce(ready)
            .mockResolvedValue({ ...ready, status: DeviceRunSessionStatus.Stopped });
          jest.mocked(runLocalEgressAsync).mockImplementation(async ({ signal, onConnected }) => {
            onConnected?.();
            await new Promise<void>(resolve => {
              signal.addEventListener(
                'abort',
                () => {
                  resolve();
                },
                { once: true }
              );
            });
          });
          const argv = saved
            ? ['--import', configPath]
            : Object.entries(start).flatMap(([name, value]) => [`--${name}`, value]);
          if (mode !== 'attached') {
            argv.push(mode === 'json' ? '--json' : '--non-interactive');
          }
          await createCommand(argv).command.runAsync();
          expect(applyStartConfigAsync).not.toHaveBeenCalled();
          expect(fs.readJson).toHaveBeenCalledTimes(saved ? 1 : 0);
          expect(runLocalEgressAsync).toHaveBeenCalledTimes(egress && mode === 'attached' ? 1 : 0);
          expect(fs.writeFile).toHaveBeenCalledTimes(
            output === 'dotenv' ? (mode === 'json' ? 1 : 2) : 0
          );
          expect(process.listeners('SIGINT')).toEqual(listeners);
          return {
            create: mockCreateDeviceRunSessionAsync.mock.calls,
            output: jest.mocked(Log.log).mock.calls,
            warnings: jest.mocked(Log.warn).mock.calls,
            newLines: jest.mocked(Log.newLine).mock.calls,
            json: mockPrintJsonOnlyOutputAsync.mock.calls,
            writes: jest.mocked(fs.writeFile).mock.calls,
            cleanup: mockResetSimulatorEnvAsync.mock.calls,
            stop: mockEnsureDeviceRunSessionStoppedAsync.mock.calls,
            egress: jest.mocked(runLocalEgressAsync).mock.calls.map(([options]) => ({
              url: options.url,
              port: options.port,
              platform: options.platform,
              aborted: options.signal.aborted,
            })),
          };
        };
        const ordinary = await runAsync(false);
        expect(await runAsync(true)).toEqual(ordinary);
      }
    );

    it('applies actions after readiness and includes parsed setup results in one JSON object', async () => {
      config(undefined, [{ action: 'appearance.set', params: { value: 'dark' } }]);
      jest.mocked(applyStartConfigAsync).mockImplementationOnce(async () => {
        expect(fs.writeFile).not.toHaveBeenCalled();
        return [{ action: 'appearance.set', output: '{"value":"dark"}', file: null }];
      });
      const { command } = createCommand(['--import', configPath, '--json']);
      await command.runAsync();
      expect(jest.mocked(applyStartConfigAsync).mock.invocationCallOrder[0]).toBeGreaterThan(
        mockByIdAsync.mock.invocationCallOrder[0]
      );
      expect(applyStartConfigAsync).toHaveBeenCalledWith(
        { apiUrl: 'https://sim.example.test', token: 'private-token' },
        expect.objectContaining({ path: configPath }),
        { signal: expect.any(AbortSignal), onProgress: undefined }
      );
      expect(mockPrintJsonOnlyOutputAsync).toHaveBeenCalledTimes(1);
      expect(mockPrintJsonOnlyOutputAsync).toHaveBeenCalledWith(
        expect.objectContaining({
          id: 'session-123',
          setup: {
            config: configPath,
            results: [{ action: 'appearance.set', output: { value: 'dark' }, file: null }],
          },
        })
      );
      expect(mockEnsureDeviceRunSessionStoppedAsync).not.toHaveBeenCalled();
      expect(fs.writeFile).toHaveBeenCalledTimes(1);
      expect(fs.writeFile).toHaveBeenCalledWith(
        simulatorDotenvPath,
        SIMULATOR_DOTENV_FILE_HEADER + `${EAS_SIMULATOR_SESSION_ID}='session-123'\n`
      );
    });

    it.each([false, true])(
      'prints normal ready output before importing, detached=%s',
      async detached => {
        config({ platform: 'ios' }, [{ action: 'tap', params: { x: 0.5, y: 0.5 } }]);
        const ready = makeDeviceRunSession({
          remoteConfig: {
            __typename: 'WebPreviewOnlyRunSessionRemoteConfig',
            previewUrl: 'https://expo.dev/preview',
            previewApiUrl: 'https://sim.example.test',
            previewToken: 'private-token',
          },
        });
        mockByIdAsync
          .mockResolvedValueOnce(ready)
          .mockResolvedValueOnce({ ...ready, status: DeviceRunSessionStatus.Stopped });
        jest
          .mocked(applyStartConfigAsync)
          .mockImplementationOnce(async (_access, _config, options) => {
            expect(fs.writeFile).not.toHaveBeenCalled();
            const output = jest.mocked(Log.log).mock.calls.map(([line]) => String(line));
            const preview = output.findIndex(line => line.includes(deviceRunSessionPreviewUrl));
            const importing = output.findIndex(line => line.includes('Importing 1 action from'));
            expect(preview).toBeGreaterThanOrEqual(0);
            expect(importing).toBeGreaterThan(preview);
            options.onProgress?.({ step: 1, total: 1, action: 'tap', status: 'running' });
            const result = { action: 'tap', output: '', file: null };
            options.onProgress?.({ step: 1, total: 1, action: 'tap', status: 'completed', result });
            return [result];
          });
        await createCommand([
          '--import',
          configPath,
          ...(detached ? ['--non-interactive'] : []),
        ]).command.runAsync();
        expect(fs.writeFile).toHaveBeenCalledWith(
          simulatorDotenvPath,
          expect.stringContaining(`${EAS_SIMULATOR_SESSION_ID}='session-123'`)
        );
        const spinners = jest.mocked(ora).mock.results.map(result => result.value);
        expect(
          spinners.some(spinner =>
            spinner.succeed.mock.calls.some(([text]: [string]) => text === '[1/1] tap completed')
          )
        ).toBe(true);
      }
    );

    it('identifies failed and skipped imported steps after printing the preview', async () => {
      config({ platform: 'ios' }, [
        { action: 'appearance.get' },
        { action: 'tap' },
        { action: 'clipboard.read' },
      ]);
      jest
        .mocked(applyStartConfigAsync)
        .mockRejectedValueOnce(
          new ControlConfigExecutionError(
            2,
            'tap',
            [{ action: 'appearance.get', output: 'dark', file: null }],
            new Error('refused')
          )
        );
      await expect(
        createCommand(['--import', configPath, '--non-interactive']).command.runAsync()
      ).rejects.toThrow('refused');
      expect(jest.mocked(Log.log)).toHaveBeenCalledWith('1 completed · 1 failed · 1 skipped');
      expect(jest.mocked(Log.log)).toHaveBeenCalledWith('  [3/3] clipboard.read skipped');
      const spinners = jest.mocked(ora).mock.results.map(result => result.value);
      expect(
        spinners.some(spinner =>
          spinner.fail.mock.calls.some(([text]: [string]) => text === '[2/3] tap failed')
        )
      ).toBe(true);
    });

    it('prints imported text and saved files after the ready preview URL', async () => {
      config(undefined, [{ action: 'appearance.get' }, { action: 'screenshot.capture' }]);
      jest
        .mocked(applyStartConfigAsync)
        .mockImplementationOnce(async (_access, _config, options) => {
          const results = [
            { action: 'appearance.get', output: 'dark', file: null },
            { action: 'screenshot.capture', output: '', file: '/test/screenshot.png' },
          ];
          for (const [index, result] of results.entries()) {
            options.onProgress?.({
              step: index + 1,
              total: results.length,
              action: result.action,
              status: 'completed',
              result,
            });
          }
          return results;
        });
      await createCommand(['--import', configPath, '--non-interactive']).command.runAsync();
      const output = jest.mocked(Log.log).mock.calls.map(([line]) => String(line));
      const preview = output.findIndex(line => line.includes(deviceRunSessionPreviewUrl));
      expect(preview).toBeGreaterThanOrEqual(0);
      expect(output.indexOf('dark')).toBeGreaterThan(preview);
      expect(output.indexOf('Saved /test/screenshot.png')).toBeGreaterThan(preview);
    });

    it('preserves the setup error when the stopped session dotenv cannot be cleaned up', async () => {
      config(undefined, [{ action: 'appearance.get' }]);
      jest.mocked(applyStartConfigAsync).mockRejectedValueOnce(new Error('native action refused'));
      mockResetSimulatorEnvAsync.mockRejectedValueOnce(new Error('read-only file'));
      const listeners = process.listeners('SIGINT');
      await expect(
        createCommand(['--import', configPath, '--non-interactive']).command.runAsync()
      ).rejects.toThrow('native action refused');
      expect(mockEnsureDeviceRunSessionStoppedAsync).toHaveBeenCalledWith(
        graphqlClient,
        'session-123'
      );
      expect(Log.warn).toHaveBeenCalledWith(
        expect.stringContaining('could not be cleaned up: read-only file')
      );
      expect(process.listeners('SIGINT')).toEqual(listeners);
    });

    it('stops only the newly created session on setup failure and retains completed JSON results', async () => {
      config(undefined, [{ action: 'appearance.set' }, { action: 'appearance.get' }]);
      process.env[EAS_SIMULATOR_SESSION_ID] = 'previous-session';
      jest
        .mocked(applyStartConfigAsync)
        .mockRejectedValue(
          new ControlConfigExecutionError(
            2,
            'appearance.get',
            [{ action: 'appearance.set', output: '"dark"', file: null }],
            new Error('refused')
          )
        );
      const prior = process.exitCode;
      const listeners = process.listenerCount('SIGINT');
      try {
        await createCommand(['--import', configPath, '--json']).command.runAsync();
        expect(process.exitCode).toBe(1);
        expect(mockEnsureDeviceRunSessionStoppedAsync).toHaveBeenCalledWith(
          graphqlClient,
          'session-123'
        );
        expect(mockEnsureDeviceRunSessionStoppedAsync).toHaveBeenCalledTimes(1);
        expect(fs.writeFile).not.toHaveBeenCalled();
        expect(mockResetSimulatorEnvAsync).toHaveBeenCalledWith(projectDir, 'session-123');
        expect(printJsonOnlyOutput).toHaveBeenCalledWith(
          expect.objectContaining({
            id: 'session-123',
            stopped: true,
            setup: expect.objectContaining({
              results: [{ action: 'appearance.set', output: 'dark', file: null }],
              error: expect.objectContaining({ step: 2, action: 'appearance.get' }),
            }),
          })
        );
        expect(process.listenerCount('SIGINT')).toBe(listeners);
      } finally {
        process.exitCode = prior;
      }
    });

    it.each([
      { imported: false, jsonFlag: true },
      { imported: true, jsonFlag: true },
      { imported: true, jsonFlag: false },
    ])(
      'stops startup interrupted during its final dotenv write, imported=$imported, json=$jsonFlag',
      async ({ imported, jsonFlag }) => {
        jest.spyOn(process, 'exit').mockImplementation(code => {
          throw new Error(`process.exit(${code})`);
        });
        config(undefined, imported ? [{ action: 'appearance.get' }] : undefined);
        jest.mocked(fs.writeFile).mockImplementationOnce(async () => {
          process.emit('SIGINT');
        });
        const listeners = process.listeners('SIGINT');
        await expect(
          createCommand([
            '--import',
            configPath,
            ...(jsonFlag ? ['--json'] : ['--non-interactive']),
          ]).command.runAsync()
        ).rejects.toThrow('process.exit(130)');
        // The interrupt path stops the session; the startup error path must not stop it again.
        expect(mockEnsureDeviceRunSessionStoppedAsync).toHaveBeenCalledTimes(1);
        expect(mockEnsureDeviceRunSessionStoppedAsync).toHaveBeenCalledWith(
          graphqlClient,
          'session-123'
        );
        expect(mockResetSimulatorEnvAsync).toHaveBeenCalledWith(projectDir, 'session-123');
        expect(printJsonOnlyOutput).not.toHaveBeenCalled();
        expect(mockPrintJsonOnlyOutputAsync).not.toHaveBeenCalled();
        expect(process.listeners('SIGINT')).toEqual(listeners);
      }
    );

    it.each(
      ['interactive', 'detached', 'json'].flatMap(mode =>
        ['failure', 'interruption'].map(outcome => ({ mode, outcome }))
      )
    )(
      'keeps previous session credentials after imported $outcome in $mode mode',
      async ({ mode, outcome }) => {
        config(undefined, [{ action: 'appearance.set' }]);
        process.env[EAS_SIMULATOR_SESSION_ID] = 'previous-session';
        const previous =
          SIMULATOR_DOTENV_FILE_HEADER +
          "EAS_SIMULATOR_SESSION_ID='previous-session'\nEAS_SIMULATOR_EGRESS_TOKEN='previous-token'\n";
        let saved = previous;
        jest.mocked(fs.readFile).mockImplementation(async () => saved as never);
        jest.mocked(fs.writeFile).mockImplementation(async (_path, content) => {
          saved = String(content);
        });
        mockResetSimulatorEnvAsync.mockImplementationOnce(
          jest.requireActual('../../../simulator/env').resetSimulatorEnvAsync
        );
        jest
          .mocked(applyStartConfigAsync)
          .mockImplementationOnce(async (_access, _config, { signal }) => {
            if (outcome === 'interruption') {
              process.emit('SIGINT');
              signal.throwIfAborted();
            }
            throw new Error('setup failed');
          });
        jest.spyOn(process, 'exit').mockImplementation(() => {
          throw new Error('interrupted');
        });
        const priorExitCode = process.exitCode;
        const listeners = process.listeners('SIGINT');
        try {
          const command = createCommand([
            '--import',
            configPath,
            ...(mode === 'json' ? ['--json'] : mode === 'detached' ? ['--non-interactive'] : []),
          ]).command;
          if (mode === 'json' && outcome === 'failure') {
            await command.runAsync();
            expect(process.exitCode).toBe(1);
          } else {
            await expect(command.runAsync()).rejects.toThrow(
              outcome === 'interruption' ? 'interrupted' : 'setup failed'
            );
          }
          expect(saved).toBe(previous);
          expect(fs.writeFile).not.toHaveBeenCalled();
          expect(mockEnsureDeviceRunSessionStoppedAsync).toHaveBeenCalledTimes(1);
          expect(mockEnsureDeviceRunSessionStoppedAsync).toHaveBeenCalledWith(
            graphqlClient,
            'session-123'
          );
          expect(process.listeners('SIGINT')).toEqual(listeners);
        } finally {
          process.exitCode = priorExitCode;
          jest.mocked(fs.readFile).mockReset();
        }
      }
    );

    it('reports unconfirmed cleanup rather than implying the session stopped', async () => {
      config(undefined, [{ action: 'appearance.set' }]);
      jest.mocked(applyStartConfigAsync).mockRejectedValue(new Error('setup failed'));
      mockEnsureDeviceRunSessionStoppedAsync.mockRejectedValue(new Error('network failed'));
      const prior = process.exitCode;
      try {
        await createCommand(['--import', configPath, '--json']).command.runAsync();
        expect(printJsonOnlyOutput).toHaveBeenCalledWith(
          expect.objectContaining({ stopped: false })
        );
        expect(mockResetSimulatorEnvAsync).not.toHaveBeenCalled();
        expect(Log.warnToStderr).toHaveBeenCalledWith(
          expect.stringContaining('simulator:stop --id session-123')
        );
      } finally {
        process.exitCode = prior;
      }
    });

    it('rejects Android actions and invalid files before creating a session', async () => {
      config({ platform: 'android' }, [{ action: 'appearance.set' }]);
      await expect(
        createCommand(['--import', configPath, '--non-interactive']).command.runAsync()
      ).rejects.toThrow('not supported on Android');
      expect(mockCreateDeviceRunSessionAsync).not.toHaveBeenCalled();
      config({ typo: 'value' });
      const { command, getContextAsync } = createCommand(['--import', configPath]);
      await expect(command.runAsync()).rejects.toThrow('Unknown or invocation-only');
      expect(getContextAsync).not.toHaveBeenCalled();
    });

    it('rejects explicit capture fields when the CLI disables saved capture', async () => {
      config({ platform: 'ios', 'network-capture': true });
      await expect(
        createCommand([
          '--import',
          configPath,
          '--no-network-capture',
          '--network-capture-field',
          'header',
        ]).command.runAsync()
      ).rejects.toThrow('--network-capture-field requires --network-capture');
      expect(mockCreateDeviceRunSessionAsync).not.toHaveBeenCalled();
    });

    it('allows Android start settings without actions', async () => {
      config({ platform: 'android' });
      await createCommand(['--import', configPath, '--json']).command.runAsync();
      expect(mockCreateDeviceRunSessionAsync).toHaveBeenCalledWith(
        graphqlClient,
        expect.objectContaining({ platform: AppPlatform.Android })
      );
      expect(applyStartConfigAsync).not.toHaveBeenCalled();
    });

    it('uses the existing platform prompt and attached-session lifecycle in interactive mode', async () => {
      config({}, [{ action: 'appearance.set' }]);
      const ready = makeDeviceRunSession({
        remoteConfig: {
          __typename: 'WebPreviewOnlyRunSessionRemoteConfig',
          previewUrl: 'https://expo.dev/preview',
          previewApiUrl: 'https://sim.example.test',
          previewToken: 'private-token',
        },
      });
      mockPromptAsync.mockResolvedValueOnce({ selectedPlatform: AppPlatform.Ios });
      mockByIdAsync
        .mockResolvedValueOnce(ready)
        .mockResolvedValueOnce({ ...ready, status: DeviceRunSessionStatus.Stopped });
      const listeners = process.listeners('SIGINT');
      await createCommand(['--import', configPath]).command.runAsync();
      expect(mockPromptAsync).toHaveBeenCalledWith(
        expect.objectContaining({ message: 'Select platform' })
      );
      expect(applyStartConfigAsync).toHaveBeenCalledTimes(1);
      expect(mockByIdAsync).toHaveBeenCalledTimes(2);
      expect(mockResetSimulatorEnvAsync).toHaveBeenCalledWith(projectDir, 'session-123');
      expect(process.listeners('SIGINT')).toEqual(listeners);
      expect(printJsonOnlyOutput).not.toHaveBeenCalled();
      expect(mockPrintJsonOnlyOutputAsync).not.toHaveBeenCalled();
    });

    it.each([['--non-interactive'], ['--json']])(
      'refuses an incomplete platform without prompting: %j',
      async mode => {
        config({}, [{ action: 'appearance.set' }]);
        await expect(
          createCommand(['--import', configPath, mode]).command.runAsync()
        ).rejects.toThrow('platform flag must be set');
        expect(mockPromptAsync).not.toHaveBeenCalled();
        expect(mockCreateDeviceRunSessionAsync).not.toHaveBeenCalled();
      }
    );

    it.each(['CI', 'pipe'])('inherits non-interactive defaults for %s', async mode => {
      config({}, [{ action: 'appearance.set' }]);
      const priorCi = process.env.CI;
      const priorTty = process.stdin.isTTY;
      try {
        if (mode === 'CI') {
          process.env.CI = 'true';
        } else {
          Object.defineProperty(process.stdin, 'isTTY', { value: false, writable: true });
        }
        await expect(createCommand(['--import', configPath]).command.runAsync()).rejects.toThrow(
          'platform flag must be set'
        );
        expect(mockPromptAsync).not.toHaveBeenCalled();
        expect(mockCreateDeviceRunSessionAsync).not.toHaveBeenCalled();
      } finally {
        if (priorCi === undefined) {
          delete process.env.CI;
        } else {
          process.env.CI = priorCi;
        }
        Object.defineProperty(process.stdin, 'isTTY', { value: priorTty, writable: true });
      }
    });

    it('connects interactive local egress before applying imported actions and closes it on session end', async () => {
      config({ platform: 'ios', egress: 'local' }, [{ action: 'appearance.set' }]);
      const ready = localEgressSession;
      mockByIdAsync
        .mockResolvedValueOnce(ready)
        .mockResolvedValueOnce({ ...ready, status: DeviceRunSessionStatus.Stopped });
      let connected = false;
      let tunnelSignal: AbortSignal | undefined;
      jest.mocked(runLocalEgressAsync).mockImplementationOnce(async ({ signal, onConnected }) => {
        tunnelSignal = signal;
        await new Promise<void>(resolve => setImmediate(resolve));
        connected = true;
        onConnected?.();
        await new Promise<void>(resolve => {
          signal.addEventListener(
            'abort',
            () => {
              resolve();
            },
            { once: true }
          );
        });
      });
      jest.mocked(applyStartConfigAsync).mockImplementationOnce(async () => {
        expect(connected).toBe(true);
        return [];
      });
      await createCommand(['--import', configPath]).command.runAsync();
      expect(tunnelSignal?.aborted).toBe(true);
    });

    it.each([['--non-interactive'], ['--json']])(
      'rejects actions with detached local egress before creating a session: %j',
      async mode => {
        config({ platform: 'ios', egress: 'local' }, [{ action: 'appearance.get' }]);
        await expect(
          createCommand(['--import', configPath, mode]).command.runAsync()
        ).rejects.toThrow('Imported actions with local egress require interactive mode');
        expect(mockCreateDeviceRunSessionAsync).not.toHaveBeenCalled();
        expect(applyStartConfigAsync).not.toHaveBeenCalled();
        expect(runLocalEgressAsync).not.toHaveBeenCalled();
        expect(mockPromptAsync).not.toHaveBeenCalled();
      }
    );

    it('cleans up and preserves an egress connection failure before setup', async () => {
      config({ platform: 'ios', egress: 'local' }, [{ action: 'appearance.get' }]);
      mockByIdAsync.mockResolvedValue(localEgressSession);
      const failure = new Error('egress could not bind');
      jest.mocked(runLocalEgressAsync).mockRejectedValueOnce(failure);
      const listeners = process.listeners('SIGINT');
      await expect(createCommand(['--import', configPath]).command.runAsync()).rejects.toBe(
        failure
      );
      expect(applyStartConfigAsync).not.toHaveBeenCalled();
      expect(mockEnsureDeviceRunSessionStoppedAsync).toHaveBeenCalledWith(
        graphqlClient,
        'session-123'
      );
      expect(process.listeners('SIGINT')).toEqual(listeners);
    });

    it('stops setup instead of running without requested local egress settings', async () => {
      config({ platform: 'ios', egress: 'local' }, [{ action: 'appearance.get' }]);
      await expect(createCommand(['--import', configPath]).command.runAsync()).rejects.toThrow(
        'did not provide local egress connection settings'
      );
      expect(applyStartConfigAsync).not.toHaveBeenCalled();
      expect(mockEnsureDeviceRunSessionStoppedAsync).toHaveBeenCalledWith(
        graphqlClient,
        'session-123'
      );
    });

    it.each(['action', 'egress'])(
      'preserves a %s failure during connected setup and closes the tunnel',
      async source => {
        config({ platform: 'ios', egress: 'local' }, [{ action: 'appearance.get' }]);
        mockByIdAsync.mockResolvedValue(localEgressSession);
        const failure = new Error(`${source} failed during setup`);
        let rejectTunnel: (error: Error) => void = () => {};
        let tunnelClosed = false;
        jest.mocked(runLocalEgressAsync).mockImplementationOnce(async ({ signal, onConnected }) => {
          onConnected?.();
          try {
            await new Promise<void>((resolve, reject) => {
              rejectTunnel = reject;
              signal.addEventListener(
                'abort',
                () => {
                  resolve();
                },
                { once: true }
              );
            });
          } finally {
            tunnelClosed = true;
          }
        });
        jest
          .mocked(applyStartConfigAsync)
          .mockImplementationOnce(async (_access, _config, { signal }) => {
            if (source === 'action') {
              throw failure;
            }
            rejectTunnel(failure);
            await new Promise<void>((_resolve, reject) => {
              signal.addEventListener(
                'abort',
                () => {
                  reject(new Error('action aborted'));
                },
                { once: true }
              );
            });
            return [];
          });
        const listeners = process.listeners('SIGINT');
        await expect(createCommand(['--import', configPath]).command.runAsync()).rejects.toBe(
          failure
        );
        expect(tunnelClosed).toBe(true);
        expect(mockEnsureDeviceRunSessionStoppedAsync).toHaveBeenCalledWith(
          graphqlClient,
          'session-123'
        );
        expect(mockResetSimulatorEnvAsync).toHaveBeenCalledWith(projectDir, 'session-123');
        expect(printJsonOnlyOutput).not.toHaveBeenCalled();
        expect(mockPrintJsonOnlyOutputAsync).not.toHaveBeenCalled();
        expect(process.listeners('SIGINT')).toEqual(listeners);
      }
    );

    it('lets the stop finish, then exits with 143, when a signal arrives after local egress failed', async () => {
      config({ platform: 'ios', egress: 'local' }, [{ action: 'appearance.get' }]);
      mockByIdAsync.mockResolvedValue(localEgressSession);
      const failure = new Error('egress failed during setup');
      jest.mocked(runLocalEgressAsync).mockImplementationOnce(async ({ onConnected }) => {
        onConnected?.();
        await new Promise<void>(resolve => setImmediate(resolve));
        throw failure;
      });
      jest.mocked(applyStartConfigAsync).mockImplementationOnce(() => new Promise(() => {}));
      const processExitSpy = jest.spyOn(process, 'exit').mockImplementation(code => {
        throw new Error(`process.exit(${code})`);
      });
      let exitCallsDuringStop: unknown[] | undefined;
      mockEnsureDeviceRunSessionStoppedAsync.mockImplementationOnce(async () => {
        // The first real signal must not count as a second one: egress aborted the session.
        process.emit('SIGTERM');
        exitCallsDuringStop = [...processExitSpy.mock.calls];
        return { id: 'session-123', status: DeviceRunSessionStatus.Stopped };
      });

      // After the stop, the command exits like any SIGTERM.
      await expect(createCommand(['--import', configPath]).command.runAsync()).rejects.toThrow(
        'process.exit(143)'
      );

      expect(exitCallsDuringStop).toEqual([]);
      expect(mockEnsureDeviceRunSessionStoppedAsync).toHaveBeenCalledTimes(1);
    });

    it('fails with the egress error when local egress fails while saving the ready session', async () => {
      config({ platform: 'ios', egress: 'local' }, [{ action: 'appearance.get' }]);
      mockByIdAsync.mockResolvedValue(localEgressSession);
      const failure = new Error('egress failed after setup');
      let rejectTunnel: (error: Error) => void = () => {};
      jest.mocked(runLocalEgressAsync).mockImplementationOnce(async ({ signal, onConnected }) => {
        onConnected?.();
        await new Promise<void>((resolve, reject) => {
          rejectTunnel = reject;
          signal.addEventListener(
            'abort',
            () => {
              resolve();
            },
            { once: true }
          );
        });
      });
      jest.mocked(applyStartConfigAsync).mockResolvedValueOnce([]);
      jest.mocked(fs.writeFile).mockImplementationOnce(async () => {
        rejectTunnel(failure);
        await new Promise<void>(resolve => setImmediate(resolve));
      });
      const processExitSpy = jest.spyOn(process, 'exit').mockImplementation(code => {
        throw new Error(`process.exit(${code})`);
      });

      await expect(createCommand(['--import', configPath]).command.runAsync()).rejects.toBe(
        failure
      );

      expect(processExitSpy).not.toHaveBeenCalled();
      expect(mockEnsureDeviceRunSessionStoppedAsync).toHaveBeenCalledTimes(1);
      expect(mockResetSimulatorEnvAsync).toHaveBeenCalledWith(projectDir, 'session-123');
    });

    it('exits with 143 when SIGTERM arrives while a failed import is cleaned up with --json', async () => {
      config({ platform: 'ios' }, [{ action: 'appearance.get' }]);
      jest.spyOn(process, 'exit').mockImplementation(code => {
        throw new Error(`process.exit(${code})`);
      });
      jest.mocked(applyStartConfigAsync).mockRejectedValueOnce(new Error('action failed'));
      mockEnsureDeviceRunSessionStoppedAsync.mockImplementationOnce(async () => {
        process.emit('SIGTERM');
        return { id: 'session-123', status: DeviceRunSessionStatus.Stopped };
      });

      await expect(
        createCommand(['--import', configPath, '--json']).command.runAsync()
      ).rejects.toThrow('process.exit(143)');

      expect(mockEnsureDeviceRunSessionStoppedAsync).toHaveBeenCalledTimes(1);
      expect(printJsonOnlyOutput).not.toHaveBeenCalled();
    });

    it('starts the stop at once on SIGTERM while imported actions are still running', async () => {
      config({ platform: 'ios' }, [{ action: 'appearance.get' }]);
      jest.spyOn(process, 'exit').mockImplementation(code => {
        throw new Error(`process.exit(${code})`);
      });
      // Like packaging a large app: the action does not finish when the session aborts.
      jest.mocked(applyStartConfigAsync).mockImplementationOnce(() => {
        setImmediate(() => process.emit('SIGTERM'));
        return new Promise(() => {});
      });

      await expect(
        createCommand(['--import', configPath, '--non-interactive']).command.runAsync()
      ).rejects.toThrow('process.exit(143)');

      expect(mockEnsureDeviceRunSessionStoppedAsync).toHaveBeenCalledTimes(1);
      expect(mockResetSimulatorEnvAsync).toHaveBeenCalledWith(projectDir, 'session-123');
    });

    it('bounds the wait for local egress and closes the tunnel on timeout', async () => {
      config({ platform: 'ios', egress: 'local' }, [{ action: 'appearance.get' }]);
      mockByIdAsync.mockResolvedValue(localEgressSession);
      let tunnelSignal: AbortSignal | undefined;
      jest.mocked(runLocalEgressAsync).mockImplementationOnce(async ({ signal }) => {
        tunnelSignal = signal;
        await new Promise<void>(resolve => {
          signal.addEventListener(
            'abort',
            () => {
              resolve();
            },
            { once: true }
          );
        });
      });
      jest.useFakeTimers();
      try {
        const result = expect(
          createCommand(['--import', configPath]).command.runAsync()
        ).rejects.toThrow('did not connect within 120 seconds');
        await jest.advanceTimersByTimeAsync(120_000);
        await result;
        expect(tunnelSignal?.aborted).toBe(true);
        expect(applyStartConfigAsync).not.toHaveBeenCalled();
        expect(mockEnsureDeviceRunSessionStoppedAsync).toHaveBeenCalledWith(
          graphqlClient,
          'session-123'
        );
      } finally {
        jest.useRealTimers();
      }
    });

    it('closes local egress and stops the session on Ctrl-C before the tunnel connects', async () => {
      config({ platform: 'ios', egress: 'local' }, [{ action: 'appearance.get' }]);
      mockByIdAsync.mockResolvedValue(localEgressSession);
      const interrupted = new Error('exit 130');
      jest.spyOn(process, 'exit').mockImplementation(() => {
        throw interrupted;
      });
      let tunnelClosed = false;
      jest.mocked(runLocalEgressAsync).mockImplementationOnce(async ({ signal }) => {
        await new Promise<void>(resolve => {
          signal.addEventListener(
            'abort',
            () => {
              resolve();
            },
            { once: true }
          );
          setImmediate(() => {
            process.emit('SIGINT');
          });
        });
        tunnelClosed = true;
      });
      const listeners = process.listeners('SIGINT');
      await expect(createCommand(['--import', configPath]).command.runAsync()).rejects.toBe(
        interrupted
      );
      expect(tunnelClosed).toBe(true);
      expect(applyStartConfigAsync).not.toHaveBeenCalled();
      expect(mockEnsureDeviceRunSessionStoppedAsync).toHaveBeenCalledWith(
        graphqlClient,
        'session-123'
      );
      expect(mockResetSimulatorEnvAsync).toHaveBeenCalledWith(projectDir, 'session-123');
      expect(process.listeners('SIGINT')).toEqual(listeners);
    });

    it('stops on Ctrl-C during setup and removes the session handler', async () => {
      config(undefined, [{ action: 'appearance.set' }]);
      const interrupted = new Error('exit 130');
      const exit = jest.spyOn(process, 'exit').mockImplementation(() => {
        throw interrupted;
      });
      const listeners = process.listenerCount('SIGINT');
      jest
        .mocked(applyStartConfigAsync)
        .mockImplementation(async (_access, _config, { signal }) => {
          process.emit('SIGINT');
          signal.throwIfAborted();
          return [];
        });
      await expect(
        createCommand(['--import', configPath, '--non-interactive']).command.runAsync()
      ).rejects.toBe(interrupted);
      expect(exit).toHaveBeenCalledWith(130);
      expect(mockEnsureDeviceRunSessionStoppedAsync).toHaveBeenCalledWith(
        graphqlClient,
        'session-123'
      );
      expect(process.listenerCount('SIGINT')).toBe(listeners);
    });
  });

  it('fails with the upgrade link without creating a session when the account is gated', async () => {
    mockAvailabilityByAppIdAsync.mockResolvedValue({ accountName: 'testuser', available: false });

    const { command } = createCommand(['--platform', 'ios', '--non-interactive']);

    await expect(command.runAsync()).rejects.toThrow(
      "EAS Simulator isn't enabled for testuser. It's available on the Starter, Production, and Enterprise plans.\n" +
        'Upgrade, or update billing if a payment is past due: https://expo.dev/accounts/testuser/settings/billing\n' +
        'If your account is on an annual Enterprise plan, contact your Expo account executive.'
    );
    expect(mockAvailabilityByAppIdAsync).toHaveBeenCalledWith(graphqlClient, 'project-123');
    expect(mockCreateDeviceRunSessionAsync).not.toHaveBeenCalled();
    expect(mockPromptAsync).not.toHaveBeenCalled();
    expect(maybeWarnAboutEasOutagesAsync).not.toHaveBeenCalled();
  });

  it('warns about EAS Simulator and EAS Workflows outages before creating the session', async () => {
    mockCreateDeviceRunSessionAsync.mockImplementationOnce(async () => {
      expect(maybeWarnAboutEasOutagesAsync).toHaveBeenCalledWith(graphqlClient, [
        StatuspageServiceName.EasSimulator,
        StatuspageServiceName.EasWorkflows,
      ]);
      return makeCreatedDeviceRunSession();
    });

    const { command } = createCommand(['--platform', 'ios', '--non-interactive']);
    await command.runAsync();

    expect(mockCreateDeviceRunSessionAsync).toHaveBeenCalledTimes(1);
  });

  it('skips the gate check for Expo admins on a gated account', async () => {
    mockAvailabilityByAppIdAsync.mockResolvedValue({ accountName: 'testuser', available: false });

    const { command } = createCommand(['--platform', 'ios', '--non-interactive'], {
      isExpoAdmin: true,
    });
    await command.runAsync();

    expect(mockAvailabilityByAppIdAsync).not.toHaveBeenCalled();
    expect(mockCreateDeviceRunSessionAsync).toHaveBeenCalled();
  });

  it('logs "request sent" with the funnel properties before creating the session', async () => {
    mockLogEvent.mockClear();
    mockCreateDeviceRunSessionAsync.mockImplementationOnce(async () => {
      expect(mockLogEvent).toHaveBeenCalledWith(SimulatorEvent.REQUEST_SENT, {
        project_id: 'project-123',
        origin: 'eas-cli',
        type: 'agent-device',
        platform: 'ios',
        has_build_id: false,
        has_archive_url: false,
        expo_go: false,
        non_interactive: true,
      });
      return makeCreatedDeviceRunSession();
    });
    const { command } = createCommand([
      '--platform',
      'ios',
      '--non-interactive',
      '--out-config-type',
      'env',
    ]);
    await command.runAsync();

    expect(mockCreateDeviceRunSessionAsync).toHaveBeenCalledTimes(1);
    expect(mockLogEvent).toHaveBeenCalledTimes(1);
  });

  it.each([
    ['network_error', Object.assign(new Error('socket hang up'), { code: 'ECONNRESET' })],
    ['timeout', Object.assign(new Error('connect timeout'), { code: 'ETIMEDOUT' })],
  ])(
    'logs "request failed" with reason %s when the create request gets no answer, and rethrows',
    async (reason, networkError) => {
      mockLogEvent.mockClear();
      const error = new CombinedError({ networkError });
      mockCreateDeviceRunSessionAsync.mockRejectedValueOnce(error);
      const { command } = createCommand(['--platform', 'ios', '--non-interactive']);
      await expect(command.runAsync()).rejects.toBe(error);

      expect(mockLogEvent).toHaveBeenCalledTimes(2);
      expect(mockLogEvent).toHaveBeenLastCalledWith(
        SimulatorEvent.REQUEST_FAILED,
        expect.objectContaining({ project_id: 'project-123', reason })
      );
    }
  );

  it.each([
    [
      'a GraphQL refusal',
      new CombinedError({
        graphQLErrors: [new GraphQLError('Simulator sessions are not enabled')],
      }),
    ],
    [
      'an HTTP error answer',
      new CombinedError({
        networkError: new Error('Gateway Timeout'),
        response: { status: 504, statusText: 'Gateway Timeout' },
      }),
    ],
  ])('logs only "request sent" when the server answers with %s', async (_, error) => {
    mockLogEvent.mockClear();
    mockCreateDeviceRunSessionAsync.mockRejectedValueOnce(error);
    const { command } = createCommand(['--platform', 'ios', '--non-interactive']);
    await expect(command.runAsync()).rejects.toBe(error);

    expect(mockLogEvent).toHaveBeenCalledTimes(1);
    expect(mockLogEvent).toHaveBeenCalledWith(SimulatorEvent.REQUEST_SENT, expect.anything());
  });

  function mockCreateThatNeverAnswers(): Promise<void> {
    return new Promise<void>(notifyCreateStarted => {
      mockCreateDeviceRunSessionAsync.mockImplementationOnce(
        () =>
          new Promise(() => {
            notifyCreateStarted();
          })
      );
    });
  }

  function mockCreateThatAnswersLater(): {
    createStarted: Promise<void>;
    resolveCreate: (session: CreatedDeviceRunSession) => void;
    rejectCreate: (error: Error) => void;
  } {
    let resolveCreate!: (session: CreatedDeviceRunSession) => void;
    let rejectCreate!: (error: Error) => void;
    const createStarted = new Promise<void>(notifyCreateStarted => {
      mockCreateDeviceRunSessionAsync.mockImplementationOnce(
        () =>
          new Promise<CreatedDeviceRunSession>((resolve, reject) => {
            resolveCreate = resolve;
            rejectCreate = reject;
            notifyCreateStarted();
          })
      );
    });
    return {
      createStarted,
      resolveCreate: session => {
        resolveCreate(session);
      },
      rejectCreate: error => {
        rejectCreate(error);
      },
    };
  }

  /** Fake timers with the real sleepAsync, so the Ctrl+C waits run on the fake clock. */
  function useFakeTimersWithRealSleep(): void {
    jest.useFakeTimers();
    const { sleepAsync } = jest.requireActual<typeof promiseUtils>('../../../utils/promise');
    jest.spyOn(promiseUtils, 'sleepAsync').mockImplementation(sleepAsync);
  }

  it('logs "request cancelled", stops the spinner, and exits with 130 only after the flush on Ctrl+C while the session is being created, and stops a session that comes back during the flush without waiting for it', async () => {
    mockLogEvent.mockClear();
    useFakeTimersWithRealSleep();
    const processExitSpy = jest.spyOn(process, 'exit').mockImplementation(code => {
      throw new Error(`process.exit(${code})`);
    });
    try {
      let finishFlush!: () => void;
      const flushStarted = new Promise<void>(notifyFlushStarted => {
        mockFlushAsync.mockImplementationOnce(
          () =>
            new Promise<void>(resolve => {
              finishFlush = resolve;
              notifyFlushStarted();
            })
        );
      });
      const { createStarted, resolveCreate } = mockCreateThatAnswersLater();
      const existingSigintListeners = new Set(process.listeners('SIGINT'));

      const { command } = createCommand(['--platform', 'ios', '--non-interactive']);
      const commandPromise = command.runAsync();
      const exited = expect(commandPromise).rejects.toThrow('process.exit(130)');
      await createStarted;
      process.listeners('SIGINT').find(listener => !existingSigintListeners.has(listener))?.(
        'SIGINT'
      );
      await flushStarted;
      resolveCreate(makeCreatedDeviceRunSession());
      await jest.advanceTimersByTimeAsync(500);
      const stopCallsDuringFlush = [...mockEnsureDeviceRunSessionStoppedAsync.mock.calls];
      const exitCallsDuringFlush = [...processExitSpy.mock.calls];
      finishFlush();
      await exited;

      // The stop must not wait for analytics; a runner can kill the CLI soon after SIGTERM.
      expect(stopCallsDuringFlush).toEqual([[graphqlClient, 'session-123']]);
      expect(exitCallsDuringFlush).toEqual([]);
      expect(mockEnsureDeviceRunSessionStoppedAsync).toHaveBeenCalledWith(
        graphqlClient,
        'session-123'
      );
      expect(mockLogEvent).toHaveBeenLastCalledWith(
        SimulatorEvent.REQUEST_CANCELLED,
        expect.objectContaining({ project_id: 'project-123', reason: 'user_abort' })
      );
      expect(mockOra.mock.results[0]?.value.fail).toHaveBeenCalledWith(
        'Simulator session request canceled'
      );
      expect(process.listeners('SIGINT')).toEqual([...existingSigintListeners]);
    } finally {
      processExitSpy.mockRestore();
      jest.useRealTimers();
    }
  });

  it('stops a session that the create request returns within 5 seconds of Ctrl+C, prints its ID, and exits with 130 after the stop', async () => {
    useFakeTimersWithRealSleep();
    const processExitSpy = jest.spyOn(process, 'exit').mockImplementation(code => {
      throw new Error(`process.exit(${code})`);
    });
    try {
      let finishStop!: () => void;
      mockEnsureDeviceRunSessionStoppedAsync.mockImplementationOnce(
        () =>
          new Promise(resolve => {
            finishStop = () => {
              resolve({ id: 'session-123', status: DeviceRunSessionStatus.Stopped });
            };
          })
      );
      const { createStarted, resolveCreate } = mockCreateThatAnswersLater();
      const existingSigintListeners = [...process.listeners('SIGINT')];

      const { command } = createCommand(['--platform', 'ios', '--non-interactive']);
      const commandPromise = command.runAsync();
      const exited = expect(commandPromise).rejects.toThrow('process.exit(130)');
      await createStarted;
      process.emit('SIGINT');
      await jest.advanceTimersByTimeAsync(4_999);
      resolveCreate(makeCreatedDeviceRunSession());
      await jest.advanceTimersByTimeAsync(0);
      expect(mockEnsureDeviceRunSessionStoppedAsync).toHaveBeenCalledWith(
        graphqlClient,
        'session-123'
      );
      const exitCallsDuringStop = [...processExitSpy.mock.calls];
      finishStop();
      await exited;

      expect(exitCallsDuringStop).toEqual([]);
      expect(mockOra.mock.results[1]?.value.succeed).toHaveBeenCalledWith(
        'Simulator session session-123 stopped'
      );
      expect(Log.warn).not.toHaveBeenCalled();
      expect(mockByIdAsync).not.toHaveBeenCalled();
      expect(fs.writeFile).not.toHaveBeenCalled();
      expect(process.listeners('SIGINT')).toEqual(existingSigintListeners);
    } finally {
      // Drop the pending stop if this test failed before using it, so later tests do not hang.
      mockEnsureDeviceRunSessionStoppedAsync.mockReset();
      processExitSpy.mockRestore();
      jest.useRealTimers();
    }
  });

  it('warns to check eas simulator:list and exits with 130 when no session comes back within 5 seconds of Ctrl+C', async () => {
    useFakeTimersWithRealSleep();
    const processExitSpy = jest.spyOn(process, 'exit').mockImplementation(code => {
      throw new Error(`process.exit(${code})`);
    });
    try {
      const createStarted = mockCreateThatNeverAnswers();

      const { command } = createCommand(['--platform', 'ios', '--non-interactive']);
      const commandPromise = command.runAsync();
      const exited = expect(commandPromise).rejects.toThrow('process.exit(130)');
      await createStarted;
      process.emit('SIGINT');
      await jest.advanceTimersByTimeAsync(4_999);
      const warningsBeforeFiveSeconds = [...jest.mocked(Log.warnToStderr).mock.calls];
      const exitCallsBeforeFiveSeconds = [...processExitSpy.mock.calls];
      await jest.advanceTimersByTimeAsync(1);
      await exited;

      expect(warningsBeforeFiveSeconds).toEqual([]);
      expect(exitCallsBeforeFiveSeconds).toEqual([]);
      expect(Log.warnToStderr).toHaveBeenCalledWith(
        expect.stringContaining('Run `eas simulator:list` to check for a running session')
      );
      expect(mockEnsureDeviceRunSessionStoppedAsync).not.toHaveBeenCalled();
    } finally {
      processExitSpy.mockRestore();
      jest.useRealTimers();
    }
  });

  it('cancels the create request and exits with 143 on SIGTERM', async () => {
    useFakeTimersWithRealSleep();
    const processExitSpy = jest.spyOn(process, 'exit').mockImplementation(code => {
      throw new Error(`process.exit(${code})`);
    });
    try {
      const createStarted = mockCreateThatNeverAnswers();
      const existingSigtermListeners = [...process.listeners('SIGTERM')];

      const { command } = createCommand(['--platform', 'ios', '--non-interactive']);
      const commandPromise = command.runAsync();
      const exited = expect(commandPromise).rejects.toThrow('process.exit(143)');
      await createStarted;
      process.emit('SIGTERM');
      await jest.advanceTimersByTimeAsync(5_000);
      await exited;

      expect(Log.warnToStderr).toHaveBeenCalledWith(
        expect.stringContaining('Run `eas simulator:list` to check for a running session')
      );
      expect(process.listeners('SIGTERM')).toEqual(existingSigtermListeners);
    } finally {
      processExitSpy.mockRestore();
      jest.useRealTimers();
    }
  });

  it('warns the same way, and logs no "request failed", when the create request fails after Ctrl+C', async () => {
    mockLogEvent.mockClear();
    useFakeTimersWithRealSleep();
    const processExitSpy = jest.spyOn(process, 'exit').mockImplementation(code => {
      throw new Error(`process.exit(${code})`);
    });
    try {
      const { createStarted, rejectCreate } = mockCreateThatAnswersLater();

      const { command } = createCommand(['--platform', 'ios', '--non-interactive']);
      const commandPromise = command.runAsync();
      const exited = expect(commandPromise).rejects.toThrow('process.exit(130)');
      await createStarted;
      process.emit('SIGINT');
      rejectCreate(
        new CombinedError({
          networkError: Object.assign(new Error('socket hang up'), { code: 'ECONNRESET' }),
        })
      );
      await jest.advanceTimersByTimeAsync(0);
      // The failed request ends the wait at once, without waiting the full 5 seconds.
      expect(processExitSpy).toHaveBeenCalledWith(130);
      await exited;

      expect(Log.warnToStderr).toHaveBeenCalledWith(expect.stringContaining('eas simulator:list'));
      expect(mockEnsureDeviceRunSessionStoppedAsync).not.toHaveBeenCalled();
      expect(mockLogEvent).toHaveBeenLastCalledWith(
        SimulatorEvent.REQUEST_CANCELLED,
        expect.objectContaining({ project_id: 'project-123', reason: 'user_abort' })
      );
    } finally {
      processExitSpy.mockRestore();
      jest.useRealTimers();
    }
  });

  it('writes the recovery command to stderr when a session created after a cancel cannot be stopped', async () => {
    useFakeTimersWithRealSleep();
    const processExitSpy = jest.spyOn(process, 'exit').mockImplementation(code => {
      throw new Error(`process.exit(${code})`);
    });
    try {
      const { createStarted, resolveCreate } = mockCreateThatAnswersLater();
      mockEnsureDeviceRunSessionStoppedAsync.mockRejectedValueOnce(new Error('stop boom'));

      const { command } = createCommand(['--platform', 'ios', '--non-interactive']);
      const commandPromise = command.runAsync();
      const exited = expect(commandPromise).rejects.toThrow('process.exit(143)');
      await createStarted;
      process.emit('SIGTERM');
      resolveCreate(makeCreatedDeviceRunSession());
      await jest.advanceTimersByTimeAsync(0);
      await exited;

      // stderr, since stdout may be a closed pipe.
      expect(Log.warnToStderr).toHaveBeenCalledWith(
        expect.stringContaining('eas simulator:stop --id session-123')
      );
    } finally {
      processExitSpy.mockRestore();
      jest.useRealTimers();
    }
  });

  it('waits for the create request when a runner repeats the signal right after the first', async () => {
    useFakeTimersWithRealSleep();
    const processExitSpy = jest.spyOn(process, 'exit').mockImplementation(code => {
      throw new Error(`process.exit(${code})`);
    });
    try {
      const { createStarted, resolveCreate } = mockCreateThatAnswersLater();

      const { command } = createCommand(['--platform', 'ios', '--non-interactive']);
      const commandPromise = command.runAsync();
      const exited = expect(commandPromise).rejects.toThrow('process.exit(143)');
      await createStarted;
      process.emit('SIGTERM');
      await jest.advanceTimersByTimeAsync(5);
      process.emit('SIGTERM');
      expect(processExitSpy).not.toHaveBeenCalled();
      resolveCreate(makeCreatedDeviceRunSession());
      await jest.advanceTimersByTimeAsync(0);
      await exited;

      // The repeated signal did not abandon the wait, so the late session is stopped.
      expect(mockEnsureDeviceRunSessionStoppedAsync).toHaveBeenCalledWith(
        graphqlClient,
        'session-123'
      );
    } finally {
      processExitSpy.mockRestore();
      jest.useRealTimers();
    }
  });

  it('exits with 130 at once on a second Ctrl+C while it waits for the create request', async () => {
    useFakeTimersWithRealSleep();
    const processExitSpy = jest.spyOn(process, 'exit').mockImplementation(code => {
      throw new Error(`process.exit(${code})`);
    });
    try {
      const createStarted = mockCreateThatNeverAnswers();
      const existingSigintListeners = [...process.listeners('SIGINT')];

      const { command } = createCommand(['--platform', 'ios', '--non-interactive']);
      const commandPromise = command.runAsync();
      const exited = expect(commandPromise).rejects.toThrow('process.exit(130)');
      await createStarted;
      process.emit('SIGINT');
      await jest.advanceTimersByTimeAsync(2_000);
      expect(Log.log).toHaveBeenCalledWith(
        expect.stringContaining('Press Ctrl+C again to exit now')
      );
      expect(processExitSpy).not.toHaveBeenCalled();

      expect(() => process.emit('SIGINT')).toThrow('process.exit(130)');
      expect(Log.warnToStderr).toHaveBeenCalledWith(expect.stringContaining('eas simulator:list'));

      // process.exit is mocked, so let the first Ctrl+C finish to clean up its listener.
      await jest.advanceTimersByTimeAsync(3_000);
      await exited;
      expect(mockEnsureDeviceRunSessionStoppedAsync).not.toHaveBeenCalled();
      expect(process.listeners('SIGINT')).toEqual(existingSigintListeners);
    } finally {
      processExitSpy.mockRestore();
      jest.useRealTimers();
    }
  });

  it('waits for the create request while a hung analytics flush runs, and bounds the flush', async () => {
    useFakeTimersWithRealSleep();
    const processExitSpy = jest.spyOn(process, 'exit').mockImplementation(code => {
      throw new Error(`process.exit(${code})`);
    });
    try {
      mockFlushAsync.mockImplementationOnce(() => new Promise<void>(() => {}));
      const createStarted = mockCreateThatNeverAnswers();

      const { command } = createCommand(['--platform', 'ios', '--non-interactive']);
      const commandPromise = command.runAsync();
      const exited = expect(commandPromise).rejects.toThrow('process.exit(130)');
      await createStarted;
      process.emit('SIGINT');
      await jest.advanceTimersByTimeAsync(0);
      // The wait for the create request starts at once, not after the flush.
      expect(Log.log).toHaveBeenCalledWith(expect.stringContaining('Waiting up to 5 seconds'));
      expect(mockFlushAsync).toHaveBeenCalled();

      await jest.advanceTimersByTimeAsync(4_999);
      expect(processExitSpy).not.toHaveBeenCalled();
      // The hung flush does not delay the exit past the create wait.
      await jest.advanceTimersByTimeAsync(1);
      await exited;
    } finally {
      processExitSpy.mockRestore();
      jest.useRealTimers();
    }
  });

  it('removes its Ctrl+C listener once the create request answers or fails', async () => {
    const existingSigintListeners = [...process.listeners('SIGINT')];
    let listenersWhilePolling: Function[] | undefined;
    mockByIdAsync.mockImplementationOnce(async () => {
      listenersWhilePolling = [...process.listeners('SIGINT')];
      return makeDeviceRunSession();
    });
    await createCommand(['--platform', 'ios', '--non-interactive']).command.runAsync();
    // Only the session's own Ctrl+C handler, registered after the request answered, is left.
    expect(listenersWhilePolling).toHaveLength(existingSigintListeners.length + 1);
    expect(process.listeners('SIGINT')).toEqual(existingSigintListeners);

    mockCreateDeviceRunSessionAsync.mockRejectedValueOnce(new Error('boom'));
    await expect(
      createCommand(['--platform', 'ios', '--non-interactive']).command.runAsync()
    ).rejects.toThrow('boom');
    expect(process.listeners('SIGINT')).toEqual(existingSigintListeners);
  });

  it('prints environment variables without saving when outputting env', async () => {
    const { command, getContextAsync } = createCommand([
      '--platform',
      'ios',
      '--non-interactive',
      '--out-config-type',
      'env',
    ]);
    await command.runAsync();

    expect(getContextAsync).toHaveBeenCalledWith(Simulator, {
      nonInteractive: true,
    });
    expect(mockCreateDeviceRunSessionAsync).toHaveBeenCalledWith(
      graphqlClient,
      expect.objectContaining({
        appId: 'project-123',
        name: undefined,
        packageVersion: undefined,
        platform: AppPlatform.Ios,
        type: DeviceRunSessionType.AgentDevice,
        publicPreview: false,
        requestOrigin: DeviceRunSessionRequestOrigin.EasCli,
      })
    );
    expect(fs.writeFile).not.toHaveBeenCalled();
    expect(mockOra.mock.results[0]?.value.succeed).toHaveBeenCalledWith(
      `Simulator session created (id: session-123) ${deviceRunSessionUrl}`
    );
    // The exports are the handoff, so they go through the checked stdout write.
    expect(writeToStdoutAsync).toHaveBeenCalledWith(
      expect.stringContaining("export AGENT_DEVICE_DAEMON_BASE_URL='https://agent.example.com'")
    );
  });

  it('writes .env.eas-simulator with the environment variables by default', async () => {
    const { command } = createCommand(['--platform', 'ios', '--non-interactive']);
    await command.runAsync();

    expect(mockLoadSimulatorEnvAsync).toHaveBeenCalledWith(projectDir);
    expect(fs.writeFile).toHaveBeenNthCalledWith(
      1,
      simulatorDotenvPath,
      SIMULATOR_DOTENV_FILE_HEADER + `${EAS_SIMULATOR_SESSION_ID}='session-123'\n`
    );
    expect(fs.writeFile).toHaveBeenNthCalledWith(
      2,
      simulatorDotenvPath,
      SIMULATOR_DOTENV_FILE_HEADER +
        "AGENT_DEVICE_DAEMON_BASE_URL='https://agent.example.com'\n" +
        "AGENT_DEVICE_DAEMON_AUTH_TOKEN='token-123'\n" +
        `${EAS_SIMULATOR_SESSION_ID}='session-123'\n`
    );
    expect(jest.mocked(fs.writeFile).mock.invocationCallOrder[0]).toBeLessThan(
      mockByIdAsync.mock.invocationCallOrder[0]
    );
    expect(mockOra.mock.results[0]?.value.succeed).toHaveBeenCalledWith(
      `Simulator session created (id: session-123, saved to ${SIMULATOR_DOTENV_FILE_NAME}) ${deviceRunSessionUrl}`
    );
    expect(Log.withTick).not.toHaveBeenCalled();
    expect(Log.log).toHaveBeenCalledWith(
      [
        '🔑 Run the following to use agent-device with the simulator:',
        '',
        'eas simulator:exec npx agent-device <command>',
        '',
        '🌐 Open the following URL in your browser to preview the simulator:',
        '',
        deviceRunSessionPreviewUrl,
      ].join('\n')
    );
  });

  it('writes the Appium environment and capabilities to the simulator dotenv', async () => {
    mockByIdAsync.mockResolvedValue(
      makeDeviceRunSession({
        type: DeviceRunSessionType.Appium,
        platform: AppPlatform.Ios,
        remoteConfig: {
          __typename: 'AppiumRunSessionRemoteConfig',
          appiumUrl: 'https://appium.example.test',
          capabilities: {
            platformName: 'iOS',
            'appium:automationName': 'XCUITest',
            'appium:udid': 'simulator-id',
          },
          webPreviewUrl: 'https://preview.example.test',
        },
      })
    );

    const { command } = createCommand([
      '--platform',
      'ios',
      '--type',
      'appium',
      '--non-interactive',
    ]);
    await command.runAsync();

    expect(mockCreateDeviceRunSessionAsync).toHaveBeenCalledWith(
      graphqlClient,
      expect.objectContaining({ type: DeviceRunSessionType.Appium })
    );
    expect(fs.writeFile).toHaveBeenCalledWith(
      simulatorDotenvPath,
      expect.stringContaining(
        `APPIUM_CAPS='{"platformName":"iOS","appium:automationName":"XCUITest","appium:udid":"simulator-id"}'`
      )
    );
    expect(Log.log).toHaveBeenCalledWith(
      expect.stringContaining('eas simulator:exec <appium-client> [args...]')
    );
    expect(Log.log).not.toHaveBeenCalledWith(
      expect.stringContaining('https://appium.example.test')
    );
  });

  it('creates a WebPreviewOnly session for --type web-preview-only', async () => {
    mockByIdAsync.mockResolvedValue(
      makeDeviceRunSession({
        type: DeviceRunSessionType.WebPreviewOnly,
        remoteConfig: {
          __typename: 'WebPreviewOnlyRunSessionRemoteConfig',
          previewUrl: 'https://preview.example.test',
        },
      })
    );

    const { command } = createCommand([
      '--platform',
      'ios',
      '--type',
      'web-preview-only',
      '--non-interactive',
    ]);
    await command.runAsync();

    expect(mockCreateDeviceRunSessionAsync).toHaveBeenCalledWith(
      graphqlClient,
      expect.objectContaining({ type: DeviceRunSessionType.WebPreviewOnly })
    );
    expect(Log.log).toHaveBeenCalledWith(expect.stringContaining(deviceRunSessionPreviewUrl));
  });

  it('overwrites .env.eas-simulator when outputting dotenv and the file exists', async () => {
    const { command } = createCommand([
      '--platform',
      'ios',
      '--non-interactive',
      '--out-config-type',
      'dotenv',
    ]);
    await command.runAsync();

    expect(fs.writeFile).toHaveBeenNthCalledWith(
      1,
      simulatorDotenvPath,
      SIMULATOR_DOTENV_FILE_HEADER + `${EAS_SIMULATOR_SESSION_ID}='session-123'\n`
    );
    expect(fs.writeFile).toHaveBeenNthCalledWith(
      2,
      simulatorDotenvPath,
      SIMULATOR_DOTENV_FILE_HEADER +
        "AGENT_DEVICE_DAEMON_BASE_URL='https://agent.example.com'\n" +
        "AGENT_DEVICE_DAEMON_AUTH_TOKEN='token-123'\n" +
        `${EAS_SIMULATOR_SESSION_ID}='session-123'\n`
    );
  });

  it(`warns and creates a new session when ${EAS_SIMULATOR_SESSION_ID} is already present by default`, async () => {
    process.env[EAS_SIMULATOR_SESSION_ID] = 'existing-session';

    const { command } = createCommand(['--platform', 'ios', '--non-interactive']);
    await command.runAsync();

    expect(Log.warn).toHaveBeenCalledWith(
      '  Overwriting previous simulator session (id: existing-session). ' +
        'The previous remote session will continue running until stopped. ' +
        'To stop it, run: eas simulator:stop --id existing-session'
    );
    expect(mockCreateDeviceRunSessionAsync).toHaveBeenCalledWith(
      graphqlClient,
      expect.objectContaining({
        appId: 'project-123',
        name: undefined,
        packageVersion: undefined,
        platform: AppPlatform.Ios,
        type: DeviceRunSessionType.AgentDevice,
        publicPreview: false,
        requestOrigin: DeviceRunSessionRequestOrigin.EasCli,
      })
    );
  });

  it(`creates a new session when ${EAS_SIMULATOR_SESSION_ID} is present with --force`, async () => {
    process.env[EAS_SIMULATOR_SESSION_ID] = 'existing-session';

    const { command } = createCommand(['--platform', 'ios', '--non-interactive', '--force']);
    await command.runAsync();

    expect(Log.warn).toHaveBeenCalledWith(
      '  Overwriting previous simulator session (id: existing-session). ' +
        'The previous remote session will continue running until stopped. ' +
        'To stop it, run: eas simulator:stop --id existing-session'
    );
    expect(mockCreateDeviceRunSessionAsync).toHaveBeenCalledWith(
      graphqlClient,
      expect.objectContaining({
        appId: 'project-123',
        name: undefined,
        packageVersion: undefined,
        platform: AppPlatform.Ios,
        type: DeviceRunSessionType.AgentDevice,
        publicPreview: false,
        requestOrigin: DeviceRunSessionRequestOrigin.EasCli,
      })
    );
  });

  it('passes --max-idle-time-minutes to the createDeviceRunSession mutation', async () => {
    const { command } = createCommand([
      '--platform',
      'ios',
      '--non-interactive',
      '--max-idle-time-minutes',
      '30',
    ]);
    await command.runAsync();

    expect(mockCreateDeviceRunSessionAsync).toHaveBeenCalledWith(
      graphqlClient,
      expect.objectContaining({
        appId: 'project-123',
        name: undefined,
        packageVersion: undefined,
        platform: AppPlatform.Ios,
        type: DeviceRunSessionType.AgentDevice,
        maxIdleTimeMinutes: 30,
        publicPreview: false,
        requestOrigin: DeviceRunSessionRequestOrigin.EasCli,
      })
    );
  });

  it('accumulates repeated --log-source flags in order', async () => {
    const { command } = createCommand([
      '--platform',
      'android',
      '--non-interactive',
      '--log-source',
      'emulator-output',
      '--log-source',
      'device-logcat',
    ]);
    await command.runAsync();
    expect(mockCreateDeviceRunSessionAsync).toHaveBeenCalledWith(
      graphqlClient,
      expect.objectContaining({ android: { logSources: ['emulator-output', 'device-logcat'] } })
    );
  });

  it('leaves Android log sources omitted unless explicitly requested', async () => {
    const { command } = createCommand(['--platform', 'android', '--non-interactive']);
    await command.runAsync();
    expect(mockCreateDeviceRunSessionAsync.mock.calls[0][1].android?.logSources).toBeUndefined();
  });

  it.each([
    { args: ['--platform', 'ios', '--log-source', 'device-logcat'] },
    { args: ['--platform', 'android', '--log-source', 'unknown'] },
  ])('rejects invalid Android logging options $args', async ({ args }) => {
    const { command } = createCommand([...args, '--non-interactive']);
    await expect(command.runAsync()).rejects.toThrow();
    expect(mockCreateDeviceRunSessionAsync).not.toHaveBeenCalled();
  });

  it('passes --network-capture to the createDeviceRunSession mutation', async () => {
    const { command } = createCommand([
      '--platform',
      'ios',
      '--non-interactive',
      '--network-capture',
    ]);
    await command.runAsync();

    expect(mockCreateDeviceRunSessionAsync).toHaveBeenCalledWith(
      graphqlClient,
      expect.objectContaining({
        appId: 'project-123',
        name: undefined,
        networkCapture: true,
        packageVersion: undefined,
        platform: AppPlatform.Ios,
        type: DeviceRunSessionType.AgentDevice,
        publicPreview: false,
        requestOrigin: DeviceRunSessionRequestOrigin.EasCli,
      })
    );
  });

  it('passes --network-capture-recording when requested', async () => {
    const { command } = createCommand([
      '--platform',
      'ios',
      '--non-interactive',
      '--network-capture',
      '--network-capture-recording',
    ]);
    await command.runAsync();

    expect(mockCreateDeviceRunSessionAsync).toHaveBeenCalledWith(
      graphqlClient,
      expect.objectContaining({ networkCapture: true, networkCaptureRecording: true })
    );
  });

  it.each([false, true])('omits recording without the flag (capture: %s)', async capture => {
    const { command } = createCommand([
      '--platform',
      'ios',
      '--non-interactive',
      ...(capture ? ['--network-capture'] : []),
    ]);
    await command.runAsync();

    expect(mockCreateDeviceRunSessionAsync.mock.calls[0][1]).not.toHaveProperty(
      'networkCaptureRecording'
    );
  });

  it.each([false, true])(
    'rejects --network-capture-recording when capture is disabled (explicit: %s)',
    async explicitlyDisabled => {
      const { command } = createCommand([
        '--platform',
        'ios',
        '--non-interactive',
        '--network-capture-recording',
        ...(explicitlyDisabled ? ['--no-network-capture'] : []),
      ]);

      await expect(command.runAsync()).rejects.toThrow(/--network-capture(?!-recording)\b/);
      expect(mockCreateDeviceRunSessionAsync).not.toHaveBeenCalled();
    }
  );

  it('passes the requested capture fields, splitting a comma-separated value', async () => {
    const { command } = createCommand([
      '--platform',
      'ios',
      '--non-interactive',
      '--network-capture',
      '--network-capture-field',
      'header,query',
      '--network-capture-field',
      'request-body',
    ]);
    await command.runAsync();

    expect(mockCreateDeviceRunSessionAsync).toHaveBeenCalledWith(
      graphqlClient,
      expect.objectContaining({
        networkCapture: true,
        networkCaptureFields: ['header', 'query', 'request-body'],
      })
    );
  });

  it('does not send a capture field list when none was asked for', async () => {
    const { command } = createCommand([
      '--platform',
      'ios',
      '--non-interactive',
      '--network-capture',
    ]);
    await command.runAsync();

    expect(mockCreateDeviceRunSessionAsync).toHaveBeenCalledWith(
      graphqlClient,
      expect.not.objectContaining({ networkCaptureFields: expect.anything() })
    );
  });

  it('rejects a capture field the recorder does not know', async () => {
    const { command } = createCommand([
      '--platform',
      'ios',
      '--non-interactive',
      '--network-capture',
      '--network-capture-field',
      'cookies',
    ]);

    await expect(command.runAsync()).rejects.toThrow(/Unknown network capture field 'cookies'/);
    expect(mockCreateDeviceRunSessionAsync).not.toHaveBeenCalled();
  });

  it('rejects capture fields without --network-capture', async () => {
    const { command } = createCommand([
      '--platform',
      'ios',
      '--non-interactive',
      '--network-capture-field',
      'header',
    ]);

    await expect(command.runAsync()).rejects.toThrow();
    expect(mockCreateDeviceRunSessionAsync).not.toHaveBeenCalled();
  });

  it('rejects --network-capture on android', async () => {
    const { command } = createCommand([
      '--platform',
      'android',
      '--non-interactive',
      '--network-capture',
    ]);

    await expect(command.runAsync()).rejects.toThrow(/only supported on iOS/);
    expect(mockCreateDeviceRunSessionAsync).not.toHaveBeenCalled();
  });

  it(`throws when ${EAS_SIMULATOR_SESSION_ID} is already present with --no-force`, async () => {
    process.env[EAS_SIMULATOR_SESSION_ID] = 'existing-session';

    const { command } = createCommand(['--platform', 'ios', '--non-interactive', '--no-force']);
    await expect(command.runAsync()).rejects.toThrow(
      'Existing simulator session in environment. Use --force to create a new simulator session.'
    );

    expect(mockCreateDeviceRunSessionAsync).not.toHaveBeenCalled();
  });

  it('resets .env.eas-simulator when the interactive wait observes the session end', async () => {
    mockByIdAsync
      .mockResolvedValueOnce(makeDeviceRunSession())
      .mockResolvedValueOnce(makeDeviceRunSession({ status: DeviceRunSessionStatus.Stopped }));

    const { command } = createCommand(['--platform', 'ios']);
    await command.runAsync();

    expect(mockResetSimulatorEnvAsync).toHaveBeenCalledWith(projectDir, 'session-123');
  });

  it('keeps the live spinner text short and prints the stop command once', async () => {
    mockByIdAsync
      .mockResolvedValueOnce(makeDeviceRunSession())
      .mockResolvedValueOnce(makeDeviceRunSession({ status: DeviceRunSessionStatus.Stopped }));

    const { command } = createCommand(['--platform', 'ios']);
    await command.runAsync();

    expect(Log.log).toHaveBeenCalledWith(
      'To stop the session from another shell, run: eas simulator:stop --id session-123'
    );
    expect(mockOra).toHaveBeenLastCalledWith('Simulator session active — press Ctrl+C to stop');
  });

  it('forwards --name to the create mutation', async () => {
    const { command } = createCommand([
      '--platform',
      'ios',
      '--non-interactive',
      '--name',
      'Checkout regression',
    ]);
    await command.runAsync();

    expect(mockCreateDeviceRunSessionAsync).toHaveBeenCalledWith(
      graphqlClient,
      expect.objectContaining({ name: 'Checkout regression' })
    );
  });

  it('trims --name before sending it', async () => {
    const { command } = createCommand([
      '--platform',
      'ios',
      '--non-interactive',
      '--name',
      '  Checkout regression  ',
    ]);
    await command.runAsync();

    expect(mockCreateDeviceRunSessionAsync).toHaveBeenCalledWith(
      graphqlClient,
      expect.objectContaining({ name: 'Checkout regression' })
    );
  });

  it('omits a blank --name instead of letting the server reject it', async () => {
    const { command } = createCommand(['--platform', 'ios', '--non-interactive', '--name', '   ']);
    await command.runAsync();

    expect(mockCreateDeviceRunSessionAsync).toHaveBeenCalledWith(
      graphqlClient,
      expect.objectContaining({ name: undefined })
    );
  });

  it('sends the detected coding agent with the create request', async () => {
    mockGetAgentTelemetryContext.mockReturnValue({ id: 'claude', sessionId: 'agent-session-1' });
    const { command } = createCommand(['--platform', 'ios', '--non-interactive']);
    await command.runAsync();

    expect(mockCreateDeviceRunSessionAsync).toHaveBeenCalledWith(
      graphqlClient,
      expect.objectContaining({
        requestOrigin: DeviceRunSessionRequestOrigin.EasCli,
        agentId: 'claude',
        agentSessionId: 'agent-session-1',
      })
    );
  });

  it('leaves out the agent session when the detected agent has none', async () => {
    mockGetAgentTelemetryContext.mockReturnValue({ id: 'codex', sessionId: undefined });
    const { command } = createCommand(['--platform', 'ios', '--non-interactive']);
    await command.runAsync();

    const input = mockCreateDeviceRunSessionAsync.mock.calls[0]?.[1];
    expect(input).toMatchObject({ agentId: 'codex' });
    expect(input).not.toHaveProperty('agentSessionId');
  });

  it('leaves out the coding agent when the user opted out of analytics', async () => {
    mockIsAnalyticsOptedOutAsync.mockResolvedValue(true);
    mockGetAgentTelemetryContext.mockReturnValue({ id: 'claude', sessionId: 'agent-session-1' });
    const { command } = createCommand(['--platform', 'ios', '--non-interactive']);
    await command.runAsync();

    const input = mockCreateDeviceRunSessionAsync.mock.calls[0]?.[1];
    expect(input).toMatchObject({ requestOrigin: DeviceRunSessionRequestOrigin.EasCli });
    expect(input).not.toHaveProperty('agentId');
    expect(input).not.toHaveProperty('agentSessionId');
  });

  it('forwards --device in the iOS create options', async () => {
    const { command } = createCommand([
      '--platform',
      'ios',
      '--non-interactive',
      '--device',
      'iPhone 16 Pro',
    ]);
    await command.runAsync();

    expect(mockCreateDeviceRunSessionAsync).toHaveBeenCalledWith(
      graphqlClient,
      expect.objectContaining({ ios: { deviceIdentifier: 'iPhone 16 Pro' } })
    );
  });

  it('forwards --device in the Android create options', async () => {
    const { command } = createCommand([
      '--platform',
      'android',
      '--non-interactive',
      '--device',
      'pixel_9',
    ]);
    await command.runAsync();

    expect(mockCreateDeviceRunSessionAsync).toHaveBeenCalledWith(
      graphqlClient,
      expect.objectContaining({ android: { deviceIdentifier: 'pixel_9' } })
    );
  });

  it('forwards --system-image in the Android create options', async () => {
    const { command } = createCommand([
      '--platform',
      'android',
      '--non-interactive',
      '--system-image',
      '  system-images;android-35-ext15;google_apis_playstore;x86_64  ',
    ]);
    await command.runAsync();

    expect(mockCreateDeviceRunSessionAsync).toHaveBeenCalledWith(
      graphqlClient,
      expect.objectContaining({
        android: {
          systemImagePackage: 'system-images;android-35-ext15;google_apis_playstore;x86_64',
        },
      })
    );
  });

  it('forwards --device and --system-image together in the Android create options', async () => {
    const { command } = createCommand([
      '--platform',
      'android',
      '--non-interactive',
      '--device',
      'pixel_9',
      '--system-image',
      'system-images;android-35-ext15;google_apis_playstore;x86_64',
    ]);
    await command.runAsync();

    expect(mockCreateDeviceRunSessionAsync).toHaveBeenCalledWith(
      graphqlClient,
      expect.objectContaining({
        android: {
          deviceIdentifier: 'pixel_9',
          systemImagePackage: 'system-images;android-35-ext15;google_apis_playstore;x86_64',
        },
      })
    );
  });

  it('omits a blank --system-image', async () => {
    const { command } = createCommand([
      '--platform',
      'android',
      '--non-interactive',
      '--system-image',
      '  ',
    ]);
    await command.runAsync();

    expect(mockCreateDeviceRunSessionAsync.mock.calls[0][1]).not.toHaveProperty('android');
  });

  it('rejects --system-image for iOS before creating a session', async () => {
    const { command } = createCommand([
      '--platform',
      'ios',
      '--non-interactive',
      '--system-image',
      'system-images;android-35-ext15;google_apis_playstore;x86_64',
    ]);
    await expect(command.runAsync()).rejects.toThrow(
      '--system-image is only supported with --platform android.'
    );
    expect(mockCreateDeviceRunSessionAsync).not.toHaveBeenCalled();
  });

  it.each(['8272DEB1-42B5-4F78-AB2D-0BC5F320B822', '8272deb1-42b5-4f78-ab2d-0bc5f320b822'])(
    'rejects the iOS Simulator UDID %s in --device before creating a session',
    async udid => {
      const { command } = createCommand([
        '--platform',
        'ios',
        '--non-interactive',
        '--device',
        udid,
      ]);
      await expect(command.runAsync()).rejects.toThrow('iOS Simulator UDIDs are not supported');
      expect(mockCreateDeviceRunSessionAsync).not.toHaveBeenCalled();
    }
  );

  it('trims --device before sending it', async () => {
    const { command } = createCommand([
      '--platform',
      'ios',
      '--non-interactive',
      '--device',
      '  iPhone 16 Pro  ',
    ]);
    await command.runAsync();

    expect(mockCreateDeviceRunSessionAsync).toHaveBeenCalledWith(
      graphqlClient,
      expect.objectContaining({ ios: { deviceIdentifier: 'iPhone 16 Pro' } })
    );
  });

  it('omits a blank --device', async () => {
    const { command } = createCommand(['--platform', 'ios', '--non-interactive', '--device', '  ']);
    await command.runAsync();

    expect(mockCreateDeviceRunSessionAsync.mock.calls[0][1]).not.toHaveProperty('ios');
  });

  it('omits resourceClass when --resource-class is not set', async () => {
    const { command } = createCommand(['--platform', 'ios', '--non-interactive']);
    await command.runAsync();

    expect(mockCreateDeviceRunSessionAsync.mock.calls[0][1]).not.toHaveProperty('resourceClass');
  });

  it.each([
    ['large', DeviceRunSessionResourceClass.Large],
    ['medium', DeviceRunSessionResourceClass.Medium],
  ] as const)(
    'forwards --resource-class %s to the create mutation',
    async (flag, resourceClass) => {
      const { command } = createCommand([
        '--platform',
        'ios',
        '--non-interactive',
        '--resource-class',
        flag,
      ]);
      await command.runAsync();

      expect(mockCreateDeviceRunSessionAsync).toHaveBeenCalledWith(
        graphqlClient,
        expect.objectContaining({ resourceClass })
      );
    }
  );

  it('forwards --build-id to the create mutation', async () => {
    const { command } = createCommand([
      '--platform',
      'ios',
      '--non-interactive',
      '--build-id',
      '  8d8b713c-1834-4bd3-91e6-46f895422cbc  ',
    ]);
    await command.runAsync();

    expect(mockCreateDeviceRunSessionAsync).toHaveBeenCalledWith(
      graphqlClient,
      expect.objectContaining({ buildId: '8d8b713c-1834-4bd3-91e6-46f895422cbc' })
    );
  });

  it('forwards --build-fingerprint to the create mutation', async () => {
    const { command } = createCommand([
      '--platform',
      'ios',
      '--non-interactive',
      '--build-fingerprint',
      '  4b1f2c9e7a3d  ',
    ]);
    await command.runAsync();

    expect(mockCreateDeviceRunSessionAsync).toHaveBeenCalledWith(
      graphqlClient,
      expect.objectContaining({ buildFingerprint: '4b1f2c9e7a3d' })
    );
  });

  it('accepts launch options with --build-fingerprint', async () => {
    const { command } = createCommand([
      '--platform',
      'ios',
      '--non-interactive',
      '--build-fingerprint',
      '4b1f2c9e7a3d',
      '--open-url',
      'exp://example.test',
    ]);
    await command.runAsync();

    expect(mockCreateDeviceRunSessionAsync).toHaveBeenCalledWith(
      graphqlClient,
      expect.objectContaining({ buildFingerprint: '4b1f2c9e7a3d', openUrl: 'exp://example.test' })
    );
  });

  it('forwards --application-archive-url to the create mutation', async () => {
    const { command } = createCommand([
      '--platform',
      'android',
      '--non-interactive',
      '--application-archive-url',
      '  https://example.test/builds/app.apk  ',
    ]);
    await command.runAsync();

    expect(mockCreateDeviceRunSessionAsync).toHaveBeenCalledWith(
      graphqlClient,
      expect.objectContaining({
        applicationArchiveUrl: 'https://example.test/builds/app.apk',
      })
    );
  });

  it.each([
    ['ios', AppPlatform.Ios],
    ['android', AppPlatform.Android],
  ] as const)(
    'forwards Expo Go and the project SDK for %s when --expo-go is passed',
    async (platformFlag, appPlatform) => {
      const { command } = createCommand([
        '--platform',
        platformFlag,
        '--non-interactive',
        '--expo-go',
      ]);

      await command.runAsync();

      expect(mockResolveExpoGoSdkVersionAsync).toHaveBeenCalledWith({
        projectDir,
        sdkVersion: undefined,
      });
      expect(mockCreateDeviceRunSessionAsync).toHaveBeenCalledWith(
        graphqlClient,
        expect.objectContaining({
          expoGo: true,
          sdkVersion: '55.0.0',
          platform: appPlatform,
        })
      );
      expect(mockCreateDeviceRunSessionAsync).toHaveBeenCalledWith(
        graphqlClient,
        expect.not.objectContaining({ applicationArchiveUrl: expect.anything() })
      );
    }
  );

  it('uses --sdk-version to select Expo Go', async () => {
    mockResolveExpoGoSdkVersionAsync.mockResolvedValueOnce('57.0.0');
    const { command } = createCommand([
      '--platform',
      'ios',
      '--non-interactive',
      '--expo-go',
      '--sdk-version',
      '57.0.0',
    ]);

    await command.runAsync();

    expect(mockResolveExpoGoSdkVersionAsync).toHaveBeenCalledWith({
      projectDir,
      sdkVersion: '57.0.0',
    });
    expect(mockCreateDeviceRunSessionAsync).toHaveBeenCalledWith(
      graphqlClient,
      expect.objectContaining({ expoGo: true, sdkVersion: '57.0.0' })
    );
  });

  it('forwards repeated launch arguments and a URL to open', async () => {
    const { command } = createCommand([
      '--platform',
      'ios',
      '--non-interactive',
      '--build-id',
      '8d8b713c-1834-4bd3-91e6-46f895422cbc',
      '--launch-arg',
      '--uitesting',
      '--launch-arg',
      'true',
      '--open-url',
      '  exp://example.test  ',
    ]);

    await command.runAsync();

    expect(mockCreateDeviceRunSessionAsync).toHaveBeenCalledWith(
      graphqlClient,
      expect.objectContaining({
        launchArgs: ['--uitesting', 'true'],
        openUrl: 'exp://example.test',
      })
    );
  });

  it('forwards repeated tags', async () => {
    const { command } = createCommand([
      '--platform',
      'ios',
      '--non-interactive',
      '--tag',
      'variant:pro',
      '--tag',
      '  nightly  ',
    ]);

    await command.runAsync();

    expect(mockCreateDeviceRunSessionAsync).toHaveBeenCalledWith(
      graphqlClient,
      expect.objectContaining({ tags: ['variant:pro', 'nightly'] })
    );
  });

  it('omits tags when every tag is blank', async () => {
    const { command } = createCommand(['--platform', 'ios', '--non-interactive', '--tag', '   ']);

    await command.runAsync();

    expect(mockCreateDeviceRunSessionAsync).toHaveBeenCalledWith(
      graphqlClient,
      expect.not.objectContaining({ tags: expect.anything() })
    );
  });

  it.each([
    ['--launch-arg', '--uitesting'],
    ['--open-url', 'exp://example.test'],
  ])('rejects %s without an application source', async (launchFlag, launchValue) => {
    const { command } = createCommand([
      '--platform',
      'ios',
      '--non-interactive',
      launchFlag,
      launchValue,
    ]);

    await expect(command.runAsync()).rejects.toThrow(
      'Launch options require an application source.'
    );
    expect(mockCreateDeviceRunSessionAsync).not.toHaveBeenCalled();
  });

  it('rejects --sdk-version without --expo-go', async () => {
    const { command } = createCommand([
      '--platform',
      'ios',
      '--non-interactive',
      '--sdk-version',
      '57',
    ]);

    await expect(command.runAsync()).rejects.toThrow(
      'The --sdk-version flag can only be used with --expo-go.'
    );
    expect(mockResolveExpoGoSdkVersionAsync).not.toHaveBeenCalled();
    expect(mockCreateDeviceRunSessionAsync).not.toHaveBeenCalled();
  });

  it('rejects passing --build-id and --application-archive-url together', async () => {
    const { command } = createCommand([
      '--platform',
      'ios',
      '--non-interactive',
      '--build-id',
      '8d8b713c-1834-4bd3-91e6-46f895422cbc',
      '--application-archive-url',
      'https://example.test/builds/app.tar.gz',
    ]);

    await expect(command.runAsync()).rejects.toThrow();
    expect(mockCreateDeviceRunSessionAsync).not.toHaveBeenCalled();
  });

  it.each([
    ['--build-id', '8d8b713c-1834-4bd3-91e6-46f895422cbc'],
    ['--application-archive-url', 'https://example.test/builds/app.tar.gz'],
  ])('rejects passing --build-fingerprint with %s', async (sourceFlag, sourceValue) => {
    const { command } = createCommand([
      '--platform',
      'ios',
      '--non-interactive',
      '--build-fingerprint',
      '4b1f2c9e7a3d',
      sourceFlag,
      sourceValue,
    ]);

    await expect(command.runAsync()).rejects.toThrow();
    expect(mockCreateDeviceRunSessionAsync).not.toHaveBeenCalled();
  });

  it.each([
    ['--build-id', '8d8b713c-1834-4bd3-91e6-46f895422cbc'],
    ['--build-fingerprint', '4b1f2c9e7a3d'],
    ['--application-archive-url', 'https://example.test/builds/app.tar.gz'],
  ])('rejects passing --expo-go with %s', async (sourceFlag, sourceValue) => {
    const { command } = createCommand([
      '--platform',
      'ios',
      '--non-interactive',
      '--expo-go',
      sourceFlag,
      sourceValue,
    ]);

    await expect(command.runAsync()).rejects.toThrow();
    expect(mockResolveExpoGoSdkVersionAsync).not.toHaveBeenCalled();
    expect(mockCreateDeviceRunSessionAsync).not.toHaveBeenCalled();
  });

  describe('waiting for concurrency', () => {
    let elapsedMs: number;

    beforeEach(() => {
      elapsedMs = 0;
      jest.spyOn(Date, 'now').mockImplementation(() => elapsedMs);
      jest.spyOn(promiseUtils, 'sleepAsync').mockImplementation(async () => {
        elapsedMs += 5 * 60 * 1_000;
      });
    });

    afterEach(() => {
      jest.restoreAllMocks();
    });

    it.each([JobRunStatus.New, JobRunStatus.InQueue])(
      'allows more than 15 minutes in %s and then a full startup window',
      async status => {
        mockByIdAsync.mockImplementation(async () => {
          if (elapsedMs < 20 * 60 * 1_000) {
            return makeDeviceRunSession({
              remoteConfig: null,
              turtleJobRun: { id: 'job-123', status },
            });
          }
          expect(mockOra.mock.results[1].value.text).toContain(
            elapsedMs === 20 * 60 * 1_000
              ? '⏳ Simulator session queued or waiting for available concurrency'
              : 'session to start'
          );
          return makeDeviceRunSession({
            ...(elapsedMs < 30 * 60 * 1_000 ? { remoteConfig: null } : {}),
          });
        });
        const { command } = createCommand(['--platform', 'ios', '--non-interactive']);

        await command.runAsync();

        expect(elapsedMs).toBe(30 * 60 * 1_000);
        expect(mockEnsureDeviceRunSessionStoppedAsync).not.toHaveBeenCalled();
      }
    );

    it('times out and stops a session that does not start within 15 minutes after queuing', async () => {
      mockByIdAsync.mockImplementation(async () =>
        makeDeviceRunSession({
          remoteConfig: null,
          turtleJobRun: {
            id: 'job-123',
            status: elapsedMs < 20 * 60 * 1_000 ? JobRunStatus.InQueue : JobRunStatus.InProgress,
          },
        })
      );
      const { command } = createCommand(['--platform', 'ios', '--non-interactive']);

      await expect(command.runAsync()).rejects.toThrow(
        'session to start (excluding time in the queue)'
      );

      expect(elapsedMs).toBe(35 * 60 * 1_000);
      expect(mockEnsureDeviceRunSessionStoppedAsync).toHaveBeenCalledWith(
        graphqlClient,
        'session-123'
      );
    });

    it.each([JobRunStatus.Canceled, JobRunStatus.Errored, JobRunStatus.Finished])(
      'reports %s while queued without waiting for a timeout',
      async status => {
        mockByIdAsync
          .mockResolvedValueOnce(
            makeDeviceRunSession({
              remoteConfig: null,
              turtleJobRun: { id: 'job-123', status: JobRunStatus.InQueue },
            })
          )
          .mockResolvedValueOnce(
            makeDeviceRunSession({
              remoteConfig: null,
              turtleJobRun: { id: 'job-123', status },
            })
          );
        const { command } = createCommand(['--platform', 'ios', '--non-interactive']);

        await expect(command.runAsync()).rejects.toThrow(status.toLowerCase());

        expect(mockEnsureDeviceRunSessionStoppedAsync).toHaveBeenCalledWith(
          graphqlClient,
          'session-123'
        );
      }
    );
  });

  it('stops the simulator session when interrupted before the session is ready', async () => {
    const processExitSpy = jest.spyOn(process, 'exit').mockImplementation(code => {
      throw new Error(`process.exit(${code})`);
    });
    let notifyQueryStarted: () => void = () => {};
    const queryStarted = new Promise<void>(resolve => {
      notifyQueryStarted = resolve;
    });
    mockByIdAsync.mockImplementationOnce(
      () =>
        new Promise(() => {
          notifyQueryStarted();
        })
    );
    const existingSigintListeners = new Set(process.listeners('SIGINT'));

    const { command } = createCommand(['--platform', 'ios', '--non-interactive']);
    const commandPromise = command.runAsync();
    await queryStarted;

    const sigintHandler = process
      .listeners('SIGINT')
      .find(listener => !existingSigintListeners.has(listener));
    expect(sigintHandler).toBeDefined();
    sigintHandler?.('SIGINT');
    await expect(commandPromise).rejects.toThrow('process.exit(130)');

    expect(mockEnsureDeviceRunSessionStoppedAsync).toHaveBeenCalledWith(
      graphqlClient,
      'session-123'
    );
    expect(mockResetSimulatorEnvAsync).toHaveBeenCalledWith(projectDir, 'session-123');
    expect(process.listeners('SIGINT')).toEqual([...existingSigintListeners]);
    processExitSpy.mockRestore();
  });

  it('stops the simulator session and exits with 143 on SIGTERM before the session is ready', async () => {
    const processExitSpy = jest.spyOn(process, 'exit').mockImplementation(code => {
      throw new Error(`process.exit(${code})`);
    });
    let notifyQueryStarted: () => void = () => {};
    const queryStarted = new Promise<void>(resolve => {
      notifyQueryStarted = resolve;
    });
    mockByIdAsync.mockImplementationOnce(
      () =>
        new Promise(() => {
          notifyQueryStarted();
        })
    );
    const existingSigintListeners = [...process.listeners('SIGINT')];
    const existingSigtermListeners = [...process.listeners('SIGTERM')];

    const { command } = createCommand(['--platform', 'ios', '--non-interactive']);
    const commandPromise = command.runAsync();
    await queryStarted;

    process.emit('SIGTERM');
    await expect(commandPromise).rejects.toThrow('process.exit(143)');

    expect(mockEnsureDeviceRunSessionStoppedAsync).toHaveBeenCalledWith(
      graphqlClient,
      'session-123'
    );
    expect(mockResetSimulatorEnvAsync).toHaveBeenCalledWith(projectDir, 'session-123');
    expect(process.listeners('SIGINT')).toEqual(existingSigintListeners);
    expect(process.listeners('SIGTERM')).toEqual(existingSigtermListeners);
    processExitSpy.mockRestore();
  });

  it('keeps exit code 143 when clearing the dotenv file fails after SIGTERM', async () => {
    jest.spyOn(process, 'exit').mockImplementation(code => {
      throw new Error(`process.exit(${code})`);
    });
    mockByIdAsync.mockImplementationOnce(async () => {
      process.emit('SIGTERM');
      return makeDeviceRunSession({ remoteConfig: null });
    });
    mockResetSimulatorEnvAsync.mockRejectedValueOnce(new Error('unlink failed'));

    const { command } = createCommand(['--platform', 'ios', '--non-interactive']);
    await expect(command.runAsync()).rejects.toThrow('process.exit(143)');

    expect(mockEnsureDeviceRunSessionStoppedAsync).toHaveBeenCalledTimes(1);
    expect(Log.warn).toHaveBeenCalledWith(expect.stringContaining('unlink failed'));
  });

  const localEgressSessions: [
    string,
    DeviceRunSessionType,
    NonNullable<DeviceRunSessionById['remoteConfig']>,
  ][] = [
    [
      'agent-device',
      DeviceRunSessionType.AgentDevice,
      {
        __typename: 'AgentDeviceRunSessionRemoteConfig',
        agentDeviceRemoteSessionUrl: 'https://agent.example.com',
        agentDeviceRemoteSessionToken: 'token',
      },
    ],
    [
      'appium',
      DeviceRunSessionType.Appium,
      {
        __typename: 'AppiumRunSessionRemoteConfig',
        appiumUrl: 'https://appium.example.com',
        capabilities: {},
      },
    ],
    [
      'argent',
      DeviceRunSessionType.Argent,
      {
        __typename: 'ArgentRunSessionRemoteConfig',
        toolsUrl: 'https://argent.example.com',
      },
    ],
    [
      'web-preview-only',
      DeviceRunSessionType.WebPreviewOnly,
      {
        __typename: 'WebPreviewOnlyRunSessionRemoteConfig',
        previewUrl: 'https://preview.example.com',
      },
    ],
    [
      'web-preview-only',
      DeviceRunSessionType.ServeSim,
      {
        __typename: 'ServeSimRunSessionRemoteConfig',
        previewUrl: 'https://preview.example.com',
      },
    ],
  ];
  const localEgressFields = {
    egressUrl: 'https://egress.example.com',
    egressToken: 'pw',
    egressFingerprint: 'fp',
    egressPort: 8899,
  };

  it.each(localEgressSessions)(
    'creates iOS %s sessions with local egress and saves connection details',
    async (typeFlag, type, remoteConfig) => {
      mockByIdAsync.mockResolvedValue(
        makeDeviceRunSession({
          type,
          remoteConfig: { ...remoteConfig, ...localEgressFields },
        })
      );
      const { command } = createCommand([
        '--platform',
        'ios',
        '--type',
        typeFlag,
        '--egress',
        'local',
        '--non-interactive',
      ]);
      await command.runAsync();
      expect(mockCreateDeviceRunSessionAsync).toHaveBeenCalledWith(
        graphqlClient,
        expect.objectContaining({
          platform: AppPlatform.Ios,
          egress: DeviceRunSessionEgress.Local,
        })
      );
      expect(fs.writeFile).toHaveBeenCalledWith(
        simulatorDotenvPath,
        expect.stringContaining("EAS_SIMULATOR_EGRESS_TOKEN='pw'")
      );
      expect(Log.log).toHaveBeenCalledWith(expect.stringContaining('eas simulator:egress'));
      expect(runLocalEgressAsync).not.toHaveBeenCalled();
      expect(fs.writeFile).toHaveBeenCalledWith(
        simulatorDotenvPath,
        expect.stringContaining("EAS_SIMULATOR_EGRESS_PLATFORM='ios'")
      );
    }
  );

  it('prints the shell credential command when local egress uses env output', async () => {
    const [typeFlag, type, remoteConfig] = localEgressSessions[1];
    mockByIdAsync.mockResolvedValue(
      makeDeviceRunSession({
        type,
        remoteConfig: { ...remoteConfig, ...localEgressFields },
      })
    );
    const { command } = createCommand([
      '--platform',
      'ios',
      '--type',
      typeFlag,
      '--egress',
      'local',
      '--out-config-type',
      'env',
      '--non-interactive',
    ]);
    await command.runAsync();
    expect(fs.writeFile).not.toHaveBeenCalled();
    // The instructions are the handoff in this mode, so they go through the checked stdout write.
    expect(writeToStdoutAsync).toHaveBeenCalledWith(
      expect.stringContaining(
        'Run the egress client to connect the tunnel:\n\neas simulator:egress --config-type env\n'
      )
    );
    expect(writeToStdoutAsync).not.toHaveBeenCalledWith(
      expect.stringContaining(
        'Run the egress client to connect the tunnel:\n\neas simulator:egress\n'
      )
    );
    // The instructions block is the only place the command is mentioned.
    expect(Log.log).not.toHaveBeenCalledWith(expect.stringContaining('in another process'));
  });

  it.each(localEgressSessions)(
    'creates Android %s sessions with local egress and marks them as Android',
    async (typeFlag, type, remoteConfig) => {
      mockByIdAsync.mockResolvedValue(
        makeDeviceRunSession({
          type,
          remoteConfig: { ...remoteConfig, ...localEgressFields },
        })
      );
      const { command } = createCommand([
        '--platform',
        'android',
        '--type',
        typeFlag,
        '--egress',
        'local',
        '--non-interactive',
      ]);
      await command.runAsync();
      expect(mockCreateDeviceRunSessionAsync).toHaveBeenCalledWith(
        graphqlClient,
        expect.objectContaining({
          platform: AppPlatform.Android,
          egress: DeviceRunSessionEgress.Local,
        })
      );
      expect(fs.writeFile).toHaveBeenCalledWith(
        simulatorDotenvPath,
        expect.stringContaining("EAS_SIMULATOR_EGRESS_PLATFORM='android'")
      );
      expect(Log.log).toHaveBeenCalledWith(
        expect.stringContaining('such as UDP, is refused on the device host')
      );
    }
  );

  it.each(localEgressSessions)(
    'stops %s after an interactive egress failure and removes its interrupt handler',
    async (typeFlag, type, remoteConfig) => {
      const failure = new Error('listen EADDRINUSE');
      jest.mocked(runLocalEgressAsync).mockImplementationOnce(async () => {
        expect(fs.writeFile).toHaveBeenCalledWith(
          simulatorDotenvPath,
          expect.stringContaining("EAS_SIMULATOR_EGRESS_TOKEN='pw'")
        );
        expect(Log.log).toHaveBeenCalledWith(expect.stringContaining(deviceRunSessionUrl));
        throw failure;
      });
      mockByIdAsync.mockResolvedValue(
        makeDeviceRunSession({
          type,
          remoteConfig: { ...remoteConfig, ...localEgressFields },
        })
      );
      const listeners = process.listeners('SIGINT');
      const { command } = createCommand([
        '--platform',
        'ios',
        '--type',
        typeFlag,
        '--egress',
        'local',
      ]);
      await expect(command.runAsync()).rejects.toBe(failure);
      expect(mockEnsureDeviceRunSessionStoppedAsync).toHaveBeenCalledWith(
        graphqlClient,
        'session-123'
      );
      expect(mockResetSimulatorEnvAsync).toHaveBeenCalledWith(projectDir, 'session-123');
      expect(process.listeners('SIGINT')).toEqual(listeners);
    }
  );

  it('passes normalized --egress-allow destinations to the egress client', async () => {
    const session = makeDeviceRunSession({
      remoteConfig: {
        __typename: 'AgentDeviceRunSessionRemoteConfig',
        agentDeviceRemoteSessionUrl: 'https://agent.example.com',
        agentDeviceRemoteSessionToken: 'token',
        egressUrl: 'https://egress.example.com',
        egressToken: 'pw',
        egressFingerprint: 'fp',
        egressPort: 8899,
      },
    });
    mockByIdAsync
      .mockResolvedValueOnce(session)
      .mockResolvedValueOnce({ ...session, status: DeviceRunSessionStatus.Stopped });
    jest.mocked(runLocalEgressAsync).mockResolvedValueOnce(undefined);

    const { command } = createCommand([
      '--platform',
      'ios',
      '--egress',
      'local',
      '--egress-allow',
      'localhost:3000',
      '--egress-allow',
      'LOCALHOST:3000',
      '--egress-allow',
      '192.168.1.20:8080',
    ]);
    await command.runAsync();

    expect(runLocalEgressAsync).toHaveBeenCalledWith(
      expect.objectContaining({ allow: ['localhost:3000', '192.168.1.20:8080'] })
    );
  });

  it('rejects malformed --egress-allow values before creating a session', async () => {
    // If validation were skipped, fail fast instead of polling a live session.
    mockByIdAsync.mockResolvedValue(
      makeDeviceRunSession({ status: DeviceRunSessionStatus.Stopped })
    );
    const { command } = createCommand([
      '--platform',
      'ios',
      '--egress',
      'local',
      '--egress-allow',
      'localhost',
    ]);
    await expect(command.runAsync()).rejects.toThrow('Invalid --egress-allow value "localhost"');
    expect(mockCreateDeviceRunSessionAsync).not.toHaveBeenCalled();
  });

  it('requires --egress for --egress-allow', async () => {
    const { command } = createCommand(['--platform', 'ios', '--egress-allow', 'localhost:3000']);
    await expect(command.runAsync()).rejects.toThrow(/--egress/);
    expect(mockCreateDeviceRunSessionAsync).not.toHaveBeenCalled();
  });

  it('prompts to select the platform when --platform is omitted', async () => {
    mockPromptAsync.mockResolvedValueOnce({ selectedPlatform: AppPlatform.Android });
    mockByIdAsync
      .mockResolvedValueOnce(makeDeviceRunSession())
      .mockResolvedValueOnce(makeDeviceRunSession({ status: DeviceRunSessionStatus.Stopped }));

    const { command } = createCommand([]);
    await command.runAsync();

    expect(mockPromptAsync).toHaveBeenCalledWith(
      expect.objectContaining({ type: 'select', message: 'Select platform' })
    );
    expect(mockCreateDeviceRunSessionAsync).toHaveBeenCalledWith(
      graphqlClient,
      expect.objectContaining({ platform: AppPlatform.Android })
    );
  });

  it('prompts for the platform before warning about overwriting an existing session', async () => {
    process.env[EAS_SIMULATOR_SESSION_ID] = 'existing-session';
    mockPromptAsync.mockResolvedValueOnce({ selectedPlatform: AppPlatform.Ios });
    mockByIdAsync
      .mockResolvedValueOnce(makeDeviceRunSession())
      .mockResolvedValueOnce(makeDeviceRunSession({ status: DeviceRunSessionStatus.Stopped }));

    const { command } = createCommand([]);
    await command.runAsync();

    expect(mockPromptAsync).toHaveBeenCalled();
    expect(Log.warn).toHaveBeenCalledWith(expect.stringContaining('Overwriting previous'));
    expect(mockPromptAsync.mock.invocationCallOrder[0]).toBeLessThan(
      jest.mocked(Log.warn).mock.invocationCallOrder[0]
    );
  });

  it('throws instead of prompting when --platform is omitted in non-interactive mode', async () => {
    const { command } = createCommand(['--non-interactive']);
    await expect(command.runAsync()).rejects.toThrow(
      'The --platform flag must be set when running in non-interactive mode.'
    );

    expect(mockPromptAsync).not.toHaveBeenCalled();
    expect(mockCreateDeviceRunSessionAsync).not.toHaveBeenCalled();
  });

  it('fails the create spinner and rethrows when session creation fails', async () => {
    mockCreateDeviceRunSessionAsync.mockRejectedValue(new Error('create boom'));

    const { command } = createCommand(['--platform', 'ios', '--non-interactive']);

    await expect(command.runAsync()).rejects.toThrow('create boom');
    expect(mockByIdAsync).not.toHaveBeenCalled();
  });

  it('throws when the session errors before it becomes ready', async () => {
    mockByIdAsync.mockResolvedValue(
      makeDeviceRunSession({ status: DeviceRunSessionStatus.Errored, remoteConfig: null })
    );

    const { command } = createCommand(['--platform', 'ios', '--non-interactive']);

    await expect(command.runAsync()).rejects.toThrow(/errored before the .* session was ready/);
    expect(mockEnsureDeviceRunSessionStoppedAsync).toHaveBeenCalled();
  });

  it('throws when the turtle job run finishes before the session is ready', async () => {
    mockByIdAsync.mockResolvedValue(
      makeDeviceRunSession({
        remoteConfig: null,
        turtleJobRun: { id: 'job-123', status: JobRunStatus.Errored },
      })
    );

    const { command } = createCommand(['--platform', 'ios', '--non-interactive']);

    await expect(command.runAsync()).rejects.toThrow(
      /Turtle job run for simulator session .* errored before/
    );
  });

  describe('job run errors', () => {
    const erroredSessionMessage =
      'Simulator session session-123 errored before the agent-device session was ready. https://expo.dev/accounts/testuser/projects/testapp/simulator-sessions/session-123';
    const logFileUrl = 'https://logs.example.com/job-123';
    const unknownError = {
      errorCode: 'UNKNOWN_ERROR',
      message: 'Unknown error. See logs for more information.',
      docsUrl: null,
    };

    // Shaped like the worker's bunyan output: the failing call logs at error level with `err`,
    // then the step runner logs an end-step marker with result "fail".
    function failedStepLogLines(
      stepId: string,
      displayName: string,
      messages: string[]
    ): Record<string, unknown>[] {
      return [
        {
          level: 30,
          buildStepId: stepId,
          buildStepDisplayName: displayName,
          marker: 'start-step',
          msg: `Executing build step "${displayName}"`,
        },
        ...messages.map(msg => ({
          level: 50,
          buildStepId: stepId,
          buildStepDisplayName: displayName,
          msg,
          err: { message: msg },
        })),
        {
          level: 50,
          buildStepId: stepId,
          buildStepDisplayName: displayName,
          marker: 'end-step',
          result: 'fail',
          msg: `Build step "${displayName}" failed`,
        },
      ];
    }

    function mockLogFile(logLines: Record<string, unknown>[]): void {
      mockFetch.mockResolvedValue({
        text: async () => logLines.map(line => JSON.stringify(line)).join('\n'),
      } as unknown as Awaited<ReturnType<typeof fetch>>);
    }

    beforeEach(() => {
      mockByIdAsync.mockResolvedValue(
        makeDeviceRunSession({ status: DeviceRunSessionStatus.Errored, remoteConfig: null })
      );
    });

    it('keeps the message unchanged without reading logs when the job run has no errors', async () => {
      mockJobRunErrorsByIdAsync.mockResolvedValue({
        id: 'job-123',
        errors: [],
        logFileUrls: [logFileUrl],
      });

      const { command } = createCommand(['--platform', 'ios', '--non-interactive']);

      await expect(command.runAsync()).rejects.toThrow(
        expect.objectContaining({ message: erroredSessionMessage })
      );
      expect(mockFetch).not.toHaveBeenCalled();
    });

    it('lists each job run error on its own line with its docs link', async () => {
      mockJobRunErrorsByIdAsync.mockResolvedValue({
        id: 'job-123',
        errors: [
          {
            errorCode: 'EAS_IOS_SIMULATOR_NOT_FOUND',
            message: 'No available iOS Simulator is named "iPhone 16 Pro".',
            docsUrl: null,
          },
          {
            errorCode: 'EAS_SIMULATOR_BUILD_NOT_INSTALLABLE',
            message: 'The build cannot be installed on a simulator.',
            docsUrl: 'https://docs.expo.dev/simulator',
          },
        ],
        logFileUrls: [logFileUrl],
      });

      const { command } = createCommand(['--platform', 'ios', '--non-interactive']);

      await expect(command.runAsync()).rejects.toThrow(
        expect.objectContaining({
          message: `${erroredSessionMessage}\nNo available iOS Simulator is named "iPhone 16 Pro".\nThe build cannot be installed on a simulator. Learn more: https://docs.expo.dev/simulator`,
        })
      );
      expect(mockFetch).not.toHaveBeenCalled();
    });

    it('reads the failed step error from the job run logs for an unknown error', async () => {
      mockJobRunErrorsByIdAsync.mockResolvedValue({
        id: 'job-123',
        errors: [unknownError],
        logFileUrls: [logFileUrl],
      });
      mockLogFile([
        {
          level: 50,
          buildStepId: 'step-001',
          buildStepDisplayName: 'Install application',
          msg: 'Retrying install',
          err: { message: 'Retrying install' },
        },
        {
          level: 30,
          buildStepId: 'step-001',
          marker: 'end-step',
          result: 'success',
          msg: 'Finished',
        },
        ...failedStepLogLines('step-002', 'Launch application', [
          'adb shell am start exited with non-zero code: 1',
        ]),
        {
          level: 20,
          buildStepId: 'step-002',
          msg: 'Getting value for output parameter "x" failed.',
          err: { message: 'not set' },
        },
        {
          level: 40,
          msg: 'Could not stop the emulator during remote session teardown.',
          err: { message: 'teardown' },
        },
      ]);

      const { command } = createCommand(['--platform', 'ios', '--non-interactive']);

      await expect(command.runAsync()).rejects.toThrow(
        expect.objectContaining({
          message: `${erroredSessionMessage}\nLaunch application: adb shell am start exited with non-zero code: 1`,
        })
      );
      expect(mockFetch).toHaveBeenCalledWith(
        logFileUrl,
        expect.objectContaining({ size: 20 * 1024 * 1024, signal: expect.any(AbortSignal) })
      );
    });

    it('prints the masked log message instead of the unmasked err.message', async () => {
      mockJobRunErrorsByIdAsync.mockResolvedValue({
        id: 'job-123',
        errors: [unknownError],
        logFileUrls: [logFileUrl],
      });
      mockLogFile([
        {
          level: 50,
          buildStepId: 'step-001',
          buildStepDisplayName: 'Run script',
          msg: 'curl -H "Authorization: ********" exited with non-zero code: 22',
          err: { message: 'curl -H "Authorization: secret-token" exited with non-zero code: 22' },
        },
        {
          level: 50,
          buildStepId: 'step-001',
          marker: 'end-step',
          result: 'fail',
          msg: 'Build step "Run script" failed',
        },
      ]);

      const { command } = createCommand(['--platform', 'ios', '--non-interactive']);

      await expect(command.runAsync()).rejects.toThrow(
        expect.objectContaining({
          message: `${erroredSessionMessage}\nRun script: curl -H "Authorization: ********" exited with non-zero code: 22`,
        })
      );
    });

    it('shows the first failed step, then only the error line of later failed steps', async () => {
      mockJobRunErrorsByIdAsync.mockResolvedValue({
        id: 'job-123',
        errors: [unknownError],
        logFileUrls: [logFileUrl],
      });
      mockLogFile([
        ...failedStepLogLines('step-001', 'Boot', ['A', 'B']),
        ...failedStepLogLines('step-002', 'Finish recordings', ['C', 'D']),
      ]);

      const { command } = createCommand(['--platform', 'ios', '--non-interactive']);

      await expect(command.runAsync()).rejects.toThrow(
        expect.objectContaining({
          message: `${erroredSessionMessage}\nBoot: B\nFinish recordings: D`,
        })
      );
    });

    it('truncates very long log errors', async () => {
      mockJobRunErrorsByIdAsync.mockResolvedValue({
        id: 'job-123',
        errors: [unknownError],
        logFileUrls: [logFileUrl],
      });
      mockLogFile(failedStepLogLines('step-001', 'Boot', ['x'.repeat(2000)]));

      const { command } = createCommand(['--platform', 'ios', '--non-interactive']);

      await expect(command.runAsync()).rejects.toThrow(
        expect.objectContaining({
          message: `${erroredSessionMessage}\n${`Boot: ${'x'.repeat(2000)}`.slice(0, 500)}…`,
        })
      );
    });

    it('keeps the job run error when no step failed, ignoring errors that steps ignored', async () => {
      mockJobRunErrorsByIdAsync.mockResolvedValue({
        id: 'job-123',
        errors: [
          {
            errorCode: 'UNKNOWN_ERROR',
            message:
              'Unknown error. See logs of the Complete job build phase for more information.',
            docsUrl: null,
          },
        ],
        logFileUrls: [logFileUrl],
      });
      mockLogFile([
        {
          level: 50,
          buildStepId: 'step-001',
          buildStepDisplayName: 'Upload artifact',
          msg: 'Failed to upload screen-recording. Ignoring error.',
          err: { message: 'upload failed' },
        },
        {
          level: 30,
          buildStepId: 'step-001',
          marker: 'end-step',
          result: 'success',
          msg: 'Finished',
        },
        { level: 50, phase: 'COMPLETE_JOB', msg: '', err: { message: 'upload outputs failed' } },
      ]);

      const { command } = createCommand(['--platform', 'ios', '--non-interactive']);

      await expect(command.runAsync()).rejects.toThrow(
        expect.objectContaining({
          message: `${erroredSessionMessage}\nUnknown error. See logs of the Complete job build phase for more information.`,
        })
      );
    });

    it('falls back to the unknown error message when the job run logs cannot be read', async () => {
      mockJobRunErrorsByIdAsync.mockResolvedValue({
        id: 'job-123',
        errors: [unknownError],
        logFileUrls: [logFileUrl],
      });
      mockFetch.mockRejectedValue(new Error('Request failed: 503 (Service Unavailable)'));

      const { command } = createCommand(['--platform', 'ios', '--non-interactive']);

      await expect(command.runAsync()).rejects.toThrow(
        expect.objectContaining({
          message: `${erroredSessionMessage}\nUnknown error. See logs for more information.`,
        })
      );
    });

    it('keeps the message unchanged when the job run errors cannot be fetched', async () => {
      mockJobRunErrorsByIdAsync.mockRejectedValue(new Error('graphql boom'));

      const { command } = createCommand(['--platform', 'ios', '--non-interactive']);

      await expect(command.runAsync()).rejects.toThrow(
        expect.objectContaining({ message: erroredSessionMessage })
      );
      expect(mockEnsureDeviceRunSessionStoppedAsync).toHaveBeenCalled();
    });
  });

  it('keeps polling until the remote config appears', async () => {
    mockByIdAsync
      .mockResolvedValueOnce(makeDeviceRunSession({ remoteConfig: null }))
      .mockResolvedValueOnce(makeDeviceRunSession());

    const { command } = createCommand(['--platform', 'ios', '--non-interactive']);
    await command.runAsync();

    expect(mockByIdAsync).toHaveBeenCalledTimes(2);
  });

  it('stops the session and rethrows when polling for readiness fails', async () => {
    mockByIdAsync.mockRejectedValue(new Error('poll boom'));

    const { command } = createCommand(['--platform', 'ios', '--non-interactive']);

    await expect(command.runAsync()).rejects.toThrow('poll boom');
    expect(mockEnsureDeviceRunSessionStoppedAsync).toHaveBeenCalledWith(
      graphqlClient,
      'session-123'
    );
  });

  it('times out when the session never becomes ready', async () => {
    mockByIdAsync.mockResolvedValue(makeDeviceRunSession({ remoteConfig: null }));
    const realNow = Date.now();
    jest
      .spyOn(Date, 'now')
      .mockReturnValueOnce(realNow)
      .mockReturnValue(realNow + 60 * 60 * 1000);

    const { command } = createCommand(['--platform', 'ios', '--non-interactive']);

    await expect(command.runAsync()).rejects.toThrow(/Timed out after \d+s waiting for/);
    expect(mockEnsureDeviceRunSessionStoppedAsync).toHaveBeenCalled();
  });

  it('prints JSON only and skips the human-readable output with --json', async () => {
    const { command } = createCommand(['--platform', 'ios', '--non-interactive', '--json']);
    await command.runAsync();

    expect(mockEnableJsonOutput).toHaveBeenCalled();
    expect(mockPrintJsonOnlyOutputAsync).toHaveBeenCalledWith(
      expect.objectContaining({ id: 'session-123', deviceRunSessionUrl })
    );
  });

  it('sends frame ancestors and prints the embed URL', async () => {
    const remoteConfig = {
      __typename: 'AgentDeviceRunSessionRemoteConfig' as const,
      agentDeviceRemoteSessionUrl: 'https://agent-device.example.test',
      agentDeviceRemoteSessionToken: 'daemon-token',
      webPreviewUrl: 'https://expo.dev/simulator-preview/preview-123',
      webPreviewToken: 'preview-secret',
      previewApiUrl: 'https://preview-api.example.test',
    };
    mockByIdAsync.mockResolvedValue(
      makeDeviceRunSession({ type: DeviceRunSessionType.AgentDevice, remoteConfig })
    );
    const frameAncestorFlags = [
      '--frame-ancestor',
      'https://Embed.example.test/',
      '--frame-ancestor',
      'https://*.example.test',
    ];

    const { command: jsonCommand } = createCommand([
      '--platform',
      'ios',
      '--non-interactive',
      '--json',
      ...frameAncestorFlags,
    ]);
    await jsonCommand.runAsync();
    expect(mockCreateDeviceRunSessionAsync).toHaveBeenCalledWith(
      graphqlClient,
      expect.objectContaining({
        publicPreview: false,
        frameAncestors: ['https://embed.example.test', 'https://*.example.test'],
      })
    );
    expect(mockPrintJsonOnlyOutputAsync).toHaveBeenCalledWith(
      expect.objectContaining({
        remoteConfig: expect.objectContaining({
          webPreviewUrl: deviceRunSessionPreviewUrl,
          previewApiUrl: 'https://preview-api.example.test/?token=preview-secret',
        }),
      })
    );

    jest.clearAllMocks();
    mockByIdAsync.mockResolvedValue(
      makeDeviceRunSession({ type: DeviceRunSessionType.AgentDevice, remoteConfig })
    );
    const { command: humanCommand } = createCommand([
      '--platform',
      'ios',
      '--non-interactive',
      ...frameAncestorFlags,
    ]);
    await humanCommand.runAsync();
    expect(Log.log).toHaveBeenCalledWith(
      expect.stringContaining('https://preview-api.example.test/?token=preview-secret')
    );
  });

  it('sends CORS origins and prints the preview API URL', async () => {
    const remoteConfig = {
      __typename: 'AgentDeviceRunSessionRemoteConfig' as const,
      agentDeviceRemoteSessionUrl: 'https://agent-device.example.test',
      agentDeviceRemoteSessionToken: 'daemon-token',
      webPreviewUrl: 'https://expo.dev/simulator-preview/preview-123',
      webPreviewToken: 'preview-secret',
      previewApiUrl: 'https://preview-api.example.test',
    };
    mockByIdAsync.mockResolvedValue(
      makeDeviceRunSession({ type: DeviceRunSessionType.AgentDevice, remoteConfig })
    );

    const { command: jsonCommand } = createCommand([
      '--platform',
      'ios',
      '--non-interactive',
      '--json',
      '--cors-origin',
      'https://App.example.test/',
    ]);
    await jsonCommand.runAsync();
    expect(mockCreateDeviceRunSessionAsync).toHaveBeenCalledWith(
      graphqlClient,
      expect.objectContaining({ corsOrigins: ['https://app.example.test'] })
    );
    expect(mockCreateDeviceRunSessionAsync).toHaveBeenCalledWith(
      graphqlClient,
      expect.not.objectContaining({ frameAncestors: expect.anything() })
    );
    expect(mockPrintJsonOnlyOutputAsync).toHaveBeenCalledWith(
      expect.objectContaining({
        remoteConfig: expect.objectContaining({
          previewApiUrl: 'https://preview-api.example.test/?token=preview-secret',
        }),
      })
    );

    jest.clearAllMocks();
    mockByIdAsync.mockResolvedValue(
      makeDeviceRunSession({ type: DeviceRunSessionType.AgentDevice, remoteConfig })
    );
    const { command: humanCommand } = createCommand([
      '--platform',
      'ios',
      '--non-interactive',
      '--cors-origin',
      'https://app.example.test',
    ]);
    await humanCommand.runAsync();
    expect(Log.log).toHaveBeenCalledWith(
      expect.stringContaining('https://preview-api.example.test/?token=preview-secret')
    );
  });

  it('rejects a CORS origin with a path before creating a session', async () => {
    const { command } = createCommand([
      '--platform',
      'ios',
      '--non-interactive',
      '--cors-origin',
      'https://app.example.test/app',
    ]);
    await expect(command.runAsync()).rejects.toThrow(
      '--cors-origin https://app.example.test/app must be an origin only'
    );
    expect(mockCreateDeviceRunSessionAsync).not.toHaveBeenCalled();
  });

  it('rejects a frame ancestor that is not an origin before creating a session', async () => {
    const { command } = createCommand([
      '--platform',
      'ios',
      '--non-interactive',
      '--frame-ancestor',
      'https://embed.example.test/embed',
    ]);
    await expect(command.runAsync()).rejects.toThrow('must be an origin only');
    expect(mockCreateDeviceRunSessionAsync).not.toHaveBeenCalled();
  });

  it.each([false, true])(
    'uses the %s public-link choice in start JSON and human output',
    async publicLink => {
      const publicUrl = 'https://expo.dev/simulator-preview/preview-123';
      const remoteConfig = {
        __typename: 'WebPreviewOnlyRunSessionRemoteConfig' as const,
        previewUrl: publicUrl,
        previewToken: 'preview-secret',
        previewApiUrl: 'https://preview-api.example.test',
      };
      mockByIdAsync.mockResolvedValue(
        makeDeviceRunSession({
          type: DeviceRunSessionType.WebPreviewOnly,
          remoteConfig,
        })
      );
      const choice = publicLink ? ['--public-link'] : [];
      const expectedUrl = publicLink
        ? `${publicUrl}#token=preview-secret`
        : deviceRunSessionPreviewUrl;

      const { command: jsonCommand } = createCommand([
        '--platform',
        'ios',
        '--type',
        'web-preview-only',
        '--non-interactive',
        '--json',
        ...choice,
      ]);
      await jsonCommand.runAsync();
      expect(mockCreateDeviceRunSessionAsync).toHaveBeenCalledWith(
        graphqlClient,
        expect.objectContaining({ publicPreview: publicLink })
      );
      expect(mockPrintJsonOnlyOutputAsync).toHaveBeenCalledWith(
        expect.objectContaining({
          remoteConfig: expect.objectContaining({
            previewUrl: expectedUrl,
            previewApiUrl: publicLink
              ? 'https://preview-api.example.test/?token=preview-secret'
              : null,
          }),
        })
      );
      if (!publicLink) {
        expect(JSON.stringify(mockPrintJsonOnlyOutputAsync.mock.calls[0]?.[0])).not.toContain(
          'preview-secret'
        );
      }

      jest.clearAllMocks();
      mockByIdAsync.mockResolvedValue(
        makeDeviceRunSession({
          type: DeviceRunSessionType.WebPreviewOnly,
          remoteConfig,
        })
      );
      const { command: humanCommand } = createCommand([
        '--platform',
        'ios',
        '--type',
        'web-preview-only',
        '--non-interactive',
        ...choice,
      ]);
      await humanCommand.runAsync();
      expect(Log.log).toHaveBeenCalledWith(expect.stringContaining(expectedUrl));
      if (!publicLink) {
        expect(JSON.stringify(jest.mocked(Log.log).mock.calls)).not.toContain('preview-secret');
      }
    }
  );

  it('warns but continues when the dotenv file cannot be written', async () => {
    jest.mocked(fs.writeFile).mockRejectedValue(new Error('disk full') as never);

    const { command } = createCommand(['--platform', 'ios', '--non-interactive']);
    await command.runAsync();

    expect(Log.warn).toHaveBeenCalledWith(
      expect.stringContaining(
        `Failed to write simulator environment variables to ${SIMULATOR_DOTENV_FILE_NAME}`
      )
    );
  });

  it('retries after a transient poll failure while the session is running', async () => {
    mockByIdAsync
      .mockResolvedValueOnce(makeDeviceRunSession())
      .mockRejectedValueOnce(new Error('transient'))
      .mockResolvedValueOnce(makeDeviceRunSession({ status: DeviceRunSessionStatus.Stopped }));

    const { command } = createCommand(['--platform', 'ios']);
    await command.runAsync();

    expect(Log.debug).toHaveBeenCalledWith(
      expect.stringContaining('Failed to poll simulator session')
    );
    expect(mockResetSimulatorEnvAsync).toHaveBeenCalledWith(projectDir, 'session-123');
  });

  it('throws when the session errors while it is running', async () => {
    mockByIdAsync
      .mockResolvedValueOnce(makeDeviceRunSession())
      .mockResolvedValueOnce(makeDeviceRunSession({ status: DeviceRunSessionStatus.Errored }));

    const { command } = createCommand(['--platform', 'ios']);

    await expect(command.runAsync()).rejects.toThrow('Simulator session session-123 errored.');
  });

  it('includes the job run error when the session errors while it is running', async () => {
    mockByIdAsync
      .mockResolvedValueOnce(makeDeviceRunSession())
      .mockResolvedValueOnce(makeDeviceRunSession({ status: DeviceRunSessionStatus.Errored }));
    mockJobRunErrorsByIdAsync.mockResolvedValue({
      id: 'job-123',
      errors: [
        {
          errorCode: 'EAS_SIMULATOR_SESSION_CRASHED',
          message: 'The simulator stopped responding.',
          docsUrl: null,
        },
      ],
      logFileUrls: [],
    });

    const { command } = createCommand(['--platform', 'ios']);

    await expect(command.runAsync()).rejects.toThrow(
      expect.objectContaining({
        message: 'Simulator session session-123 errored.\nThe simulator stopped responding.',
      })
    );
  });

  it('keeps waiting while the session is still in progress', async () => {
    mockByIdAsync
      .mockResolvedValueOnce(makeDeviceRunSession())
      .mockResolvedValueOnce(makeDeviceRunSession())
      .mockResolvedValueOnce(
        makeDeviceRunSession({ turtleJobRun: { id: 'job-123', status: JobRunStatus.Finished } })
      );

    const { command } = createCommand(['--platform', 'ios']);
    await command.runAsync();

    expect(mockByIdAsync).toHaveBeenCalledTimes(3);
  });

  it('rethrows when clearing the dotenv file fails after the session ends', async () => {
    mockByIdAsync
      .mockResolvedValueOnce(makeDeviceRunSession())
      .mockResolvedValueOnce(makeDeviceRunSession({ status: DeviceRunSessionStatus.Stopped }));
    mockResetSimulatorEnvAsync.mockRejectedValue(new Error('unlink failed'));

    const { command } = createCommand(['--platform', 'ios']);

    await expect(command.runAsync()).rejects.toThrow('unlink failed');
    expect(Log.error).toHaveBeenCalledWith(`Failed to clean up ${SIMULATOR_DOTENV_FILE_NAME}`);
  });

  it('warns and reports failure when the session cannot be stopped', async () => {
    mockByIdAsync.mockResolvedValueOnce(makeDeviceRunSession()).mockImplementationOnce(async () => {
      process.emit('SIGINT');
      return makeDeviceRunSession();
    });
    mockEnsureDeviceRunSessionStoppedAsync.mockRejectedValue(new Error('stop boom'));

    const { command } = createCommand(['--platform', 'ios']);
    await command.runAsync();

    expect(Log.warn).toHaveBeenCalledWith(
      'Failed to stop simulator session session-123: stop boom'
    );
  });

  it('stops the session when interrupted while it is running', async () => {
    mockByIdAsync.mockResolvedValueOnce(makeDeviceRunSession()).mockImplementationOnce(async () => {
      process.emit('SIGINT');
      return makeDeviceRunSession();
    });

    const { command } = createCommand(['--platform', 'ios']);
    await command.runAsync();

    expect(mockEnsureDeviceRunSessionStoppedAsync).toHaveBeenCalledWith(
      graphqlClient,
      'session-123'
    );
    expect(mockResetSimulatorEnvAsync).toHaveBeenCalledWith(projectDir, 'session-123');
  });

  it('stops the session on SIGTERM while it is running, without waiting for a stalled poll', async () => {
    const existingSigtermListeners = [...process.listeners('SIGTERM')];
    let notifyPollStarted: () => void = () => {};
    const pollStarted = new Promise<void>(resolve => {
      notifyPollStarted = resolve;
    });
    let releasePoll: (session: ReturnType<typeof makeDeviceRunSession>) => void = () => {};
    let pollSignal: AbortSignal | undefined;
    let pollNoRetry: boolean | undefined;
    mockByIdAsync.mockResolvedValueOnce(makeDeviceRunSession()).mockImplementationOnce(
      (_client, _id, options) =>
        new Promise(resolve => {
          pollSignal = options?.signal;
          pollNoRetry = options?.noRetry;
          releasePoll = resolve;
          notifyPollStarted();
        })
    );

    const { command } = createCommand(['--platform', 'ios']);
    const commandPromise = command.runAsync();
    await pollStarted;
    process.emit('SIGTERM');
    await commandPromise;

    expect(mockEnsureDeviceRunSessionStoppedAsync).toHaveBeenCalledWith(
      graphqlClient,
      'session-123'
    );
    expect(mockResetSimulatorEnvAsync).toHaveBeenCalledWith(projectDir, 'session-123');
    expect(process.listeners('SIGTERM')).toEqual(existingSigtermListeners);
    // The stalled request is cancelled, and no retry timer is left, so the process can exit.
    expect(pollSignal?.aborted).toBe(true);
    expect(pollNoRetry).toBe(true);
    releasePoll(makeDeviceRunSession());
  });

  it('stops the session when the output before the session wait fails', async () => {
    jest.mocked(Log.log).mockImplementation(message => {
      if (String(message).startsWith('To stop the session from another shell')) {
        throw new Error('print failed');
      }
    });
    try {
      const { command } = createCommand(['--platform', 'ios']);
      await expect(command.runAsync()).rejects.toThrow('print failed');

      expect(mockEnsureDeviceRunSessionStoppedAsync).toHaveBeenCalledTimes(1);
      expect(mockResetSimulatorEnvAsync).toHaveBeenCalledWith(projectDir, 'session-123');
    } finally {
      jest.mocked(Log.log).mockReset();
    }
  });

  it('stops the session when the create response has no job run', async () => {
    const existingSigtermListeners = [...process.listeners('SIGTERM')];
    mockCreateDeviceRunSessionAsync.mockResolvedValueOnce(
      makeCreatedDeviceRunSession({ turtleJobRun: null })
    );

    const { command } = createCommand(['--platform', 'ios', '--non-interactive']);
    await expect(command.runAsync()).rejects.toThrow('Expected simulator session to start');

    expect(mockEnsureDeviceRunSessionStoppedAsync).toHaveBeenCalledTimes(1);
    expect(mockEnsureDeviceRunSessionStoppedAsync).toHaveBeenCalledWith(
      graphqlClient,
      'session-123'
    );
    expect(mockResetSimulatorEnvAsync).toHaveBeenCalledWith(projectDir, 'session-123');
    expect(mockByIdAsync).not.toHaveBeenCalled();
    expect(process.listeners('SIGTERM')).toEqual(existingSigtermListeners);
  });

  it('stops the session and removes its signal listeners when printing the session instructions fails', async () => {
    const existingSigintListeners = [...process.listeners('SIGINT')];
    const existingSigtermListeners = [...process.listeners('SIGTERM')];
    jest.mocked(Log.log).mockImplementationOnce(() => {
      throw new Error('print failed');
    });

    const { command } = createCommand(['--platform', 'ios']);
    await expect(command.runAsync()).rejects.toThrow('print failed');

    expect(mockEnsureDeviceRunSessionStoppedAsync).toHaveBeenCalledTimes(1);
    expect(mockEnsureDeviceRunSessionStoppedAsync).toHaveBeenCalledWith(
      graphqlClient,
      'session-123'
    );
    expect(mockResetSimulatorEnvAsync).toHaveBeenCalledWith(projectDir, 'session-123');
    expect(Log.log).toHaveBeenCalledWith(
      'Stopped simulator session session-123 after the error below.'
    );
    expect(process.listeners('SIGINT')).toEqual(existingSigintListeners);
    expect(process.listeners('SIGTERM')).toEqual(existingSigtermListeners);
  });

  it('stops the session when printing the JSON output fails', async () => {
    // For example, the reading end of the stdout pipe closed.
    mockPrintJsonOnlyOutputAsync.mockRejectedValueOnce(new Error('write EPIPE'));

    const { command } = createCommand(['--platform', 'ios', '--json']);
    await expect(command.runAsync()).rejects.toThrow('write EPIPE');

    expect(mockEnsureDeviceRunSessionStoppedAsync).toHaveBeenCalledTimes(1);
    expect(mockResetSimulatorEnvAsync).toHaveBeenCalledWith(projectDir, 'session-123');
    // JSON mode keeps stdout for the JSON output.
    expect(Log.log).not.toHaveBeenCalledWith(expect.stringContaining('after the error below'));
  });

  it('runs the full cleanup when SIGTERM arrives and then the JSON write fails', async () => {
    jest.spyOn(process, 'exit').mockImplementation(code => {
      throw new Error(`process.exit(${code})`);
    });
    // Like a runner that kills the process group: the signal and the closed pipe come together.
    mockPrintJsonOnlyOutputAsync.mockImplementationOnce(() => {
      process.emit('SIGTERM');
      return Promise.reject(new Error('write EPIPE'));
    });

    const { command } = createCommand(['--platform', 'ios', '--json']);
    await expect(command.runAsync()).rejects.toThrow('process.exit(143)');

    // The stop that the signal started early does not skip the dotenv cleanup.
    expect(mockEnsureDeviceRunSessionStoppedAsync).toHaveBeenCalledTimes(1);
    expect(mockResetSimulatorEnvAsync).toHaveBeenCalledWith(projectDir, 'session-123');
  });

  it('stops the session and exits with 143 on SIGTERM while the JSON output waits for stdout', async () => {
    jest.spyOn(process, 'exit').mockImplementation(code => {
      throw new Error(`process.exit(${code})`);
    });
    // Like a reader that does not read: the write does not finish.
    mockPrintJsonOnlyOutputAsync.mockImplementationOnce(() => {
      setImmediate(() => process.emit('SIGTERM'));
      return new Promise(() => {});
    });

    const { command } = createCommand(['--platform', 'ios', '--json']);
    await expect(command.runAsync()).rejects.toThrow('process.exit(143)');

    expect(mockEnsureDeviceRunSessionStoppedAsync).toHaveBeenCalledTimes(1);
    expect(mockResetSimulatorEnvAsync).toHaveBeenCalledWith(projectDir, 'session-123');
  });

  it('stops the session when stdout does not accept the exports with --out-config-type env', async () => {
    jest.mocked(writeToStdoutAsync).mockRejectedValueOnce(new Error('write EPIPE'));

    const { command } = createCommand([
      '--platform',
      'ios',
      '--non-interactive',
      '--out-config-type',
      'env',
    ]);
    await expect(command.runAsync()).rejects.toThrow('write EPIPE');

    expect(mockEnsureDeviceRunSessionStoppedAsync).toHaveBeenCalledTimes(1);
  });

  it('stops the session and exits with 143 on SIGTERM while the exports wait for stdout', async () => {
    jest.spyOn(process, 'exit').mockImplementation(code => {
      throw new Error(`process.exit(${code})`);
    });
    jest.mocked(writeToStdoutAsync).mockImplementationOnce(() => {
      setImmediate(() => process.emit('SIGTERM'));
      return new Promise(() => {});
    });

    const { command } = createCommand([
      '--platform',
      'ios',
      '--non-interactive',
      '--out-config-type',
      'env',
    ]);
    await expect(command.runAsync()).rejects.toThrow('process.exit(143)');

    expect(mockEnsureDeviceRunSessionStoppedAsync).toHaveBeenCalledTimes(1);
  });

  it('starts the stop at once on SIGTERM, before slow local cleanup finishes', async () => {
    jest.spyOn(process, 'exit').mockImplementation(code => {
      throw new Error(`process.exit(${code})`);
    });
    let finishWrite: () => void = () => {};
    let stopsBeforeWriteFinished: number | undefined;
    // The ready dotenv write is slow, like a busy disk.
    jest.mocked(fs.writeFile).mockImplementationOnce(
      () =>
        new Promise<void>(resolve => {
          finishWrite = resolve;
          setImmediate(() => {
            process.emit('SIGTERM');
            setImmediate(() => {
              stopsBeforeWriteFinished = mockEnsureDeviceRunSessionStoppedAsync.mock.calls.length;
              finishWrite();
            });
          });
        })
    );

    const { command } = createCommand(['--platform', 'ios']);
    await expect(command.runAsync()).rejects.toThrow('process.exit(143)');

    expect(stopsBeforeWriteFinished).toBe(1);
    expect(mockEnsureDeviceRunSessionStoppedAsync).toHaveBeenCalledTimes(1);
  });

  it('exits with 143 when SIGTERM arrives while the CLI stops a session after a startup error', async () => {
    jest.spyOn(process, 'exit').mockImplementation(code => {
      throw new Error(`process.exit(${code})`);
    });
    mockByIdAsync.mockResolvedValueOnce(
      makeDeviceRunSession({ status: DeviceRunSessionStatus.Errored, remoteConfig: null })
    );
    mockEnsureDeviceRunSessionStoppedAsync.mockImplementationOnce(async () => {
      process.emit('SIGTERM');
      return { id: 'session-123', status: DeviceRunSessionStatus.Stopped };
    });

    const { command } = createCommand(['--platform', 'ios', '--non-interactive']);
    await expect(command.runAsync()).rejects.toThrow('process.exit(143)');

    expect(mockEnsureDeviceRunSessionStoppedAsync).toHaveBeenCalledTimes(1);
  });

  it('confirms the env exports before importing actions, so later output does not count', async () => {
    jest.mocked(fs.readJson).mockResolvedValue({
      version: 1,
      start: { platform: 'ios' },
      actions: [{ action: 'appearance.get' }],
    } as never);
    mockByIdAsync.mockResolvedValue(
      makeDeviceRunSession({
        remoteConfig: {
          __typename: 'WebPreviewOnlyRunSessionRemoteConfig',
          previewUrl: 'https://expo.dev/preview',
          previewApiUrl: 'https://sim.example.test',
          previewToken: 'private-token',
        },
      })
    );
    jest.mocked(applyStartConfigAsync).mockResolvedValueOnce([]);

    const { command } = createCommand([
      '--import',
      '/test/simulator.json',
      '--non-interactive',
      '--out-config-type',
      'env',
    ]);
    await command.runAsync();

    expect(writeToStdoutAsync).toHaveBeenCalledTimes(1);
    expect(jest.mocked(writeToStdoutAsync).mock.invocationCallOrder[0]).toBeLessThan(
      jest.mocked(applyStartConfigAsync).mock.invocationCallOrder[0]
    );
    expect(mockEnsureDeviceRunSessionStoppedAsync).not.toHaveBeenCalled();
  });

  it('clears the saved session ID when polling for readiness fails', async () => {
    mockByIdAsync.mockRejectedValueOnce(new Error('poll failed'));

    const { command } = createCommand(['--platform', 'ios', '--non-interactive']);
    await expect(command.runAsync()).rejects.toThrow('poll failed');

    expect(mockEnsureDeviceRunSessionStoppedAsync).toHaveBeenCalledTimes(1);
    // Otherwise .env.eas-simulator keeps pointing to the stopped session.
    expect(mockResetSimulatorEnvAsync).toHaveBeenCalledWith(projectDir, 'session-123');
  });

  it('does not wait for stdout when the dotenv file hands off the session', async () => {
    const { command } = createCommand(['--platform', 'ios', '--non-interactive']);
    await command.runAsync();

    expect(writeToStdoutAsync).not.toHaveBeenCalled();
    expect(mockEnsureDeviceRunSessionStoppedAsync).not.toHaveBeenCalled();
  });

  it('tells the user how to stop the session when the stop after an output error fails', async () => {
    jest.mocked(Log.log).mockImplementationOnce(() => {
      throw new Error('print failed');
    });
    mockEnsureDeviceRunSessionStoppedAsync.mockRejectedValueOnce(new Error('stop boom'));

    const { command } = createCommand(['--platform', 'ios']);
    await expect(command.runAsync()).rejects.toThrow('print failed');

    // stderr, since stdout may be the closed pipe that caused the error.
    expect(Log.warnToStderr).toHaveBeenCalledWith(
      expect.stringContaining('eas simulator:stop --id session-123')
    );
    expect(mockResetSimulatorEnvAsync).not.toHaveBeenCalled();
  });

  it('does not stop the session again when the session wait fails after taking over cleanup', async () => {
    mockByIdAsync
      .mockResolvedValueOnce(makeDeviceRunSession())
      .mockResolvedValueOnce(makeDeviceRunSession({ status: DeviceRunSessionStatus.Errored }));

    const { command } = createCommand(['--platform', 'ios']);
    await expect(command.runAsync()).rejects.toThrow('Simulator session session-123 errored.');

    expect(mockEnsureDeviceRunSessionStoppedAsync).not.toHaveBeenCalled();
  });

  it('stops the session and reports when the stop cannot be confirmed after an interrupt before ready', async () => {
    jest.spyOn(process, 'exit').mockImplementation(code => {
      throw new Error(`process.exit(${code})`);
    });
    mockByIdAsync.mockImplementation(async () => {
      process.emit('SIGINT');
      return makeDeviceRunSession({ remoteConfig: null });
    });
    mockEnsureDeviceRunSessionStoppedAsync.mockRejectedValue(new Error('stop boom'));

    const { command } = createCommand(['--platform', 'ios', '--non-interactive']);

    await expect(command.runAsync()).rejects.toThrow('process.exit(130)');
    expect(mockEnsureDeviceRunSessionStoppedAsync).toHaveBeenCalledWith(
      graphqlClient,
      'session-123'
    );
  });

  it('stops the session when interrupted after it is ready', async () => {
    jest.spyOn(process, 'exit').mockImplementation(code => {
      throw new Error(`process.exit(${code})`);
    });
    jest
      .mocked(fs.writeFile)
      .mockImplementationOnce((async () => undefined) as never)
      .mockImplementationOnce((async () => {
        process.emit('SIGINT');
      }) as never);

    const { command } = createCommand(['--platform', 'ios', '--non-interactive']);

    await expect(command.runAsync()).rejects.toThrow('process.exit(130)');
    expect(mockEnsureDeviceRunSessionStoppedAsync).toHaveBeenCalledWith(
      graphqlClient,
      'session-123'
    );
    expect(mockResetSimulatorEnvAsync).toHaveBeenCalledWith(projectDir, 'session-123');
  });

  it('treats a signal that a runner forwards right after the first as the same cancellation', async () => {
    const exitSpy = jest.spyOn(process, 'exit').mockImplementation(code => {
      throw new Error(`process.exit(${code})`);
    });
    const now = jest.spyOn(Date, 'now');
    mockByIdAsync.mockResolvedValueOnce(makeDeviceRunSession()).mockImplementationOnce(async () => {
      // Like `pnpm dlx`: the terminal sends SIGINT to the process group, and the runner forwards
      // SIGTERM a moment later.
      now.mockReturnValue(10_000);
      process.emit('SIGINT');
      now.mockReturnValue(10_005);
      process.emit('SIGTERM');
      return makeDeviceRunSession();
    });

    const { command } = createCommand(['--platform', 'ios']);
    await command.runAsync();

    expect(Log.errorToStderr).not.toHaveBeenCalled();
    expect(exitSpy).not.toHaveBeenCalled();
    expect(mockEnsureDeviceRunSessionStoppedAsync).toHaveBeenCalledTimes(1);
    expect(mockResetSimulatorEnvAsync).toHaveBeenCalledWith(projectDir, 'session-123');
  });

  it('keeps the first exit code when a runner repeats the signal before the session is ready', async () => {
    jest.spyOn(process, 'exit').mockImplementation(code => {
      throw new Error(`process.exit(${code})`);
    });
    const now = jest.spyOn(Date, 'now');
    mockByIdAsync.mockImplementationOnce(async () => {
      now.mockReturnValue(10_000);
      process.emit('SIGTERM');
      now.mockReturnValue(10_005);
      process.emit('SIGTERM');
      return makeDeviceRunSession({ remoteConfig: null });
    });

    const { command } = createCommand(['--platform', 'ios', '--non-interactive']);
    await expect(command.runAsync()).rejects.toThrow('process.exit(143)');

    expect(Log.errorToStderr).not.toHaveBeenCalled();
    expect(mockEnsureDeviceRunSessionStoppedAsync).toHaveBeenCalledTimes(1);
  });

  it('writes the recovery command to stderr when the stop after an interrupt cannot be confirmed', async () => {
    jest.spyOn(process, 'exit').mockImplementation(code => {
      throw new Error(`process.exit(${code})`);
    });
    mockByIdAsync.mockImplementationOnce(async () => {
      process.emit('SIGTERM');
      return makeDeviceRunSession({ remoteConfig: null });
    });
    mockEnsureDeviceRunSessionStoppedAsync.mockRejectedValueOnce(new Error('stop boom'));

    const { command } = createCommand(['--platform', 'ios', '--non-interactive']);
    await expect(command.runAsync()).rejects.toThrow('process.exit(143)');

    expect(Log.warnToStderr).toHaveBeenCalledWith(
      expect.stringContaining('eas simulator:stop --id session-123')
    );
  });

  it('force exits when a second interrupt arrives', async () => {
    const exitSpy = jest.spyOn(process, 'exit').mockImplementation(code => {
      throw new Error(`process.exit(${code})`);
    });
    const now = jest.spyOn(Date, 'now');
    mockByIdAsync.mockResolvedValueOnce(makeDeviceRunSession()).mockImplementationOnce(async () => {
      now.mockReturnValue(10_000);
      process.emit('SIGINT');
      // A second Ctrl+C after the window for a runner's repeated signal.
      now.mockReturnValue(11_000);
      process.emit('SIGINT');
      return makeDeviceRunSession();
    });

    const { command } = createCommand(['--platform', 'ios']);

    await command.runAsync();

    expect(Log.errorToStderr).toHaveBeenCalledWith(
      'Aborted before the simulator session could be stopped. Run `eas simulator:stop --id session-123` to terminate it and avoid unexpected charges.'
    );
    expect(exitSpy).toHaveBeenCalledWith(130);
  });

  it('stringifies a non-Error dotenv write failure', async () => {
    jest.mocked(fs.writeFile).mockRejectedValue('disk full' as never);

    const { command } = createCommand(['--platform', 'ios', '--non-interactive']);
    await command.runAsync();

    expect(Log.warn).toHaveBeenCalledWith(expect.stringContaining('disk full'));
  });

  it('stringifies a non-Error poll failure while the session is running', async () => {
    mockByIdAsync
      .mockResolvedValueOnce(makeDeviceRunSession())
      .mockRejectedValueOnce('network down')
      .mockResolvedValueOnce(makeDeviceRunSession({ status: DeviceRunSessionStatus.Stopped }));

    const { command } = createCommand(['--platform', 'ios']);
    await command.runAsync();

    expect(Log.debug).toHaveBeenCalledWith(expect.stringContaining('network down'));
  });

  it('stringifies a non-Error stop failure', async () => {
    jest.spyOn(process, 'exit').mockImplementation(code => {
      throw new Error(`process.exit(${code})`);
    });
    mockByIdAsync.mockImplementation(async () => {
      process.emit('SIGINT');
      return makeDeviceRunSession({ remoteConfig: null });
    });
    mockEnsureDeviceRunSessionStoppedAsync.mockRejectedValue('gateway timeout');

    const { command } = createCommand(['--platform', 'ios', '--non-interactive']);

    await expect(command.runAsync()).rejects.toThrow('process.exit(130)');
    expect(Log.warn).toHaveBeenCalledWith(
      'Failed to stop simulator session session-123: gateway timeout'
    );
  });
});
