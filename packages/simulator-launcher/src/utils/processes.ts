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
const INTERMEDIATE_PARENT_SIGTERM_GRACE_MS = 2_000;
const ABORT_SIGKILL_GRACE_MS = 5_000;
const MAX_SIGKILL_DRAIN_MS = 5_000;
export const PS_PROBE_TIMEOUT_MS = 5_000;

let commandCloseDrainError: Error | undefined;
const childCloseDrainErrors = new WeakMap<ChildProcess, Error>();
const retiredProcessGroups = new WeakSet<ChildProcessHandle>();
const unconfirmedTreeStopErrors = new WeakMap<ChildProcessHandle, unknown>();
const pendingDeferredDescendants = new WeakMap<
  ChildProcessHandle,
  { pid: number; startTime?: string }[]
>();

/**
 * Normalizes `ps` formatting to `/etc/localtime` + `C` locale so job `TZ`/`LC_*` overrides do not
 * change `lstart` strings relative to the system LaunchAgent that started the controller.
 */
export function getNormalizedPsEnv(): NodeJS.ProcessEnv {
  const env: NodeJS.ProcessEnv = { ...process.env, LC_ALL: 'C' };
  delete env.TZ;
  delete env.LC_TIME;
  delete env.LANG;
  return env;
}

async function runOwnedCommandAsync(
  file: string,
  args: string[],
  signal: AbortSignal,
  env?: NodeJS.ProcessEnv
): Promise<string> {
  signal.throwIfAborted();
  const handle = commands.start(file, args, { detached: true, captureStdout: true, env });
  let stopping: Promise<void> | undefined;
  let rejectAbortDrain: ((error: unknown) => void) | undefined;
  const abortDrainFailed = new Promise<never>((_resolve, reject) => {
    rejectAbortDrain = reject;
  });
  void abortDrainFailed.catch(() => {});
  const stop = (): void => {
    stopping ??= terminateProcessGroupAsync(handle).catch(error => {
      const drainError = new Error('Tool preparation cleanup could not be confirmed.', {
        cause: error,
      });
      commandCloseDrainError ||= drainError;
      handle.child.stdout?.destroy();
      handle.child.unref();
      rejectAbortDrain?.(error);
      throw error;
    });
    void stopping.catch(() => {}); // Joined below, including when the child fails first.
  };
  signal.addEventListener('abort', stop, { once: true });
  if (signal.aborted) {
    stop();
  }
  try {
    return await Promise.race([handle.resultPromise, abortDrainFailed]);
  } finally {
    signal.removeEventListener('abort', stop);
    // Also drain descendants after a successful or failed wrapper exit.
    if (handle.child.pid) {
      stop();
      await stopping;
    }
    signal.throwIfAborted();
  }
}

export const commands = {
  start(
    file: string,
    args: string[],
    {
      signal,
      captureStdout = false,
      detached = false,
      logPath,
      env,
    }: {
      signal?: AbortSignal;
      captureStdout?: boolean;
      /** Lead a new process group so cleanup can stop children that respawn. */
      detached?: boolean;
      /** Private console output for a service that a worker adopts later. */
      logPath?: string;
      env?: NodeJS.ProcessEnv;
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
        ...(env ? { env } : {}),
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
          const drainError = new Error(
            `${file} did not finish closing within 130 seconds after exit or error; Simulator cleanup could not be confirmed.`,
            {
              cause: error,
            }
          );
          childCloseDrainErrors.set(child, drainError);
          commandCloseDrainError ||= drainError;
          try {
            child.kill('SIGKILL');
          } catch {
            /* Teardown remains failed. */
          }
          child.stdout?.destroy();
          child.unref();
          reject(error ?? drainError);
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
  async runAsync(
    file: string,
    args: string[],
    signal?: AbortSignal,
    options?: { env?: NodeJS.ProcessEnv }
  ): Promise<string> {
    if (signal) {
      return await runOwnedCommandAsync(file, args, signal, options?.env);
    }
    return await commands.start(file, args, {
      captureStdout: true,
      env: options?.env,
    }).resultPromise;
  },
  /** Finite tool preparation: cancellation stops the whole owned group before returning. */
  async runOwnedAsync(file: string, args: string[], signal: AbortSignal): Promise<string> {
    return await runOwnedCommandAsync(file, args, signal);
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
  expectedStartTime?: string,
  signal?: AbortSignal
): Promise<boolean> {
  if (!Number.isSafeInteger(pid) || pid <= 1 || !isProcessRunning(pid)) {
    return false;
  }
  const output = await commands
    .runAsync(
      'ps',
      ['-p', String(pid), '-o', 'state=,lstart='],
      signal ?? AbortSignal.timeout(PS_PROBE_TIMEOUT_MS),
      {
        env: getNormalizedPsEnv(),
      }
    )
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

/**
 * Permanently retires a completed detached handle once its process group is observed empty,
 * preventing later cleanup from probing or signalling a numeric PGID after OS PID reuse.
 */
export async function retireIfProcessGroupEmptyAsync(
  processHandle: ChildProcessHandle
): Promise<boolean> {
  const groupId = processHandle.processGroupId;
  if (groupId === undefined || groupId !== processHandle.child.pid) {
    return false;
  }
  if (retiredProcessGroups.has(processHandle)) {
    return true;
  }
  if (!(await isProcessGroupRunningAsync(groupId))) {
    retiredProcessGroups.add(processHandle);
    return true;
  }
  return false;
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
  const members = await commands.runAsync(
    'ps',
    ['-A', '-o', 'pgid=,stat='],
    AbortSignal.timeout(PS_PROBE_TIMEOUT_MS)
  );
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
  graceMs: number;
  needsGroupKill: boolean;
  deferredDescendants: { pid: number; startTime?: string }[];
};

async function stopProcessTreeAsync(
  pid: number,
  deadlineMs: number,
  ownedChildProcess?: ChildProcess,
  stopIntent?: StopTreeContext
): Promise<void> {
  const children = await commands
    .runAsync('pgrep', ['-P', String(pid)], AbortSignal.timeout(PS_PROBE_TIMEOUT_MS))
    .catch(error => {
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
  // If a stubborn descendant already consumed the shared deadline, still give its parent a brief
  // window to handle SIGTERM before escalating the process group to SIGKILL.
  const nodeDeadlineMs = stopIntent?.needsGroupKill
    ? Math.max(
        deadlineMs,
        Date.now() + Math.min(stopIntent.graceMs, INTERMEDIATE_PARENT_SIGTERM_GRACE_MS)
      )
    : deadlineMs;
  while (!hasExited() && isProcessRunning(pid)) {
    const state = await commands
      .runAsync('ps', ['-p', String(pid), '-o', 'state='], AbortSignal.timeout(PS_PROBE_TIMEOUT_MS))
      .catch(error => {
        if (error.code === 1 && (hasExited() || !isProcessRunning(pid))) {
          return '';
        }
        throw error;
      });
    if (hasExited() || state.trim().startsWith('Z') || !isProcessRunning(pid)) {
      return;
    }
    if (Date.now() >= nodeDeadlineMs) {
      if (stopIntent) {
        if (ownedChildProcess !== undefined) {
          stopIntent.needsGroupKill = true;
          return;
        }
        // Only defer to process-group SIGKILL if this stubborn descendant belongs to the exclusive
        // process group; record its identity so cleanup re-verifies exit after group SIGKILL in
        // case it calls setsid() during its parent's grace window.
        const pgidOutput = await commands
          .runAsync(
            'ps',
            ['-p', String(pid), '-o', 'pgid=', '-o', 'lstart='],
            AbortSignal.timeout(PS_PROBE_TIMEOUT_MS),
            { env: getNormalizedPsEnv() }
          )
          .catch(error => {
            if (error.code === 1 && !isProcessRunning(pid)) {
              return '';
            }
            throw error;
          });
        const pgidMatch = pgidOutput.trim().match(/^(\d+)(?:\s+(.+))?$/);
        if (!pgidMatch || !isProcessRunning(pid)) {
          return;
        }
        if (Number(pgidMatch[1]) === stopIntent.groupId) {
          stopIntent.needsGroupKill = true;
          stopIntent.deferredDescendants.push({
            pid,
            startTime: pgidMatch[2]?.trim() || undefined,
          });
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

async function verifyDeferredDescendantsStoppedAsync(
  processHandle: ChildProcessHandle
): Promise<void> {
  const pending = pendingDeferredDescendants.get(processHandle);
  if (!pending?.length) {
    return;
  }
  const remaining: { pid: number; startTime?: string }[] = [];
  for (let index = 0; index < pending.length; index++) {
    const descendant = pending[index];
    let stillRunning: boolean;
    try {
      stillRunning = await isProcessRunningWithStartTimeAsync(descendant.pid, descendant.startTime);
    } catch (error) {
      // Preserve unverified descendants on probe failure so retries must re-verify them.
      pendingDeferredDescendants.set(processHandle, [...remaining, ...pending.slice(index)]);
      throw error;
    }
    if (stillRunning) {
      remaining.push(descendant);
    }
  }
  if (remaining.length) {
    pendingDeferredDescendants.set(processHandle, remaining);
    throw new Error(
      `Simulator service process ${remaining[0].pid} escaped its process group and is still running; cleanup could not be confirmed.`
    );
  }
  pendingDeferredDescendants.delete(processHandle);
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
  const previousTreeError = unconfirmedTreeStopErrors.get(processHandle);
  if (previousTreeError !== undefined) {
    if (groupId !== undefined && !retiredProcessGroups.has(processHandle)) {
      await terminateProcessGroupAsync(processHandle).catch(() => {});
    }
    throw previousTreeError;
  }
  const graceMs =
    sigtermGraceMs ??
    (groupId === undefined ? FOREGROUND_SIGTERM_GRACE_MS : DETACHED_SIGTERM_GRACE_MS);
  if (child.pid && child.exitCode == null && child.signalCode == null) {
    const stopIntent: StopTreeContext | undefined =
      groupId === undefined
        ? undefined
        : { groupId, graceMs, needsGroupKill: false, deferredDescendants: [] };
    const deadlineMs = Date.now() + graceMs;
    try {
      await stopProcessTreeAsync(child.pid, deadlineMs, child, stopIntent);
    } catch (error) {
      if (groupId !== undefined) {
        // Latch the tree-stop failure before draining the wrapper's group so a later retry cannot
        // mistake the newly emptied wrapper group for confirmation that an escaped child exited.
        unconfirmedTreeStopErrors.set(processHandle, error);
        await terminateProcessGroupAsync(
          processHandle,
          stopIntent?.needsGroupKill
            ? MAX_SIGKILL_DRAIN_MS
            : Math.max(MAX_SIGKILL_DRAIN_MS, deadlineMs - Date.now()),
          stopIntent?.needsGroupKill ? ['SIGKILL'] : undefined
        ).catch(() => {});
      }
      throw error;
    }
    if (groupId !== undefined) {
      if (stopIntent?.deferredDescendants.length) {
        // Persist deferred identities before group draining so a drain failure cannot lose them.
        pendingDeferredDescendants.set(processHandle, stopIntent.deferredDescendants);
      }
      // A supervisor can respawn children after the initial snapshot. Its exclusive group must
      // also be empty; draining only the children we discovered is not sufficient.
      await terminateProcessGroupAsync(
        processHandle,
        stopIntent?.needsGroupKill
          ? MAX_SIGKILL_DRAIN_MS
          : Math.max(MAX_SIGKILL_DRAIN_MS, deadlineMs - Date.now()),
        stopIntent?.needsGroupKill ? ['SIGKILL'] : undefined
      );
    }
  } else if (groupId !== undefined) {
    if (!retiredProcessGroups.has(processHandle)) {
      // An exited detached launcher still owns its exclusive process group until every member
      // exits; drain that group without probing the possibly reused wrapper PID.
      await terminateProcessGroupAsync(processHandle, sigtermGraceMs ?? MAX_SIGKILL_DRAIN_MS);
    }
  } else if (child.pid && !allowCompletedProcess) {
    // Never inspect a reused wrapper PID or infer that its descendants have also exited.
    throw new Error(
      'A Simulator service exited before its child processes could be stopped; cleanup could not be confirmed.'
    );
  }
  await verifyDeferredDescendantsStoppedAsync(processHandle);
  await processHandle.resultPromise.catch(() => {});
  const closeDrainError = childCloseDrainErrors.get(child);
  if (closeDrainError) {
    throw closeDrainError;
  }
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
  if (!retiredProcessGroups.has(processHandle)) {
    let groupEmpty = false;
    for (const signal of signals) {
      if (!(await isProcessGroupRunningAsync(groupId)) || !signalProcess(-groupId, signal)) {
        groupEmpty = true;
        retiredProcessGroups.add(processHandle);
        break;
      }
      const waitMs = signal === 'SIGKILL' ? Math.min(graceMs, MAX_SIGKILL_DRAIN_MS) : graceMs;
      const deadline = Date.now() + waitMs;
      while (Date.now() < deadline) {
        if (!(await isProcessGroupRunningAsync(groupId))) {
          groupEmpty = true;
          retiredProcessGroups.add(processHandle);
          break;
        }
        await sleepAsync(100);
      }
      if (groupEmpty) {
        break;
      }
    }
    if (!groupEmpty && (await isProcessGroupRunningAsync(groupId))) {
      throw new Error(
        `Simulator service process group ${groupId} is still running; cleanup could not be confirmed.`
      );
    }
    retiredProcessGroups.add(processHandle);
  }
  await processHandle.resultPromise.catch(() => {});
  const closeDrainError = childCloseDrainErrors.get(processHandle.child);
  if (closeDrainError) {
    throw closeDrainError;
  }
}
