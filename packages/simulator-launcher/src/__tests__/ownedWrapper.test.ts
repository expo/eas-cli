import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { setTimeout as sleepAsync } from 'node:timers/promises';

import {
  commands,
  getNormalizedPsEnv,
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
  const tmpPidFile = `${pidFile}.tmp`;
  // Have the leaf publish its PID only after registering its SIGTERM handler so SIGTERM cannot
  // kill it before escalation is actually exercised.
  const leafScript = `
    const fs = require('node:fs');
    process.on('SIGTERM', () => {});
    fs.writeFileSync(${JSON.stringify(tmpPidFile)}, String(process.pid));
    fs.renameSync(${JSON.stringify(tmpPidFile)}, ${JSON.stringify(pidFile)});
    setInterval(() => {}, 1000);
  `;
  const script = `
    const { spawn } = require('node:child_process');
    spawn(process.execPath, ['-e', ${JSON.stringify(leafScript)}], { stdio: 'ignore' });
    setInterval(() => {}, 1000);
  `;
  const job = commands.start(process.execPath, ['-e', script], { detached: true });
  const realKill = process.kill.bind(process);
  const kill = jest
    .spyOn(process, 'kill')
    .mockImplementation((pid, signal) => realKill(pid, signal));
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
    expect(() => realKill(leafPid, 0)).not.toThrow();
    await expect(stopProcessAndDescendantsAsync(job, false, 300)).resolves.toBeUndefined();
    expect(kill).toHaveBeenCalledWith(-job.child.pid!, 'SIGKILL');
    expect(() => realKill(leafPid, 0)).toThrow();
  } finally {
    jest.restoreAllMocks();
    if (job.child.pid) {
      try {
        realKill(-job.child.pid, 'SIGKILL');
      } catch {}
    }
    await job.resultPromise.catch(() => {});
    await fs.rm(directory, { recursive: true, force: true });
  }
}, 10_000);

it('keeps failing on retries when a real escaped child in another group survives wrapper drain', async () => {
  const directory = await fs.mkdtemp(path.join(os.tmpdir(), 'launcher-escaped-child-'));
  const pidFile = path.join(directory, 'escaped.pid');
  const tmpPidFile = `${pidFile}.tmp`;
  const escapedScript = `
    const fs = require('node:fs');
    process.on('SIGTERM', () => {});
    fs.writeFileSync(${JSON.stringify(tmpPidFile)}, String(process.pid));
    fs.renameSync(${JSON.stringify(tmpPidFile)}, ${JSON.stringify(pidFile)});
    setInterval(() => {}, 1000);
  `;
  const script = `
    const { spawn } = require('node:child_process');
    spawn(process.execPath, ['-e', ${JSON.stringify(escapedScript)}], {
      detached: true,
      stdio: 'ignore',
    });
    setInterval(() => {}, 1000);
  `;
  const job = commands.start(process.execPath, ['-e', script], { detached: true });
  let escapedPid = 0;
  try {
    const deadline = Date.now() + 5_000;
    while (!escapedPid) {
      const content = await fs.readFile(pidFile, 'utf8').catch(() => '');
      if (content) {
        escapedPid = Number(content);
      } else if (Date.now() >= deadline) {
        throw new Error('Escaped child did not start.');
      } else {
        await sleepAsync(10);
      }
    }
    await expect(stopProcessAndDescendantsAsync(job, false, 200)).rejects.toThrow(
      `${escapedPid} is still running`
    );
    // The wrapper was drained, yet the escaped child is still alive: retries must still reject.
    expect(() => process.kill(escapedPid, 0)).not.toThrow();
    await expect(stopProcessAndDescendantsAsync(job, false, 200)).rejects.toThrow(
      `${escapedPid} is still running`
    );
  } finally {
    if (escapedPid) {
      try {
        process.kill(-escapedPid, 'SIGKILL');
      } catch {}
      try {
        process.kill(escapedPid, 'SIGKILL');
      } catch {}
    }
    if (job.child.pid) {
      try {
        process.kill(-job.child.pid, 'SIGKILL');
      } catch {}
    }
    await job.resultPromise.catch(() => {});
    await fs.rm(directory, { recursive: true, force: true });
  }
}, 10_000);

it('cancelling commands.runAsync kills a wrapper and its pipe-inheriting SIGTERM-ignoring child promptly', async () => {
  const directory = await fs.mkdtemp(path.join(os.tmpdir(), 'launcher-run-abort-'));
  const pidFile = path.join(directory, 'grandchild.pid');
  const tmpPidFile = `${pidFile}.tmp`;
  const grandchildScript = `
    const fs = require('node:fs');
    process.on('SIGTERM', () => {});
    fs.writeFileSync(${JSON.stringify(tmpPidFile)}, String(process.pid));
    fs.renameSync(${JSON.stringify(tmpPidFile)}, ${JSON.stringify(pidFile)});
    setInterval(() => {}, 1000);
  `;
  const wrapperScript = `
    const { spawn } = require('node:child_process');
    spawn(process.execPath, ['-e', ${JSON.stringify(grandchildScript)}], { stdio: 'inherit' });
    setInterval(() => {}, 1000);
  `;
  const abort = new AbortController();
  const running = commands
    .runAsync(process.execPath, ['-e', wrapperScript], abort.signal)
    .catch(error => error);
  let grandchildPid = 0;
  try {
    const deadline = Date.now() + 5_000;
    while (!grandchildPid) {
      const content = await fs.readFile(pidFile, 'utf8').catch(() => '');
      if (content) {
        grandchildPid = Number(content);
      } else if (Date.now() >= deadline) {
        throw new Error('Grandchild did not start.');
      } else {
        await sleepAsync(10);
      }
    }
    const abortedAt = Date.now();
    abort.abort(new Error('timed out'));
    expect(await running).toMatchObject({ message: 'timed out' });
    expect(Date.now() - abortedAt).toBeLessThan(12_000);
    expect(() => process.kill(grandchildPid, 0)).toThrow();
    expect(() => commands.throwIfCommandCloseTimedOut()).not.toThrow();
  } finally {
    abort.abort();
    await running;
    if (grandchildPid) {
      try {
        process.kill(grandchildPid, 'SIGKILL');
      } catch {}
    }
    await fs.rm(directory, { recursive: true, force: true });
  }
}, 15_000);

it('verifies a real running process against its macOS lstart timestamp across TZ and LC_ALL changes', async () => {
  const startTime = (
    await commands.runAsync('ps', ['-p', String(process.pid), '-o', 'lstart='], undefined, {
      env: getNormalizedPsEnv(),
    })
  ).trim();
  expect(startTime).not.toBe('');
  const prevTz = process.env.TZ;
  const prevLcAll = process.env.LC_ALL;
  process.env.TZ = 'Asia/Tokyo';
  process.env.LC_ALL = 'fr_FR.UTF-8';
  try {
    await expect(isProcessRunningWithStartTimeAsync(process.pid, startTime)).resolves.toBe(true);
    await expect(
      isProcessRunningWithStartTimeAsync(process.pid, 'Mon Jan  1 00:00:00 2020')
    ).resolves.toBe(false);
  } finally {
    if (prevTz === undefined) {
      delete process.env.TZ;
    } else {
      process.env.TZ = prevTz;
    }
    if (prevLcAll === undefined) {
      delete process.env.LC_ALL;
    } else {
      process.env.LC_ALL = prevLcAll;
    }
  }
});
