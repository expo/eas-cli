import { Config } from '@oclif/core';
import * as fs from 'fs-extra';
import os from 'node:os';
import path from 'node:path';
import * as tar from 'tar';

import { ExpoGraphqlClient } from '../../../commandUtils/context/contextUtils/createGraphqlClient';
import * as fetchModule from '../../../fetch';
import {
  AppPlatform,
  DeviceRunSessionByIdQuery,
  DeviceRunSessionStatus,
  DeviceRunSessionType,
  JobRunStatus,
} from '../../../graphql/generated';
import { DeviceRunSessionQuery } from '../../../graphql/queries/DeviceRunSessionQuery';
import Log from '../../../log';
import { ora } from '../../../ora';
import {
  BorrowedControlConnection,
  borrowControlConnectionAsync,
  createControlConnectionIdentityAsync,
  openControlConnectionAsync,
} from '../../../simulator/controlConnection';
import { EAS_SIMULATOR_SESSION_ID, loadSimulatorEnvAsync } from '../../../simulator/env';
import {
  HostActionCatalog,
  HostActionResult,
  connectHostActionsAsync,
  fetchHostActionDeviceAsync,
} from '../../../simulator/hostActions';
import { enableJsonOutput, printJsonOnlyOutput } from '../../../utils/json';
import SimulatorControl from '../control';

jest.mock('tar', () => {
  const actual = jest.requireActual<typeof import('tar')>('tar');
  return { ...actual, create: jest.fn(actual.create) };
});
jest.mock('../../../graphql/queries/DeviceRunSessionQuery');
jest.mock('../../../log');
jest.mock('../../../simulator/controlConnection', () => ({
  ...jest.requireActual('../../../simulator/controlConnection'),
  borrowControlConnectionAsync: jest.fn(),
  createControlConnectionIdentityAsync: jest.fn(),
  openControlConnectionAsync: jest.fn(),
}));
jest.mock('../../../simulator/env', () => ({
  ...jest.requireActual('../../../simulator/env'),
  loadSimulatorEnvAsync: jest.fn(),
}));
jest.mock('../../../simulator/hostActions', () => ({
  ...jest.requireActual('../../../simulator/hostActions'),
  connectHostActionsAsync: jest.fn(),
  fetchHostActionDeviceAsync: jest.fn(),
}));
jest.mock('../../../ora', () => ({
  ora: jest.fn(() => {
    const spinner = {
      fail: jest.fn(),
      start: jest.fn(),
      succeed: jest.fn(),
      stop: jest.fn(),
    };
    spinner.start.mockReturnValue(spinner);
    return spinner;
  }),
}));
jest.mock('../../../utils/json');
jest.mock('fs-extra', () => {
  const actual = jest.requireActual<typeof import('fs-extra')>('fs-extra');
  return { ...actual, stat: jest.fn(actual.stat) };
});

type DeviceRunSessionById = DeviceRunSessionByIdQuery['deviceRunSessions']['byId'];

const catalog: HostActionCatalog = require('../../../simulator/__tests__/fixtures/hostActionCatalog.json');

const mockByIdAsync = jest.mocked(DeviceRunSessionQuery.byIdAsync);
const mockConnectHostActionsAsync = jest.mocked(connectHostActionsAsync);
const mockEnableJsonOutput = jest.mocked(enableJsonOutput);
const mockPrintJsonOnlyOutput = jest.mocked(printJsonOnlyOutput);

function makeDeviceRunSession(
  overrides: Partial<DeviceRunSessionById> = {}
): DeviceRunSessionById & { publicPreview: boolean } {
  return {
    id: 'session-123',
    name: null,
    tags: [],
    publicPreview: false,
    hasEmbedOrigins: false,
    status: DeviceRunSessionStatus.InProgress,
    type: DeviceRunSessionType.WebPreviewOnly,
    platform: AppPlatform.Ios,
    createdAt: '2025-01-01T00:00:00.000Z',
    startedAt: '2025-01-01T00:00:05.000Z',
    finishedAt: null,
    updatedAt: '2025-01-01T00:01:00.000Z',
    app: {
      id: 'app-123',
      slug: 'testapp',
      ownerAccount: { id: 'account-123', name: 'testuser' },
    },
    artifacts: [],
    remoteConfig: {
      __typename: 'WebPreviewOnlyRunSessionRemoteConfig',
      previewUrl: 'https://expo.dev/preview',
      previewToken: 'preview-token',
      previewApiUrl: 'https://sim.example.test',
    },
    turtleJobRun: { id: 'job-123', status: JobRunStatus.InProgress },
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

describe(SimulatorControl, () => {
  const graphqlClient = {} as ExpoGraphqlClient;
  const mockConfig = getMockOclifConfig();
  const projectDir = '/test/project';
  const ok = (stdout: string): HostActionResult => ({ stdout, stderr: '', exitCode: 0 });
  let actionResult: HostActionResult;
  let served: HostActionCatalog;
  let tmpDir: string;
  let connectionController: AbortController;
  const requestAsync = jest.fn(
    async (action: string, params: Record<string, unknown> = {}): Promise<HostActionResult> => {
      switch (action) {
        case 'actions.describe':
          return ok(JSON.stringify(served));
        case 'upload.append':
          return ok(`/tmp/serve-sim-uploads/${params.uploadId}\n`);
        case 'upload.remove':
          return ok('');
        case 'file.readBase64':
          return ok(Buffer.from('png bytes').toString('base64'));
        default:
          return actionResult;
      }
    }
  );
  const close = jest.fn();

  beforeEach(async () => {
    jest.clearAllMocks();
    jest.mocked(borrowControlConnectionAsync).mockResolvedValue(null);
    jest.mocked(createControlConnectionIdentityAsync).mockResolvedValue({
      root: '/private/ipc',
      socketPath: '/private/ipc/socket',
      scope: 'fixture',
      credentialHash: '0'.repeat(64),
    });
    jest.mocked(loadSimulatorEnvAsync).mockResolvedValue();
    mockByIdAsync.mockResolvedValue(makeDeviceRunSession());
    jest
      .mocked(fetchHostActionDeviceAsync)
      .mockResolvedValue({ udid: 'simulator-udid', name: 'iPhone 17 Pro', runtime: 'iOS-26-4' });
    connectionController = new AbortController();
    mockConnectHostActionsAsync.mockResolvedValue({
      requestAsync,
      close,
      udid: 'simulator-udid',
      signal: connectionController.signal,
    });
    actionResult = ok('off\n');
    served = catalog;
    tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'simulator-control-'));
  });

  afterEach(async () => {
    await fs.remove(tmpDir);
  });

  function createCommand(argv: string[]): SimulatorControl {
    const command = new SimulatorControl(argv, mockConfig);
    // @ts-expect-error getContextAsync is protected
    jest.spyOn(command, 'getContextAsync').mockResolvedValue({
      loggedIn: {
        graphqlClient,
        authenticationInfo: { accessToken: 'credential-fixture', sessionSecret: null },
      },
      projectDir,
    });
    return command;
  }

  function actionRequests(): Parameters<typeof requestAsync>[] {
    return requestAsync.mock.calls.filter(([action]) => action !== 'actions.describe');
  }

  function reuseConnection(actionCatalog = catalog): BorrowedControlConnection {
    const borrowed: BorrowedControlConnection = {
      connection: {
        requestAsync,
        close,
        udid: 'simulator-udid',
        signal: connectionController.signal,
      },
      catalog: actionCatalog,
      info: {
        version: 3,
        pid: 123,
        idleTimeoutMs: 120_000,
        idleDeadline: null,
        busy: true,
        session: {
          id: 'session-123',
          name: 'Fixture session',
          project: '@testuser/testapp',
          status: DeviceRunSessionStatus.InProgress,
          device: { udid: 'simulator-udid', name: 'iPhone 17 Pro', runtime: 'iOS-26-4' },
        },
      },
    };
    jest.mocked(borrowControlConnectionAsync).mockResolvedValue(borrowed);
    return borrowed;
  }

  it('reuses the available connection without fetching the session or opening another remote socket', async () => {
    reuseConnection();
    await createCommand([
      'hardwareKeyboard.set',
      'off',
      '--id',
      'session-123',
      '--json',
    ]).runAsync();
    expect(mockByIdAsync).not.toHaveBeenCalled();
    expect(mockConnectHostActionsAsync).not.toHaveBeenCalled();
    expect(fetchHostActionDeviceAsync).not.toHaveBeenCalled();
    expect(actionRequests()).toEqual([['hardwareKeyboard.set', { value: 'off' }]]);
    expect(close).toHaveBeenCalledTimes(1);
    expect(mockPrintJsonOnlyOutput).toHaveBeenCalledWith(
      expect.objectContaining({ id: 'session-123', action: 'hardwareKeyboard.set', output: 'off' })
    );
  });

  it('keeps an action connection alive with a custom timeout', async () => {
    const borrowed = reuseConnection();
    jest.mocked(openControlConnectionAsync).mockImplementationOnce(async (_identity, load) => {
      await load();
      return borrowed.info;
    });
    await createCommand([
      'hardwareKeyboard.set',
      'off',
      '--id',
      'session-123',
      '--keep-alive',
      '--idle-timeout',
      '300',
    ]).runAsync();
    expect(openControlConnectionAsync).toHaveBeenCalledWith(
      expect.any(Object),
      expect.any(Function),
      300_000
    );
    expect(actionRequests()).toEqual([['hardwareKeyboard.set', { value: 'off' }]]);
  });

  it('can prepare keep-alive without running or listing actions', async () => {
    reuseConnection();
    await createCommand(['--keep-alive', '--id', 'session-123', '--json']).runAsync();
    expect(actionRequests()).toEqual([]);
    expect(mockPrintJsonOnlyOutput).toHaveBeenCalledWith(
      expect.objectContaining({ connected: true, id: 'session-123' })
    );
  });

  it('prints readiness when preparing a connection without JSON', async () => {
    reuseConnection();
    await createCommand(['--keep-alive', '--id', 'session-123']).runAsync();
    expect(Log.succeed).toHaveBeenCalledWith(expect.stringContaining('Control connection ready'));
    expect(actionRequests()).toEqual([]);
  });

  it('does not fall back to a cold connection if a newly opened helper disappears', async () => {
    await expect(createCommand(['--keep-alive', '--id', 'session-123']).runAsync()).rejects.toThrow(
      'helper closed before it could be used'
    );
    expect(mockConnectHostActionsAsync).not.toHaveBeenCalled();
    expect(actionRequests()).toEqual([]);
  });

  it('rejects invalid timeout seconds before loading account or session state', async () => {
    const command = createCommand(['--keep-alive', '--idle-timeout', '0']);
    await expect(command.runAsync()).rejects.toThrow('--idle-timeout');
    expect(mockByIdAsync).not.toHaveBeenCalled();
    expect(openControlConnectionAsync).not.toHaveBeenCalled();
  });

  async function writeImportAsync(actions: unknown[]): Promise<string> {
    const filePath = path.join(tmpDir, 'control.json');
    await fs.writeJson(filePath, { version: 1, actions });
    return filePath;
  }

  it('shows the local file being uploaded during an import', async () => {
    served = { ...catalog, 'app.install': { ...catalog['app.install'], uploadArchive: 'tar.gz' } };
    const localFile = path.join(tmpDir, 'MyApp.tgz');
    await fs.writeFile(localFile, 'app bytes');
    const filePath = await writeImportAsync([
      { action: 'app.install', params: {}, file: localFile },
    ]);
    actionResult = ok('');
    await createCommand(['--import', filePath, '--id', 'session-123']).runAsync();
    expect(Log.gray).toHaveBeenCalledWith(`  Read: ${localFile}`);
    expect(actionRequests().map(([action]) => action)).toEqual([
      'upload.append',
      'app.install',
      'upload.remove',
    ]);
  });

  it('imports an ordered config without prompts over the existing connection', async () => {
    const filePath = await writeImportAsync([
      { action: 'hardwareKeyboard.set', params: { value: 'off' } },
      { action: 'hardwareKeyboard.set', params: { value: 'on' } },
    ]);
    await createCommand([
      '--import',
      filePath,
      '--id',
      'session-123',
      '--non-interactive',
    ]).runAsync();
    expect(actionRequests()).toEqual([
      ['hardwareKeyboard.set', { value: 'off' }],
      ['hardwareKeyboard.set', { value: 'on' }],
    ]);
    expect(mockConnectHostActionsAsync).toHaveBeenCalledTimes(1);
    expect(close).toHaveBeenCalledTimes(1);
    expect(Log.log).toHaveBeenCalledWith(expect.stringContaining('iPhone 17 Pro · iOS 26.4'));
    expect(Log.log).toHaveBeenCalledWith('  off');
    const spinner = jest.mocked(ora).mock.results[1].value;
    expect(spinner.start).toHaveBeenCalledWith('[1/2] hardwareKeyboard.set');
    expect(spinner.start).toHaveBeenCalledWith('[2/2] hardwareKeyboard.set');
    expect(Log.succeed).toHaveBeenCalledWith(
      expect.stringContaining('Import complete · 2 actions')
    );
  });

  it.each([false, true])(
    'prints one JSON result for a successful imported batch (reused: %s)',
    async reused => {
      if (reused) {
        reuseConnection();
      }
      const filePath = await writeImportAsync([
        { action: 'hardwareKeyboard.set', params: { value: 'off' } },
      ]);
      actionResult = ok('{"enabled":false}\n');
      await createCommand(['--import', filePath, '--id', 'session-123', '--json']).runAsync();
      expect(mockPrintJsonOnlyOutput).toHaveBeenCalledTimes(1);
      expect(mockPrintJsonOnlyOutput).toHaveBeenCalledWith({
        id: 'session-123',
        session: expect.objectContaining({
          id: 'session-123',
          device: { udid: 'simulator-udid', name: 'iPhone 17 Pro', runtime: 'iOS-26-4' },
        }),
        config: filePath,
        results: [{ action: 'hardwareKeyboard.set', output: { enabled: false }, file: null }],
      });
      expect(ora).toHaveBeenCalledTimes(1);
      expect(Log.log).not.toHaveBeenCalled();
      expect(Log.succeed).not.toHaveBeenCalled();
    }
  );

  it('retains completed results and failure metadata in JSON and stops the imported batch', async () => {
    const filePath = await writeImportAsync([
      { action: 'hardwareKeyboard.set', params: { value: 'off' } },
      { action: 'hardwareKeyboard.set', params: { value: 'on' } },
      { action: 'hardwareKeyboard.set', params: { value: 'off' } },
    ]);
    requestAsync
      .mockImplementationOnce(async () => ok(JSON.stringify(served)))
      .mockResolvedValueOnce(ok('first completed'))
      .mockResolvedValueOnce({ stdout: '', stderr: 'Permission denied', exitCode: 1 });
    const previous = process.exitCode;
    try {
      await createCommand(['--import', filePath, '--id', 'session-123', '--json']).runAsync();
      expect(process.exitCode).toBe(1);
      expect(mockPrintJsonOnlyOutput).toHaveBeenCalledWith({
        id: 'session-123',
        session: expect.objectContaining({
          id: 'session-123',
          device: { udid: 'simulator-udid', name: 'iPhone 17 Pro', runtime: 'iOS-26-4' },
        }),
        config: filePath,
        results: [{ action: 'hardwareKeyboard.set', output: 'first completed', file: null }],
        error: {
          step: 2,
          action: 'hardwareKeyboard.set',
          message: expect.stringContaining('Permission denied'),
        },
      });
      expect(actionRequests()).toHaveLength(2);
      expect(close).toHaveBeenCalledTimes(1);
    } finally {
      process.exitCode = previous;
    }
  });

  it('preflights every imported step before running the first action', async () => {
    const filePath = await writeImportAsync([
      { action: 'hardwareKeyboard.set', params: { value: 'off' } },
      { action: 'hardwareKeyboard.set', params: { value: 'invalid' } },
    ]);
    await expect(
      createCommand(['--import', filePath, '--id', 'session-123']).runAsync()
    ).rejects.toThrow('Config step 2');
    expect(actionRequests()).toEqual([]);
    expect(close).toHaveBeenCalledTimes(1);
    expect(jest.mocked(ora).mock.results[1].value.fail).toHaveBeenCalledWith(
      'Validation failed. No actions were run.'
    );
  });

  it.each([
    { args: ['hardwareKeyboard.set', 'off'] },
    { args: ['--list'] },
    { args: ['--output', './out.png'] },
  ])('rejects conflicting import options before connecting: %j', async ({ args }) => {
    await expect(
      createCommand(['--import', './control.json', '--id', 'session-123', ...args]).runAsync()
    ).rejects.toThrow('--import cannot be combined');
    expect(mockByIdAsync).not.toHaveBeenCalled();
    expect(mockConnectHostActionsAsync).not.toHaveBeenCalled();
  });

  it('refuses Android imports before connecting or reading the config file', async () => {
    mockByIdAsync.mockResolvedValue(makeDeviceRunSession({ platform: AppPlatform.Android }));
    await expect(
      createCommand(['--import', './missing.json', '--id', 'session-123']).runAsync()
    ).rejects.toThrow('not supported yet');
    expect(mockConnectHostActionsAsync).not.toHaveBeenCalled();
  });

  it('prints completed steps before a non-JSON import failure', async () => {
    const filePath = await writeImportAsync([
      { action: 'hardwareKeyboard.set', params: { value: 'off' } },
      { action: 'hardwareKeyboard.set', params: { value: 'on' } },
      { action: 'hardwareKeyboard.set', params: { value: 'off' } },
    ]);
    requestAsync
      .mockImplementationOnce(async () => ok(JSON.stringify(served)))
      .mockResolvedValueOnce(ok('first done'))
      .mockResolvedValueOnce({ stdout: '', stderr: 'Native action failed', exitCode: 1 });
    await expect(
      createCommand(['--import', filePath, '--id', 'session-123']).runAsync()
    ).rejects.toThrow('Config step 2');
    expect(Log.log).toHaveBeenCalledWith('  first done');
    expect(Log.log).toHaveBeenCalledWith('1 completed · 1 failed · 1 skipped');
    expect(Log.gray).toHaveBeenCalledWith('  [3/3] hardwareKeyboard.set skipped');
    expect(actionRequests()).toHaveLength(2);
    expect(close).toHaveBeenCalledTimes(1);
  });

  it('downloads config-relative outputs and reports each saved file', async () => {
    const filePath = await writeImportAsync([
      { action: 'screenshot.capture', output: './shot.png' },
    ]);
    actionResult = ok('/remote/screenshot.png');
    await createCommand(['--import', filePath, '--id', 'session-123']).runAsync();
    const savedPath = path.join(tmpDir, 'shot.png');
    expect(await fs.readFile(savedPath, 'utf8')).toBe('png bytes');
    expect(Log.log).toHaveBeenCalledWith(`  Saved: ${savedPath}`);
    expect(Log.gray).toHaveBeenCalledWith(`  Output: ${savedPath}`);
    expect(Log.gray).toHaveBeenCalledWith(
      'Explicit output files are overwritten; directory outputs use simulator filenames and fail if the file exists.'
    );
    expect(jest.mocked(Log.gray).mock.invocationCallOrder[0]).toBeLessThan(
      requestAsync.mock.invocationCallOrder[1]
    );
  });

  it('reports completion for actions with empty output', async () => {
    const filePath = await writeImportAsync([
      { action: 'hardwareKeyboard.set', params: { value: 'off' } },
    ]);
    actionResult = ok('');
    await createCommand(['--import', filePath, '--id', 'session-123']).runAsync();
    expect(jest.mocked(ora).mock.results[1].value.succeed).toHaveBeenCalledWith(
      expect.stringMatching(/^\[1\/1\] hardwareKeyboard\.set /)
    );
  });

  it('formats structured results without opening a picker', async () => {
    const filePath = await writeImportAsync([
      { action: 'hardwareKeyboard.set', params: { value: 'off' } },
    ]);
    actionResult = ok('{"text":"Imported text"}');
    await createCommand(['--import', filePath, '--id', 'session-123']).runAsync();
    expect(Log.log).toHaveBeenCalledWith('  {\n    "text": "Imported text"\n  }');
  });

  it.each([['--id='], ['--id', '']])('refuses an empty session ID in %j', async (...flags) => {
    const env = jest.replaceProperty(process, 'env', {
      ...process.env,
      EAS_SIMULATOR_SESSION_ID: 'env-session',
    });
    try {
      await expect(
        createCommand(['hardwareKeyboard.set', 'off', ...flags]).runAsync()
      ).rejects.toThrow('--id needs a simulator session ID.');
      expect(loadSimulatorEnvAsync).not.toHaveBeenCalled();
      expect(mockByIdAsync).not.toHaveBeenCalled();
      expect(mockConnectHostActionsAsync).not.toHaveBeenCalled();
    } finally {
      env.restore();
    }
  });

  it('uses the environment session when --id is absent', async () => {
    const env = jest.replaceProperty(process, 'env', {
      ...process.env,
      EAS_SIMULATOR_SESSION_ID: 'env-session',
    });
    try {
      await createCommand(['hardwareKeyboard.set', 'off']).runAsync();
      expect(mockByIdAsync).toHaveBeenCalledWith(graphqlClient, 'env-session');
    } finally {
      env.restore();
    }
  });

  it.each(['text=hello', '--', '--help', ''])(
    'preserves the literal value after the separator: %s',
    async value => {
      served = {
        ...catalog,
        'clipboard.write': {
          type: 'object',
          properties: { udid: { type: 'string' }, text: { type: 'string' } },
          required: ['udid', 'text'],
        },
      };
      await createCommand(['clipboard.write', '--id', 'session-123', '--', value]).runAsync();
      expect(actionRequests()).toEqual([['clipboard.write', { text: value }]]);
    }
  );

  it.each([
    {
      argv: ['permissions.set', '--id', 's', 'action=grant', '--', 's', 'camera'],
      params: { action: 'grant', service: 's', bundleId: 'camera' },
    },
    {
      argv: ['permissions.set', '--id', 's', '--', 'grant', '--', 'com.app'],
      params: { action: 'grant', service: '--', bundleId: 'com.app' },
    },
    {
      argv: ['permissions.set', '--id', 's', '--', 'grant', 'permissions.set', 'com.app'],
      params: { action: 'grant', service: 'permissions.set', bundleId: 'com.app' },
    },
    {
      argv: ['permissions.set', '--id', 'camera', 'grant', 'microphone', 'camera'],
      params: { action: 'grant', service: 'microphone', bundleId: 'camera' },
    },
  ])(
    'preserves input order when positional tokens repeat earlier input: $argv',
    async ({ argv, params }) => {
      await createCommand(argv).runAsync();
      expect(actionRequests()).toEqual([['permissions.set', params]]);
    }
  );

  it('treats values as literal when the separator precedes the action', async () => {
    served = {
      ...catalog,
      'clipboard.write': {
        type: 'object',
        properties: { udid: { type: 'string' }, text: { type: 'string' } },
        required: ['udid', 'text'],
      },
    };
    await createCommand(['--id', 'session-123', '--', 'clipboard.write', 'text=hello']).runAsync();
    expect(actionRequests()).toEqual([['clipboard.write', { text: 'text=hello' }]]);
  });

  it('does not treat a flag value of -- as the literal separator', async () => {
    served = {
      ...catalog,
      'clipboard.write': {
        type: 'object',
        properties: { udid: { type: 'string' }, text: { type: 'string' } },
        required: ['udid', 'text'],
      },
    };
    await createCommand(['clipboard.write', 'text=hello', '--id', '--']).runAsync();
    expect(actionRequests()).toEqual([['clipboard.write', { text: 'hello' }]]);
  });

  it('keeps named arguments before the separator and positional values after it', async () => {
    await createCommand([
      'permissions.set',
      'action=grant',
      '--id',
      'session-123',
      '--',
      'service=camera',
      'bundleId=literal',
    ]).runAsync();
    expect(actionRequests()).toEqual([
      [
        'permissions.set',
        { action: 'grant', service: 'service=camera', bundleId: 'bundleId=literal' },
      ],
    ]);
  });

  it('runs an action from the catalog with its values and prints the output', async () => {
    await createCommand(['hardwareKeyboard.set', 'off', '--id', 'session-123']).runAsync();

    expect(fetchHostActionDeviceAsync).not.toHaveBeenCalled();
    expect(mockByIdAsync).toHaveBeenCalledWith(graphqlClient, 'session-123');
    expect(mockConnectHostActionsAsync).toHaveBeenCalledWith({
      apiUrl: 'https://sim.example.test',
      token: 'preview-token',
    });
    expect(actionRequests()).toEqual([['hardwareKeyboard.set', { value: 'off' }]]);
    expect(jest.mocked(Log.log)).toHaveBeenCalledWith('off');
    expect(close).toHaveBeenCalled();
  });

  it('lists the actions of the session', async () => {
    await createCommand(['--list', '--id', 'session-123']).runAsync();

    const lines = jest.mocked(Log.log).mock.calls.map(([line]) => String(line));
    expect(lines.pop()).toBe('For action usage: eas simulator:control <action> --help');
    expect(lines.flatMap(line => line.trim().split(/\s+/)).sort()).toEqual(
      Object.keys(catalog).sort()
    );
    expect(actionRequests()).toEqual([]);
    expect(fetchHostActionDeviceAsync).not.toHaveBeenCalled();
  });

  it.each(['--help', '-h'])('shows action help with %s without running the action', async help => {
    await createCommand(['permissions.set', help, '--id', 'session-123']).runAsync();

    expect(jest.mocked(Log.log)).toHaveBeenCalledWith(
      '  Grant, revoke or reset one permission for an app.'
    );
    expect(jest.mocked(Log.log)).toHaveBeenCalledWith(
      '    eas simulator:control permissions.set <action> <service> <bundleId>'
    );
    const lines = jest.mocked(Log.log).mock.calls.map(([line]) => String(line));
    const usage = lines.indexOf(
      '    eas simulator:control permissions.set <action> <service> <bundleId>'
    );
    expect(lines[usage + 1]).toBe('      [--id <session-id>] [--json]');
    expect(lines.indexOf('  Values after -- are positional literals.')).toBeGreaterThan(usage + 1);
    expect(actionRequests()).toEqual([]);
    expect(close).toHaveBeenCalledTimes(1);
  });

  it('shows local file guidance without validating output or uploading files', async () => {
    await createCommand([
      'screenshot.capture',
      '--help',
      '--output',
      '/missing/folder/screen.png',
      '--id',
      'session-123',
    ]).runAsync();

    expect(jest.mocked(Log.log)).toHaveBeenCalledWith(
      '    eas simulator:control screenshot.capture [fileName]'
    );
    expect(jest.mocked(Log.log)).toHaveBeenCalledWith(
      '    --output <path>    Local filename or existing directory.'
    );
    expect(actionRequests()).toEqual([]);
    expect(close).toHaveBeenCalledTimes(1);
  });

  it('explains local and explicit host upload paths without running an action', async () => {
    await createCommand(['media.add', '--help', '--id', 'session-123']).runAsync();

    expect(jest.mocked(Log.log)).toHaveBeenCalledWith(
      '  File paths are local. Use host:/absolute/path for files on the simulator host.'
    );
    expect(actionRequests()).toEqual([]);
    expect(close).toHaveBeenCalledTimes(1);
  });

  it('prints the host action schema as JSON for help', async () => {
    await createCommand(['app.install', '--help', '--json', '--id', 'session-123']).runAsync();

    expect(mockPrintJsonOnlyOutput).toHaveBeenCalledWith({
      action: 'app.install',
      ...catalog['app.install'],
      description: expect.stringContaining('host:/absolute/path'),
    });
    expect(actionRequests()).toEqual([]);
    expect(close).toHaveBeenCalledTimes(1);
  });

  it('rejects unknown actions in help and closes the connection', async () => {
    await expect(
      createCommand(['unknown.action', '--help', '--id', 'session-123']).runAsync()
    ).rejects.toThrow('Unknown simulator action "unknown.action"');
    expect(actionRequests()).toEqual([]);
    expect(close).toHaveBeenCalledTimes(1);
  });

  it('prints parsed JSON output', async () => {
    actionResult = ok('{"voiceover":"off"}\n');

    await createCommand(['permissions.list', '--id', 'session-123', '--json']).runAsync();

    expect(mockEnableJsonOutput).toHaveBeenCalled();
    expect(mockPrintJsonOnlyOutput).toHaveBeenCalledWith({
      id: 'session-123',
      session: expect.objectContaining({
        id: 'session-123',
        device: expect.objectContaining({ udid: 'simulator-udid' }),
      }),
      action: 'permissions.list',
      output: { voiceover: 'off' },
      file: null,
    });
  });

  it('prints plain text as a JSON string and lists a catalog as JSON', async () => {
    await createCommand([
      'hardwareKeyboard.set',
      'off',
      '--id',
      'session-123',
      '--json',
    ]).runAsync();
    expect(mockPrintJsonOnlyOutput).toHaveBeenCalledWith({
      id: 'session-123',
      session: expect.objectContaining({
        id: 'session-123',
        project: '@testuser/testapp',
        device: { udid: 'simulator-udid', name: 'iPhone 17 Pro', runtime: 'iOS-26-4' },
      }),
      action: 'hardwareKeyboard.set',
      output: 'off',
      file: null,
    });
    mockPrintJsonOnlyOutput.mockClear();
    jest.mocked(fetchHostActionDeviceAsync).mockClear();
    await createCommand(['--list', '--id', 'session-123', '--json']).runAsync();
    expect(mockPrintJsonOnlyOutput).toHaveBeenCalledWith(
      expect.objectContaining({ 'hardwareKeyboard.set': catalog['hardwareKeyboard.set'] })
    );
    expect(fetchHostActionDeviceAsync).not.toHaveBeenCalled();
  });

  it.each([false, true])(
    'packages a local app bundle and cleans it after failure=%s',
    async fails => {
      const bundle = path.join(tmpDir, 'My App.app');
      await fs.mkdir(bundle);
      await fs.writeFile(path.join(bundle, 'Info.plist'), 'app plist');
      served = {
        ...catalog,
        'app.install': { ...catalog['app.install'], uploadArchive: 'tar.gz' },
      };
      const directories = await fs.readdir(os.tmpdir());
      actionResult = fails ? { stdout: '', stderr: 'install rejected', exitCode: 1 } : ok('');
      const command = createCommand([
        'app.install',
        `${bundle}/`,
        '--id',
        'session-123',
      ]).runAsync();
      if (fails) {
        await expect(command).rejects.toThrow('install rejected');
      } else {
        await command;
      }
      const requests = actionRequests();
      expect(requests.map(([action]) => action)).toEqual([
        'upload.append',
        'app.install',
        'upload.remove',
      ]);
      const data = Buffer.concat(
        requests
          .filter(([action]) => action === 'upload.append')
          .map(([, params]) => Buffer.from(String(params?.data), 'base64'))
      );
      const file = path.join(tmpDir, 'received.tgz');
      await fs.writeFile(file, data);
      const entries: string[] = [];
      await tar.list({
        file,
        onReadEntry: entry => {
          entries.push(entry.path);
        },
      });
      expect(entries).toContain('My App.app/Info.plist');
      const newDirectories = (await fs.readdir(os.tmpdir())).filter(
        name => name.startsWith('eas-simulator-app-') && !directories.includes(name)
      );
      expect(newDirectories).toEqual([]);
    }
  );

  it('packages the contents of an app bundle reached through a local symlink', async () => {
    const actual = path.join(tmpDir, 'Actual');
    const link = path.join(tmpDir, 'Linked.app');
    await fs.mkdir(actual);
    await fs.writeFile(path.join(actual, 'Info.plist'), 'app plist');
    await fs.symlink(actual, link);
    served = { ...catalog, 'app.install': { ...catalog['app.install'], uploadArchive: 'tar.gz' } };
    await createCommand(['app.install', link, '--id', 'session-123']).runAsync();
    const data = Buffer.concat(
      actionRequests()
        .filter(([action]) => action === 'upload.append')
        .map(([, params]) => Buffer.from(String(params?.data), 'base64'))
    );
    const file = path.join(tmpDir, 'received.tgz');
    await fs.writeFile(file, data);
    const entries: string[] = [];
    await tar.list({
      file,
      onReadEntry: entry => {
        entries.push(entry.path);
      },
    });
    expect(entries).toContain('Linked.app/Info.plist');
  });

  it('cleans a packaged bundle when uploading fails', async () => {
    const bundle = path.join(tmpDir, 'Upload.app');
    await fs.mkdir(bundle);
    await fs.writeFile(path.join(bundle, 'Info.plist'), 'app plist');
    served = { ...catalog, 'app.install': { ...catalog['app.install'], uploadArchive: 'tar.gz' } };
    const before = await fs.readdir(os.tmpdir());
    requestAsync
      .mockResolvedValueOnce(ok(JSON.stringify(served)))
      .mockResolvedValueOnce({ stdout: '', stderr: 'upload rejected', exitCode: 1 });
    await expect(
      createCommand(['app.install', bundle, '--id', 'session-123']).runAsync()
    ).rejects.toThrow('upload rejected');
    expect(actionRequests().map(([action]) => action)).toEqual(['upload.append', 'upload.remove']);
    expect(
      (await fs.readdir(os.tmpdir())).filter(
        name => name.startsWith('eas-simulator-app-') && !before.includes(name)
      )
    ).toEqual([]);
  });

  it('removes the temporary archive directory when packaging fails', async () => {
    const bundle = path.join(tmpDir, 'Broken.app');
    await fs.mkdir(bundle);
    served = { ...catalog, 'app.install': { ...catalog['app.install'], uploadArchive: 'tar.gz' } };
    const before = await fs.readdir(os.tmpdir());
    const packaging = jest.mocked(tar.create).mockRejectedValueOnce(new Error('packaging failed'));
    try {
      await expect(
        createCommand(['app.install', bundle, '--id', 'session-123']).runAsync()
      ).rejects.toThrow('packaging failed');
      expect(actionRequests()).toEqual([]);
      expect(
        (await fs.readdir(os.tmpdir())).filter(
          name => name.startsWith('eas-simulator-app-') && !before.includes(name)
        )
      ).toEqual([]);
    } finally {
      packaging
        .mockReset()
        .mockImplementation(jest.requireActual<typeof import('tar')>('tar').create);
    }
  });

  it('refuses bundle upload to a host that does not advertise app archives', async () => {
    const bundle = path.join(tmpDir, 'My.app');
    await fs.mkdir(bundle);
    await expect(
      createCommand(['app.install', bundle, '--id', 'session-123']).runAsync()
    ).rejects.toThrow('does not support app archives');
    expect(actionRequests()).toEqual([]);
  });

  it.each(['Old.tar.gz', 'Old.tgz'])(
    'rejects an archive before upload when the host lacks support: %s',
    async name => {
      const archive = path.join(tmpDir, name);
      await fs.writeFile(archive, 'archive bytes');
      await expect(
        createCommand(['app.install', archive, '--id', 'session-123']).runAsync()
      ).rejects.toThrow('does not support app archives');
      expect(actionRequests()).toEqual([]);
    }
  );

  it('continues rejecting unrelated folders', async () => {
    await expect(
      createCommand(['media.add', tmpDir, '--id', 'session-123']).runAsync()
    ).rejects.toThrow(`${tmpDir} is a folder. Pass the path of a file.`);
    expect(actionRequests()).toEqual([]);
  });

  it('uploads a local file for an action that takes one and removes it after', async () => {
    served = { ...catalog, 'app.install': { ...catalog['app.install'], uploadArchive: 'tar.gz' } };
    const localFile = path.join(tmpDir, 'MyApp.tgz');
    await fs.writeFile(localFile, 'app bytes');
    actionResult = ok('');

    await createCommand(['app.install', localFile, '--id', 'session-123']).runAsync();

    const requests = actionRequests();
    const uploadId = requests[0][1]?.uploadId;
    expect(requests).toEqual([
      [
        'upload.append',
        { uploadId, data: Buffer.from('app bytes').toString('base64'), first: true },
      ],
      ['app.install', { path: `/tmp/serve-sim-uploads/${uploadId}` }],
      ['upload.remove', { uploadId }],
    ]);
  });

  it.each([false, true])(
    'uploads a local file for an action that takes one and removes it after (reused: %s)',
    async reused => {
      served = {
        ...catalog,
        'app.install': { ...catalog['app.install'], uploadArchive: 'tar.gz' },
      };
      if (reused) {
        reuseConnection(served);
      }
      const localFile = path.join(tmpDir, 'MyApp.tgz');
      await fs.writeFile(localFile, 'app bytes');
      actionResult = ok('');

      await createCommand(['app.install', localFile, '--id', 'session-123']).runAsync();

      const requests = actionRequests();
      const uploadId = requests[0][1]?.uploadId;
      expect(requests).toEqual([
        [
          'upload.append',
          { uploadId, data: Buffer.from('app bytes').toString('base64'), first: true },
        ],
        ['app.install', { path: `/tmp/serve-sim-uploads/${uploadId}` }],
        ['upload.remove', { uploadId }],
      ]);
    }
  );

  it.each(['Device.ipa', 'Device.IPA', 'Build.zip'])(
    'rejects unsupported Simulator install input before uploading: %s',
    async name => {
      const file = path.join(tmpDir, name);
      await fs.writeFile(file, 'unsupported archive');

      await expect(
        createCommand(['app.install', file, '--id', 'session-123']).runAsync()
      ).rejects.toThrow(
        'Simulator installs require a Simulator .app bundle or .tar.gz/.tgz archive.'
      );
      expect(actionRequests()).toEqual([]);
      expect(close).toHaveBeenCalledTimes(1);
    }
  );

  it('sends the upload ID to an action that asks for it', async () => {
    const localFile = path.join(tmpDir, 'session.json');
    await fs.writeFile(localFile, '{}');
    actionResult = ok('');
    served = {
      ...catalog,
      'app.file.upload': {
        type: 'object',
        properties: {
          udid: { type: 'string' },
          bundleId: { type: 'string' },
          relativePath: { type: 'string' },
          uploadId: { type: 'string' },
        },
        upload: 'uploadId',
        uploadAs: 'id',
      },
    };

    await createCommand([
      'app.file.upload',
      'com.example.app',
      'Documents/session.json',
      localFile,
      '--id',
      'session-123',
    ]).runAsync();

    const requests = actionRequests();
    const uploadId = requests[0][1]?.uploadId;
    expect(requests).toEqual([
      ['upload.append', { uploadId, data: Buffer.from('{}').toString('base64'), first: true }],
      [
        'app.file.upload',
        { bundleId: 'com.example.app', relativePath: 'Documents/session.json', uploadId },
      ],
      ['upload.remove', { uploadId }],
    ]);
  });

  it('rejects host paths for ID-only uploads and does not advertise them', async () => {
    served = {
      ...catalog,
      'app.file.upload': {
        type: 'object',
        properties: { uploadId: { type: 'string' } },
        upload: 'uploadId',
        uploadAs: 'id',
      },
    };
    await expect(
      createCommand(['app.file.upload', 'host:/tmp/a.json', '--id', 'session-123']).runAsync()
    ).rejects.toThrow('requires a local file');
    expect(actionRequests()).toEqual([]);
    await createCommand(['app.file.upload', '--help', '--id', 'session-123']).runAsync();
    const lines = jest.mocked(Log.log).mock.calls.map(([line]) => String(line));
    expect(lines.join('\n')).not.toContain('host:/absolute/path');
    expect(lines.join('\n')).toContain('requires a local file');
    await createCommand(['app.file.upload', '--help', '--json', '--id', 'session-123']).runAsync();
    expect(mockPrintJsonOnlyOutput).toHaveBeenLastCalledWith(
      expect.objectContaining({
        description: expect.stringContaining('requires a local file'),
      })
    );
  });

  it('explains how to upload a local filename beginning with host:', async () => {
    await expect(
      createCommand(['media.add', 'host:photo.png', '--id', 'session-123']).runAsync()
    ).rejects.toThrow('./host:photo.png');
    expect(actionRequests()).toEqual([]);
  });

  it('keeps an upload that the action goes on reading', async () => {
    const localFile = path.join(tmpDir, 'feed.mp4');
    await fs.writeFile(localFile, 'video bytes');
    actionResult = ok('');

    await createCommand(['camera.switch', 'file', localFile, '--id', 'session-123']).runAsync();

    const requests = actionRequests();
    expect(requests.map(([action]) => action)).toEqual(['upload.append', 'camera.switch']);
    expect(requests[1][1]).toEqual({
      source: 'file',
      target: `/tmp/serve-sim-uploads/${requests[0][1]?.uploadId}`,
    });
  });

  it('removes a kept upload when the action fails', async () => {
    const localFile = path.join(tmpDir, 'feed.mp4');
    await fs.writeFile(localFile, 'video bytes');
    actionResult = { stdout: '', stderr: 'No such app.\n', exitCode: 1 };

    await expect(
      createCommand(['camera.switch', 'file', localFile, '--id', 'session-123']).runAsync()
    ).rejects.toThrow('The simulator could not run camera.switch: No such app.');
    expect(actionRequests().map(([action]) => action)).toEqual([
      'upload.append',
      'camera.switch',
      'upload.remove',
    ]);
  });

  it('passes a webcam name through without looking for a local file', async () => {
    actionResult = ok('');

    await createCommand([
      'camera.switch',
      'webcam',
      'FaceTime HD Camera',
      '--id',
      'session-123',
    ]).runAsync();

    expect(actionRequests()).toEqual([
      ['camera.switch', { source: 'webcam', target: 'FaceTime HD Camera' }],
    ]);
  });

  it('refuses a relative file that does not exist on this computer', async () => {
    await expect(
      createCommand(['app.install', './MyAp.ipa', '--id', 'session-123']).runAsync()
    ).rejects.toThrow('./MyAp.ipa does not exist on this computer.');
    expect(actionRequests()).toEqual([]);
  });

  it('refuses --output for an action that returns no file before it runs', async () => {
    await expect(
      createCommand([
        'hardwareKeyboard.set',
        'off',
        '--output',
        './out',
        '--id',
        'session-123',
      ]).runAsync()
    ).rejects.toThrow('hardwareKeyboard.set does not return a file, so --output does not apply.');
    expect(actionRequests()).toEqual([]);
  });

  it('refuses a missing absolute local file without running an action', async () => {
    const missing = path.join(tmpDir, 'missing.png');
    await expect(
      createCommand(['media.add', missing, '--id', 'session-123']).runAsync()
    ).rejects.toThrow('does not exist on this computer');
    expect(actionRequests()).toEqual([]);
  });

  it('preserves a local filesystem failure without sending an action', async () => {
    const denied = Object.assign(new Error('Permission denied'), { code: 'EACCES' });
    const stat = jest
      .mocked<(path: string) => Promise<fs.Stats>>(fs.stat)
      .mockRejectedValueOnce(denied);
    try {
      await expect(
        createCommand([
          'media.add',
          path.join(tmpDir, 'private.png'),
          '--id',
          'session-123',
        ]).runAsync()
      ).rejects.toBe(denied);
      expect(actionRequests()).toEqual([]);
      expect(close).toHaveBeenCalledTimes(1);
    } finally {
      stat
        .mockReset()
        .mockImplementation(jest.requireActual<typeof import('fs-extra')>('fs-extra').stat);
    }
  });

  it('passes an explicit host path through without uploading a matching local file', async () => {
    const localFile = path.join(tmpDir, 'existing.png');
    await fs.writeFile(localFile, 'local bytes');
    await createCommand(['media.add', `host:${localFile}`, '--id', 'session-123']).runAsync();
    expect(actionRequests()).toEqual([['media.add', { path: localFile }]]);
  });

  it.each(['host:relative.png', 'host:'])('rejects a non-absolute host path: %s', async value => {
    await expect(
      createCommand(['media.add', value, '--id', 'session-123']).runAsync()
    ).rejects.toThrow('absolute');
    expect(actionRequests()).toEqual([]);
  });

  it('uploads a local filename beginning with host: when explicitly relative', async () => {
    const previous = process.cwd();
    await fs.writeFile(path.join(tmpDir, 'host:photo.png'), 'png bytes');
    try {
      process.chdir(tmpDir);
      await createCommand(['media.add', './host:photo.png', '--id', 'session-123']).runAsync();
      expect(actionRequests().map(([action]) => action)).toEqual([
        'upload.append',
        'media.add',
        'upload.remove',
      ]);
    } finally {
      process.chdir(previous);
    }
  });

  it.each([false, true])('downloads the file an action returns (reused: %s)', async reused => {
    if (reused) {
      reuseConnection();
    }
    const outputPath = path.join(tmpDir, 'shot.png');
    actionResult = ok('/tmp/serve-sim-screenshots/serve-sim-screenshot-1.png\n');

    await createCommand([
      'screenshot.capture',
      '--output',
      outputPath,
      '--id',
      'session-123',
    ]).runAsync();

    expect(await fs.readFile(outputPath, 'utf8')).toBe('png bytes');
    expect(jest.mocked(Log.log)).toHaveBeenCalledWith(`Saved ${outputPath}`);
  });

  it('refuses an action that the session does not list', async () => {
    await expect(createCommand(['server.kill', '--id', 'session-123']).runAsync()).rejects.toThrow(
      'Unknown simulator action "server.kill". Run `eas simulator:control --list` to see the actions.'
    );
    expect(actionRequests()).toEqual([]);
    expect(close).toHaveBeenCalled();
  });

  it.each([{ flags: [] }, { flags: ['--non-interactive'] }, { flags: ['--json'] }])(
    'lists actions by default with flags %j',
    async ({ flags }) => {
      await createCommand(['--id', 'session-123', ...flags]).runAsync();
      expect(actionRequests()).toEqual([]);
      if (flags.includes('--json')) {
        expect(mockPrintJsonOnlyOutput).toHaveBeenCalledWith(
          expect.objectContaining({
            'app.install': expect.objectContaining({
              description: expect.stringContaining('host:/absolute/path'),
            }),
            'hardwareKeyboard.set': catalog['hardwareKeyboard.set'],
          })
        );
      } else {
        expect(Log.log).toHaveBeenCalledWith(
          'For action usage: eas simulator:control <action> --help'
        );
      }
      expect(close).toHaveBeenCalledTimes(1);
    }
  );

  it('rejects --output without an action before connecting', async () => {
    await expect(
      createCommand(['--id', 'session-123', '--output', './out.png']).runAsync()
    ).rejects.toThrow('--output requires an action');
    expect(mockConnectHostActionsAsync).not.toHaveBeenCalled();
  });

  it('closes an established connection when catalog setup fails', async () => {
    requestAsync.mockImplementationOnce(async () => ok('not a catalog'));
    await expect(createCommand(['--list', '--id', 'session-123']).runAsync()).rejects.toThrow(
      'did not return its list of actions'
    );
    expect(close).toHaveBeenCalledTimes(1);
  });

  it('shows session and device details without terminal escape sequences', async () => {
    mockByIdAsync.mockResolvedValueOnce(
      makeDeviceRunSession({ name: '\x1b[31mCheckout QA\x1b[0m\nSpoofed\u202E' })
    );
    const filePath = await writeImportAsync([
      { action: 'hardwareKeyboard.set', params: { value: 'off' } },
    ]);
    await createCommand(['--import', filePath, '--id', 'session-123']).runAsync();
    const text = jest
      .mocked(Log.log)
      .mock.calls.map(([value]) => String(value))
      .join('\n');
    expect(text).toContain('Checkout QA Spoofed');
    expect(text).toContain('@testuser/testapp');
    expect(text).toContain('iPhone 17 Pro · iOS 26.4');
    expect(text).toContain('session-123');
    expect(text).toContain('simulator-udid');
    expect(text).not.toContain('\x1b[31m');
    expect(text).not.toContain('\u202E');
    expect(text).not.toContain('preview-token');
  });

  it('lists the actions as JSON when no action is provided', async () => {
    await createCommand(['--id', 'session-123', '--json']).runAsync();

    expect(mockPrintJsonOnlyOutput).toHaveBeenCalledWith(
      expect.objectContaining({
        'app.install': expect.objectContaining({
          description: expect.stringContaining('host:/absolute/path'),
        }),
        'hardwareKeyboard.set': catalog['hardwareKeyboard.set'],
      })
    );
    expect(actionRequests()).toEqual([]);
  });

  it('shows fallback names when optional details are unavailable or blank', async () => {
    mockByIdAsync.mockResolvedValueOnce(makeDeviceRunSession({ name: ' \n ' }));
    jest.mocked(fetchHostActionDeviceAsync).mockResolvedValueOnce({ udid: 'simulator-udid' });
    const filePath = await writeImportAsync([
      { action: 'hardwareKeyboard.set', params: { value: 'off' } },
    ]);
    await createCommand(['--import', filePath, '--id', 'session-123']).runAsync();
    expect(Log.log).toHaveBeenCalledWith(expect.stringContaining('Unnamed session'));
    expect(Log.log).toHaveBeenCalledWith(expect.stringContaining('Unavailable'));
  });

  it.each([
    { importing: true, jsonFlag: false },
    { importing: true, jsonFlag: true },
    { importing: false, jsonFlag: true },
  ])(
    'runs actions without display metadata (importing: $importing, json: $jsonFlag)',
    async ({ importing, jsonFlag }) => {
      jest
        .mocked(fetchHostActionDeviceAsync)
        .mockImplementationOnce(
          jest.requireActual('../../../simulator/hostActions').fetchHostActionDeviceAsync
        );
      const fetch = jest
        .spyOn(fetchModule, 'default')
        .mockRejectedValueOnce(new Error('Metadata request failed'));
      try {
        const filePath = await writeImportAsync([
          { action: 'hardwareKeyboard.set', params: { value: 'off' } },
        ]);
        await createCommand([
          ...(importing ? ['--import', filePath] : ['hardwareKeyboard.set', 'off']),
          ...(jsonFlag ? ['--json'] : []),
          '--id',
          'session-123',
        ]).runAsync();
        expect(actionRequests()).toEqual([['hardwareKeyboard.set', { value: 'off' }]]);
        expect(close).toHaveBeenCalledTimes(1);
        if (jsonFlag) {
          expect(mockPrintJsonOnlyOutput).toHaveBeenCalledWith(
            expect.objectContaining({
              session: expect.objectContaining({ device: { udid: 'simulator-udid' } }),
            })
          );
        } else {
          expect(Log.log).toHaveBeenCalledWith(expect.stringContaining('Unavailable'));
        }
      } finally {
        fetch.mockRestore();
      }
    }
  );

  it('requires a session ID before opening a connection', async () => {
    const previous = process.env[EAS_SIMULATOR_SESSION_ID];
    delete process.env[EAS_SIMULATOR_SESSION_ID];
    try {
      await expect(createCommand([]).runAsync()).rejects.toThrow(
        'No simulator session ID provided.'
      );
      expect(mockByIdAsync).not.toHaveBeenCalled();
      expect(mockConnectHostActionsAsync).not.toHaveBeenCalled();
    } finally {
      if (previous === undefined) {
        delete process.env[EAS_SIMULATOR_SESSION_ID];
      } else {
        process.env[EAS_SIMULATOR_SESSION_ID] = previous;
      }
    }
  });

  it('uses the session ID loaded into the simulator environment', async () => {
    const previous = process.env[EAS_SIMULATOR_SESSION_ID];
    process.env[EAS_SIMULATOR_SESSION_ID] = 'dotenv-session';
    try {
      await createCommand([]).runAsync();
      expect(mockByIdAsync).toHaveBeenCalledWith(graphqlClient, 'dotenv-session');
    } finally {
      if (previous === undefined) {
        delete process.env[EAS_SIMULATOR_SESSION_ID];
      } else {
        process.env[EAS_SIMULATOR_SESSION_ID] = previous;
      }
    }
  });

  it('refuses Android before listing actions', async () => {
    mockByIdAsync.mockResolvedValue(makeDeviceRunSession({ platform: AppPlatform.Android }));
    await expect(createCommand(['--id', 'session-123']).runAsync()).rejects.toThrow(
      'not supported yet'
    );
    expect(mockConnectHostActionsAsync).not.toHaveBeenCalled();
  });

  it('refuses a session that is not running', async () => {
    mockByIdAsync.mockResolvedValue(
      makeDeviceRunSession({ status: DeviceRunSessionStatus.Stopped })
    );

    await expect(
      createCommand(['memoryWarning', '--id', 'session-123']).runAsync()
    ).rejects.toThrow('Simulator session session-123 is stopped');
    expect(mockConnectHostActionsAsync).not.toHaveBeenCalled();
  });

  it('refuses an Android session', async () => {
    mockByIdAsync.mockResolvedValue(makeDeviceRunSession({ platform: AppPlatform.Android }));

    await expect(
      createCommand(['memoryWarning', '--id', 'session-123']).runAsync()
    ).rejects.toThrow('available only for iOS sessions');
    expect(mockConnectHostActionsAsync).not.toHaveBeenCalled();
  });

  it('refuses a session without a preview server API', async () => {
    mockByIdAsync.mockResolvedValue(
      makeDeviceRunSession({
        remoteConfig: {
          __typename: 'ServeSimRunSessionRemoteConfig',
          previewUrl: 'https://sim.example.test',
          previewToken: 'preview-token',
        },
      })
    );

    await expect(
      createCommand(['memoryWarning', '--id', 'session-123']).runAsync()
    ).rejects.toThrow('does not expose a preview server');
  });

  it('reports the simulator error when the action fails', async () => {
    actionResult = {
      stdout: '',
      stderr: 'Simulator could not change the hinge angle.\n',
      exitCode: 1,
    };

    await expect(
      createCommand(['hinge.set', 'half', '--id', 'session-123']).runAsync()
    ).rejects.toThrow(
      'The simulator could not run hinge.set: Simulator could not change the hinge angle.'
    );
  });
});
