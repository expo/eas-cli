import { UserError } from '@expo/eas-build-job';

const INSTALL_HEADER =
  /^(?:simctl install: )?An error was encountered processing the command \(domain=IXUserPresentableErrorDomain(?:, code=(\d+))?\):$/;
const NEWER_IOS_TITLE =
  /^(?:App installation failed: )?(?:(?:“.*”|".*") )?Requires a Newer Version of iOS$/;
// serve-sim's temp-path redaction can consume the executable path's closing quote.
const ARCH_EXECUTABLE_DETAIL =
  /^The executable at "(?:.+"|<tmp>) does not contain code for any platform and CPU architecture combination that is runnable on this device\./;

export function classifySimctlInstallError(detail: string, cause: unknown): UserError | undefined {
  const [header, title, ...reasons] = detail.trim().split(/\r?\n/);
  const match = INSTALL_HEADER.exec(header);
  if (!match || !title) {
    return undefined;
  }
  const code = match[1];
  if ((code === '16' || code === undefined) && NEWER_IOS_TITLE.test(title)) {
    return new UserError(
      'EAS_INSTALL_APPLICATION_REQUIRES_NEWER_IOS',
      "This app requires a newer iOS version than the selected iOS Simulator runs. Choose an iOS Simulator device whose iOS version meets the app's minimum iOS version, or lower the app's iOS deployment target.",
      { cause }
    );
  }
  // A quoted display name may itself contain diagnostic text. Only read reasons after
  // a complete installation title, or immediately after the header if there is no title.
  if (
    title.startsWith('App installation failed:') &&
    !/^(?:App installation failed: (?:“.*”|".*") Needs to Be Updated|App installation failed: Unable to Install (?:“.*”|".*"))$/.test(
      title
    )
  ) {
    return undefined;
  }
  const diagnostics = title.startsWith('App installation failed:') ? reasons : [title, ...reasons];
  if (
    code === '4' &&
    diagnostics.some(
      line =>
        line.startsWith('Failed to find matching arch for input file: ') ||
        ARCH_EXECUTABLE_DETAIL.test(line)
    )
  ) {
    return new UserError(
      'EAS_INSTALL_APPLICATION_INCOMPATIBLE_ARCH',
      'This app binary does not contain a compatible iOS Simulator CPU architecture (for example, it may have been built for physical iOS devices or for Intel-only simulators instead of an Apple Silicon arm64 iOS Simulator). Rebuild for the matching iOS Simulator target. With EAS Build, set ios.simulator to true in your build profile.',
      { cause }
    );
  }
  if (
    code === '6' &&
    diagnostics.some(
      line =>
        line === 'This app is not made for this device.' ||
        line.startsWith('This app was not built to support this device family;')
    )
  ) {
    return new UserError(
      'EAS_INSTALL_APPLICATION_INCOMPATIBLE_DEVICE_FAMILY',
      "This app was not built to support the selected iOS Simulator device family. Choose an iOS Simulator device that matches the app's supported device family (for example, an iPad simulator for an iPad-only app), or rebuild the app to target iPhone/iPad iOS Simulators.",
      { cause }
    );
  }
  return undefined;
}

export function classifySimctlOpenUrlError(detail: string, cause: unknown): UserError | undefined {
  // simctl echoes the caller's URL after the primary error. Only its leading diagnostic
  // identifies the failure, including when serve-sim forwards a single localized error.
  const [diagnostic] = detail
    .trim()
    .replace(/^simctl openurl: /, '')
    .split(/\r?\n/, 1);
  if (
    diagnostic ===
      'An error was encountered processing the command (domain=LSApplicationWorkspaceErrorDomain, code=115):' ||
    diagnostic === 'Underlying error (domain=LSApplicationWorkspaceErrorDomain, code=115):' ||
    /^The operation couldn['’]t be completed\. \(LSApplicationWorkspaceErrorDomain error 115\.\)$/.test(
      diagnostic
    )
  ) {
    return new UserError(
      'EAS_LAUNCH_APPLICATION_UNREGISTERED_URL_SCHEME',
      'No installed app on the iOS Simulator registers the URL scheme specified in open_url. Make sure the app installed in this session declares that URL scheme in its Info.plist (CFBundleURLTypes), or in the Expo app config (scheme), and rebuild the app. Alternatively, update open_url to use a registered scheme.',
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
