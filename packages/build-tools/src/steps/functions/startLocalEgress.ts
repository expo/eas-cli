import { type bunyan } from '@expo/logger';
import { BuildFunction, BuildRuntimePlatform } from '@expo/steps';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

import { startAndroidLocalEgressAsync } from '../utils/androidLocalEgress';
import {
  CHISEL_VERSION,
  LOCAL_EGRESS_HANDOFF_PATH,
  LOCAL_EGRESS_PROXY_PORT,
  configureSystemProxyAsync,
  createChiselAuthfileContents,
  downloadChiselAsync,
  generateEgressCredentials,
  registerLocalEgressResources,
  startChiselServerAsync,
  stopLocalEgressResourcesAsync,
  writeLocalEgressHandoffAsync,
} from '../utils/localEgress';
import { stopLocalEgressGuardRelaysAsync } from '../utils/localEgressEvents';
import {
  type DetachedProcessHandle,
  type NgrokTunnelHandle,
  findAvailablePortAsync,
  getNgrokAuthtokenOrThrow,
  getNgrokTunnelDomainOrThrow,
  omitNgrokAuthtoken,
  startNgrokTunnelAsync,
} from '../utils/remoteDeviceRunSession';

/**
 * The downloader and ngrok SDK do not accept an AbortSignal. Stop awaiting them
 * on cancellation, while retaining handlers that dispose any eventual result.
 */
function awaitLocalEgressAcquisitionAsync<T>(
  pending: Promise<T>,
  signal: AbortSignal,
  disposeAbandonedAsync: (result?: T) => Promise<void>,
  logger: bunyan
): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    let abandoned = false;
    const abort = (): void => {
      signal.removeEventListener('abort', abort);
      abandoned = true;
      reject(signal.reason);
    };
    signal.addEventListener('abort', abort, { once: true });
    if (signal.aborted) {
      abort();
    }
    void pending
      .then(
        async result => {
          signal.removeEventListener('abort', abort);
          if (abandoned) {
            await disposeAbandonedAsync(result);
          } else {
            resolve(result);
          }
        },
        async error => {
          signal.removeEventListener('abort', abort);
          if (abandoned) {
            await disposeAbandonedAsync();
          } else {
            reject(error);
          }
        }
      )
      .catch(err =>
        logger.warn({ err }, 'Could not release a cancelled local egress acquisition.')
      );
  });
}

/**
 * Points the device host's system HTTP(S) proxy at the EAS CLI's egress client.
 * Run before job app actions. CFNetwork follows the system proxy on an already
 * booted Simulator; existing clients may retain previous proxy settings.
 * Simulator startup also sets launchd's proxy variables for newly launched
 * gRPC/libcurl clients and enables the guard for covered external connections.
 * On Linux it starts the Android emulator relay and fence instead; see
 * androidLocalEgress.ts. The shared session cleanup releases the resources
 * started here when the session ends, with a job finalizer as a fallback.
 */
export function createStartLocalEgressBuildFunction(): BuildFunction {
  return new BuildFunction({
    namespace: 'eas',
    id: 'start_local_egress',
    name: 'Start local egress',
    __metricsId: 'eas/start_local_egress',
    supportedRuntimePlatforms: [BuildRuntimePlatform.DARWIN, BuildRuntimePlatform.LINUX],
    fn: async ({ logger, global }, { env: stepEnv, signal }) => {
      const ngrokTunnelDomain = getNgrokTunnelDomainOrThrow(stepEnv);
      const ngrokAuthtoken = getNgrokAuthtokenOrThrow(stepEnv);
      const env = omitNgrokAuthtoken(stepEnv);
      const isAndroid = global?.runtimePlatform === BuildRuntimePlatform.LINUX;
      let workDir: string | undefined;
      let server: DetachedProcessHandle | undefined;
      let tunnel: NgrokTunnelHandle | undefined;
      let android: { stopAsync: () => Promise<void> } | undefined;
      let finishSetup!: () => void;
      const setupFinished = new Promise<void>(resolve => {
        finishSetup = resolve;
      });
      // Register before acquisition. Cancellation ends setup promptly; pending
      // SDK calls retain their own late-result disposal handlers.
      const lifetimeSignal = registerLocalEgressResources(async () => {
        await setupFinished;
        const results = await Promise.allSettled([
          Promise.resolve().then(() => stopLocalEgressGuardRelaysAsync(logger)),
          Promise.resolve().then(() => android?.stopAsync()),
          Promise.resolve().then(() => tunnel?.stopAsync()),
          Promise.resolve().then(() => server?.stopAsync()),
        ]);
        for (const result of results) {
          if (result.status === 'rejected') {
            logger.warn({ err: result.reason }, 'Could not stop a local egress resource.');
          }
        }
        await Promise.all([
          fs.promises.rm(LOCAL_EGRESS_HANDOFF_PATH, { force: true }),
          workDir ? fs.promises.rm(workDir, { recursive: true, force: true }) : undefined,
        ]);
      });
      const startupSignal = signal ? AbortSignal.any([signal, lifetimeSignal]) : lifetimeSignal;

      try {
        startupSignal.throwIfAborted();
        workDir = await fs.promises.mkdtemp(path.join(os.tmpdir(), 'eas-local-egress-'));
        startupSignal.throwIfAborted();
        logger.info(`Downloading the reverse tunnel server (chisel ${CHISEL_VERSION}).`);
        const downloadDir = workDir;
        const chiselPath = await awaitLocalEgressAcquisitionAsync(
          downloadChiselAsync({ destinationDir: downloadDir, logger }),
          startupSignal,
          async () => await fs.promises.rm(downloadDir, { recursive: true, force: true }),
          logger
        );
        startupSignal.throwIfAborted();

        const credentials = generateEgressCredentials();
        const authfilePath = path.join(workDir, 'authfile.json');
        await fs.promises.writeFile(
          authfilePath,
          createChiselAuthfileContents({ ...credentials, port: LOCAL_EGRESS_PROXY_PORT }),
          { encoding: 'utf8', mode: 0o600 }
        );
        startupSignal.throwIfAborted();

        const controlPort = await findAvailablePortAsync();
        startupSignal.throwIfAborted();
        logger.info(`Starting the reverse tunnel server on 127.0.0.1:${controlPort}.`);
        const started = await startChiselServerAsync({
          chiselPath,
          controlPort,
          authfilePath,
          env,
          logger,
          signal: startupSignal,
        });
        server = started.process;
        startupSignal.throwIfAborted();
        tunnel = await awaitLocalEgressAcquisitionAsync(
          startNgrokTunnelAsync({
            port: controlPort,
            subdomainPrefix: 'egress',
            baseDomain: ngrokTunnelDomain,
            authtoken: ngrokAuthtoken,
            logger,
            signal: startupSignal,
          }),
          startupSignal,
          async listener => await listener?.stopAsync(),
          logger
        );
        startupSignal.throwIfAborted();

        if (isAndroid) {
          if (server.pid === undefined) {
            throw new Error('The reverse tunnel server has no process id.');
          }
          android = await startAndroidLocalEgressAsync({
            env,
            logger,
            workDir,
            chiselPid: server.pid,
            proxyPort: LOCAL_EGRESS_PROXY_PORT,
            controlPort,
          });
          startupSignal.throwIfAborted();
          await writeLocalEgressHandoffAsync({
            url: tunnel.url,
            token: credentials.password,
            fingerprint: started.fingerprint,
            port: LOCAL_EGRESS_PROXY_PORT,
            platform: 'android',
          });
          startupSignal.throwIfAborted();
          logger.info(
            "Local egress is configured for the Android emulator. Its TCP traffic goes through the emulator's " +
              'proxy and fails until the EAS CLI egress client connects, then exits from that machine. ' +
              'Traffic that cannot use the tunnel, such as UDP, is refused and reported here.'
          );
          return;
        }

        const { service } = await configureSystemProxyAsync({
          env,
          logger,
          port: LOCAL_EGRESS_PROXY_PORT,
          signal: startupSignal,
        });
        startupSignal.throwIfAborted();
        await writeLocalEgressHandoffAsync({
          url: tunnel.url,
          token: credentials.password,
          fingerprint: started.fingerprint,
          port: LOCAL_EGRESS_PROXY_PORT,
        });
        startupSignal.throwIfAborted();
        logger.info(
          `Local egress is configured on network service "${service}". HTTP(S) and WebSocket ` +
            'requests that honor the system proxy (WebKit, URLSession and other CFNetwork clients) ' +
            'fail until the EAS CLI egress client connects, then exit from that machine. Once the ' +
            'Simulator boots, proxy environment variables are set inside it for clients that read ' +
            'them (gRPC, libcurl). Serve-sim blocks new external attempts that bypass these proxies; ' +
            'existing connections stay open. Per-destination iOS refusal logs are not currently available.'
        );
      } catch (error) {
        finishSetup();
        await stopLocalEgressResourcesAsync(logger);
        throw error;
      } finally {
        finishSetup();
      }
    },
  });
}
