import { SystemError } from '@expo/eas-build-job';

import { type CustomBuildContext } from '../../customBuildContext';
import { type AndroidEmulatorUnexpectedExit } from '../../utils/AndroidEmulatorUtils';

/** The tracking code of the error that ends a session when its Android Emulator exits unexpectedly. */
export const ANDROID_EMULATOR_EXITED_UNEXPECTEDLY = 'EAS_ANDROID_EMULATOR_EXITED_UNEXPECTEDLY';

type ExitWatch = {
  error?: SystemError;
  listeners: Set<(error: SystemError) => void>;
};

// A worker can execute more than one job; each job watches the emulators that it started.
const watches = new WeakMap<CustomBuildContext, ExitWatch>();

function getWatch(ctx: CustomBuildContext): ExitWatch {
  let watch = watches.get(ctx);
  if (!watch) {
    watch = { listeners: new Set() };
    watches.set(ctx, watch);
  }
  return watch;
}

/**
 * Records that an emulator of this job exited although the worker did not stop it. The session
 * cannot continue without its device, and an emulator exit is a failure on Expo's side, so the
 * session ends with a system error. Only the first exit counts.
 */
export function recordUnexpectedAndroidEmulatorExit(
  ctx: CustomBuildContext,
  exit: AndroidEmulatorUnexpectedExit
): void {
  const watch = getWatch(ctx);
  if (watch.error) {
    return;
  }
  const error = new SystemError(
    `Android Emulator ${exit.emulator} exited unexpectedly (exit code: ${exit.code ?? 'none'}, signal: ${exit.signal ?? 'none'}). The session cannot continue without it.`,
    {
      trackingCode: ANDROID_EMULATOR_EXITED_UNEXPECTEDLY,
      metadata: {
        emulator: exit.emulator,
        exitCode: exit.code,
        signal: exit.signal,
        exitedAt: exit.exitedAt.toISOString(),
      },
    }
  );
  watch.error = error;
  for (const listener of watch.listeners) {
    listener(error);
  }
}

/**
 * Calls `listener` with the session error when an emulator of this job exits unexpectedly, at once
 * if one already has. Returns a function that stops the watch.
 */
export function watchUnexpectedAndroidEmulatorExit(
  ctx: CustomBuildContext,
  listener: (error: SystemError) => void
): () => void {
  const watch = getWatch(ctx);
  if (watch.error) {
    listener(watch.error);
    return () => {};
  }
  watch.listeners.add(listener);
  return () => {
    watch.listeners.delete(listener);
  };
}
