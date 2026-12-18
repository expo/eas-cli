import { SystemError } from '@expo/eas-build-job';
import { type bunyan } from '@expo/logger';
import spawn from '@expo/turtle-spawn';
import fs from 'node:fs/promises';
import path from 'node:path';

import { LOCAL_EGRESS_READINESS_TARGET, LOCAL_EGRESS_RELAY_PORT } from '../androidLocalEgress';
import { LOCAL_EGRESS_PROXY_HOST, LOCAL_EGRESS_PROXY_PORT } from '../localEgress';
import { parseGuardLogLine, startLocalEgressGuardRelayAsync } from '../localEgressGuard';

const GUARD_LIBRARY = 'aim-egress.dylib';
const GUARD_LOG = 'aim-egress.log';
const COMMAND_TIMEOUT_MS = 8_000;

/** Require signed binaries and a strong dyld dependency before running any guest code. */
export async function prepareAimEgressGuardAsync({
  bin,
  env,
  signal,
}: {
  bin: string;
  env: NodeJS.ProcessEnv;
  signal: AbortSignal;
}): Promise<void> {
  const runtime = path.join(bin, 'linux-run');
  const library = path.join(bin, GUARD_LIBRARY);
  const log = path.join(bin, GUARD_LOG);
  const options = { env, signal, timeout: COMMAND_TIMEOUT_MS };
  try {
    for (const binary of [runtime, library]) {
      if (!(await fs.lstat(binary)).isFile()) {
        throw new Error('Expected a regular Mach-O file.');
      }
      await spawn('/usr/bin/codesign', ['--verify', '--strict', binary], options);
    }
    const { stdout } = await spawn('/usr/bin/otool', ['-l', runtime], options);
    const hasRequiredGuard = stdout
      .split(/^Load command \d+$/m)
      .some(
        entry =>
          /^\s*cmd LC_LOAD_DYLIB$/m.test(entry) &&
          /^\s*name @loader_path\/aim-egress\.dylib \(offset \d+\)$/m.test(entry)
      );
    if (!hasRequiredGuard) {
      throw new Error('The runner does not require the AIM local egress library.');
    }
    const { stdout: symbols } = await spawn('/usr/bin/nm', ['-gU', library], options);
    if (!/\bT _eg_aim_proxy_only_guard_v1$/m.test(symbols)) {
      throw new Error('The AIM local egress library is missing the proxy-only guard.');
    }
    await fs.writeFile(log, '', { flag: 'wx', mode: 0o600 });
    signal.throwIfAborted();
  } catch (error) {
    signal.throwIfAborted();
    throw new SystemError('Could not verify the guarded AIM runtime.', { cause: error });
  }
}

/**
 * Check the guard from Android's adbd shell and from aimctl's separate
 * guest entry point, which starts linux-run with the guest environment.
 */
export async function configureAimEgressAsync({
  adb,
  aimctl,
  bin,
  data,
  serial,
  launchEnv,
  logger,
  signal,
}: {
  adb: string;
  aimctl: string;
  bin: string;
  data: string;
  serial: string;
  launchEnv: NodeJS.ProcessEnv;
  logger: bunyan;
  signal: AbortSignal;
}): Promise<void> {
  const options = { env: launchEnv, signal, timeout: COMMAND_TIMEOUT_MS, stdio: 'pipe' as const };
  const shell = (command: string) => spawn(adb, ['-s', serial, 'shell', command], options);
  const proxy = `${LOCAL_EGRESS_PROXY_HOST}:${LOCAL_EGRESS_RELAY_PORT}`;
  const { host, port } = LOCAL_EGRESS_READINESS_TARGET;
  const guardLog = path.join(bin, GUARD_LOG);
  const verifyRefusalAsync = async (
    target: string,
    targetPort: number,
    runAsync: (command: string) => Promise<unknown>
  ): Promise<string> => {
    const { size: start } = await fs.stat(guardLog);
    await runAsync(
      `/system/bin/toybox nc -w 2 ${target} ${targetPort} </dev/null >/dev/null 2>&1; test $? -ne 0`
    );
    const log = await fs.readFile(guardLog);
    const peer = `${target}:${targetPort}`;
    const refused = log
      .subarray(start)
      .toString('utf8')
      .split('\n')
      .find(line => {
        const event = parseGuardLogLine(line);
        return (
          event?.process === 'linux-run' &&
          event.function === 'connect' &&
          event.action === 'blocked' &&
          event.peer === peer
        );
      });
    if (!refused) {
      throw new SystemError(
        `The AIM local egress guard did not record refusing a connection to ${peer}.`
      );
    }
    return refused;
  };

  try {
    const skipLines = [
      await verifyRefusalAsync(host, port, shell),
      await verifyRefusalAsync(LOCAL_EGRESS_PROXY_HOST, LOCAL_EGRESS_PROXY_PORT, command =>
        spawn(aimctl, ['--data', data, 'shell', command], options)
      ),
    ];

    const { stdout: relayResponse } = await shell(
      `printf 'CONNECT ${host}:${port} HTTP/1.1\\r\\n\\r\\n' | ` +
        `/system/bin/toybox nc -w 2 ${LOCAL_EGRESS_PROXY_HOST} ${LOCAL_EGRESS_RELAY_PORT}`
    );
    if (!relayResponse.startsWith('HTTP/1.1 200 ')) {
      throw new SystemError('The AIM guest could not reach the local egress relay.');
    }
    await shell(`settings put global http_proxy ${proxy}`);
    const { stdout: setting } = await shell('settings get global http_proxy');
    if (setting.trim() !== proxy) {
      throw new SystemError('The AIM global HTTP proxy setting did not take effect.');
    }
    await startLocalEgressGuardRelayAsync({
      logger,
      logPath: guardLog,
      skipLines,
      signal,
      dedupeByPid: true,
    });
  } catch (error) {
    signal.throwIfAborted();
    if (error instanceof SystemError) {
      throw error;
    }
    throw new SystemError('Could not configure AIM local egress in the guest.', { cause: error });
  }
  logger.info('Verified the AIM local egress guard and configured the Android global HTTP proxy.');
}
