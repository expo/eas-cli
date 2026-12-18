import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { setTimeout as sleepAsync } from 'node:timers/promises';

import {
  commands,
  isProcessRunningWithStartTimeAsync,
  stopProcessAndDescendantsAsync,
} from '../utils/processes';
import { startOwnedWrapperAsync } from './fixtures/ownedWrapper';

it('confirms cleanup when a real owned wrapper propagates intentionally stopped children as exit 23', async () => {
  const fixture = await startOwnedWrapperAsync();
  const { job, leaves, realKill } = fixture;
  try {
    const kill = jest.spyOn(process, 'kill').mockImplementation((pid, signal) => {
      if (pid === job.child.pid && (job.child.exitCode !== null || job.child.signalCode !== null)) {
        throw new Error('An exited wrapper PID must never be probed or signalled.');
      }
      return realKill(pid, signal);
    });
    await expect(fixture.stopAsync()).resolves.toBeUndefined();
    expect(job.child.exitCode).toBe(23);
    await expect(job.resultPromise).rejects.toMatchObject({ code: 23 });
    expect(
      kill.mock.calls.filter(([, signal]) => signal === 'SIGTERM').map(([pid]) => pid)
    ).toEqual(expect.arrayContaining(leaves));
    for (const pid of leaves) {
      expect(() => realKill(pid, 0)).toThrow();
    }
  } finally {
    jest.restoreAllMocks();
    await fixture.cleanupAsync();
  }
}, 10_000);

it('drains a real already-exited detached wrapper process group including surviving descendants', async () => {
  const directory = await fs.mkdtemp(path.join(os.tmpdir(), 'launcher-exited-group-'));
  const pidFile = path.join(directory, 'leaf.pid');
  const script = `
    const { spawn } = require('node:child_process');
    const fs = require('node:fs');
    const leaf = spawn(process.execPath, ['-e', 'setInterval(() => {}, 1000)'], { stdio: 'ignore' });
    fs.writeFileSync(${JSON.stringify(pidFile)}, String(leaf.pid));
    process.exit(1);
  `;
  const job = commands.start(process.execPath, ['-e', script], { detached: true });
  try {
    const deadline = Date.now() + 5_000;
    while (job.child.exitCode === null) {
      if (Date.now() >= deadline) {
        throw new Error('Wrapper did not exit.');
      }
      await sleepAsync(10);
    }
    const leafPid = Number(await fs.readFile(pidFile, 'utf8'));
    expect(job.child.exitCode).toBe(1);
    expect(() => process.kill(leafPid, 0)).not.toThrow();
    await expect(stopProcessAndDescendantsAsync(job)).resolves.toBeUndefined();
    expect(() => process.kill(leafPid, 0)).toThrow();
  } finally {
    if (job.child.pid) {
      try {
        process.kill(-job.child.pid, 'SIGKILL');
      } catch {}
    }
    await job.resultPromise.catch(() => {});
    await fs.rm(directory, { recursive: true, force: true });
  }
}, 10_000);

it('escalates a real SIGTERM-ignoring child in a detached process group to SIGKILL', async () => {
  const directory = await fs.mkdtemp(path.join(os.tmpdir(), 'launcher-sigterm-ignore-'));
  const pidFile = path.join(directory, 'leaf.pid');
  const script = `
    const { spawn } = require('node:child_process');
    const fs = require('node:fs');
    const leaf = spawn(process.execPath, ['-e', 'process.on("SIGTERM", () => {}); setInterval(() => {}, 1000)'], { stdio: 'ignore' });
    fs.writeFileSync(${JSON.stringify(pidFile)}, String(leaf.pid));
    setInterval(() => {}, 1000);
  `;
  const job = commands.start(process.execPath, ['-e', script], { detached: true });
  try {
    let leafPid = 0;
    const deadline = Date.now() + 5_000;
    while (!leafPid) {
      const content = await fs.readFile(pidFile, 'utf8').catch(() => '');
      if (content) {
        leafPid = Number(content);
      } else if (Date.now() >= deadline) {
        throw new Error('Stubborn child did not start.');
      } else {
        await sleepAsync(10);
      }
    }
    expect(() => process.kill(leafPid, 0)).not.toThrow();
    await expect(stopProcessAndDescendantsAsync(job, false, 300)).resolves.toBeUndefined();
    expect(() => process.kill(leafPid, 0)).toThrow();
  } finally {
    if (job.child.pid) {
      try {
        process.kill(-job.child.pid, 'SIGKILL');
      } catch {}
    }
    await job.resultPromise.catch(() => {});
    await fs.rm(directory, { recursive: true, force: true });
  }
}, 10_000);

it('verifies a real running process against its macOS lstart timestamp', async () => {
  const startTime = (
    await commands.runAsync('ps', ['-p', String(process.pid), '-o', 'lstart='])
  ).trim();
  expect(startTime).not.toBe('');
  await expect(isProcessRunningWithStartTimeAsync(process.pid, startTime)).resolves.toBe(true);
  await expect(
    isProcessRunningWithStartTimeAsync(process.pid, 'Mon Jan  1 00:00:00 2020')
  ).resolves.toBe(false);
});
