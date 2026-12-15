import { BuildRuntimePlatform, type BuildStepEnv } from '@expo/steps';

// The AIM step reserves this target locally, then publishes it to later steps after
// verifying the guest. ANDROID_SERIAL alone may also be set on ordinary macOS jobs.
export const AIM_SERIAL_ENV = 'EAS_AIM_SERIAL';
export const AIM_VIDEO_SOCKET_ENV = 'EAS_AIM_VIDEO_SOCKET';
export const AIM_HUB_VERSION = '0.27.1-canary-20261210-97ac024';
export const AIM_REFRESH_RATE_HZ = '120';

export function getDeviceSessionPlatform(
  host: BuildRuntimePlatform,
  env?: BuildStepEnv
): 'android' | 'ios' {
  return host === BuildRuntimePlatform.LINUX || env?.[AIM_SERIAL_ENV] ? 'android' : 'ios';
}
