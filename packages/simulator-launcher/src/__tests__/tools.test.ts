import { type ChildProcess } from 'node:child_process';
import fsSync from 'node:fs';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';

import { createAgentDeviceTool } from '../utils/agentDevice';
import {
  commands,
  retireIfProcessGroupEmptyAsync,
  stopProcessAndDescendantsAsync,
} from '../utils/processes';
import { type WarmTool, startTool } from '../utils/tools';
import { deferred } from './helpers';

jest.mock('../utils/processes');

let stateDir: string;
const prevStateDir = process.env.AGENT_DEVICE_STATE_DIR;

beforeEach(async () => {
  jest.resetAllMocks();
  stateDir = await fs.mkdtemp(path.join(os.tmpdir(), 'agent-device-tools-'));
  process.env.AGENT_DEVICE_STATE_DIR = stateDir;
  await fs.writeFile(path.join(stateDir, 'daemon.json'), '{}');
  jest.mocked(commands.runAsync).mockResolvedValue('');
  jest.mocked(stopProcessAndDescendantsAsync).mockResolvedValue();
});
afterEach(async () => {
  if (prevStateDir === undefined) {
    delete process.env.AGENT_DEVICE_STATE_DIR;
  } else {
    process.env.AGENT_DEVICE_STATE_DIR = prevStateDir;
  }
  await fs.rm(stateDir, { recursive: true, force: true });
});

it('prepares at once, starts after serve-sim, and reports a failure before cancellation', async () => {
  const serveSimReady = deferred();
  const failure = new Error('start failed');
  const tool: WarmTool = {
    name: 'argent',
    prepareAsync: jest.fn(async () => {}),
    startAsync: jest.fn(async () => {
      throw failure;
    }),
    stopAsync: jest.fn(async () => {}),
  };
  const onFailure = jest.fn();
  const started = startTool(
    tool,
    'PHONE',
    serveSimReady.promise,
    new AbortController().signal,
    onFailure
  );
  expect(tool.prepareAsync).toHaveBeenCalledTimes(1);
  await new Promise(resolve => setImmediate(resolve));
  expect(tool.startAsync).not.toHaveBeenCalled();
  serveSimReady.resolve();
  await expect(started.ready).rejects.toBe(failure);
  expect(tool.startAsync).toHaveBeenCalledWith('PHONE', expect.any(AbortSignal));
  expect(onFailure).toHaveBeenCalledWith(failure);
});

it('stops agent-device mid-prepare without reporting it, and stops the daemon', async () => {
  const preparing = deferred<string>();
  const prepare = { child: { pid: 11 } as ChildProcess, resultPromise: preparing.promise };
  jest.mocked(commands.start).mockReturnValue(prepare);
  const onFailure = jest.fn();
  const started = startTool(
    createAgentDeviceTool(),
    'PHONE',
    Promise.resolve(),
    new AbortController().signal,
    onFailure
  );
  try {
    await new Promise(resolve => setImmediate(resolve));
    expect(commands.start).toHaveBeenCalledTimes(1);
    expect(commands.start).toHaveBeenCalledWith(
      'bunx',
      expect.arrayContaining(['prepare', 'ios-runner']),
      { detached: true }
    );
    // The prepare process is still running; the stop does not wait for it to exit by itself.
    await started.stopAsync();
    expect(stopProcessAndDescendantsAsync).toHaveBeenCalledWith(prepare, true);
    expect(commands.runAsync).toHaveBeenCalledWith(
      'bunx',
      expect.arrayContaining(['daemon', 'stop']),
      expect.any(AbortSignal)
    );
    expect(onFailure).not.toHaveBeenCalled();
  } finally {
    preparing.resolve('');
  }
});

it('stops the agent-device daemon even when the prepare process cannot be stopped', async () => {
  const prepare = { child: { pid: 11 } as ChildProcess, resultPromise: Promise.resolve('') };
  const failure = new Error('prepare stop failed');
  jest.mocked(commands.start).mockReturnValue(prepare);
  jest.mocked(stopProcessAndDescendantsAsync).mockRejectedValueOnce(failure);
  const tool = createAgentDeviceTool();
  await tool.startAsync('PHONE', new AbortController().signal);
  await expect(tool.stopAsync()).rejects.toBe(failure);
  expect(commands.runAsync).toHaveBeenCalledWith(
    'bunx',
    expect.arrayContaining(['daemon', 'stop']),
    expect.any(AbortSignal)
  );
  // The prepare process stays owned, so a later stop tries it again.
  await tool.stopAsync();
  expect(jest.mocked(stopProcessAndDescendantsAsync).mock.calls).toEqual([
    [prepare, true],
    [prepare, true],
  ]);
});

it('reports a synchronous prepare throw through ready instead of throwing from startTool', async () => {
  const failure = new Error('prepare threw');
  const tool: WarmTool = {
    name: 'argent',
    prepareAsync: () => {
      throw failure;
    },
    startAsync: jest.fn(async () => {}),
    stopAsync: jest.fn(async () => {}),
  };
  const onFailure = jest.fn();
  const started = startTool(
    tool,
    'PHONE',
    Promise.resolve(),
    new AbortController().signal,
    onFailure
  );
  await expect(started.ready).rejects.toBe(failure);
  expect(tool.startAsync).not.toHaveBeenCalled();
  expect(onFailure).toHaveBeenCalledWith(failure);
});

it('keeps both errors when the agent-device prepare and daemon stops fail', async () => {
  const prepare = { child: { pid: 11 } as ChildProcess, resultPromise: Promise.resolve('') };
  const prepareFailure = new Error('prepare stop failed');
  const daemonFailure = new Error('daemon stop failed');
  jest.mocked(commands.start).mockReturnValue(prepare);
  jest.mocked(stopProcessAndDescendantsAsync).mockRejectedValueOnce(prepareFailure);
  jest.mocked(commands.runAsync).mockRejectedValueOnce(daemonFailure);
  const tool = createAgentDeviceTool();
  await tool.startAsync('PHONE', new AbortController().signal);
  await expect(tool.stopAsync()).rejects.toMatchObject({ errors: [prepareFailure, daemonFailure] });
});

it('drains independent tool preparation after serve-sim readiness rejects', async () => {
  const prepared = deferred();
  const failure = new Error('serve-sim readiness failed');
  const tool: WarmTool = {
    name: 'argent',
    prepareAsync: () => prepared.promise,
    startAsync: jest.fn(async () => {}),
    stopAsync: jest.fn(async () => {}),
  };
  const started = startTool(
    tool,
    'PHONE',
    Promise.reject(failure),
    new AbortController().signal,
    jest.fn()
  );
  await expect(started.ready).rejects.toBe(failure);
  let stopped = false;
  const stopping = started.stopAsync().then(() => {
    stopped = true;
  });
  await new Promise(resolve => setImmediate(resolve));
  expect(stopped).toBe(false);
  expect(tool.stopAsync).not.toHaveBeenCalled();
  prepared.resolve();
  await stopping;
  expect(tool.startAsync).not.toHaveBeenCalled();
  expect(tool.stopAsync).toHaveBeenCalledTimes(1);
});

it('does not invoke agent-device daemon stop when startAsync never ran', async () => {
  const tool = createAgentDeviceTool();
  await tool.stopAsync();
  expect(stopProcessAndDescendantsAsync).not.toHaveBeenCalled();
  expect(commands.runAsync).not.toHaveBeenCalled();
});

it('does not re-run agent-device daemon stop after a prior stop already succeeded', async () => {
  const prepare = { child: { pid: 11 } as ChildProcess, resultPromise: Promise.resolve('') };
  jest.mocked(commands.start).mockReturnValue(prepare);
  const tool = createAgentDeviceTool();
  await tool.startAsync('PHONE', new AbortController().signal);
  await tool.stopAsync();
  await tool.stopAsync();
  expect(stopProcessAndDescendantsAsync).toHaveBeenCalledTimes(1);
  expect(commands.runAsync).toHaveBeenCalledTimes(1);
});

it('retries agent-device daemon stop after a previous daemon stop failure', async () => {
  const prepare = { child: { pid: 11 } as ChildProcess, resultPromise: Promise.resolve('') };
  jest.mocked(commands.start).mockReturnValue(prepare);
  jest.mocked(commands.runAsync).mockRejectedValueOnce(new Error('daemon busy'));
  const tool = createAgentDeviceTool();
  await tool.startAsync('PHONE', new AbortController().signal);
  await expect(tool.stopAsync()).rejects.toThrow('daemon busy');
  await expect(tool.stopAsync()).resolves.toBeUndefined();
  expect(stopProcessAndDescendantsAsync).toHaveBeenCalledTimes(1);
  expect(commands.runAsync).toHaveBeenCalledTimes(2);
});

it('retires an empty completed agent-device prepare process group immediately so later stop skips stale PGID', async () => {
  const prepare = {
    child: { pid: 11, exitCode: 0 } as ChildProcess,
    resultPromise: Promise.resolve(''),
    processGroupId: 11,
  };
  jest.mocked(commands.start).mockReturnValue(prepare);
  jest.mocked(retireIfProcessGroupEmptyAsync).mockResolvedValueOnce(true);
  const tool = createAgentDeviceTool();
  await tool.startAsync('PHONE', new AbortController().signal);
  expect(retireIfProcessGroupEmptyAsync).toHaveBeenCalledWith(prepare);
  await tool.stopAsync();
  expect(stopProcessAndDescendantsAsync).not.toHaveBeenCalled();
  expect(commands.runAsync).toHaveBeenCalledWith(
    'bunx',
    expect.arrayContaining(['daemon', 'stop']),
    expect.any(AbortSignal)
  );
});

it('skips agent-device daemon stop when no daemon registration or lock exists, even with leftover daemon.log or mid-prepare cancel', async () => {
  // Missing stateDir after failed prepare (e.g. bunx registry 404).
  process.env.AGENT_DEVICE_STATE_DIR = path.join(stateDir, 'missing');
  const failedPrepare = {
    child: { pid: 11, exitCode: 1 } as ChildProcess,
    resultPromise: Promise.reject(Object.assign(new Error('bunx 404'), { code: 1 })),
    processGroupId: 11,
  };
  void failedPrepare.resultPromise.catch(() => {});
  jest.mocked(commands.start).mockReturnValueOnce(failedPrepare);
  const tool = createAgentDeviceTool();
  await expect(tool.startAsync('PHONE', new AbortController().signal)).rejects.toThrow('bunx 404');
  await tool.stopAsync();
  expect(stopProcessAndDescendantsAsync).toHaveBeenCalledWith(failedPrepare, true);
  expect(commands.runAsync).not.toHaveBeenCalled();

  // Mid-prepare cancellation with only an unchanged historical daemon.log skips daemon stop.
  const logOnlyDir = path.join(stateDir, 'log-only');
  await fs.mkdir(logOnlyDir);
  await fs.writeFile(path.join(logOnlyDir, 'daemon.log'), 'historical log\n');
  process.env.AGENT_DEVICE_STATE_DIR = logOnlyDir;
  const inflight = deferred<string>();
  const runningPrepare = {
    child: { pid: 12, exitCode: null } as ChildProcess,
    resultPromise: inflight.promise,
    processGroupId: 12,
  };
  jest.mocked(commands.start).mockReturnValueOnce(runningPrepare);
  const started = startTool(
    createAgentDeviceTool(),
    'PHONE',
    Promise.resolve(),
    new AbortController().signal,
    jest.fn()
  );
  await new Promise(resolve => setTimeout(resolve, 20));
  await started.stopAsync();
  inflight.resolve('');
  expect(commands.runAsync).not.toHaveBeenCalled();

  // Mid-prepare cancellation where prepare created/wrote daemon.log (detached daemon starting)
  // must still run daemon stop fail-closed.
  const freshLaunchDir = path.join(stateDir, 'fresh-launch');
  await fs.mkdir(freshLaunchDir);
  process.env.AGENT_DEVICE_STATE_DIR = freshLaunchDir;
  const launching = deferred<string>();
  const launchingPrepare = {
    child: { pid: 13, exitCode: null } as ChildProcess,
    resultPromise: launching.promise,
    processGroupId: 13,
  };
  jest.mocked(commands.start).mockReturnValueOnce(launchingPrepare);
  const launchingTool = startTool(
    createAgentDeviceTool(),
    'PHONE',
    Promise.resolve(),
    new AbortController().signal,
    jest.fn()
  );
  await new Promise(resolve => setTimeout(resolve, 20));
  await fs.writeFile(path.join(freshLaunchDir, 'daemon.log'), 'daemon starting\n');
  await launchingTool.stopAsync();
  launching.resolve('');
  expect(commands.runAsync).toHaveBeenCalledWith(
    'bunx',
    expect.arrayContaining(['daemon', 'stop']),
    expect.any(AbortSignal)
  );
  jest.mocked(commands.runAsync).mockClear();

  // If daemon.lock exists, daemon stop must still run fail-closed.
  const lockDir = path.join(stateDir, 'with-lock');
  await fs.mkdir(lockDir);
  await fs.mkdir(path.join(lockDir, 'daemon.lock'));
  process.env.AGENT_DEVICE_STATE_DIR = lockDir;
  jest.mocked(commands.start).mockReturnValueOnce(failedPrepare);
  const toolWithLock = createAgentDeviceTool();
  await expect(toolWithLock.startAsync('PHONE', new AbortController().signal)).rejects.toThrow(
    'bunx 404'
  );
  await toolWithLock.stopAsync();
  expect(commands.runAsync).toHaveBeenCalledWith(
    'bunx',
    expect.arrayContaining(['daemon', 'stop']),
    expect.any(AbortSignal)
  );
  jest.mocked(commands.runAsync).mockClear();

  // If an entry disappears between readdirSync and lstatSync, fail closed and still run daemon stop.
  const racingDir = path.join(stateDir, 'racing');
  await fs.mkdir(racingDir);
  await fs.writeFile(path.join(racingDir, 'daemon.log'), 'log\n');
  process.env.AGENT_DEVICE_STATE_DIR = racingDir;
  const realLstatSync = fsSync.lstatSync.bind(fsSync);
  const lstatSpy = jest.spyOn(fsSync, 'lstatSync').mockImplementation((target, ...rest) => {
    if (String(target) === path.join(racingDir, 'daemon.log')) {
      throw Object.assign(new Error('vanished'), { code: 'ENOENT' });
    }
    return realLstatSync(target, ...(rest as []));
  });
  try {
    jest.mocked(commands.start).mockReturnValueOnce(failedPrepare);
    const racingTool = createAgentDeviceTool();
    await expect(racingTool.startAsync('PHONE', new AbortController().signal)).rejects.toThrow(
      'bunx 404'
    );
    await racingTool.stopAsync();
    expect(commands.runAsync).toHaveBeenCalledWith(
      'bunx',
      expect.arrayContaining(['daemon', 'stop']),
      expect.any(AbortSignal)
    );
  } finally {
    lstatSpy.mockRestore();
  }
});
