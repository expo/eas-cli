import { type ChildProcess } from 'node:child_process';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';

import { warmWebDriverAgentAsync } from '../utils/appiumWarmup';
import { type ChildProcessHandle, commands, terminateProcessGroupAsync } from '../utils/processes';

jest.mock('../utils/processes');

const BUNDLE_ID = 'com.example.WebDriverAgentRunner.xctrunner';
let root: string;
let home: string;
let appiumServer: ChildProcessHandle;
let requests: { method: string; path: string; body?: any }[];
let sessionResponse: Response;

beforeEach(async () => {
  root = await fs.mkdtemp(path.join(os.tmpdir(), 'appium-warmup-'));
  jest.spyOn(os, 'homedir').mockReturnValue(root);
  home = path.join(root, 'Library/Caches/expo-simulator-startup/appium');
  await fs.mkdir(path.join(home, 'node_modules/.bin'), { recursive: true });
  await fs.writeFile(path.join(home, 'node_modules/.bin/appium'), '', { mode: 0o755 });
  await fs.writeFile(
    path.join(root, 'Library/Caches/expo-simulator-startup/prepared.json'),
    JSON.stringify({ tools: { appium: { version: '3.9.0', xcuitest: '12.22.8', home } } })
  );
  appiumServer = {
    child: { pid: 40, exitCode: null, signalCode: null } as ChildProcess,
    resultPromise: Promise.resolve(''),
  };
  jest.mocked(commands.start).mockReturnValue(appiumServer);
  jest
    .mocked(commands.runAsync)
    .mockImplementation(async file => (file === '/usr/bin/plutil' ? `${BUNDLE_ID}\n` : ''));
  jest.mocked(terminateProcessGroupAsync).mockResolvedValue();
  requests = [];
  sessionResponse = Response.json({ value: { sessionId: 'session-1' } });
  jest.spyOn(global, 'fetch').mockImplementation(async (input, init) => {
    const url = new URL(String(input));
    const method = init?.method ?? 'GET';
    requests.push({
      method,
      path: url.pathname,
      ...(init?.body ? { body: JSON.parse(String(init.body)) } : {}),
    });
    if (method === 'POST') {
      return sessionResponse;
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

  const [file, args, options] = jest.mocked(commands.start).mock.calls[0];
  expect([file, ...args]).toContain(path.join(home, 'node_modules/.bin/appium'));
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
  // Ending the session already stopped WDA.
  expect(commands.runAsync).not.toHaveBeenCalledWith('xcrun', expect.anything(), expect.anything());
});

it('stops Appium and WDA when the session cannot start', async () => {
  sessionResponse = new Response('WDA did not start', { status: 500 });
  await expect(warmWebDriverAgentAsync('DUO', new AbortController().signal)).rejects.toThrow(
    'POST /session failed with 500'
  );
  expect(terminateProcessGroupAsync).toHaveBeenCalledWith(appiumServer);
  expect(commands.runAsync).toHaveBeenCalledWith(
    'xcrun',
    ['simctl', 'terminate', 'DUO', BUNDLE_ID],
    expect.any(AbortSignal)
  );
});

it('fails without waiting when Appium exits before it is ready', async () => {
  jest.mocked(fetch).mockRejectedValue(new TypeError('fetch failed'));
  Object.assign(appiumServer.child, { exitCode: 1 });
  await expect(warmWebDriverAgentAsync('DUO', new AbortController().signal)).rejects.toThrow(
    'Appium exited before it was ready.'
  );
  expect(terminateProcessGroupAsync).toHaveBeenCalledWith(appiumServer);
});
