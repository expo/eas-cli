import { SystemError } from '@expo/eas-build-job';
import spawn, { SpawnResult } from '@expo/turtle-spawn';

/** Whether the process `pid` exists. EPERM means it does. */
export function isProcessRunning(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch (error: any) {
    return error?.code === 'EPERM';
  }
}

/** Whether any process in the group led by `pgid` exists. EPERM means it does. */
export function isProcessGroupRunning(pgid: number): boolean {
  try {
    process.kill(-pgid, 0);
    return true;
  } catch (error: any) {
    return error?.code === 'EPERM';
  }
}

/**
 * Kill a detached spawn's process group. Negated pid targets the group so bash/sleep
 * children cannot survive after the parent is gone.
 */
export function killProcessGroup(
  child: { pid?: number; kill(signal?: NodeJS.Signals): void },
  signal: NodeJS.Signals = 'SIGTERM'
): void {
  if (child.pid == null) {
    return;
  }
  try {
    process.kill(-child.pid, signal);
  } catch (error: any) {
    // ESRCH means the process group no longer exists, so there is nothing left to stop.
    if (error?.code !== 'ESRCH') {
      child.kill(signal);
    }
  }
}

/**
 * Kill each of the given pids. A process tree collected with
 * getParentAndDescendantProcessPidsAsync can shrink before the kill lands (e.g. a child
 * exits on its own, or exits because its parent was just killed), so pids that no longer
 * exist are skipped instead of throwing ESRCH.
 */
export function killProcesses(pids: number[], signal: NodeJS.Signals = 'SIGTERM'): void {
  for (const pid of pids) {
    try {
      process.kill(pid, signal);
    } catch (error: any) {
      if (error?.code !== 'ESRCH') {
        throw error;
      }
    }
  }
}

async function getChildrenPidsAsync(parentPids: number[]): Promise<number[]> {
  try {
    const result = await spawn('pgrep', ['-P', parentPids.join(',')], {
      stdio: 'pipe',
    });
    return result.stdout
      .toString()
      .split('\n')
      .map(i => Number(i.trim()))
      .filter(i => i);
  } catch {
    return [];
  }
}

export async function getParentAndDescendantProcessPidsAsync(ppid: number): Promise<number[]> {
  const children = new Set<number>([ppid]);
  let shouldCheckAgain = true;
  while (shouldCheckAgain) {
    const pids = await getChildrenPidsAsync([...children]);
    shouldCheckAgain = false;
    for (const pid of pids) {
      if (!children.has(pid)) {
        shouldCheckAgain = true;
        children.add(pid);
      }
    }
  }
  return [...children];
}

export async function isProcessDescendantOfAsync(
  pid: number,
  ancestorPid: number
): Promise<boolean> {
  let currentPid = pid;
  while (currentPid > 0) {
    if (currentPid === ancestorPid) {
      return true;
    }

    try {
      const result = await spawn('ps', ['-p', String(currentPid), '-o', 'ppid='], {
        stdio: 'pipe',
      });
      const parentPid = Number(result.stdout.toString().trim());
      if (!Number.isInteger(parentPid) || parentPid <= 0 || parentPid === currentPid) {
        return false;
      }
      currentPid = parentPid;
    } catch {
      return false;
    }
  }
  return false;
}

export function throwIfToolIsMissing(tool: string, error: unknown): void {
  if ((error as NodeJS.ErrnoException).code === 'ENOENT') {
    throw new SystemError(`${tool} is not installed or is not available on the worker PATH.`, {
      cause: error,
    });
  }
}

export function throwIfToolDidNotFinish(tool: string, error: unknown): void {
  throwIfToolIsMissing(tool, error);
  if (typeof (error as Partial<SpawnResult>).status !== 'number') {
    throw new SystemError(
      `The worker got no exit code from ${tool}, so the result of the tool is not known. Run the build again, and contact Expo support if it keeps failing.`,
      { cause: error }
    );
  }
}
