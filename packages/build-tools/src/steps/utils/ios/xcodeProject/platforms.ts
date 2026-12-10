export interface ApplePlatform {
  name: string;
  deviceSdk: string;
  simulatorSdk: string;
  platformFilterValue: string;
}

export const IOS_PLATFORM: ApplePlatform = {
  name: 'iOS',
  deviceSdk: 'iphoneos',
  simulatorSdk: 'iphonesimulator',
  platformFilterValue: 'ios',
};

const XCODE_BUILDER_PLATFORMS: readonly ApplePlatform[] = [
  IOS_PLATFORM,
  {
    name: 'tvOS',
    deviceSdk: 'appletvos',
    simulatorSdk: 'appletvsimulator',
    platformFilterValue: 'tvos',
  },
  { name: 'visionOS', deviceSdk: 'xros', simulatorSdk: 'xrsimulator', platformFilterValue: 'xros' },
  {
    name: 'watchOS',
    deviceSdk: 'watchos',
    simulatorSdk: 'watchsimulator',
    platformFilterValue: 'watchos',
  },
];

export function findApplePlatforms(
  supportedPlatforms: string | undefined,
  { simulator }: { simulator: boolean }
): ApplePlatform[] {
  const sdks = supportedPlatforms?.split(' ') ?? [];
  return XCODE_BUILDER_PLATFORMS.filter(platform =>
    sdks.includes(simulator ? platform.simulatorSdk : platform.deviceSdk)
  );
}

export function findSdkOfTarget(
  supportedPlatforms: string | undefined,
  { buildSdk, simulator }: { buildSdk: string; simulator: boolean }
): string | undefined {
  if (supportedPlatforms?.split(' ').includes(buildSdk)) {
    return buildSdk;
  }
  const [platform] = findApplePlatforms(supportedPlatforms, { simulator });
  return platform && getSdkAndDestination(platform, { simulator }).sdk;
}

export function getSdkAndDestination(
  platform: ApplePlatform,
  { simulator }: { simulator: boolean }
): { sdk: string; destination: string } {
  return simulator
    ? { sdk: platform.simulatorSdk, destination: `generic/platform=${platform.name} Simulator` }
    : { sdk: platform.deviceSdk, destination: `generic/platform=${platform.name}` };
}
