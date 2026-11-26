import { UserError } from '@expo/eas-build-job';

// simctl's IXUserPresentableErrorDomain title when the app's minimum iOS version is above the Simulator runtime.
const NEWER_IOS_REQUIRED_MESSAGE = 'Requires a Newer Version of iOS';

// simctl's IXUserPresentableErrorDomain (code=4) details when the app binary has no code for the Simulator's platform and CPU architecture.
const INCOMPATIBLE_ARCH_MESSAGES = [
  'Failed to find matching arch',
  'does not contain code for any platform and CPU architecture combination',
];

// simctl's IXUserPresentableErrorDomain (code=6) details when the app does not support the Simulator's device family.
const INCOMPATIBLE_DEVICE_FAMILY_MESSAGES = [
  'This app is not made for this device',
  'This app was not built to support this device family',
];

// simctl openurl's LSApplicationWorkspaceErrorDomain (code=115) output when no installed app registers the URL scheme.
const UNREGISTERED_URL_SCHEME_PATTERN =
  /domain=LSApplicationWorkspaceErrorDomain, code=115\b|LSApplicationWorkspaceErrorDomain error 115\b/;

export function classifySimctlInstallError(detail: string, cause: unknown): UserError | undefined {
  if (detail.includes(NEWER_IOS_REQUIRED_MESSAGE)) {
    return new UserError(
      'EAS_INSTALL_APPLICATION_REQUIRES_NEWER_IOS',
      "This app requires a newer iOS version than the selected iOS Simulator runs. Choose an iOS Simulator device whose iOS version meets the app's minimum iOS version, or lower the app's iOS deployment target.",
      { cause }
    );
  }
  if (INCOMPATIBLE_ARCH_MESSAGES.some(message => detail.includes(message))) {
    return new UserError(
      'EAS_INSTALL_APPLICATION_INCOMPATIBLE_ARCH',
      'This app binary does not contain a compatible iOS Simulator CPU architecture (for example, it may have been built for physical iOS devices or for Intel-only simulators instead of an Apple Silicon arm64 iOS Simulator). Rebuild the app for an iOS Simulator target matching the host architecture and try again.',
      { cause }
    );
  }
  if (INCOMPATIBLE_DEVICE_FAMILY_MESSAGES.some(message => detail.includes(message))) {
    return new UserError(
      'EAS_INSTALL_APPLICATION_INCOMPATIBLE_DEVICE_FAMILY',
      "This app was not built to support the selected iOS Simulator device family. Choose an iOS Simulator device that matches the app's supported device family (for example, an iPad simulator for an iPad-only app), or rebuild the app to target iPhone/iPad iOS Simulators.",
      { cause }
    );
  }
  return undefined;
}

export function classifySimctlOpenUrlError(detail: string, cause: unknown): UserError | undefined {
  if (UNREGISTERED_URL_SCHEME_PATTERN.test(detail)) {
    return new UserError(
      'EAS_LAUNCH_APPLICATION_UNREGISTERED_URL_SCHEME',
      'No installed app on the iOS Simulator registers the URL scheme specified in open_url. Make sure the app installed in this session declares that URL scheme in its Info.plist (CFBundleURLTypes) or update open_url to use a registered scheme.',
      { cause }
    );
  }
  return undefined;
}

// Reads only the command's output, not `error.message`, which also contains the command-line arguments.
export function getSpawnOutputDetail(error: unknown): string {
  if (!error || typeof error !== 'object') {
    return '';
  }
  const { stderr, stdout } = error as { stderr?: unknown; stdout?: unknown };
  return [stderr, stdout]
    .filter((part): part is string => typeof part === 'string' && part.length > 0)
    .join('\n');
}
