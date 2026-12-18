import { type ChildProcess, spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { setTimeout as sleepAsync } from 'node:timers/promises';

export type ChildProcessHandle = {
  child: ChildProcess;
  resultPromise: Promise<string>;
  /** Present only when this child was started as the leader of its own process group. */
  processGroupId?: number;
};
const FOREGROUND_SIGTERM_GRACE_MS = 130_000;
const DETACHED_SIGTERM_GRACE_MS = 10_000;
const ABORT_SIGKILL_GRACE_MS = 5_000;

let commandCloseDrainError: Error | undefined;

export const commands = {
  start(
    file: string,
    args: string[],
    {
      signal,
      captureStdout = false,
      detached = false,
      logPath,
    }: {
      signal?: AbortSignal;
      captureStdout?: boolean;
      /** Lead a new process group so cleanup can stop children that respawn. */
      detached?: boolean;
      /** Private console output for a service that a worker adopts later. */
      logPath?: string;
    } = {}
  ): ChildProcessHandle {
    let logFd: number | undefined;
    let child: ChildProcess;
    try {
      if (logPath) {
        if (captureStdout) {
          throw new Error('A command cannot capture stdout and write a service log.');
        }
        fs.mkdirSync(path.dirname(logPath), { recursive: true, mode: 0o700 });
        logFd = fs.openSync(
          logPath,
          fs.constants.O_WRONLY |
            fs.constants.O_CREAT |
            fs.constants.O_APPEND |
            fs.constants.O_NOFOLLOW |
            fs.constants.O_NONBLOCK,
          0o600
        );
        if (!fs.fstatSync(logFd).isFile()) {
          throw new Error('The private service log is not a regular file.');
        }
        fs.fchmodSync(logFd, 0o600);
      }
      child = spawn(file, args, {
        stdio:
          logFd === undefined
            ? captureStdout
              ? ['ignore', 'pipe', 'inherit']
              : 'inherit'
            : ['ignore', logFd, logFd],
        signal,
        detached,
      });
    } finally {
      if (logFd !== undefined) {
        fs.closeSync(logFd);
      }
    }
    let stdout = '';
    let error: Error | undefined;
    let closeDrainTimer: NodeJS.Timeout | undefined;
    let abortKillTimer: NodeJS.Timeout | undefined;
    const resultPromise = new Promise<string>((resolve, reject) => {
      const startCloseDrainTimeout = (): void => {
        closeDrainTimer ??= setTimeout(() => {
          commandCloseDrainError ||= new Error(
            `${file} did not finish closing within 130 seconds after exit or error; Simulator cleanup could not be confirmed.`,
            {
              cause: error,
            }
          );
          try {
            child.kill('SIGKILL');
          } catch {
            /* Teardown remains failed. */
          }
          child.stdout?.destroy();
          child.unref();
          reject(error ?? commandCloseDrainError);
        }, 130_000);
      };
      const startAbortKillTimeout = (): void => {
        if (!signal?.aborted || !child.pid || child.exitCode != null || child.signalCode != null) {
          return;
        }
        abortKillTimer ??= setTimeout(() => {
          if (child.exitCode == null && child.signalCode == null) {
            try {
              child.kill('SIGKILL');
            } catch {
              /* Close drain timeout still bounds teardown. */
            }
          }
        }, ABORT_SIGKILL_GRACE_MS);
      };
      child.stdout?.on('data', data => {
        stdout += data;
      });
      child.once('error', failure => {
        error = failure;
        startAbortKillTimeout();
        startCloseDrainTimeout();
      });
      child.once('exit', (code, exitSignal) => {
        clearTimeout(abortKillTimer);
        if (code !== 0) {
          error ||= Object.assign(new Error(`${file} exited with ${exitSignal ?? code}.`), {
            code,
          });
        }
        startCloseDrainTimeout();
      });
      child.once('close', () => {
        clearTimeout(abortKillTimer);
        clearTimeout(closeDrainTimer);
        error ? reject(error) : resolve(stdout);
      });
    });
    void resultPromise.catch(() => {}); // Observe long-lived launches before startup joins or cleanup await them.
    return {
      child,
      resultPromise,
      ...(detached && child.pid ? { processGroupId: child.pid } : {}),
    };
  },
  async runAsync(file: string, args: string[], signal?: AbortSignal): Promise<string> {
    return await commands.start(file, args, { signal, captureStdout: true }).resultPromise;
  },
  /** Finite tool preparation: cancellation stops the whole owned group before returning. */
  async runOwnedAsync(file: string, args: string[], signal: AbortSignal): Promise<string> {
    signal.throwIfAborted();
    const handle = commands.start(file, args, { detached: true, captureStdout: true });
    let stopping: Promise<void> | undefined;
    const stop = (): void => {
      stopping ??= terminateProcessGroupAsync(handle);
      void stopping.catch(() => {}); // Joined below, including when the child fails first.
    };
    signal.addEventListener('abort', stop, { once: true });
    if (signal.aborted) {
      stop();
    }
    try {
      return await handle.resultPromise;
    } finally {
      signal.removeEventListener('abort', stop);
      // Also drain descendants after a successful or failed wrapper exit.
      if (handle.child.pid) {
        stop();
        await stopping?.catch(error => {
          commandCloseDrainError ||= new Error('Tool preparation cleanup could not be confirmed.', {
            cause: error,
          });
          throw error;
        });
      }
      signal.throwIfAborted();
    }
  },
  throwIfCommandCloseTimedOut(): void {
    if (commandCloseDrainError) {
      throw commandCloseDrainError;
    }
  },
};

/** Checks ancestry only while the service's owned child is still alive. */
export async function isProcessOwnedByServiceAsync(
  pid: number,
  child: ChildProcess,
  signal: AbortSignal
): Promise<boolean> {
  const seen = new Set<number>();
  for (let depth = 0; depth < 32; depth++) {
    signal.throwIfAborted();
    if (
      !Number.isSafeInteger(pid) ||
      pid <= 1 ||
      !child.pid ||
      child.exitCode != null ||
      child.signalCode != null ||
      seen.has(pid)
    ) {
      return false;
    }
    if (pid === child.pid) {
      return true;
    }
    seen.add(pid);
    try {
      pid = Number(
        (await commands.runAsync('ps', ['-p', String(pid), '-o', 'ppid='], signal)).trim()
      );
    } catch (error) {
      signal.throwIfAborted();
      if ((error as { code?: unknown }).code === 1) {
        return false;
      }
      throw error;
    }
  }
  return false;
}

/** EPERM means the process exists but cannot be signalled, as for an exited one awaiting reap. */
export function isProcessRunning(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    const code = (error as NodeJS.ErrnoException).code;
    if (code === 'ESRCH') {
      return false;
    }
    if (code === 'EPERM') {
      return true;
    }
    throw error;
  }
}

/**
 * Checks whether `pid` is still a live (non-zombie) process, optionally verifying its `lstart`
 * timestamp so a reused PID is not mistaken for the original controller.
 */
export async function isProcessRunningWithStartTimeAsync(
  pid: number,
  expectedStartTime?: string
): Promise<boolean> {
  if (!Number.isSafeInteger(pid) || pid <= 1 || !isProcessRunning(pid)) {
    return false;
  }
  const output = await commands
    .runAsync('ps', ['-p', String(pid), '-o', 'state=,lstart='])
    .catch(error => {
      if ((error as { code?: unknown }).code === 1) {
        return '';
      }
      throw error;
    });
  const trimmed = output.trim();
  if (!trimmed) {
    return false;
  }
  const match = trimmed.match(/^(\S+)\s+(.+)$/);
  if (!match) {
    return !trimmed.startsWith('Z');
  }
  const [, state, startTime] = match;
  if (state.startsWith('Z')) {
    return false;
  }
  if (expectedStartTime !== undefined && startTime.trim() !== expectedStartTime.trim()) {
    return false;
  }
  return true;
}

/** Signals a process; false when it is gone, true when it was signalled or cannot be. */
function signalProcess(pid: number, signal: NodeJS.Signals): boolean {
  try {
    process.kill(pid, signal);
  } catch (error) {
    const code = (error as NodeJS.ErrnoException).code;
    if (code === 'ESRCH') {
      return false;
    }
    if (code !== 'EPERM') {
      throw error;
    }
  }
  return true;
}

/**
 * macOS reports EPERM for a group whose only members have exited and await reaping, so EPERM
 * is resolved by checking for a member that is not a zombie.
 */
async function isProcessGroupRunningAsync(groupId: number): Promise<boolean> {
  try {
    process.kill(-groupId, 0);
    return true;
  } catch (error) {
    const code = (error as NodeJS.ErrnoException).code;
    if (code === 'ESRCH') {
      return false;
    }
    if (code !== 'EPERM') {
      throw error;
    }
  }
  const members = await commands.runAsync('ps', ['-A', '-o', 'pgid=,stat=']);
  return members
    .trim()
    .split('\n')
    .some(line => {
      const [pgid, stat = ''] = line.trim().split(/\s+/);
      return Number(pgid) === groupId && !stat.startsWith('Z');
    });
}

type StopTreeContext = {
  groupId: number;
  needsGroupKill: boolean;
};

async function stopProcessTreeAsync(
  pid: number,
  deadlineMs: number,
  ownedChildProcess?: ChildProcess,
  stopIntent?: StopTreeContext
): Promise<void> {
  const children = await commands.runAsync('pgrep', ['-P', String(pid)]).catch(error => {
    if (error.code !== 1) {
      throw error;
    }
    return '';
  });
  if (
    ownedChildProcess &&
    (ownedChildProcess.exitCode != null || ownedChildProcess.signalCode != null)
  ) {
    if (stopIntent) {
      // Do not inspect or signal unverified pgrep PIDs after wrapper exit; the caller drains the
      // exclusive process group instead.
      return;
    }
    throw new Error(
      'A Simulator service launcher exited before its child processes could be identified; cleanup could not be confirmed.'
    );
  }
  const descendants = await Promise.allSettled(
    children
      .trim()
      .split(/\s+/)
      .filter(Boolean)
      .map(child => stopProcessTreeAsync(Number(child), deadlineMs, undefined, stopIntent))
  );
  const failedDescendant = descendants.find(result => result.status === 'rejected');
  if (failedDescendant?.status === 'rejected') {
    throw failedDescendant.reason;
  }
  if (
    ownedChildProcess &&
    (ownedChildProcess.exitCode != null || ownedChildProcess.signalCode != null)
  ) {
    // A detached launcher still owns its exclusive process group, which the caller drains next.
    // A foreground wrapper without an exclusive group can only exit cleanly (0).
    if (stopIntent || ownedChildProcess.exitCode === 0) {
      return;
    }
    throw new Error(
      'A Simulator service launcher exited unexpectedly while its child processes were stopping; cleanup could not be confirmed.'
    );
  }
  if (!isProcessRunning(pid)) {
    return;
  }
  try {
    if (ownedChildProcess) {
      if (!ownedChildProcess.kill('SIGTERM')) {
        if (stopIntent) {
          return;
        }
        throw new Error(
          'A Simulator service launcher exited before it could be stopped safely; cleanup could not be confirmed.'
        );
      }
    } else if (!signalProcess(pid, 'SIGTERM')) {
      return;
    }
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'ESRCH') {
      throw error;
    }
    return;
  }
  // ChildProcess is authoritative once its exit is observed; the numeric PID could be reused.
  const hasExited = (): boolean =>
    ownedChildProcess !== undefined &&
    (ownedChildProcess.exitCode != null || ownedChildProcess.signalCode != null);
  while (!hasExited() && isProcessRunning(pid)) {
    const state = await commands
      .runAsync('ps', ['-p', String(pid), '-o', 'state='])
      .catch(error => {
        if (error.code === 1 && (hasExited() || !isProcessRunning(pid))) {
          return '';
        }
        throw error;
      });
    if (hasExited() || state.trim().startsWith('Z') || !isProcessRunning(pid)) {
      return;
    }
    if (Date.now() >= deadlineMs) {
      if (stopIntent) {
        if (ownedChildProcess !== undefined) {
          stopIntent.needsGroupKill = true;
          return;
        }
        // Only defer to process-group SIGKILL if this stubborn descendant belongs to the exclusive
        // process group; a descendant that detached into another group must still fail closed.
        const pgidOutput = await commands
          .runAsync('ps', ['-p', String(pid), '-o', 'pgid='])
          .catch(error => {
            if (error.code === 1 && !isProcessRunning(pid)) {
              return '';
            }
            throw error;
          });
        const pgid = pgidOutput.trim();
        if (!pgid || !isProcessRunning(pid)) {
          return;
        }
        if (Number(pgid) === stopIntent.groupId) {
          stopIntent.needsGroupKill = true;
          return;
        }
      }
      throw new Error(
        `Simulator service process ${pid} is still running; cleanup could not be confirmed.`
      );
    }
    await sleepAsync(100);
  }
}

export async function stopProcessAndDescendantsAsync(
  processHandle: ChildProcessHandle,
  allowCompletedProcess = false,
  sigtermGraceMs?: number
): Promise<void> {
  const { child } = processHandle;
  const groupId = processHandle.processGroupId;
  if (groupId !== undefined && groupId !== child.pid) {
    throw new Error('The Simulator service process group does not belong to its owned launcher.');
  }
  if (child.pid && child.exitCode == null && child.signalCode == null) {
    const stopIntent = groupId === undefined ? undefined : { groupId, needsGroupKill: false };
    const graceMs =
      sigtermGraceMs ??
      (groupId === undefined ? FOREGROUND_SIGTERM_GRACE_MS : DETACHED_SIGTERM_GRACE_MS);
    try {
      await stopProcessTreeAsync(child.pid, Date.now() + graceMs, child, stopIntent);
    } catch (error) {
      if (groupId !== undefined) {
        // Still drain the owned group before failing closed on a tree-stop error (e.g. an escaped
        // descendant or ps failure) so owned members are not left running.
        await terminateProcessGroupAsync(processHandle).catch(() => {});
      }
      throw error;
    }
    if (groupId !== undefined) {
      // A supervisor can respawn children after the initial snapshot. Its exclusive group must
      // also be empty; draining only the children we discovered is not sufficient.
      await terminateProcessGroupAsync(
        processHandle,
        undefined,
        stopIntent?.needsGroupKill ? ['SIGKILL'] : undefined
      );
    }
  } else if (groupId !== undefined) {
    // An exited detached launcher still owns its exclusive process group until every member exits;
    // drain that group without probing the possibly reused wrapper PID.
    await terminateProcessGroupAsync(processHandle);
  } else if (child.pid && !allowCompletedProcess) {
    // Never inspect a reused wrapper PID or infer that its descendants have also exited.
    throw new Error(
      'A Simulator service exited before its child processes could be stopped; cleanup could not be confirmed.'
    );
  }
  await processHandle.resultPromise.catch(() => {});
  commands.throwIfCommandCloseTimedOut();
}

/**
 * Stops a process group that has nothing to finalize. The handle must lead its own group
 * (`commands.start(..., { detached: true })`), so children spawned or respawned during the stop are
 * signalled too, and the group ID cannot be reused while any member is alive.
 */
export async function terminateProcessGroupAsync(
  processHandle: ChildProcessHandle,
  graceMs = 5_000,
  signals: readonly ('SIGTERM' | 'SIGKILL')[] = ['SIGTERM', 'SIGKILL']
): Promise<void> {
  const groupId = processHandle.child.pid;
  if (!groupId) {
    throw new Error('A Simulator service has no process group; cleanup could not be confirmed.');
  }
  for (const signal of signals) {
    if (!(await isProcessGroupRunningAsync(groupId)) || !signalProcess(-groupId, signal)) {
      break;
    }
    const deadline = Date.now() + graceMs;
    while ((await isProcessGroupRunningAsync(groupId)) && Date.now() < deadline) {
      await sleepAsync(100);
    }
  }
  if (await isProcessGroupRunningAsync(groupId)) {
    throw new Error(
      `Simulator service process group ${groupId} is still running; cleanup could not be confirmed.`
    );
  }
  await processHandle.resultPromise.catch(() => {});
  commands.throwIfCommandCloseTimedOut();
}
