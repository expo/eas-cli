import { constants } from 'node:fs';
import fs from 'node:fs/promises';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { setTimeout as sleepAsync } from 'node:timers/promises';
import { z } from 'zod';

import { commands, terminateProcessGroupAsync } from './processes';
import { getSimulatorStateAsync } from './simulator';

// Build-tools starts Appium through this helper when it exists (startAppiumRemoteSession.ts).
const FDA_HELPER = '/usr/local/libexec/turtle-tcc-fda';
const WARMUP_TIMEOUT_MS = 120_000;

/** Appium or WDA may still be running, so no other XCTest runner may start on the device. */
export class WarmupCleanupError extends Error {
  /**
   * Set when Appium stopped and only the WDA check failed. A confirmed shutdown of this Simulator
   * also stops WDA, so it resolves this failure.
   */
  readonly webDriverAgentOnlyUdid: string | undefined;

  constructor(message: string, options?: ErrorOptions & { webDriverAgentOnlyUdid?: string }) {
    super(message, options);
    this.webDriverAgentOnlyUdid = options?.webDriverAgentOnlyUdid;
  }
}

/** The Appium home that `prefetch` recorded, or undefined when it did not prepare Appium. */
export async function readPreparedAppiumHomeAsync(): Promise<string | undefined> {
  try {
    const contents = await fs.readFile(
      path.join(os.homedir(), 'Library', 'Caches', 'expo-simulator-startup', 'prepared.json'),
      'utf8'
    );
    return z
      .object({ tools: z.object({ appium: z.object({ home: z.string() }).optional() }) })
      .parse(JSON.parse(contents)).tools.appium?.home;
  } catch {
    return undefined;
  }
}

/**
 * Starts and ends one Appium session on `udid` with the prepared WebDriverAgent. The first WDA
 * launch after each Simulator boot is slow, and this moves that cost out of the first job session.
 * Does nothing when `prefetch` did not prepare Appium. Appium and WDA are stopped before this
 * settles; when that cannot be confirmed, it rejects with `WarmupCleanupError`.
 */
export async function warmWebDriverAgentAsync(
  udid: string,
  parentSignal: AbortSignal
): Promise<void> {
  const home = await readPreparedAppiumHomeAsync();
  if (!home) {
    return;
  }
  const startedAt = Date.now();
  const signal = AbortSignal.any([parentSignal, AbortSignal.timeout(WARMUP_TIMEOUT_MS)]);
  const appium = path.join(home, 'node_modules', '.bin', 'appium');
  const runner = path.join(home, 'preinstalled-wda', 'WebDriverAgentRunner-Runner.app');
  await fs.access(appium, constants.X_OK);
  const bundleId = (
    await commands.runAsync(
      '/usr/bin/plutil',
      [
        '-extract',
        'CFBundleIdentifier',
        'raw',
        '-expect',
        'string',
        '-o',
        '-',
        path.join(runner, 'Info.plist'),
      ],
      signal
    )
  ).trim();
  if (!bundleId) {
    throw new Error('The prepared WebDriverAgent has no bundle identifier.');
  }
  const port = await findFreePortAsync();
  const url = `http://127.0.0.1:${port}`;
  const useFdaHelper = await fs.access(FDA_HELPER, constants.X_OK).then(
    () => true,
    () => false
  );
  const args = [
    '--address',
    '127.0.0.1',
    '--port',
    String(port),
    '--base-path',
    '/',
    '--log-level',
    'error',
    '--log-no-colors',
  ];
  signal.throwIfAborted();
  const server = commands.start(
    useFdaHelper ? FDA_HELPER : appium,
    useFdaHelper ? [appium, ...args] : args,
    { detached: true, env: { ...process.env, APPIUM_HOME: home } }
  );
  let exited = false;
  void server.resultPromise.then(
    () => (exited = true),
    () => (exited = true)
  );
  if (!server.child.pid) {
    // No Appium process started, so it launched no WDA either.
    throw new Error('Appium could not start.');
  }
  try {
    await waitForAppiumAsync(url, () => exited, signal);
    const created = z.object({ value: z.object({ sessionId: z.string() }) }).parse(
      await requestAsync(
        `${url}/session`,
        'POST',
        {
          capabilities: {
            alwaysMatch: {
              platformName: 'iOS',
              'appium:automationName': 'XCUITest',
              'appium:udid': udid,
              // The same WDA settings that build-tools uses for a job session.
              'appium:usePreinstalledWDA': true,
              'appium:prebuiltWDAPath': runner,
              'appium:isHeadless': true,
            },
            firstMatch: [{}],
          },
        },
        signal
      )
    );
    await requestAsync(`${url}/session/${created.value.sessionId}`, 'DELETE', undefined, signal);
  } finally {
    const appiumErrors = await terminateProcessGroupAsync(server).then(
      () => [],
      error => [error]
    );
    // WDA runs in the Simulator, outside Appium's process group. Ending the session stops it, but
    // a failed or interrupted session can leave it running, and it would then conflict with the
    // next XCTest runner on this device.
    const wdaErrors = await stopWebDriverAgentAsync(udid, bundleId).then(
      () => [],
      error => [error]
    );
    const errors = [...appiumErrors, ...wdaErrors];
    if (errors.length) {
      throw new WarmupCleanupError(
        `Could not confirm that the WebDriverAgent warm-up stopped on ${udid}.`,
        {
          cause: errors.length === 1 ? errors[0] : new AggregateError(errors),
          ...(appiumErrors.length ? {} : { webDriverAgentOnlyUdid: udid }),
        }
      );
    }
  }
  // Logged only after cleanup, so the time includes the whole wait before agent-device can start.
  process.stderr.write(
    `Warmed WebDriverAgent on ${udid} in ${((Date.now() - startedAt) / 1000).toFixed(1)} s.\n`
  );
}

async function stopWebDriverAgentAsync(udid: string, bundleId: string): Promise<void> {
  const signal = AbortSignal.timeout(30_000);
  const isRunningAsync = async (): Promise<boolean> => {
    for (;;) {
      try {
        return (
          await commands.runAsync('xcrun', ['simctl', 'spawn', udid, 'launchctl', 'list'], signal)
        )
          .split('\n')
          .some(line => {
            const [pid = '', , label = ''] = line.split('\t');
            return /^\d+$/.test(pid) && label.startsWith(`UIKitApplication:${bundleId}[`);
          });
      } catch (error) {
        // Keep the timeout as the cause instead of starting another command.
        signal.throwIfAborted();
        // Adopting another device can shut this one down; a shut-down Simulator runs no WDA.
        const state = await getSimulatorStateAsync(udid, signal);
        if (state === 'Shutdown') {
          return false;
        }
        if (state !== 'Shutting Down') {
          throw error;
        }
        await sleepAsync(250, undefined, { signal });
      }
    }
  };
  if (!(await isRunningAsync())) {
    return;
  }
  // The checks below decide the result; terminate also fails when WDA stopped meanwhile.
  await commands.runAsync('xcrun', ['simctl', 'terminate', udid, bundleId], signal).catch(() => {});
  // launchd can list WDA for a short time after terminate returns.
  const deadline = Date.now() + 5_000;
  while (await isRunningAsync()) {
    if (Date.now() >= deadline) {
      throw new Error(`WebDriverAgent is still running on ${udid}.`);
    }
    await sleepAsync(100, undefined, { signal });
  }
}

async function findFreePortAsync(): Promise<number> {
  const server = net.createServer();
  await new Promise<void>((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', resolve);
  });
  const { port } = server.address() as net.AddressInfo;
  await new Promise(resolve => server.close(resolve));
  return port;
}

async function waitForAppiumAsync(
  url: string,
  hasExited: () => boolean,
  signal: AbortSignal
): Promise<void> {
  for (;;) {
    if (hasExited()) {
      throw new Error('Appium exited before it was ready.');
    }
    try {
      if ((await fetch(`${url}/status`, { signal })).ok) {
        return;
      }
    } catch {
      signal.throwIfAborted();
    }
    await sleepAsync(200, undefined, { signal });
  }
}

async function requestAsync(
  url: string,
  method: 'POST' | 'DELETE',
  body: unknown,
  signal: AbortSignal
): Promise<unknown> {
  const response = await fetch(url, {
    method,
    signal,
    ...(body === undefined
      ? {}
      : { headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) }),
  });
  const text = await response.text();
  if (!response.ok) {
    throw new Error(
      `Appium ${method} ${new URL(url).pathname} failed with ${response.status}: ${text.slice(0, 500)}`
    );
  }
  return text ? JSON.parse(text) : undefined;
}
