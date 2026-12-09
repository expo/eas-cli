import { constants } from 'node:fs';
import fs from 'node:fs/promises';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { setTimeout as sleepAsync } from 'node:timers/promises';
import { z } from 'zod';

import { commands, terminateProcessGroupAsync } from './processes';

// Build-tools starts Appium through this helper when it exists (startAppiumRemoteSession.ts).
const FDA_HELPER = '/usr/local/libexec/turtle-tcc-fda';
const WARMUP_TIMEOUT_MS = 120_000;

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
 * Does nothing when `prefetch` did not prepare Appium. WDA is stopped before this settles.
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
  let ended = false;
  try {
    await waitForAppiumAsync(url, server.child, signal);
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
    ended = true;
    process.stderr.write(
      `Warmed WebDriverAgent on ${udid} in ${((Date.now() - startedAt) / 1000).toFixed(1)} s.\n`
    );
  } finally {
    try {
      await terminateProcessGroupAsync(server);
    } finally {
      // Ending the session stops WDA. WDA runs in the Simulator, outside Appium's process group,
      // so a failed or interrupted session can leave it running. It would then conflict with the
      // next XCTest runner on this device.
      if (!ended) {
        await commands
          .runAsync('xcrun', ['simctl', 'terminate', udid, bundleId], AbortSignal.timeout(30_000))
          .catch(() => {});
      }
    }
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
  child: { exitCode: number | null; signalCode: NodeJS.Signals | null },
  signal: AbortSignal
): Promise<void> {
  for (;;) {
    if (child.exitCode != null || child.signalCode != null) {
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
