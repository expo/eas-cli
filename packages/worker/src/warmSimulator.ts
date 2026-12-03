import {
  PackageManager,
  resolveConfiguredPackageManager,
  resolvePackageExec,
} from '@expo/build-tools/dist/utils/packageManager';
import { killProcessGroup } from '@expo/build-tools/dist/utils/processes';
import { type Job } from '@expo/eas-build-job';
import spawn from '@expo/turtle-spawn';
import fs from 'node:fs/promises';

// The launcher waits 30 seconds before force-stopping. Allow time for the package manager and PID checks.
const STOP_COMMAND_TIMEOUT_MS = 45_000;

/** Request warmup shutdown unless this job opts into warm Simulator adoption. */
export async function maybeStopWarmSimulatorAsync(job: Job): Promise<void> {
  if (
    process.platform !== 'darwin' ||
    job.builderEnvironment?.env?.EAS_USE_WARM_SIMULATOR === '1'
  ) {
    return;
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
    return;
  }
  // Legacy launchers record `ps lstart` using the host locale and time zone.
  const jobEnv = Object.entries(job.builderEnvironment?.env ?? {}).filter(
    ([key]) => !/^(?:TZ|LANG|LANGUAGE|LC_.*)$/.test(key)
  );
  const env = { ...process.env, ...Object.fromEntries(jobEnv) };
  const { command, args } = resolvePackageExec(
    resolveConfiguredPackageManager(env, PackageManager.BUN),
    ['@expo/simulator-launcher@latest', 'stop']
  );
  const stop = spawn(command, args, { env, stdio: 'pipe', detached: true });
  const timeout = setTimeout(
    () => killProcessGroup(stop.child, 'SIGKILL'),
    STOP_COMMAND_TIMEOUT_MS
  );
  try {
    await stop;
  } finally {
    clearTimeout(timeout);
  }
}
