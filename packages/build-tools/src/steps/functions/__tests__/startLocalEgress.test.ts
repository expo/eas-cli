import { type bunyan } from '@expo/logger';
import { BuildRuntimePlatform, type BuildStepContext } from '@expo/steps';
import fs from 'node:fs';

import {
  startAndroidLocalEgressAsync,
  startLocalEgressRelayAsync,
} from '../../utils/androidLocalEgress';
import {
  LOCAL_EGRESS_HANDOFF_PATH,
  configureSystemProxyAsync,
  downloadChiselAsync,
  startChiselServerAsync,
  stopLocalEgressResourcesAsync,
  writeLocalEgressHandoffAsync,
} from '../../utils/localEgress';
import { findAvailablePortAsync, startNgrokTunnelAsync } from '../../utils/remoteDeviceRunSession';
import { createStartLocalEgressBuildFunction } from '../startLocalEgress';

jest.mock('../../utils/localEgress', () => ({
  ...jest.requireActual('../../utils/localEgress'),
  configureSystemProxyAsync: jest.fn(),
  downloadChiselAsync: jest.fn(),
  startChiselServerAsync: jest.fn(),
  writeLocalEgressHandoffAsync: jest.fn(),
}));
jest.mock('../../utils/androidLocalEgress', () => ({
  startAndroidLocalEgressAsync: jest.fn(),
  startLocalEgressRelayAsync: jest.fn(),
}));
jest.mock('../../utils/localEgressGuard', () => ({
  stopLocalEgressGuardRelaysAsync: jest.fn().mockResolvedValue(undefined),
}));
jest.mock('../../utils/remoteDeviceRunSession', () => ({
  findAvailablePortAsync: jest.fn(),
  startNgrokTunnelAsync: jest.fn(),
  getNgrokAuthtokenOrThrow: () => 'ngrok-token',
  getNgrokTunnelDomainOrThrow: () => 'example.com',
  omitNgrokAuthtoken: jest.requireActual('../../utils/remoteDeviceRunSession').omitNgrokAuthtoken,
}));

const logger = { info: jest.fn(), warn: jest.fn() } as unknown as bunyan;
const server = {
  pid: 12345,
  getOutput: () => '',
  getExitError: () => undefined,
  stopAsync: jest.fn(),
};
const tunnel = {
  url: 'https://egress.example.com',
  subdomainId: 'egress-id',
  stopAsync: jest.fn(),
};

async function start(signal?: AbortSignal): Promise<void> {
  await createStartLocalEgressBuildFunction().fn!({ logger } as BuildStepContext, {
    env: {},
    inputs: {},
    outputs: {},
    signal,
  });
}

async function startOn(runtimePlatform: BuildRuntimePlatform, useAim = false): Promise<void> {
  await createStartLocalEgressBuildFunction().fn!(
    { logger, global: { runtimePlatform } } as unknown as BuildStepContext,
    {
      env: {},
      inputs: { use_aim: { value: useAim } },
      outputs: {},
    } as any
  );
}

describe('local egress platforms', () => {
  const androidStop = jest.fn();

  beforeEach(() => {
    jest.clearAllMocks();
    jest.spyOn(fs.promises, 'mkdtemp').mockResolvedValue('/tmp/egress-acquisition-test');
    jest.spyOn(fs.promises, 'writeFile').mockResolvedValue(undefined);
    jest.spyOn(fs.promises, 'rm').mockResolvedValue(undefined);
    server.stopAsync.mockResolvedValue(undefined);
    tunnel.stopAsync.mockResolvedValue(undefined);
    androidStop.mockResolvedValue(undefined);
    jest.mocked(findAvailablePortAsync).mockResolvedValue(52001);
    jest.mocked(downloadChiselAsync).mockResolvedValue('/tmp/egress-acquisition-test/chisel');
    jest.mocked(startChiselServerAsync).mockResolvedValue({ process: server, fingerprint: 'key=' });
    jest.mocked(startNgrokTunnelAsync).mockResolvedValue(tunnel);
    jest.mocked(configureSystemProxyAsync).mockResolvedValue({ service: 'Ethernet' });
    jest.mocked(writeLocalEgressHandoffAsync).mockResolvedValue(undefined);
    jest.mocked(startAndroidLocalEgressAsync).mockResolvedValue({ stopAsync: androidStop });
  });

  afterEach(async () => {
    await stopLocalEgressResourcesAsync(logger);
    jest.restoreAllMocks();
  });

  it('sets the macOS system proxy and writes the same handoff as before', async () => {
    await startOn(BuildRuntimePlatform.DARWIN);
    expect(configureSystemProxyAsync).toHaveBeenCalled();
    expect(startAndroidLocalEgressAsync).not.toHaveBeenCalled();
    expect(writeLocalEgressHandoffAsync).toHaveBeenCalledWith({
      url: tunnel.url,
      token: expect.any(String),
      fingerprint: 'key=',
      port: 8899,
    });
  });

  it('starts the Android relay and fence on Linux instead of the system proxy', async () => {
    await startOn(BuildRuntimePlatform.LINUX);
    expect(configureSystemProxyAsync).not.toHaveBeenCalled();
    expect(startAndroidLocalEgressAsync).toHaveBeenCalledWith(
      expect.objectContaining({
        chiselPid: server.pid,
        proxyPort: 8899,
        controlPort: 52001,
        workDir: '/tmp/egress-acquisition-test',
      })
    );
    expect(writeLocalEgressHandoffAsync).toHaveBeenCalledWith(
      expect.objectContaining({ platform: 'android' })
    );
    await stopLocalEgressResourcesAsync(logger);
    expect(androidStop).toHaveBeenCalledTimes(1);
    expect(server.stopAsync).toHaveBeenCalledTimes(1);
  });

  it('releases the tunnel when the Android fence cannot start', async () => {
    jest.mocked(startAndroidLocalEgressAsync).mockRejectedValue(new Error('nft failed'));
    await expect(startOn(BuildRuntimePlatform.LINUX)).rejects.toThrow('nft failed');
    expect(server.stopAsync).toHaveBeenCalledTimes(1);
    expect(tunnel.stopAsync).toHaveBeenCalledTimes(1);
    expect(writeLocalEgressHandoffAsync).not.toHaveBeenCalled();
  });

  it('starts only the AIM relay on macOS and releases it with the tunnel', async () => {
    const relay = { port: 8898, setLogger: jest.fn(), stopAsync: jest.fn() };
    jest.mocked(startLocalEgressRelayAsync).mockResolvedValue(relay);
    await startOn(BuildRuntimePlatform.DARWIN, true);
    expect(startLocalEgressRelayAsync).toHaveBeenCalledWith({
      upstreamPort: 8899,
      logger,
      unwrapEmulatorConnect: false,
    });
    expect(writeLocalEgressHandoffAsync).toHaveBeenCalledWith(
      expect.objectContaining({ platform: 'android', runtime: 'aim', port: 8899 })
    );
    expect(startAndroidLocalEgressAsync).not.toHaveBeenCalled();
    expect(configureSystemProxyAsync).not.toHaveBeenCalled();
    await stopLocalEgressResourcesAsync(logger);
    expect(relay.stopAsync).toHaveBeenCalledTimes(1);
    expect(server.stopAsync).toHaveBeenCalledTimes(1);
    expect(tunnel.stopAsync).toHaveBeenCalledTimes(1);
  });

  it('rejects AIM on Linux before acquiring egress resources', async () => {
    await expect(startOn(BuildRuntimePlatform.LINUX, true)).rejects.toThrow(
      'requires a macOS worker'
    );
    expect(downloadChiselAsync).not.toHaveBeenCalled();
  });
});

describe('local egress acquisition', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    jest.spyOn(fs.promises, 'mkdtemp').mockResolvedValue('/tmp/egress-acquisition-test');
    jest.spyOn(fs.promises, 'writeFile').mockResolvedValue(undefined);
    jest.spyOn(fs.promises, 'rm').mockResolvedValue(undefined);
    server.stopAsync.mockResolvedValue(undefined);
    tunnel.stopAsync.mockResolvedValue(undefined);
    jest.mocked(findAvailablePortAsync).mockResolvedValue(52001);
    jest.mocked(downloadChiselAsync).mockResolvedValue('/tmp/egress-acquisition-test/chisel');
    jest.mocked(startChiselServerAsync).mockResolvedValue({ process: server, fingerprint: 'key=' });
    jest.mocked(startNgrokTunnelAsync).mockResolvedValue(tunnel);
    jest.mocked(configureSystemProxyAsync).mockResolvedValue({ service: 'Ethernet' });
    jest.mocked(writeLocalEgressHandoffAsync).mockResolvedValue(undefined);
  });

  afterEach(async () => {
    await stopLocalEgressResourcesAsync(logger);
    jest.restoreAllMocks();
  });

  it('stops the detached server and removes credentials when ngrok acquisition fails', async () => {
    jest.mocked(startNgrokTunnelAsync).mockRejectedValue(new Error('listener quota'));
    await expect(start()).rejects.toThrow('listener quota');
    expect(server.stopAsync).toHaveBeenCalledTimes(1);
    expect(configureSystemProxyAsync).not.toHaveBeenCalled();
    expect(fs.promises.rm).toHaveBeenCalledWith('/tmp/egress-acquisition-test', {
      recursive: true,
      force: true,
    });
  });

  it('attempts every release even when one resource cannot stop', async () => {
    await start();
    tunnel.stopAsync.mockRejectedValue(new Error('ngrok close failed'));
    await stopLocalEgressResourcesAsync(logger);
    expect(server.stopAsync).toHaveBeenCalledTimes(1);
    expect(fs.promises.rm).toHaveBeenCalledWith(LOCAL_EGRESS_HANDOFF_PATH, { force: true });
    expect(logger.warn).toHaveBeenCalledWith(
      expect.objectContaining({ err: expect.any(Error) }),
      'Could not stop a local egress resource.'
    );
  });

  it.each([false, true])(
    'disposes late listeners without delaying cleanup (close fails: %s)',
    async closeFails => {
      let finishTunnel!: (value: typeof tunnel) => void;
      jest.mocked(startNgrokTunnelAsync).mockImplementation(
        () =>
          new Promise(resolve => {
            finishTunnel = resolve;
          })
      );
      const started = start();
      const rejected = expect(started).rejects.toThrow();
      await new Promise(resolve => setImmediate(resolve));
      expect(startNgrokTunnelAsync).toHaveBeenCalledTimes(1);
      const stopped = stopLocalEgressResourcesAsync(logger);
      await Promise.all([stopped, rejected]);
      expect(server.stopAsync).toHaveBeenCalledTimes(1);
      expect(tunnel.stopAsync).not.toHaveBeenCalled();
      if (closeFails) {
        tunnel.stopAsync.mockRejectedValue(new Error('late close failed'));
      }
      finishTunnel(tunnel);
      await new Promise(resolve => setImmediate(resolve));
      if (closeFails) {
        expect(logger.warn).toHaveBeenCalledWith(
          expect.objectContaining({ err: expect.any(Error) }),
          'Could not release a cancelled local egress acquisition.'
        );
      }
      expect(tunnel.stopAsync).toHaveBeenCalledTimes(1);
      expect(configureSystemProxyAsync).not.toHaveBeenCalled();
      expect(writeLocalEgressHandoffAsync).not.toHaveBeenCalled();
    }
  );

  it.each(['job', 'step'])('finishes %s cancellation when ngrok never settles', async source => {
    jest.mocked(startNgrokTunnelAsync).mockReturnValue(new Promise(() => {}));
    const controller = new AbortController();
    const started = start(controller.signal);
    const rejected = expect(started).rejects.toThrow();
    await new Promise(resolve => setImmediate(resolve));
    expect(startNgrokTunnelAsync).toHaveBeenCalledTimes(1);
    if (source === 'step') {
      controller.abort(new Error('cancelled'));
    }
    const stopped = source === 'job' ? stopLocalEgressResourcesAsync(logger) : Promise.resolve();
    const outcome = await Promise.race([
      Promise.all([stopped, rejected]).then(() => 'stopped'),
      new Promise(resolve => setImmediate(() => resolve('still waiting'))),
    ]);
    expect(outcome).toBe('stopped');
    expect(server.stopAsync).toHaveBeenCalledTimes(1);
    expect(configureSystemProxyAsync).not.toHaveBeenCalled();
    expect(writeLocalEgressHandoffAsync).not.toHaveBeenCalled();
  });

  it('handles ngrok rejection after finalization without an unhandled rejection', async () => {
    let rejectTunnel!: (error: Error) => void;
    jest.mocked(startNgrokTunnelAsync).mockReturnValue(
      new Promise((_resolve, reject) => {
        rejectTunnel = reject;
      })
    );
    const started = start();
    const rejected = expect(started).rejects.toThrow();
    await new Promise(resolve => setImmediate(resolve));
    await Promise.all([stopLocalEgressResourcesAsync(logger), rejected]);
    rejectTunnel(new Error('late connection failure'));
    await new Promise(resolve => setImmediate(resolve));
    expect(server.stopAsync).toHaveBeenCalledTimes(1);
    expect(configureSystemProxyAsync).not.toHaveBeenCalled();
  });

  it('does not launch a server after a download finishes following cancellation', async () => {
    let finishDownload!: (value: string) => void;
    jest.mocked(downloadChiselAsync).mockImplementation(
      () =>
        new Promise(resolve => {
          finishDownload = resolve;
        })
    );
    const controller = new AbortController();
    const started = start(controller.signal);
    const rejected = expect(started).rejects.toThrow('cancelled');
    await new Promise(resolve => setImmediate(resolve));
    controller.abort(new Error('cancelled'));
    await rejected;
    finishDownload('/tmp/chisel');
    await new Promise(resolve => setImmediate(resolve));
    expect(startChiselServerAsync).not.toHaveBeenCalled();
    expect(
      jest
        .mocked(fs.promises.rm)
        .mock.calls.filter(([target]) => target === '/tmp/egress-acquisition-test')
    ).toHaveLength(2);
    expect(fs.promises.rm).toHaveBeenCalledWith('/tmp/egress-acquisition-test', {
      recursive: true,
      force: true,
    });
  });
});
