import { BuildRuntimePlatform, type BuildStepEnv } from '@expo/steps';

// Only the AIM boot step writes this after it verifies the guest. ANDROID_SERIAL alone
// may also be set on ordinary macOS jobs.
export const AIM_ANDROID_SERIAL_ENV = 'EAS_AIM_ANDROID_SERIAL';

export function getDeviceSessionPlatform(
  host: BuildRuntimePlatform,
  env?: BuildStepEnv
): 'android' | 'ios' {
  return host === BuildRuntimePlatform.LINUX || env?.[AIM_ANDROID_SERIAL_ENV] ? 'android' : 'ios';
}
