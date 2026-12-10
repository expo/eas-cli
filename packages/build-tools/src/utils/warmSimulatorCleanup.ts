import { SystemError } from '@expo/eas-build-job';
import spawn from '@expo/turtle-spawn';
import { existsSync } from 'node:fs';
import fs from 'node:fs/promises';
import { setTimeout as sleepAsync } from 'node:timers/promises';
import semver from 'semver';

const LAUNCHER_STATE_FILE = '/tmp/expo-simulator-startup.json';
const STARTUP_SCRIPT = '/usr/local/share/vm-tools/startup.sh';

type RetiredResidentSimulator = { udid: string; serveSimVersion: string };

/**
 * The worker stops warmup in the background for a job that does not use the warm Simulator. Wait
 * here, before the job changes a Simulator, until the launcher records that its cleanup finished.
 */
export async function waitForWarmSimulatorCleanupAsync(
  env: NodeJS.ProcessEnv,
  {
    timeoutMs = 150_000,
    pollMs = 250,
    signal,
    inspectRetiredWarmup = false,
  }: {
    timeoutMs?: number;
    pollMs?: number;
    signal?: AbortSignal;
    inspectRetiredWarmup?: boolean;
  } = {}
): Promise<RetiredResidentSimulator | undefined> {
  const usesWarmup = env.EAS_USE_WARM_SIMULATOR === '1';
  if (process.platform !== 'darwin' || (usesWarmup && !inspectRetiredWarmup)) {
    return;
  }
  const deadline = Date.now() + timeoutMs;
  let bootUuid: string | undefined;
  for (;;) {
    signal?.throwIfAborted();
    let state: {
      status?: unknown;
      error?: unknown;
      bootUuid?: unknown;
      residentEgress?: unknown;
      serveSimVersion?: unknown;
      server?: { startupDevice?: unknown } | null;
      device?: { udid?: unknown } | null;
    };
    try {
      state = JSON.parse(await fs.readFile(LAUNCHER_STATE_FILE, 'utf8'));
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'ENOENT' && !existsSync(STARTUP_SCRIPT)) {
        return;
      }
      // Warmup may still be loading; only disabled confirms cleanup on an enabled VM.
      state = {};
    }
    // A rejected warm claim already joined cleanup before its caller falls back.
    // Read its receipt without waiting on unrelated active warmup.
    if (usesWarmup && (state.status !== 'disabled' || state.residentEgress !== true)) {
      return;
    }
    if (state.status === 'disabled' && typeof state.bootUuid === 'string') {
      bootUuid ??= (
        await spawn('/usr/sbin/sysctl', ['-n', 'kern.bootsessionuuid'], {
          signal,
          timeout: Math.max(1, deadline - Date.now()),
        })
      ).stdout.trim();
      if (!bootUuid) {
        throw new SystemError('Could not read the current VM boot ID.');
      }
      if (state.bootUuid === bootUuid) {
        if (state.residentEgress !== true) {
          return;
        }
        const udid = state.server?.startupDevice ?? state.device?.udid;
        const version = state.serveSimVersion;
        if (
          typeof udid !== 'string' ||
          !udid.trim() ||
          typeof version !== 'string' ||
          !semver.valid(version) ||
          version.trim() !== version ||
          version.startsWith('v')
        ) {
          throw new SystemError(
            'The Simulator launcher did not report which device or serve-sim version it prepared for local egress. Retry the job.'
          );
        }
        return { udid, serveSimVersion: version };
      }
    }
    if (usesWarmup) {
      return;
    }
    if (Date.now() >= deadline) {
      throw new SystemError(
        `Warm Simulator cleanup did not finish${typeof state.error === 'string' ? ` (${state.error})` : ''}; the Simulator cannot be used.`
      );
    }
    // The signal is checked at each poll, so a cancelled job stops within one interval.
    await sleepAsync(pollMs);
  }
}
