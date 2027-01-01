import * as fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';

import {
  AGENT_DEVICE_CONFIG,
  AGENT_DEVICE_SESSION,
  EAS_SIMULATOR_LOCAL_PLATFORM,
  EAS_SIMULATOR_SESSION_ID,
  getSimulatorEnvFilePath,
  loadSimulatorEnvAsync,
  writeSimulatorEnvAsync,
} from '../../env';
import {
  LocalSimulatorSession,
  assertRemoteSimulatorSessionId,
  findLocalSimulatorSessionAsync,
  getAgentDeviceConfigPath,
  readLocalSimulatorSessionAsync,
  writeAgentDeviceConfigAsync,
  writeLocalSimulatorSessionEnvAsync,
} from '../session';

describe('local simulator session', () => {
  let projectDir: string;
  const savedEnv = { ...process.env };

  beforeEach(async () => {
    projectDir = await fs.mkdtemp(path.join(os.tmpdir(), 'eas-simulator-local-'));
  });

  afterEach(async () => {
    process.env = { ...savedEnv };
    await fs.rm(projectDir, { recursive: true, force: true });
  });

  function createSession(overrides: Partial<LocalSimulatorSession> = {}): LocalSimulatorSession {
    const id = 'local-0000';
    return {
      id,
      platform: 'ios',
      deviceId: '00000000-0000-0000-0000-000000000001',
      deviceName: 'iPhone 17',
      bootedByStart: true,
      appId: 'com.example.app',
      agentDeviceConfigPath: getAgentDeviceConfigPath(projectDir, id),
      ...overrides,
    };
  }

  it('reads back the session that it writes', async () => {
    const session = createSession();
    await writeLocalSimulatorSessionEnvAsync(projectDir, session);

    await expect(readLocalSimulatorSessionAsync(projectDir)).resolves.toEqual(session);
  });

  it('pins agent-device to the iOS Simulator UDID or the Android serial', async () => {
    const ios = createSession();
    await writeAgentDeviceConfigAsync(ios);
    expect(JSON.parse(await fs.readFile(ios.agentDeviceConfigPath, 'utf8'))).toEqual({
      devicePin: { platform: 'ios', udid: ios.deviceId },
    });

    const android = createSession({ platform: 'android', deviceId: 'emulator-5554' });
    await writeAgentDeviceConfigAsync(android);
    expect(JSON.parse(await fs.readFile(android.agentDeviceConfigPath, 'utf8'))).toEqual({
      devicePin: { platform: 'android', serial: 'emulator-5554' },
    });
  });

  it('returns null without a dotenv file or for a remote session', async () => {
    await expect(readLocalSimulatorSessionAsync(projectDir)).resolves.toBeNull();

    await writeSimulatorEnvAsync(projectDir, { [EAS_SIMULATOR_SESSION_ID]: 'session-123' });
    await expect(readLocalSimulatorSessionAsync(projectDir)).resolves.toBeNull();
  });

  it('fails for a local session without its device', async () => {
    await writeSimulatorEnvAsync(projectDir, {
      [EAS_SIMULATOR_SESSION_ID]: 'local-0000',
      [EAS_SIMULATOR_LOCAL_PLATFORM]: 'ios',
    });

    await expect(readLocalSimulatorSessionAsync(projectDir)).rejects.toThrow('is incomplete');
  });

  describe(findLocalSimulatorSessionAsync, () => {
    it('returns null for a remote --id', async () => {
      await writeLocalSimulatorSessionEnvAsync(projectDir, createSession());

      await expect(findLocalSimulatorSessionAsync(projectDir, 'session-123')).resolves.toBeNull();
    });

    it('returns the session for no --id or its own --id', async () => {
      const session = createSession();
      await writeLocalSimulatorSessionEnvAsync(projectDir, session);

      await expect(findLocalSimulatorSessionAsync(projectDir, undefined)).resolves.toEqual(session);
      await expect(findLocalSimulatorSessionAsync(projectDir, session.id)).resolves.toEqual(
        session
      );
    });

    it('fails for a local --id that is not the current session', async () => {
      await writeLocalSimulatorSessionEnvAsync(projectDir, createSession());

      await expect(findLocalSimulatorSessionAsync(projectDir, 'local-1111')).rejects.toThrow(
        'Only the current local session can be used'
      );
    });
  });

  it('refuses a local session ID where a remote session is needed', () => {
    expect(() => {
      assertRemoteSimulatorSessionId('local-0000', 'simulator:events');
    }).toThrow('needs a remote session');
    expect(() => {
      assertRemoteSimulatorSessionId('session-123', 'simulator:events');
    }).not.toThrow();
  });

  describe(loadSimulatorEnvAsync, () => {
    it('loads the local session and clears the remote agent-device connection', async () => {
      process.env.AGENT_DEVICE_DAEMON_BASE_URL = 'https://example.com';
      const session = createSession();
      await writeLocalSimulatorSessionEnvAsync(projectDir, session);

      await loadSimulatorEnvAsync(projectDir);

      expect(process.env.AGENT_DEVICE_DAEMON_BASE_URL).toBeUndefined();
      expect(process.env[AGENT_DEVICE_CONFIG]).toBe(session.agentDeviceConfigPath);
      expect(process.env[AGENT_DEVICE_SESSION]).toBe(`eas-simulator-${session.deviceId}`);
    });

    it('keeps the user agent-device session and clears local keys for a remote session', async () => {
      process.env[AGENT_DEVICE_SESSION] = 'my-agent';
      process.env[EAS_SIMULATOR_LOCAL_PLATFORM] = 'ios';
      await fs.writeFile(
        getSimulatorEnvFilePath(projectDir),
        `${EAS_SIMULATOR_SESSION_ID}='session-123'\nAGENT_DEVICE_DAEMON_BASE_URL='https://example.com'\n`
      );

      await loadSimulatorEnvAsync(projectDir);

      expect(process.env[AGENT_DEVICE_SESSION]).toBe('my-agent');
      expect(process.env[EAS_SIMULATOR_LOCAL_PLATFORM]).toBeUndefined();
      expect(process.env.AGENT_DEVICE_DAEMON_BASE_URL).toBe('https://example.com');
    });
  });
});
