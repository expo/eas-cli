import {
  PackageManager,
  resolveConfiguredPackageManager,
  resolvePackageExec,
} from '@expo/build-tools/dist/utils/packageManager';
import { killProcessGroup } from '@expo/build-tools/dist/utils/processes';
import { getWarmSimulatorStopEnvironment } from '@expo/build-tools/dist/utils/warmSimulator';
import { type Job } from '@expo/eas-build-job';
import spawn from '@expo/turtle-spawn';
import fs from 'node:fs/promises';

// Keep the existing 150s outer cap so older launcher versions (up to 140s) finish undisturbed during rollout
// and `bun x @latest` has download headroom. Normal stops and 30s force-stops exit without hitting this timer.
const STOP_COMMAND_TIMEOUT_MS = 150_000;

/** Request warmup shutdown unless this job opts into warm Simulator adoption. Returns true if stop ran. */
export async function maybeStopWarmSimulatorAsync(job: Job): Promise<boolean> {
  if (
    process.platform !== 'darwin' ||
    job.builderEnvironment?.env?.EAS_USE_WARM_SIMULATOR === '1'
  ) {
    return false;
  }
  const warmupFiles = await Promise.all(
    ['/usr/local/share/vm-tools/startup.sh', '/tmp/expo-simulator-startup.json'].map(file =>
      fs.access(file).then(
        () => true,
        error => {
          if ((error as NodeJS.ErrnoException).code === 'ENOENT') {
            return false;
          }
          throw error;
        }
      )
    )
  );
  if (!warmupFiles.some(Boolean)) {
    return false;
  }
  const env = getWarmSimulatorStopEnvironment({ ...process.env, ...job.builderEnvironment?.env });
  const { command, args } = resolvePackageExec(
    resolveConfiguredPackageManager(env, PackageManager.BUN),
    ['@expo/simulator-launcher@latest', 'stop']
  );
  const stop = spawn(command, args, {
    env: { ...env, EAS_WARM_SIMULATOR_BACKGROUND_STOP: '1' },
    stdio: 'pipe',
    detached: true,
  });
  const timeout = setTimeout(
    () => killProcessGroup(stop.child, 'SIGKILL'),
    STOP_COMMAND_TIMEOUT_MS
  );
  try {
    await stop;
    return true;
  } finally {
    clearTimeout(timeout);
  }
}
