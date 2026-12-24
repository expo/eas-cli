import { type ChildProcess } from 'node:child_process';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';

import { WarmupCleanupError, warmWebDriverAgentAsync } from '../utils/appiumWarmup';
import { type ChildProcessHandle, commands, terminateProcessGroupAsync } from '../utils/processes';

jest.mock('../utils/processes');

const FDA_HELPER = '/usr/local/libexec/turtle-tcc-fda';
const BUNDLE_ID = 'com.example.WebDriverAgentRunner.xctrunner';
const WDA_LINE = `4242\t0\tUIKitApplication:${BUNDLE_ID}[ab12][rb-legacy]`;
let root: string;
let home: string;
let appium: string;
let appiumServer: ChildProcessHandle;
let requests: { method: string; path: string; body?: any }[];
let sessionResponse: () => Promise<Response>;
/** Each `launchctl list` call takes the next value; the last one repeats. */
let launchctlLists: (string | Error)[];
/** Each `simctl list devices` call takes the next state; the last one repeats. */
let deviceStates: string[];

function simctlCalls(verb: string) {
  return jest
    .mocked(commands.runAsync)
    .mock.calls.filter(([file, args]) => file === 'xcrun' && args.includes(verb));
}

beforeEach(async () => {
  root = await fs.mkdtemp(path.join(os.tmpdir(), 'appium-warmup-'));
  jest.spyOn(os, 'homedir').mockReturnValue(root);
  home = path.join(root, 'Library/Caches/expo-simulator-startup/appium');
  appium = path.join(home, 'node_modules/.bin/appium');
  await fs.mkdir(path.dirname(appium), { recursive: true });
  await fs.writeFile(appium, '', { mode: 0o755 });
  await fs.writeFile(
    path.join(root, 'Library/Caches/expo-simulator-startup/prepared.json'),
    JSON.stringify({ tools: { appium: { version: '3.9.0', xcuitest: '12.22.8', home } } })
  );
  appiumServer = {
    child: { pid: 40 } as ChildProcess,
    resultPromise: new Promise<string>(() => {}),
  };
  jest.mocked(commands.start).mockReturnValue(appiumServer);
  launchctlLists = [''];
  deviceStates = ['Booted'];
  jest.mocked(commands.runAsync).mockImplementation(async (file, args) => {
    if (file === '/usr/bin/plutil') {
      return `${BUNDLE_ID}\n`;
    }
    if (args.includes('launchctl')) {
      const list = launchctlLists.length > 1 ? launchctlLists.shift()! : launchctlLists[0];
      if (list instanceof Error) {
        throw list;
      }
      return list;
    }
    if (args.includes('devices')) {
      const state = deviceStates.length > 1 ? deviceStates.shift()! : deviceStates[0];
      return JSON.stringify({ devices: { ios: [{ udid: 'DUO', state }] } });
    }
    return '';
  });
  jest.mocked(terminateProcessGroupAsync).mockResolvedValue();
  requests = [];
  sessionResponse = async () => Response.json({ value: { sessionId: 'session-1' } });
  jest.spyOn(global, 'fetch').mockImplementation(async (input, init) => {
    const url = new URL(String(input));
    const method = init?.method ?? 'GET';
    requests.push({
      method,
      path: url.pathname,
      ...(init?.body ? { body: JSON.parse(String(init.body)) } : {}),
    });
    if (method === 'POST') {
      return await sessionResponse();
    }
    return Response.json({ value: null });
  });
  jest.spyOn(process.stderr, 'write').mockReturnValue(true);
});
afterEach(async () => {
  jest.resetAllMocks();
  jest.restoreAllMocks();
  await fs.rm(root, { recursive: true, force: true });
});

it('does nothing when prefetch did not prepare Appium', async () => {
  await fs.writeFile(
    path.join(root, 'Library/Caches/expo-simulator-startup/prepared.json'),
    JSON.stringify({ tools: {} })
  );
  await warmWebDriverAgentAsync('DUO', new AbortController().signal);
  expect(commands.start).not.toHaveBeenCalled();
});

it('starts and ends one session with the prepared WDA, then stops Appium', async () => {
  await warmWebDriverAgentAsync('DUO', new AbortController().signal);

  const [, , options] = jest.mocked(commands.start).mock.calls[0];
  expect(options).toMatchObject({ detached: true, env: { APPIUM_HOME: home } });
  expect(requests.map(({ method, path }) => `${method} ${path}`)).toEqual([
    'GET /status',
    'POST /session',
    'DELETE /session/session-1',
  ]);
  expect(requests[1].body.capabilities.alwaysMatch).toEqual({
    platformName: 'iOS',
    'appium:automationName': 'XCUITest',
    'appium:udid': 'DUO',
    'appium:usePreinstalledWDA': true,
    'appium:prebuiltWDAPath': path.join(home, 'preinstalled-wda/WebDriverAgentRunner-Runner.app'),
    'appium:isHeadless': true,
  });
  expect(terminateProcessGroupAsync).toHaveBeenCalledWith(appiumServer);
  // Ending the session already stopped WDA, so nothing is terminated.
  expect(simctlCalls('launchctl')).toHaveLength(1);
  expect(simctlCalls('terminate')).toHaveLength(0);
});

it.each([
  ['directly', false],
  ['through the Full Disk Access helper', true],
])('starts Appium %s', async (_name, helper) => {
  const access = fs.access.bind(fs);
  jest
    .spyOn(fs, 'access')
    .mockImplementation(async (file, mode) =>
      file === FDA_HELPER
        ? helper
          ? undefined
          : Promise.reject(new Error('ENOENT'))
        : access(file, mode)
    );
  await warmWebDriverAgentAsync('DUO', new AbortController().signal);
  const [file, args] = jest.mocked(commands.start).mock.calls[0];
  expect([file, ...args].slice(0, helper ? 3 : 2)).toEqual(
    helper ? [FDA_HELPER, appium, '--address'] : [appium, '--address']
  );
});

it('stops Appium and WDA when the session is interrupted', async () => {
  const controller = new AbortController();
  sessionResponse = () =>
    new Promise((_resolve, reject) =>
      controller.signal.addEventListener('abort', () => reject(controller.signal.reason))
    );
  launchctlLists = [WDA_LINE, ''];
  const warming = warmWebDriverAgentAsync('DUO', controller.signal);
  await new Promise(resolve => setTimeout(resolve, 20));
  controller.abort(new Error('claimed'));
  await expect(warming).rejects.toThrow('claimed');
  expect(terminateProcessGroupAsync).toHaveBeenCalledWith(appiumServer);
  const [[, terminateArgs, terminateSignal]] = simctlCalls('terminate');
  expect(terminateArgs).toEqual(['simctl', 'terminate', 'DUO', BUNDLE_ID]);
  // Cleanup must not use the aborted signal, or it would leave WDA running.
  expect(terminateSignal?.aborted).toBe(false);
});

it('stops Appium and WDA when the session cannot start', async () => {
  sessionResponse = async () => new Response('WDA did not start', { status: 500 });
  launchctlLists = [WDA_LINE, ''];
  await expect(warmWebDriverAgentAsync('DUO', new AbortController().signal)).rejects.toThrow(
    'POST /session failed with 500'
  );
  expect(terminateProcessGroupAsync).toHaveBeenCalledWith(appiumServer);
  expect(simctlCalls('terminate')).toHaveLength(1);
});

it('waits for WDA to leave the launchd list after terminate', async () => {
  launchctlLists = [WDA_LINE, WDA_LINE, WDA_LINE, ''];
  await warmWebDriverAgentAsync('DUO', new AbortController().signal);
  expect(simctlCalls('terminate')).toHaveLength(1);
  expect(simctlCalls('launchctl')).toHaveLength(4);
});

it.each([
  ['shut down', ['Shutdown']],
  ['shutting down', ['Shutting Down', 'Shutdown']],
])('treats WDA as stopped when adoption %s the Simulator during cleanup', async (_name, states) => {
  const controller = new AbortController();
  sessionResponse = () =>
    new Promise((_resolve, reject) =>
      controller.signal.addEventListener('abort', () => reject(controller.signal.reason))
    );
  launchctlLists = [new Error('Unable to lookup in current state: Shutdown')];
  deviceStates = states;
  const warming = warmWebDriverAgentAsync('DUO', controller.signal);
  await new Promise(resolve => setTimeout(resolve, 20));
  controller.abort(new Error('claimed another device'));
  // The interruption is reported, not a cleanup failure.
  await expect(warming).rejects.toThrow('claimed another device');
  expect(simctlCalls('terminate')).toHaveLength(0);
});

it('reports a WDA-only cleanup failure when WDA cannot be checked on a booted Simulator', async () => {
  const stderr = jest.spyOn(process.stderr, 'write').mockReturnValue(true);
  launchctlLists = [new Error('launchctl failed')];
  const warming = warmWebDriverAgentAsync('DUO', new AbortController().signal);
  await expect(warming).rejects.toBeInstanceOf(WarmupCleanupError);
  // Appium stopped, so a confirmed shutdown of this Simulator resolves the failure.
  await expect(warming).rejects.toMatchObject({ webDriverAgentOnlyUdid: 'DUO' });
  // The session itself succeeded, but the warm-up is not reported as done.
  expect(stderr).not.toHaveBeenCalledWith(expect.stringContaining('Warmed WebDriverAgent'));
});

it('logs the warm-up time only after cleanup', async () => {
  const stderr = jest.spyOn(process.stderr, 'write').mockReturnValue(true);
  jest.mocked(terminateProcessGroupAsync).mockImplementation(async () => {
    expect(stderr).not.toHaveBeenCalled();
  });
  await warmWebDriverAgentAsync('DUO', new AbortController().signal);
  expect(stderr).toHaveBeenCalledWith(expect.stringMatching(/^Warmed WebDriverAgent on DUO in /));
  expect(simctlCalls('launchctl')).toHaveLength(1);
});

it('reports a cleanup failure when WDA is still running', async () => {
  launchctlLists = [WDA_LINE];
  await expect(warmWebDriverAgentAsync('DUO', new AbortController().signal)).rejects.toBeInstanceOf(
    WarmupCleanupError
  );
  expect(simctlCalls('terminate')).toHaveLength(1);
  // The check polls for five seconds after terminate before it fails.
}, 15_000);

it('reports a cleanup failure when Appium cannot be stopped, and still checks WDA', async () => {
  jest.mocked(terminateProcessGroupAsync).mockRejectedValue(new Error('still running'));
  const warming = warmWebDriverAgentAsync('DUO', new AbortController().signal);
  await expect(warming).rejects.toBeInstanceOf(WarmupCleanupError);
  // A Simulator shutdown does not stop a host Appium process.
  await expect(warming).rejects.toMatchObject({ webDriverAgentOnlyUdid: undefined });
  expect(simctlCalls('launchctl')).toHaveLength(1);
});

it('fails at once when Appium cannot be spawned', async () => {
  // A rejected promise is created only when Appium starts, so it is never unhandled.
  jest.mocked(commands.start).mockImplementation(() => ({
    child: {} as ChildProcess,
    resultPromise: Promise.reject(new Error('ENOENT')),
  }));
  await expect(warmWebDriverAgentAsync('DUO', new AbortController().signal)).rejects.toThrow(
    'Appium could not start.'
  );
  expect(fetch).not.toHaveBeenCalled();
  expect(terminateProcessGroupAsync).not.toHaveBeenCalled();
  expect(simctlCalls('launchctl')).toHaveLength(0);
});

it('fails without waiting when Appium exits before it is ready', async () => {
  jest.mocked(fetch).mockRejectedValue(new TypeError('fetch failed'));
  jest.mocked(commands.start).mockImplementation(() => {
    appiumServer.resultPromise = Promise.reject(new Error('appium exited with 1.'));
    return appiumServer;
  });
  await expect(warmWebDriverAgentAsync('DUO', new AbortController().signal)).rejects.toThrow(
    'Appium exited before it was ready.'
  );
  expect(terminateProcessGroupAsync).toHaveBeenCalledWith(appiumServer);
});
