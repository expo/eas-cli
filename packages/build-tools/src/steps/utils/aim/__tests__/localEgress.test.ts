import spawn from '@expo/turtle-spawn';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';

import { createMockLogger } from '../../../../__tests__/utils/logger';
import { startLocalEgressGuardRelayAsync } from '../../localEgressGuard';
import { configureAimEgressAsync, prepareAimEgressGuardAsync } from '../localEgress';

jest.mock('@expo/turtle-spawn');
jest.mock('../../localEgressGuard', () => ({
  ...jest.requireActual('../../localEgressGuard'),
  startLocalEgressGuardRelayAsync: jest.fn(),
}));
jest.unmock('node:fs/promises');

const logger = createMockLogger();
const signal = new AbortController().signal;
const directRefusal = 'eas-egress-guard\tlinux-run\t101\tconnect\tblocked\t192.0.2.1:443\t\n';
const loopbackRefusal = 'eas-egress-guard\tlinux-run\t102\tconnect\tblocked\t127.0.0.1:8899\t\n';

let bin: string;
let log: string;

function commandOutput(stdout: string): ReturnType<typeof spawn> {
  return Promise.resolve({ stdout }) as ReturnType<typeof spawn>;
}

beforeEach(async () => {
  jest.clearAllMocks();
  bin = await fs.mkdtemp(path.join(os.tmpdir(), 'aim-guard-test-'));
  log = path.join(bin, 'aim-egress.log');
  jest.mocked(spawn).mockImplementation(() => commandOutput(''));
});

afterEach(async () => {
  await fs.rm(bin, { recursive: true, force: true });
});

describe(prepareAimEgressGuardAsync, () => {
  beforeEach(async () => {
    await Promise.all(
      ['linux-run', 'aim-egress.dylib'].map(name => fs.writeFile(path.join(bin, name), ''))
    );
  });

  it('rejects a library with the common policy symbols and no AIM marker', async () => {
    jest.mocked(spawn).mockImplementation(binary => {
      if (binary === '/usr/bin/otool') {
        return commandOutput(
          'Load command 14\n  cmd LC_LOAD_DYLIB\n  name @loader_path/aim-egress.dylib (offset 24)\n'
        );
      }
      if (binary === '/usr/bin/nm') {
        return commandOutput(
          '00000000 T _eg_is_aim_proxy_peer\n00000000 T _eg_is_aim_reserved_bind\n'
        );
      }
      return commandOutput('');
    });
    await expect(prepareAimEgressGuardAsync({ bin, env: {}, signal })).rejects.toMatchObject({
      cause: expect.objectContaining({
        message: 'The AIM local egress library is missing the proxy-only guard.',
      }),
    });
  });

  it.each(['LC_LOAD_WEAK_DYLIB', 'LC_LOAD_DYLIB'])(
    'requires the strong dependency (%s)',
    async command => {
      jest.mocked(spawn).mockImplementation(binary => {
        if (binary === '/usr/bin/otool') {
          return commandOutput(
            `Load command 14\n   cmd ${command}\n  name @loader_path/aim-egress.dylib (offset 24)\n`
          );
        }
        if (binary === '/usr/bin/nm') {
          return commandOutput('00000000 T _eg_aim_proxy_only_guard_v1\n');
        }
        return commandOutput('');
      });

      const result = prepareAimEgressGuardAsync({ bin, env: {}, signal });
      if (command === 'LC_LOAD_WEAK_DYLIB') {
        await expect(result).rejects.toThrow('Could not verify the guarded AIM runtime');
        expect(startLocalEgressGuardRelayAsync).not.toHaveBeenCalled();
        return;
      }

      await result;
      expect(await fs.readFile(log, 'utf8')).toBe('');
      expect(startLocalEgressGuardRelayAsync).not.toHaveBeenCalled();
    }
  );
});

describe(configureAimEgressAsync, () => {
  const adb = '/sdk/platform-tools/adb';
  const serial = '127.0.0.1:5641';
  let relay: string;
  let setting: string;
  let directProbeEvent: string;
  let loopbackProbeEvent: string;

  const configure = (testSignal = signal) =>
    configureAimEgressAsync({
      adb,
      aimctl: path.join(bin, 'aimctl'),
      bin,
      data: path.join(bin, 'data'),
      serial,
      launchEnv: {},
      logger,
      signal: testSignal,
    });

  beforeEach(async () => {
    relay = 'HTTP/1.1 200 Connection Established\r\n\r\n';
    setting = '127.0.0.1:8898\n';
    directProbeEvent = directRefusal;
    loopbackProbeEvent = loopbackRefusal;
    await fs.writeFile(log, '');
    jest.mocked(spawn).mockImplementation((_binary, args) => {
      const command = args.at(-1);
      if (command?.includes('CONNECT')) {
        return commandOutput(relay);
      }
      if (command?.includes('nc -w 2')) {
        return fs
          .appendFile(log, command.includes('192.0.2.1') ? directProbeEvent : loopbackProbeEvent)
          .then(() => commandOutput('')) as ReturnType<typeof spawn>;
      }
      return commandOutput(command === 'settings get global http_proxy' ? setting : '');
    });
  });

  it('probes both guest entries and verifies the guest proxy on the shared loopback', async () => {
    await configure();
    expect(spawn).toHaveBeenCalledWith(
      path.join(bin, 'aimctl'),
      expect.arrayContaining(['shell', expect.stringContaining('127.0.0.1 8899')]),
      expect.anything()
    );
    expect(spawn).toHaveBeenCalledWith(
      adb,
      ['-s', serial, 'shell', expect.stringMatching(/CONNECT .*127\.0\.0\.1 8898/)],
      expect.anything()
    );
    expect(spawn).toHaveBeenCalledWith(
      adb,
      ['-s', serial, 'shell', 'settings put global http_proxy 127.0.0.1:8898'],
      expect.anything()
    );
    expect(startLocalEgressGuardRelayAsync).toHaveBeenCalledWith({
      logger,
      logPath: log,
      signal,
      dedupeByPid: true,
      skipLines: [directRefusal.slice(0, -1), loopbackRefusal.slice(0, -1)],
    });
    expect(
      jest.mocked(startLocalEgressGuardRelayAsync).mock.invocationCallOrder[0]
    ).toBeGreaterThan(jest.mocked(spawn).mock.invocationCallOrder.at(-1)!);
  });

  it('rejects a stale refusal for the first probe', async () => {
    await fs.writeFile(log, directRefusal);
    directProbeEvent = '';
    await expect(configure()).rejects.toThrow(
      'did not record refusing a connection to 192.0.2.1:443'
    );
    expect(spawn).toHaveBeenCalledTimes(1);
  });

  it('rejects a bind denial and a stale connect denial for the loopback probe', async () => {
    await fs.writeFile(log, loopbackRefusal);
    loopbackProbeEvent = loopbackRefusal.replace('\tconnect\t', '\tbind\t');
    await expect(configure()).rejects.toThrow(
      'did not record refusing a connection to 127.0.0.1:8899'
    );
    expect(spawn).toHaveBeenCalledTimes(2);
  });

  it('rejects a relay that does not answer the readiness request', async () => {
    relay = 'HTTP/1.1 503 Service Unavailable\r\n';
    await expect(configure()).rejects.toThrow('could not reach the local egress relay');
    expect(spawn).toHaveBeenCalledTimes(3);
  });

  it('rejects a global proxy that did not take effect', async () => {
    setting = 'null\n';
    await expect(configure()).rejects.toThrow('global HTTP proxy setting did not take effect');
  });

  it('retains the cause of a guest command failure', async () => {
    const cause = new Error('command timed out');
    jest.mocked(spawn).mockRejectedValueOnce(cause);
    await expect(configure()).rejects.toMatchObject({ errorCode: 'SERVER_ERROR', cause });
  });

  it('preserves the shutdown reason when a command fails on abort', async () => {
    const controller = new AbortController();
    const reason = new Error('session stopped');
    jest.mocked(spawn).mockImplementationOnce(() => {
      controller.abort(reason);
      throw new Error('execution aborted');
    });
    await expect(configure(controller.signal)).rejects.toBe(reason);
    expect(startLocalEgressGuardRelayAsync).not.toHaveBeenCalled();
  });
});
