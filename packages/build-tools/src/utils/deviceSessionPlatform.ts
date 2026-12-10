import { BuildRuntimePlatform, type BuildStepEnv } from '@expo/steps';

// Only the AIM boot step writes this after it verifies the guest. ANDROID_SERIAL alone
// may also be set on ordinary macOS jobs.
export const AIM_ANDROID_SERIAL_ENV = 'EAS_AIM_ANDROID_SERIAL';
export const AIM_ANDROID_VIDEO_SOCKET_ENV = 'EAS_AIM_ANDROID_VIDEO_SOCKET';
export const AIM_ANDROID_HUB_VERSION_ENV = 'EAS_AIM_ANDROID_HUB_VERSION';

export function getDeviceSessionPlatform(
  host: BuildRuntimePlatform,
  env?: BuildStepEnv
): 'android' | 'ios' {
  return host === BuildRuntimePlatform.LINUX || env?.[AIM_ANDROID_SERIAL_ENV] ? 'android' : 'ios';
}
