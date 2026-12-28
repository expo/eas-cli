import { BuildRuntimePlatform } from '@expo/steps';

import { getDeviceSessionPlatform } from '../deviceSessionPlatform';

describe(getDeviceSessionPlatform, () => {
  it('defaults to Android on Linux and iOS on macOS', () => {
    expect(getDeviceSessionPlatform(BuildRuntimePlatform.LINUX)).toBe('android');
    expect(getDeviceSessionPlatform(BuildRuntimePlatform.DARWIN)).toBe('ios');
  });

  it('keeps an unrelated ADB target on a macOS worker from changing an iOS session', () => {
    expect(
      getDeviceSessionPlatform(BuildRuntimePlatform.DARWIN, { ANDROID_SERIAL: 'emulator-5554' })
    ).toBe('ios');
  });

  it('selects Android on macOS when the session has its own Android serial', () => {
    expect(
      getDeviceSessionPlatform(BuildRuntimePlatform.DARWIN, { EAS_AIM_SERIAL: '127.0.0.1:5641' })
    ).toBe('android');
  });
});
