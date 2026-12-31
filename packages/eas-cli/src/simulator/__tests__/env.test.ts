import * as fs from 'fs-extra';
import { parse as parseDotenv } from 'dotenv';
import * as realFs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';

import {
  EAS_SIMULATOR_EGRESS_ALLOW,
  EAS_SIMULATOR_EGRESS_FINGERPRINT,
  EAS_SIMULATOR_EGRESS_PORT,
  EAS_SIMULATOR_EGRESS_TOKEN,
  EAS_SIMULATOR_EGRESS_URL,
  EAS_SIMULATOR_SESSION_ID,
  EAS_SIMULATOR_SESSION_STATUS,
  SIMULATOR_DOTENV_FILE_HEADER,
  getSimulatorEnvFilePath,
  loadSimulatorEnvAsync,
  loadSimulatorExecEnvAsync,
  resetSimulatorEnvAsync,
  writeSimulatorEnvAsync,
} from '../env';
import { AppPlatform } from '../../graphql/generated';
import { readLocalEgressConfigFromEnv } from '../egress';

jest.mock('fs-extra');

describe(resetSimulatorEnvAsync, () => {
  const projectDir = '/test/project';
  const simulatorDotenvPath = getSimulatorEnvFilePath(projectDir);

  beforeEach(() => {
    jest.clearAllMocks();
    jest
      .mocked(fs.readFile)
      .mockResolvedValue(`${EAS_SIMULATOR_SESSION_ID}='session-123'\n` as never);
    jest.mocked(fs.writeFile).mockResolvedValue(undefined as never);
    jest.mocked(fs.truncate).mockResolvedValue(undefined as never);
  });

  it('overwrites the simulator dotenv file with the header only', async () => {
    await resetSimulatorEnvAsync(projectDir, 'session-123');

    expect(fs.writeFile).toHaveBeenCalledWith(simulatorDotenvPath, SIMULATOR_DOTENV_FILE_HEADER, {
      flag: 'r+',
    });
    expect(fs.truncate).toHaveBeenCalledWith(
      simulatorDotenvPath,
      Buffer.byteLength(SIMULATOR_DOTENV_FILE_HEADER)
    );
  });

  it('ignores a missing simulator dotenv file', async () => {
    const err = Object.assign(new Error('missing file'), { code: 'ENOENT' });
    jest.mocked(fs.readFile).mockRejectedValue(err as never);

    await expect(resetSimulatorEnvAsync(projectDir, 'session-123')).resolves.toBeUndefined();

    expect(fs.writeFile).not.toHaveBeenCalled();
    expect(fs.truncate).not.toHaveBeenCalled();
  });

  it('does not overwrite a simulator dotenv file for a different session', async () => {
    await resetSimulatorEnvAsync(projectDir, 'different-session');

    expect(fs.writeFile).not.toHaveBeenCalled();
    expect(fs.truncate).not.toHaveBeenCalled();
  });

  it('rethrows non-missing-file errors', async () => {
    const err = Object.assign(new Error('permission denied'), { code: 'EACCES' });
    jest.mocked(fs.readFile).mockRejectedValue(err as never);

    await expect(resetSimulatorEnvAsync(projectDir, 'session-123')).rejects.toThrow(
      'permission denied'
    );
  });
});

describe(loadSimulatorEnvAsync, () => {
  let projectDir: string;
  let previousEnv: NodeJS.ProcessEnv;

  beforeEach(async () => {
    previousEnv = { ...process.env };
    projectDir = await realFs.mkdtemp(path.join(os.tmpdir(), 'eas-simulator-env-'));
    jest.mocked(fs.readFile).mockImplementation(jest.requireActual('fs-extra').readFile);
    process.env[EAS_SIMULATOR_EGRESS_ALLOW] = 'localhost:3000';
    process.env[EAS_SIMULATOR_SESSION_ID] = 'session-a';
    process.env[EAS_SIMULATOR_EGRESS_URL] = 'https://session-a.example.test';
    process.env[EAS_SIMULATOR_EGRESS_TOKEN] = 'session-a-token';
    process.env[EAS_SIMULATOR_EGRESS_FINGERPRINT] = 'session-a-fingerprint';
    process.env[EAS_SIMULATOR_EGRESS_PORT] = '8899';
    process.env.AGENT_DEVICE_DAEMON_BASE_URL = 'https://agent-a.example.test';
    process.env.AGENT_DEVICE_DAEMON_AUTH_TOKEN = 'agent-a-token';
    process.env.EAS_SIMULATOR_ENV_TEST_UNRELATED = 'keep-this';
  });

  afterEach(async () => {
    process.env = previousEnv;
    await realFs.rm(projectDir, { recursive: true, force: true });
    jest.resetAllMocks();
  });

  it.each(['', `${EAS_SIMULATOR_EGRESS_ALLOW}=''\n`])(
    "does not inherit another session's exceptions when the file has no exceptions (%j)",
    async allowLine => {
      await realFs.writeFile(
        getSimulatorEnvFilePath(projectDir),
        `${EAS_SIMULATOR_SESSION_ID}='session-b'\n` +
          `${EAS_SIMULATOR_EGRESS_URL}='https://session-b.example.test'\n` +
          allowLine
      );

      await loadSimulatorEnvAsync(projectDir);

      expect(process.env[EAS_SIMULATOR_SESSION_ID]).toBe('session-b');
      expect(process.env[EAS_SIMULATOR_EGRESS_ALLOW]).toBe('');
    }
  );

  it('preserves shell-exported exceptions when there is no simulator file', async () => {
    await loadSimulatorEnvAsync(projectDir);

    expect(process.env[EAS_SIMULATOR_EGRESS_ALLOW]).toBe('localhost:3000');
    expect(process.env[EAS_SIMULATOR_EGRESS_URL]).toBe('https://session-a.example.test');
    expect(process.env.AGENT_DEVICE_DAEMON_BASE_URL).toBe('https://agent-a.example.test');
    expect(process.env.AGENT_DEVICE_DAEMON_AUTH_TOKEN).toBe('agent-a-token');
    expect(process.env.EAS_SIMULATOR_ENV_TEST_UNRELATED).toBe('keep-this');
  });

  it('loads the file credentials and exceptions together over inherited values', async () => {
    await realFs.writeFile(
      getSimulatorEnvFilePath(projectDir),
      `${EAS_SIMULATOR_SESSION_ID}='session-b'\n` +
        "AGENT_DEVICE_DAEMON_BASE_URL='https://agent-b.example.test'\n" +
        "AGENT_DEVICE_DAEMON_AUTH_TOKEN='agent-b-token'\n" +
        `${EAS_SIMULATOR_EGRESS_URL}='https://session-b.example.test'\n` +
        `${EAS_SIMULATOR_EGRESS_TOKEN}='session-b-token'\n` +
        `${EAS_SIMULATOR_EGRESS_FINGERPRINT}='session-b-fingerprint'\n` +
        `${EAS_SIMULATOR_EGRESS_PORT}='8900'\n` +
        `${EAS_SIMULATOR_EGRESS_ALLOW}='localhost:4000'\n`
    );

    await loadSimulatorEnvAsync(projectDir);

    expect(readLocalEgressConfigFromEnv(process.env)).toEqual({
      url: 'https://session-b.example.test',
      token: 'session-b-token',
      fingerprint: 'session-b-fingerprint',
      port: 8900,
      allow: ['localhost:4000'],
      platform: AppPlatform.Ios,
    });
    expect(process.env[EAS_SIMULATOR_SESSION_ID]).toBe('session-b');
    expect(process.env.AGENT_DEVICE_DAEMON_BASE_URL).toBe('https://agent-b.example.test');
    expect(process.env.AGENT_DEVICE_DAEMON_AUTH_TOKEN).toBe('agent-b-token');
    expect(process.env.EAS_SIMULATOR_ENV_TEST_UNRELATED).toBe('keep-this');
  });

  it('replaces an inherited agent session with an Appium session without mixing controls', async () => {
    const capabilities = JSON.stringify({ platformName: 'iOS' });
    await realFs.writeFile(
      getSimulatorEnvFilePath(projectDir),
      `${EAS_SIMULATOR_SESSION_ID}='session-b'\n` +
        "APPIUM_URL='https://appium-b.example.test'\n" +
        `APPIUM_CAPS='${capabilities}'\n`
    );

    await loadSimulatorEnvAsync(projectDir);

    expect(process.env[EAS_SIMULATOR_SESSION_ID]).toBe('session-b');
    expect(process.env.APPIUM_URL).toBe('https://appium-b.example.test');
    expect(process.env.APPIUM_CAPS).toBe(capabilities);
    expect(process.env.AGENT_DEVICE_DAEMON_BASE_URL).toBeUndefined();
    expect(process.env.AGENT_DEVICE_DAEMON_AUTH_TOKEN).toBeUndefined();
    expect(process.env[EAS_SIMULATOR_EGRESS_URL]).toBeUndefined();
    expect(process.env[EAS_SIMULATOR_EGRESS_ALLOW]).toBe('');
    expect(process.env.EAS_SIMULATOR_ENV_TEST_UNRELATED).toBe('keep-this');
  });

  it.each(['', `${EAS_SIMULATOR_EGRESS_URL}='https://session-b.example.test'\n`])(
    'does not fill missing file credentials from a previous session (%j)',
    async egressLine => {
      await realFs.writeFile(
        getSimulatorEnvFilePath(projectDir),
        `${EAS_SIMULATOR_SESSION_ID}='session-b'\n${egressLine}`
      );

      await loadSimulatorEnvAsync(projectDir);

      expect(process.env[EAS_SIMULATOR_EGRESS_TOKEN]).toBeUndefined();
      expect(process.env[EAS_SIMULATOR_EGRESS_ALLOW]).toBe('');
      expect(() => readLocalEgressConfigFromEnv(process.env)).toThrow('no egress client to run');
    }
  );
});

describe(loadSimulatorExecEnvAsync, () => {
  const READY_AGENT_DEVICE_SESSION =
    "AGENT_DEVICE_DAEMON_BASE_URL='https://agent.example.com'\n" +
    "AGENT_DEVICE_DAEMON_AUTH_TOKEN='token-123'\n" +
    `${EAS_SIMULATOR_SESSION_ID}='session-123'\n`;

  let rootDir: string;
  let projectDir: string;
  let simulatorDotenvPath: string;
  let previousEnv: NodeJS.ProcessEnv;

  beforeEach(async () => {
    previousEnv = { ...process.env };
    for (const key of [
      EAS_SIMULATOR_SESSION_ID,
      EAS_SIMULATOR_SESSION_STATUS,
      'AGENT_DEVICE_DAEMON_BASE_URL',
      'AGENT_DEVICE_DAEMON_AUTH_TOKEN',
      'ARGENT_TOOLS_URL',
    ]) {
      delete process.env[key];
    }
    // realpath: os.tmpdir() can be a symlink, and the tests compare paths in messages.
    rootDir = await realFs.realpath(
      await realFs.mkdtemp(path.join(os.tmpdir(), 'eas-simulator-exec-env-'))
    );
    projectDir = path.join(rootDir, 'project');
    await realFs.mkdir(projectDir);
    simulatorDotenvPath = getSimulatorEnvFilePath(projectDir);
    await writeSessionFileAsync(simulatorDotenvPath, READY_AGENT_DEVICE_SESSION);
    jest.mocked(fs.readFile).mockImplementation(jest.requireActual('fs-extra').readFile);
  });

  afterEach(async () => {
    process.env = previousEnv;
    await realFs.rm(rootDir, { recursive: true, force: true });
    jest.resetAllMocks();
  });

  async function writeSessionFileAsync(filePath: string, content: string): Promise<void> {
    await realFs.writeFile(filePath, SIMULATOR_DOTENV_FILE_HEADER + content);
  }

  async function createWorkspaceRootAsync(): Promise<void> {
    await realFs.writeFile(
      path.join(rootDir, 'package.json'),
      JSON.stringify({ name: 'root', workspaces: ['apps/*', 'packages/*'] })
    );
  }

  async function createPackageAsync(dir: string, session?: string): Promise<string> {
    const packageDir = path.join(rootDir, dir);
    await realFs.mkdir(packageDir, { recursive: true });
    await realFs.writeFile(path.join(packageDir, 'package.json'), '{}');
    if (session !== undefined) {
      await writeSessionFileAsync(getSimulatorEnvFilePath(packageDir), session);
    }
    return packageDir;
  }

  it('loads the ready session over values that are already set', async () => {
    process.env[EAS_SIMULATOR_SESSION_ID] = 'stale-session';
    process.env.AGENT_DEVICE_DAEMON_BASE_URL = 'https://stale.example.com';

    await loadSimulatorExecEnvAsync(projectDir);

    expect(process.env[EAS_SIMULATOR_SESSION_ID]).toBe('session-123');
    expect(process.env.AGENT_DEVICE_DAEMON_BASE_URL).toBe('https://agent.example.com');
    expect(process.env.AGENT_DEVICE_DAEMON_AUTH_TOKEN).toBe('token-123');
  });

  it('applies the session after the project env files', async () => {
    // The project env files must not add connection variables that the session does not have.
    await realFs.writeFile(
      path.join(projectDir, '.env'),
      'AGENT_DEVICE_DAEMON_BASE_URL=https://from-project-env.example.com\n' +
        'EAS_SIMULATOR_EXEC_ENV_TEST_PROJECT_VALUE=from-project-env\n'
    );
    await writeSessionFileAsync(
      simulatorDotenvPath,
      `ARGENT_TOOLS_URL='https://argent.example.com'\n${EAS_SIMULATOR_SESSION_ID}='session-123'\n`
    );

    await loadSimulatorExecEnvAsync(projectDir);

    expect(process.env.EAS_SIMULATOR_EXEC_ENV_TEST_PROJECT_VALUE).toBe('from-project-env');
    expect(process.env.ARGENT_TOOLS_URL).toBe('https://argent.example.com');
    expect(process.env.AGENT_DEVICE_DAEMON_BASE_URL).toBeUndefined();
  });

  it('keeps already set values for variables that are not session variables', async () => {
    await writeSessionFileAsync(
      simulatorDotenvPath,
      READY_AGENT_DEVICE_SESSION +
        "EAS_SIMULATOR_EXEC_ENV_TEST_SET='from-file'\n" +
        "EAS_SIMULATOR_EXEC_ENV_TEST_UNSET='from-file'\n"
    );
    process.env.EAS_SIMULATOR_EXEC_ENV_TEST_SET = 'from-shell';

    await loadSimulatorExecEnvAsync(projectDir);

    expect(process.env.EAS_SIMULATOR_EXEC_ENV_TEST_SET).toBe('from-shell');
    expect(process.env.EAS_SIMULATOR_EXEC_ENV_TEST_UNSET).toBe('from-file');
  });

  it('loads the session it checked when the file changes after the check', async () => {
    // A concurrent `eas simulator:start --force` replaces the session immediately after this
    // command reads the file.
    jest.mocked(fs.readFile).mockImplementation((async (filePath: string, encoding: string) => {
      const content = await realFs.readFile(filePath, encoding as BufferEncoding);
      await writeSessionFileAsync(
        filePath,
        `ARGENT_TOOLS_URL='https://argent.example.com'\n${EAS_SIMULATOR_SESSION_ID}='session-456'\n`
      );
      return content;
    }) as any);

    await loadSimulatorExecEnvAsync(projectDir);

    expect(process.env[EAS_SIMULATOR_SESSION_ID]).toBe('session-123');
    expect(process.env.AGENT_DEVICE_DAEMON_BASE_URL).toBe('https://agent.example.com');
    expect(process.env.AGENT_DEVICE_DAEMON_AUTH_TOKEN).toBe('token-123');
    expect(process.env.ARGENT_TOOLS_URL).toBeUndefined();
  });

  it('removes a starting status that is already set when the session is ready', async () => {
    process.env[EAS_SIMULATOR_SESSION_STATUS] = 'starting';

    await loadSimulatorExecEnvAsync(projectDir);

    expect(process.env[EAS_SIMULATOR_SESSION_STATUS]).toBeUndefined();
  });

  it('loads a ready session of another type without the variables of an older session', async () => {
    process.env.AGENT_DEVICE_DAEMON_BASE_URL = 'https://stale.example.com';
    await writeSessionFileAsync(
      simulatorDotenvPath,
      `ARGENT_TOOLS_URL='https://argent.example.com'\n${EAS_SIMULATOR_SESSION_ID}='session-123'\n`
    );

    await loadSimulatorExecEnvAsync(projectDir);

    expect(process.env.ARGENT_TOOLS_URL).toBe('https://argent.example.com');
    expect(process.env.AGENT_DEVICE_DAEMON_BASE_URL).toBeUndefined();
  });

  it('throws when the simulator dotenv file is missing', async () => {
    await realFs.rm(simulatorDotenvPath);
    // Values exported in the shell must not stand in for the missing session file.
    process.env[EAS_SIMULATOR_SESSION_ID] = 'stale-session';
    process.env.AGENT_DEVICE_DAEMON_BASE_URL = 'https://stale.example.com';

    const error = await loadSimulatorExecEnvAsync(projectDir).catch(err => err);

    expect(error.message).toContain(`No simulator session found in ${simulatorDotenvPath}.`);
    expect(error.message).toContain('`--out-config-type env`');
    expect(error.message).toContain('export the variables that `eas simulator:start` printed');
    expect(error.message).not.toContain('has a simulator session');
  });

  it('names a session file in a parent directory when the project has none', async () => {
    const childProjectDir = path.join(projectDir, 'app');
    await realFs.mkdir(childProjectDir);

    const error = await loadSimulatorExecEnvAsync(childProjectDir).catch(err => err);

    expect(error.message).toContain(
      `No simulator session found in ${getSimulatorEnvFilePath(childProjectDir)}.`
    );
    expect(error.message).toContain(
      `${simulatorDotenvPath} has a simulator session. To use it, run \`cd '${projectDir}'\`, then run this command again.`
    );
  });

  it.each([
    ['the workspace root', '.'],
    ['another package', 'packages/ui'],
  ])('names the apps with a session when it runs from %s', async (_name, from) => {
    await createWorkspaceRootAsync();
    await createPackageAsync('packages/ui');
    const firstApp = await createPackageAsync('apps/first app', READY_AGENT_DEVICE_SESSION);
    const secondApp = await createPackageAsync('apps/second', READY_AGENT_DEVICE_SESSION);
    const stoppedApp = await createPackageAsync('apps/stopped', '');
    const dependency = await createPackageAsync('node_modules/dep', READY_AGENT_DEVICE_SESSION);

    const error = await loadSimulatorExecEnvAsync(path.join(rootDir, from)).catch(err => err);

    for (const app of [firstApp, secondApp]) {
      expect(error.message).toContain(
        `${getSimulatorEnvFilePath(app)} has a simulator session. To use it, run \`cd '${app}'\`, then run this command again.`
      );
    }
    expect(error.message).not.toContain(stoppedApp);
    expect(error.message).not.toContain(dependency);
  });

  it('names an app with a session when a parent directory also has one', async () => {
    await realFs.rm(simulatorDotenvPath);
    await createWorkspaceRootAsync();
    await writeSessionFileAsync(getSimulatorEnvFilePath(rootDir), READY_AGENT_DEVICE_SESSION);
    const app = await createPackageAsync('apps/app', READY_AGENT_DEVICE_SESSION);
    const from = await createPackageAsync('packages/ui');

    const error = await loadSimulatorExecEnvAsync(from).catch(err => err);

    expect(error.message.match(/^.* has a simulator session/gm)).toEqual([
      `${getSimulatorEnvFilePath(rootDir)} has a simulator session`,
      `${getSimulatorEnvFilePath(app)} has a simulator session`,
    ]);
  });

  it('names the other apps when a session file is not readable', async () => {
    await createWorkspaceRootAsync();
    const app = await createPackageAsync('apps/app', READY_AGENT_DEVICE_SESSION);
    const lockedApp = await createPackageAsync('apps/locked', READY_AGENT_DEVICE_SESSION);
    jest.mocked(fs.readFile).mockImplementation((async (filePath: string, encoding: string) => {
      if (filePath === getSimulatorEnvFilePath(lockedApp)) {
        throw Object.assign(new Error('EACCES: permission denied'), { code: 'EACCES' });
      }
      return await realFs.readFile(filePath, encoding as BufferEncoding);
    }) as any);

    const error = await loadSimulatorExecEnvAsync(rootDir).catch(err => err);

    expect(error.message).toContain(
      `No simulator session found in ${getSimulatorEnvFilePath(rootDir)}.`
    );
    expect(error.message).toContain(`${getSimulatorEnvFilePath(app)} has a simulator session`);
    expect(error.message).not.toContain(lockedApp);
  });

  it('keeps the error when the workspace search fails', async () => {
    await createWorkspaceRootAsync();
    jest.doMock('fast-glob', () => jest.fn().mockRejectedValue(new Error('search failed')));

    try {
      await expect(loadSimulatorExecEnvAsync(rootDir)).rejects.toThrow(
        `No simulator session found in ${getSimulatorEnvFilePath(rootDir)}.`
      );
    } finally {
      jest.dontMock('fast-glob');
    }
  });

  it('does not search below a project that is not in a workspace', async () => {
    await createPackageAsync('.');

    const error = await loadSimulatorExecEnvAsync(rootDir).catch(err => err);

    expect(error.message).not.toContain('has a simulator session');
  });

  it('quotes the directory so that a shell does not expand it', async () => {
    await createWorkspaceRootAsync();
    const app = await createPackageAsync("apps/it's $(app)", READY_AGENT_DEVICE_SESSION);

    const error = await loadSimulatorExecEnvAsync(rootDir).catch(err => err);

    expect(error.message).toContain(`run \`cd '${path.dirname(app)}/it'\\''s $(app)'\``);
  });

  it('throws when the session was stopped', async () => {
    // `eas simulator:stop` leaves only the header in the file.
    await writeSessionFileAsync(simulatorDotenvPath, '');

    await expect(loadSimulatorExecEnvAsync(projectDir)).rejects.toThrow(
      `No simulator session found in ${simulatorDotenvPath}.`
    );
  });

  it('throws while the session is starting', async () => {
    // `eas simulator:start` writes only the status and the session ID until the session is ready.
    await writeSessionFileAsync(
      simulatorDotenvPath,
      `${EAS_SIMULATOR_SESSION_STATUS}='starting'\n${EAS_SIMULATOR_SESSION_ID}='session-123'\n`
    );

    const error = await loadSimulatorExecEnvAsync(projectDir).catch(err => err);

    expect(error.message).toContain(
      `Simulator session session-123 in ${simulatorDotenvPath} is still starting.`
    );
    expect(error.message).toContain('run `eas simulator:stop` to stop this session');
    expect(process.env[EAS_SIMULATOR_SESSION_ID]).toBeUndefined();
  });

  it('rethrows when the simulator dotenv file cannot be read', async () => {
    const err = Object.assign(new Error('permission denied'), { code: 'EACCES' });
    jest.mocked(fs.readFile).mockRejectedValue(err as never);

    await expect(loadSimulatorExecEnvAsync(projectDir)).rejects.toThrow('permission denied');
  });
});

describe(writeSimulatorEnvAsync, () => {
  const projectDir = '/test/project';
  const simulatorDotenvPath = getSimulatorEnvFilePath(projectDir);

  beforeEach(() => {
    jest.clearAllMocks();
    jest.mocked(fs.writeFile).mockResolvedValue(undefined as never);
  });

  it('writes the simulator dotenv file with the header and environment variables', async () => {
    await writeSimulatorEnvAsync(projectDir, {
      AGENT_DEVICE_DAEMON_BASE_URL: 'https://agent.example.com',
      AGENT_DEVICE_DAEMON_AUTH_TOKEN: 'token-123',
      [EAS_SIMULATOR_SESSION_ID]: 'session-123',
    });

    expect(fs.writeFile).toHaveBeenCalledWith(
      simulatorDotenvPath,
      SIMULATOR_DOTENV_FILE_HEADER +
        "AGENT_DEVICE_DAEMON_BASE_URL='https://agent.example.com'\n" +
        "AGENT_DEVICE_DAEMON_AUTH_TOKEN='token-123'\n" +
        `${EAS_SIMULATOR_SESSION_ID}='session-123'\n`
    );
  });

  it('preserves serialized Appium capabilities as one dotenv value', async () => {
    const capabilities = JSON.stringify({
      platformName: 'iOS',
      note: `It's important to preserve "quotes" and \\slashes`,
    });

    await writeSimulatorEnvAsync(projectDir, { APPIUM_CAPS: capabilities });

    const writtenContent = jest.mocked(fs.writeFile).mock.calls[0][1];
    expect(parseDotenv(String(writtenContent)).APPIUM_CAPS).toBe(capabilities);
  });
});
